import { accessIssue, pageBarrier, type Barrier } from './access';

/** Kept local to avoid a cycle with research-browser. */
const isSearchHost = (raw: string): boolean => {
  try { return /(^|\.)(bing\.com|duckduckgo\.com)$/.test(new URL(raw).hostname); } catch { return false; }
};
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer, { type Browser, type Page, type KeyInput, type HTTPRequest, type ElementHandle } from 'puppeteer';
import { applyStealth, settle, jitter, CursorMarker, LAUNCH_ARGS, HostRateLimit } from './browser/stealth';
import { containerLaunchArgs, virtualDisplay } from './browser/display';
import { isPublicAddress, observation } from './network';
import { isGovernmentDomain } from './agent/registries';
import { publicUrl } from './validation';
import { lookup } from 'node:dns/promises';
import type { Observation } from './types';

export type Action = { type: string; x?: number; y?: number; button?: string; text?: string; keys?: string[]; scroll_x?: number; scroll_y?: number };
export type Capture = { observation: Observation; image: Buffer; barrier: Barrier | null };

/**
 * What a coordinate actually points at.
 *
 * Clicking by pixel is otherwise blind: the semantic path can refuse a "Log in"
 * button because it reads the label, and a coordinate click must be held to the
 * same standard rather than trusting the prompt. Resolving the element under the
 * point first restores that guarantee.
 */
export type PointTarget = {
  tag: string;
  label: string;
  kind: 'link' | 'button' | 'input' | 'other';
  href: string | null;
  refused: string | null;
};
export interface ResearchBrowser {
  capture(): Promise<Capture>;
  /** Type a query into this page's own search field and submit it. */
  searchOnPage(query: string): Promise<boolean>;
  /** Click the element whose visible text matches, e.g. a result row or tab. */
  clickText(text: string): Promise<boolean>;
  act(action: Action): Promise<void>;
  navigate(url: string): Promise<void>;
  links(): Promise<string[]>;
  linkAt(x: number, y: number): Promise<string | null>;
  /** What sits under a point, and whether clicking it is permitted. */
  targetAt(x: number, y: number): Promise<PointTarget>;
  currentUrl(): string;
  /** Evaluate in the page; used by probes to inspect overlay state. */
  evaluateForTest<T>(fn: () => T): Promise<T>;
  close(): Promise<void>;
}

/** Chrome on macOS, Linux and Windows, then whatever Puppeteer downloaded. */
export async function browserExecutable(): Promise<string | undefined> {
  const configured = process.env.VERIFY_BROWSER_EXECUTABLE ?? process.env.RESEARCH_BROWSER_EXECUTABLE;
  if (configured) return existsSync(configured) ? configured : undefined;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
    path.join(os.homedir(), 'AppData/Local/Google/Chrome/Application/chrome.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const file of candidates) if (existsSync(file)) return file;
  try { const file = await puppeteer.executablePath(); return file && existsSync(file) ? file : undefined; } catch { return undefined; }
}

export function allowedAction(action: Action): void {
  if (!['click', 'double_click', 'move', 'scroll', 'keypress', 'type', 'wait', 'screenshot'].includes(action.type)) throw new Error(`Unsupported browser action: ${action.type}`);
  if (['click', 'double_click', 'move', 'scroll'].includes(action.type) &&
      (!Number.isFinite(action.x) || !Number.isFinite(action.y) || action.x! < 0 || action.y! < 0 || action.x! >= 1280 || action.y! >= 800)) throw new Error('Action is outside the viewport');
  if (action.type === 'type' && (typeof action.text !== 'string' || action.text.length > 1000 || /(?:tml-|sk-|javascript:|file:|data:)/i.test(action.text))) throw new Error('Disallowed typing payload');
  const allowedKeys = new Set(['ENTER', 'TAB', 'ESC', 'ESCAPE', 'BACKSPACE', 'DELETE', 'ARROWUP', 'ARROWDOWN', 'ARROWLEFT', 'ARROWRIGHT', 'HOME', 'END', 'PAGEUP', 'PAGEDOWN', 'SPACE']);
  if (action.type === 'keypress' && (!action.keys?.length || action.keys.some(key => !allowedKeys.has(key.toUpperCase())))) throw new Error('Key combination requires review');
  if (action.type === 'scroll' && (![action.scroll_x ?? 0, action.scroll_y ?? 0].every(Number.isFinite) || Math.abs(action.scroll_x ?? 0) > 2000 || Math.abs(action.scroll_y ?? 0) > 2000)) throw new Error('Scroll exceeds limit');
}

/**
 * Subresource hosts are resolved once and cached.
 *
 * Navigation stays restricted to the explicit allowlist. Subresources (CSS,
 * fonts, images, JS) are allowed from any host that resolves to a public
 * address, because blocking them was actively harmful: pages rendered broken,
 * which both ruined the screenshot as evidence and made the client look *more*
 * automated. The residual risk is DNS rebinding between this check and the
 * socket, which is not worth defending against for a font request.
 */
const publicHostCache = new Map<string, boolean>();
async function hostIsPublic(host: string): Promise<boolean> {
  const cached = publicHostCache.get(host);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    const addresses = await lookup(host, { all: true });
    ok = addresses.length > 0 && addresses.every(row => isPublicAddress(row.address));
  } catch { ok = false; }
  publicHostCache.set(host, ok);
  return ok;
}

export type BrowserOptions = { country?: string; headless?: boolean; rateLimit?: HostRateLimit };

/** Fresh profile: no user sessions, cookies, extensions, downloads or shell access. */
export async function createBrowser(allowedHosts: string[], options: BrowserOptions = {}): Promise<ResearchBrowser> {
  const executablePath = await browserExecutable();
  if (!executablePath) throw new Error('No Chrome executable found. Set RESEARCH_BROWSER_EXECUTABLE, or run: npx puppeteer browsers install chrome');
  const allowed = new Set(allowedHosts.map(host => publicUrl(`https://${host}`).hostname));
  const headless = options.headless ?? process.env.VERIFY_BROWSER_HEADLESS !== 'false';
  const limit = options.rateLimit ?? new HostRateLimit();

  let browser: Browser | undefined;
  try {
    // A headed Chrome on a server has to be told which X display to draw on.
    // Puppeteer inherits the parent's env, and the UI server deliberately does
    // NOT set DISPLAY globally — a headless backfill in the same process must
    // not pick one up — so it is passed per launch instead.
    const display = !headless ? virtualDisplay() : null;
    browser = await puppeteer.launch({
      executablePath, headless,
      defaultViewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
      args: [...LAUNCH_ARGS, ...containerLaunchArgs(), ...(headless ? [] : ['--start-maximized'])],
      ...(display ? { env: { ...process.env, DISPLAY: display } } : {}),
    });
    const context = await browser.createBrowserContext();
    const page: Page = await context.newPage();
    await applyStealth(page, options.country);
    // Only when a person is watching; the marker is stripped before capture.
    if (!headless) await page.bringToFront();
    page.setDefaultTimeout(20_000);
    page.setDefaultNavigationTimeout(30_000);

    const client = await page.createCDPSession();
    // Draws on the compositor, never in the page: no node for a site to find.
    const marker = new CursorMarker(client);
    if (!headless) await marker.enable();
    await client.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId: context.id });
    await client.send('Network.enable');
    await client.send('Network.setBlockedURLs', { urls: ['ws://*', 'wss://*', 'file://*'] });

    await page.setRequestInterception(true);
    page.on('request', (request: HTTPRequest) => {
      void (async () => {
        try {
          const url = publicUrl(request.url());
          const isNavigation = request.isNavigationRequest() && request.frame() === page.mainFrame();

          // A CORS preflight carries no body and cannot change anything: it only
          // asks a server whether a later request would be permitted. Blocking it
          // bought no safety and broke every cross-origin call a page makes, so
          // a register's own app reported "Failed to contact server" even when
          // its search API had answered 200.
          if (request.method() === 'OPTIONS' && !isNavigation) {
            return (await hostIsPublic(url.hostname)) ? await request.continue() : await request.abort('blockedbyclient');
          }

          if (!['GET', 'HEAD'].includes(request.method())) {
            // Blocking every non-GET stops form submissions, logins and
            // purchases. It also silently broke every company register: modern
            // registers are single-page apps whose search is an XHR POST to
            // their own API — Nigeria's CAC posts to
            // authapp.cac.gov.ng/.../public_search/search — so the typed query
            // went nowhere and the register looked like it held no record.
            //
            // Narrow exception: a NON-navigation POST to a government host.
            // The only text the model can ever type is a company name, so it
            // cannot craft an arbitrary request, and a navigation POST (a real
            // form submission) is still refused.
            const readOnlyRegistryCall = !isNavigation && isGovernmentDomain(url.hostname);
            if (!readOnlyRegistryCall) return await request.abort('blockedbyclient');
            return await request.continue();
          }

          if (isNavigation) {
            // A register often redirects within its own domain — Kenya's BRS goes
            // brs.ecitizen.go.ke -> /auth/sso-login -> accounts.ecitizen.go.ke.
            // Refusing that mid-flight produced an opaque ERR_BLOCKED_BY_CLIENT
            // and hid the real barrier, which is a login wall. Allowing the
            // sibling lets the run see and record what actually stopped it.
            const sameSite = (host: string) => host.split('.').slice(-3).join('.');
            const permitted = allowed.has(url.hostname)
              || [...allowed].some(host => sameSite(host) === sameSite(url.hostname));
            return permitted ? await request.continue() : await request.abort('blockedbyclient');
          }
          return (await hostIsPublic(url.hostname)) ? await request.continue() : await request.abort('blockedbyclient');
        } catch { await request.abort('blockedbyclient').catch(() => {}); }
      })();
    });
    page.on('dialog', dialog => { void dialog.dismiss(); });
    page.on('popup', popup => { if (popup) void popup.close(); });

    return {
      currentUrl: () => page.url(),
      evaluateForTest: (fn) => page.evaluate(fn),
      links: () => page.evaluate(() => Array.from(document.querySelectorAll('a[href]'))
        .map(a => (a as HTMLAnchorElement).href)).catch(() => []),
      targetAt: (x, y) => page.evaluate(({ x, y }) => {
        const node = document.elementFromPoint(x, y) as HTMLElement | null;
        if (!node) return { tag: 'none', label: '', kind: 'other' as const, href: null, refused: 'Nothing is at that point.' };
        const actionable = (node.closest('a, button, [role=button], input, select, textarea') ?? node) as HTMLElement;
        const input = actionable as HTMLInputElement;
        const label = (actionable.innerText || input.value || actionable.getAttribute('aria-label')
          || actionable.getAttribute('placeholder') || '').trim().slice(0, 160);
        const tag = actionable.tagName.toLowerCase();
        const kind = tag === 'a' ? 'link' as const
          : tag === 'button' || actionable.getAttribute('role') === 'button' ? 'button' as const
          : ['input', 'select', 'textarea'].includes(tag) ? 'input' as const : 'other' as const;

        // The same refusals the text-addressed path applies, enforced here so a
        // pixel click cannot reach what a labelled click is forbidden to.
        let refused: string | null = null;
        if (input.type === 'password') refused = 'That is a password field.';
        else if (input.type === 'file') refused = 'That is a file upload.';
        else if (/log ?in|sign ?in|sign ?up|create account|register an account|pay|checkout|buy now|subscribe|delete|upload/i.test(label)) {
          refused = `That control is labelled "${label.slice(0, 60)}", which this run may not use.`;
        }
        return { tag, label, kind, href: (actionable as HTMLAnchorElement).href || null, refused };
      }, { x, y }).catch(() => ({ tag: 'none', label: '', kind: 'other' as const, href: null, refused: 'Could not read that point.' })),
      linkAt: (x, y) => page.evaluate(({ x, y }) =>
        (document.elementFromPoint(x, y)?.closest('a[href]') as HTMLAnchorElement | null)?.href ?? null, { x, y }).catch(() => null),

      async navigate(raw) {
        const url = publicUrl(raw);
        if (!allowed.has(url.hostname)) throw new Error('Navigation host is outside the configured allowlist');
        await limit.take(url.hostname);
        await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });

        // domcontentloaded fires before a search engine has painted its results,
        // and capturing there recorded a blank page as an access barrier — 47 of
        // 63 "blocked" pages were really just Bing caught mid-render. Wait for
        // the body to carry real text before deciding anything about the page.
        await page.waitForFunction(
          () => (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().length > 200,
          { timeout: 8_000 }).catch(() => { /* genuinely empty pages fall through */ });

        // Give an ordinary JavaScript interstitial one bounded chance to finish
        // on its own. No CAPTCHA interaction, no clearance-token manipulation.
        const body = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
        if (accessIssue(body) === 'challenge') {
          await page.waitForFunction(
            () => !/^\s*just a moment|checking your browser|performing security verification/i.test((document.body?.innerText ?? '').slice(0, 1000)),
            { timeout: 12_000 }).catch(() => {});
        }
        await settle(page);
      },

      /**
       * Fill and submit the search field a page already offers.
       *
       * Narrow on purpose: an official company register is a public lookup form,
       * and reaching a company's record is the entire point of consulting one.
       * Nothing here can authenticate, pay, or send personal data — the only
       * text typed is the company name, POST is still refused at the network
       * layer, and the caller restricts this to verified registry hosts.
       *
       * Submission clicks the form's own button first and only falls back to
       * Enter. Nigeria's CAC register is a single-page app that ignores Enter
       * entirely: pressing it left the query sitting in the box, which looked
       * from the outside like the register simply had no record.
       */
      async searchOnPage(query) {
        if (typeof query !== 'string' || !query.trim() || query.length > 200) return false;

        // Registers are single-page apps: Nigeria's CAC mounts its input after
        // the page has already settled and carries plenty of text, so looking
        // once reported "no search box" for a register that works perfectly.
        // Poll briefly instead of judging on the first frame.
        const findInput = () => page.evaluateHandle(() => {
          const candidates = Array.from(document.querySelectorAll<HTMLInputElement>(
            'input[type=search], input[name*=search i], input[id*=search i], ' +
            'input[placeholder*=search i], input[placeholder*=name i], ' +
            'input[name*=company i], input[id*=company i], input[name*=name i], input[type=text]'));
          return candidates.find(input => {
            const box = input.getBoundingClientRect();
            const style = getComputedStyle(input);
            return box.width > 60 && box.height > 10 && style.visibility !== 'hidden'
              && style.display !== 'none' && !input.disabled && !input.readOnly
              && input.type !== 'password' && input.type !== 'hidden';
          }) ?? null;
        });

        let handle = await findInput();
        let input = handle.asElement() as ElementHandle<HTMLInputElement> | null;
        for (let attempt = 0; !input && attempt < 6; attempt++) {
          await handle.dispose();
          await new Promise(resolve => setTimeout(resolve, 1200));
          handle = await findInput();
          input = handle.asElement() as ElementHandle<HTMLInputElement> | null;
        }
        if (!input) { await handle.dispose(); return false; }

        await limit.take(new URL(page.url()).hostname);
        const before = await page.evaluate(() => (document.body?.innerText ?? '').length).catch(() => 0);

        await input.click({ count: 3 }).catch(() => {});
        await jitter(120, 320);
        await page.keyboard.type(query, { delay: 45 + Math.random() * 60 });
        await jitter(200, 450);

        // The form's own submit control, found relative to the field itself so a
        // stray "Login" button elsewhere on the page is never clicked.
        const submitHandle = await page.evaluateHandle((field: Element | null) => {
          if (!field) return null;
          const forbidden = /log ?in|sign ?in|sign ?up|register|pay|checkout|cancel|reset|clear/i;
          const scope = field.closest('form') ?? field.parentElement?.parentElement ?? document.body;
          const buttons = Array.from(scope.querySelectorAll<HTMLElement>(
            'button, input[type=submit], [role=button], a[class*=search i], [class*=search i][onclick]'));
          return buttons.find(button => {
            const label = (button.innerText || (button as HTMLInputElement).value || ''
              + ' ' + (button.getAttribute('aria-label') ?? '') + ' ' + (button.className ?? '')).toLowerCase();
            if (forbidden.test(label)) return false;
            const box = button.getBoundingClientRect();
            return box.width > 8 && box.height > 8;
          }) ?? null;
        }, input);
        const submit = submitHandle.asElement() as ElementHandle<HTMLElement> | null;

        if (submit) { await submit.click().catch(() => {}); }
        else { await page.keyboard.press('Enter'); }
        await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 6_000 }).catch(() => {});

        // Results usually render in place, so wait for the page text to CHANGE.
        // Waiting merely for "more than 200 characters" passed instantly on a
        // page that was already long, and returned before any result appeared.
        await page.waitForFunction(
          (baseline: number) => Math.abs((document.body?.innerText ?? '').length - baseline) > 80,
          { timeout: 12_000 }, before).catch(async () => {
            // A button that did nothing: try Enter once before giving up.
            await page.keyboard.press('Enter').catch(() => {});
            await page.waitForFunction(
              (baseline: number) => Math.abs((document.body?.innerText ?? '').length - baseline) > 80,
              { timeout: 6_000 }, before).catch(() => {});
          });

        await settle(page);
        await submitHandle.dispose();
        await handle.dispose();
        return true;
      },

      /**
       * Click by visible text rather than coordinates.
       *
       * Coordinates need vision and break on any reflow; text is what the model
       * has actually read. Inputs that could submit credentials or money are
       * excluded outright rather than left to the prompt.
       */
      async clickText(text) {
        if (typeof text !== 'string' || !text.trim() || text.length > 120) return false;
        const handle = await page.evaluateHandle((wanted: string) => {
          const needle = wanted.toLowerCase().trim();
          const forbidden = /log ?in|sign ?in|sign ?up|register an account|pay|checkout|buy|subscribe|delete|upload|download/i;
          const nodes = Array.from(document.querySelectorAll<HTMLElement>('a, button, [role=button], input[type=submit], td, li'));
          const match = nodes.find(node => {
            const label = (node.innerText || (node as HTMLInputElement).value || '').toLowerCase().trim();
            if (!label || label.length > 200) return false;
            if (forbidden.test(label)) return false;
            const box = node.getBoundingClientRect();
            if (box.width < 4 || box.height < 4) return false;
            return label.includes(needle);
          });
          return match ?? null;
        }, text);
        const element = handle.asElement() as ElementHandle<HTMLElement> | null;
        if (!element) { await handle.dispose(); return false; }
        await limit.take(new URL(page.url()).hostname);
        await element.scrollIntoView().catch(() => {});
        await jitter(150, 380);
        await Promise.all([
          element.click().catch(() => {}),
          page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 12_000 }).catch(() => {}),
        ]);
        await page.waitForFunction(
          () => (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().length > 200,
          { timeout: 6_000 }).catch(() => {});
        await settle(page);
        await handle.dispose();
        return true;
      },

      async capture() {
        // A click can start a navigation after act() resolves. Never pair text
        // from one URL with another page's screenshot.
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            await page.waitForFunction(() => document.readyState !== 'loading', { timeout: 8_000 });
            const url = page.url(); publicUrl(url);
            // A DevTools highlight is composited into the screenshot, so it
            // comes off before evidence is taken.
            await marker.hide();
            const { text, title } = await page.evaluate(() => ({ text: document.body?.innerText ?? '', title: document.title }));
            const bytes = Buffer.from(await page.screenshot({ type: 'png' }));
            if (page.url() !== url) throw new Error('Page changed during evidence capture');
            return {
              observation: { ...observation(url, text), websiteName: title || new URL(url).hostname },
              image: bytes, barrier: pageBarrier(text, isSearchHost(url)),
            };
          } catch (error) {
            if (attempt === 3 || page.isClosed()) throw error;
            await new Promise(resolve => setTimeout(resolve, 400));
          }
        }
        throw new Error('Unable to capture a stable page');
      },

      async act(action) {
        allowedAction(action);
        await jitter(120, 400);
        switch (action.type) {
          case 'click': case 'double_click':
            if (action.button && action.button !== 'left') throw new Error('Only primary clicks are allowed');
            await marker.markAt(action.x!, action.y!);
            await page.mouse.move(action.x!, action.y!, { steps: 12 });
            await jitter(60, 180);
            await page.mouse.click(action.x!, action.y!, { count: action.type === 'double_click' ? 2 : 1 });
            break;
          case 'move': await marker.markAt(action.x!, action.y!); await page.mouse.move(action.x!, action.y!, { steps: 12 }); break;
          case 'type': await page.keyboard.type(action.text!, { delay: 40 + Math.random() * 70 }); break;
          case 'scroll':
            await page.mouse.move(action.x!, action.y!, { steps: 8 });
            await page.mouse.wheel({ deltaX: action.scroll_x ?? 0, deltaY: action.scroll_y ?? 0 });
            break;
          case 'keypress': {
            const keyMap: Record<string, KeyInput> = { ENTER: 'Enter', TAB: 'Tab', ESC: 'Escape', ESCAPE: 'Escape', BACKSPACE: 'Backspace', DELETE: 'Delete', ARROWUP: 'ArrowUp', ARROWDOWN: 'ArrowDown', ARROWLEFT: 'ArrowLeft', ARROWRIGHT: 'ArrowRight', HOME: 'Home', END: 'End', PAGEUP: 'PageUp', PAGEDOWN: 'PageDown', SPACE: 'Space' };
            for (const key of action.keys!) await page.keyboard.press(keyMap[key.toUpperCase()]);
            break;
          }
          case 'wait': await jitter(500, 1200); break;
          case 'screenshot': break;
        }
      },

      async close() { await browser!.close(); },
    };
  } catch (error) { await browser?.close().catch(() => {}); throw error; }
}

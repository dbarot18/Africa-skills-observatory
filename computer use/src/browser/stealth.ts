import type { Page, CDPSession } from 'puppeteer';

/**
 * Make an automated Chrome present the same surface an ordinary one does.
 *
 * Scope, stated plainly: this removes the automation *tells* that cause sites to
 * serve a bot interstitial to a browser that is otherwise behaving normally. It
 * does NOT solve CAPTCHAs, forge Cloudflare clearance tokens, or defeat a
 * challenge that is actually presented — those are recorded as access barriers
 * (see access.ts) and routed around, never bypassed.
 */

/** Matched to a recent stable Chrome on the host platform. */
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

export const LAUNCH_ARGS = [
  // The single most-checked automation tell.
  '--disable-blink-features=AutomationControlled',
  '--disable-features=IsolateOrigins,site-per-process,AutomationControlled',
  '--disable-background-networking',
  '--disable-quic',
  '--disable-sync',
  '--disable-extensions',
  '--no-first-run',
  '--no-default-browser-check',
  '--dns-prefetch-disable',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--lang=en-US,en',
];

/** Locale and timezone plausible for the country being researched. */
const ZONES: Record<string, string> = {
  Kenya: 'Africa/Nairobi', Nigeria: 'Africa/Lagos', Ghana: 'Africa/Accra',
  Ethiopia: 'Africa/Addis_Ababa', Rwanda: 'Africa/Kigali', 'South Africa': 'Africa/Johannesburg',
  Uganda: 'Africa/Kampala', Tanzania: 'Africa/Dar_es_Salaam', Egypt: 'Africa/Cairo',
  Morocco: 'Africa/Casablanca', Senegal: 'Africa/Dakar', 'Ivory Coast': 'Africa/Abidjan',
};
export const timezoneFor = (country?: string) => (country && ZONES[country]) || 'UTC';

export async function applyStealth(page: Page, country?: string): Promise<void> {
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({
    'accept-language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="143", "Google Chrome";v="143", "Not?A_Brand";v="24"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"macOS"',
    'upgrade-insecure-requests': '1',
  });
  await page.emulateTimezone(timezoneFor(country)).catch(() => {});

  await page.evaluateOnNewDocument(() => {
    // navigator.webdriver is true in every automated Chrome and false elsewhere.
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
    Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'], configurable: true });
    // Headless Chrome reports zero plugins and zero mime types.
    const fakePlugins = [
      { name: 'PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'Chrome PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'Chromium PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
    ];
    Object.defineProperty(navigator, 'plugins', { get: () => fakePlugins, configurable: true });
    Object.defineProperty(navigator, 'mimeTypes', { get: () => [{ type: 'application/pdf' }], configurable: true });
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8, configurable: true });
    Object.defineProperty(navigator, 'deviceMemory', { get: () => 8, configurable: true });

    // window.chrome exists in real Chrome and is missing in headless.
    const w = window as unknown as Record<string, unknown>;
    if (!w.chrome) w.chrome = { runtime: {}, app: { isInstalled: false } };

    // Headless reports SwiftShader as the GPU; real machines report a vendor.
    const getParameter = WebGLRenderingContext.prototype.getParameter;
    WebGLRenderingContext.prototype.getParameter = function (parameter: number) {
      if (parameter === 37445) return 'Intel Inc.';           // UNMASKED_VENDOR_WEBGL
      if (parameter === 37446) return 'Intel Iris OpenGL Engine'; // UNMASKED_RENDERER_WEBGL
      return getParameter.call(this, parameter);
    };

    // Notification.permission reads 'denied' under headless without a prompt.
    const query = navigator.permissions?.query?.bind(navigator.permissions);
    if (query) {
      navigator.permissions.query = (descriptor: PermissionDescriptor) =>
        descriptor.name === 'notifications'
          ? Promise.resolve({ state: Notification.permission } as PermissionStatus)
          : query(descriptor);
    }
  });
}

/**
 * Draw where the synthetic cursor is.
 *
 * CDP dispatches input straight into the page, so the OS pointer never moves and
 * a visible run looks like it is typing by magic. Moving the real pointer would
 * mean seizing the operator's mouse, which is worse. This paints a marker that
 * follows the same coordinates instead — visible runs only, never headless, and
 * removed from the captured screenshot so it can never appear in evidence.
 */
/**
 * Draw where the synthetic cursor is — WITHOUT touching the page.
 *
 * The first version injected a `<div id="__research_cursor">` into every
 * document. That made the marker visible, and simultaneously handed every site
 * a one-line automation tell (`getElementById('__research_cursor')`) plus two
 * window-level listeners — undoing the fingerprint work in applyStealth.
 *
 * Chrome's DevTools Overlay draws on the compositor instead. Page JavaScript
 * cannot see it: there is no node, no listener, and nothing in the DOM to find.
 * Visible runs only; a headless run never enables it.
 */
export class CursorMarker {
  private enabled = false;
  constructor(private readonly client: CDPSession) {}

  async enable(): Promise<void> {
    try { await this.client.send('Overlay.enable'); this.enabled = true; } catch { this.enabled = false; }
  }

  /** Flash a ring at a viewport point. Cheap enough to call on every action. */
  async markAt(x: number, y: number): Promise<void> {
    if (!this.enabled) return;
    const size = 26;
    await this.client.send('Overlay.highlightRect', {
      x: Math.round(x - size / 2), y: Math.round(y - size / 2), width: size, height: size,
      color: { r: 238, g: 0, b: 0, a: 0.35 },
      outlineColor: { r: 238, g: 0, b: 0, a: 0.95 },
    }).catch(() => {});
  }

  /**
   * A DevTools highlight is composited into Page.captureScreenshot, so it has to
   * come off before evidence is taken or the ring would end up inside a stored
   * screenshot.
   */
  async hide(): Promise<void> {
    if (!this.enabled) return;
    await this.client.send('Overlay.hideHighlight').catch(() => {});
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
export const jitter = (min: number, max: number) => wait(min + Math.random() * (max - min));

/** Read like a person: settle, scroll a little, pause. */
export async function settle(page: Page): Promise<void> {
  await jitter(400, 1100);
  await page.evaluate(() => window.scrollBy(0, 200 + Math.random() * 400)).catch(() => {});
  await jitter(250, 700);
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  await jitter(150, 400);
}

/** Per-host spacing so a research run never hammers one site. */
export class HostRateLimit {
  private readonly last = new Map<string, number>();
  constructor(private readonly minGapMs = Number(process.env.RESEARCH_HOST_GAP_MS ?? 1500)) {}
  async take(host: string): Promise<void> {
    const previous = this.last.get(host) ?? 0;
    const waitMs = previous + this.minGapMs - Date.now();
    if (waitMs > 0) await wait(waitMs);
    this.last.set(host, Date.now());
  }
}

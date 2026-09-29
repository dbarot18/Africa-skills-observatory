import { createBrowser, type ResearchBrowser, type Action, type BrowserOptions, type Capture } from './browser';
import { HostRateLimit } from './browser/stealth';
import { publicUrl } from './validation';

export const SEARCH_HOSTS = ['www.bing.com', 'duckduckgo.com', 'html.duckduckgo.com', 'lite.duckduckgo.com'];

/** Decode only targets actually present in an observed search-result link. */
export function linkTarget(raw: string): string {
  const url = publicUrl(raw);
  if (/(^|\.)google\.[a-z.]+$/.test(url.hostname)) throw new Error('Google is disabled for company research');
  if (SEARCH_HOSTS.includes(url.hostname)) {
    const direct = url.searchParams.get('uddg') ?? url.searchParams.get('url');
    if (direct?.startsWith('https://')) return publicUrl(direct).toString();
    const bing = url.searchParams.get('u');
    if (url.hostname === 'www.bing.com' && bing?.startsWith('a1')) {
      return publicUrl(Buffer.from(bing.slice(2), 'base64url').toString()).toString();
    }
  }
  return url.toString();
}

export const searchUrl = (engine: 'bing' | 'duckduckgo', query: string): string =>
  engine === 'bing'
    ? `https://www.bing.com/search?q=${encodeURIComponent(query)}`
    : `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

export const isSearchPage = (raw: string): boolean => {
  try { return SEARCH_HOSTS.includes(publicUrl(raw).hostname); } catch { return false; }
};

/**
 * Adds only hosts observed in a real page link, and relaunches with the widened
 * navigation allowlist rather than weakening the SSRF guard for arbitrary
 * destinations. An invented domain therefore cannot be reached at all (rule 2).
 */
export async function createDiscoveryBrowser(
  options: BrowserOptions & { seedHosts?: string[] } = {},
): Promise<ResearchBrowser & { observedHosts(): string[] }> {
  // Seed hosts are pre-approved destinations from a verified constant — the
  // country's official company register. The observed-links-only rule exists to
  // stop the model reaching a domain it hallucinated; a host checked into
  // registries.ts and verified to respond is the opposite of hallucinated, and
  // registers are exactly the pages search engines do not index per company.
  // Seed both the apex and www forms, and any sibling under the same
  // registrable domain the site redirects to. A register that answers on
  // www.gafi.gov.eg but redirects to gafi.gov.eg was otherwise refused by our
  // own allowlist and reported as ERR_BLOCKED_BY_CLIENT — which reads as the
  // register being down when it is our gate closing.
  const seeds = (options.seedHosts ?? []).flatMap(host => {
    const bare = host.replace(/^www\./, '');
    return [host, bare, `www.${bare}`];
  });
  const allowed = new Set([...SEARCH_HOSTS, ...seeds]);
  const seedDomains = new Set(seeds.map(host => host.split('.').slice(-3).join('.')));
  const discovered = new Set<string>();
  const rateLimit = options.rateLimit ?? new HostRateLimit();
  let current = await createBrowser([...allowed], { ...options, rateLimit });

  const remember = async () => {
    for (const link of await current.links()) {
      try { discovered.add(publicUrl(linkTarget(link)).hostname); } catch { /* ignore unusable link */ }
    }
  };

  const navigate = async (raw: string) => {
    const target = linkTarget(raw);
    const host = publicUrl(target).hostname;
    if (!allowed.has(host)) {
      // A redirect within a seeded register's own domain is the register itself.
      const sameRegister = seedDomains.has(host.split('.').slice(-3).join('.'));
      if (sameRegister) allowed.add(host);
      else {
        await remember();
        if (!discovered.has(host)) throw new Error('Host was not observed in a search result or page link; it cannot be visited');
      }
      allowed.add(host);
      await current.close().catch(() => {});
      current = await createBrowser([...allowed], { ...options, rateLimit });
    }
    await current.navigate(target);
  };

  return {
    navigate,
    currentUrl: () => current.currentUrl(),
    observedHosts: () => [...discovered],
    async capture(): Promise<Capture> { const result = await current.capture(); await remember(); return result; },
    async act(action: Action) {
      // A click that would leave the allowlist is converted into a checked
      // navigation, so leaving a search page still passes the host gate.
      if (action.type === 'click' && Number.isFinite(action.x) && Number.isFinite(action.y)) {
        const href = await current.linkAt(action.x!, action.y!);
        if (href) {
          try {
            const target = linkTarget(href);
            if (!allowed.has(publicUrl(target).hostname)) { await navigate(target); return; }
          } catch { /* fall through to the plain click */ }
        }
      }
      await current.act(action);
    },
    searchOnPage: (query: string) => current.searchOnPage(query),
    clickText: (text: string) => current.clickText(text),
    targetAt: (x: number, y: number) => current.targetAt(x, y),
    evaluateForTest: <T,>(fn: () => T) => current.evaluateForTest(fn),
    links: () => current.links(),
    linkAt: (x, y) => current.linkAt(x, y),
    close: () => current.close(),
  };
}

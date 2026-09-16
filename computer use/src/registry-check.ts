import { createDiscoveryBrowser } from './research-browser';
import { REGISTRIES, registryUrl, type Registry } from './agent/registries';
import { pool as dbPool } from './db/pool';
import { accessIssue } from './access';
import { normalizedName } from './validation';

export type RegistryCheck = {
  country: string;
  host: string;
  status: Registry['status'];
  company: string;
  /**
   * Whether the LOOKUP works, which is the question being asked. A register that
   * accepted a query and answered is usable even when that particular name has
   * no record — company names in a job database are often mangled
   * ("LextorahLDS"), and treating a non-match as a broken register would
   * condemn a working one.
   */
  outcome: 'searchable' | 'no_search_box' | 'blocked' | 'unreachable';
  detail: string;
  chars: number;
  namesCompany: boolean;
};

/**
 * Drive one country's register against a real company from that country.
 *
 * A register that merely responds is worth nothing: what matters is whether a
 * search reaches a record. Reachability was already confirmed by DNS and an HTTP
 * request; this is the step that separates "the site is up" from "we can
 * actually cross-reference a company against the state's own record".
 *
 * A negative result is recorded with its reason rather than being retried into
 * silence — a register with no public lookup is a real finding about that
 * country, not a bug.
 */
export async function checkRegistry(registry: Registry, company: string): Promise<RegistryCheck> {
  const base: Omit<RegistryCheck, 'outcome' | 'detail' | 'chars' | 'namesCompany'> = {
    country: registry.country, host: registry.host, status: registry.status, company,
  };
  let browser;
  try {
    browser = await createDiscoveryBrowser({ country: registry.country, seedHosts: [registry.host] });
    await browser.navigate(registryUrl(registry));

    const landing = await browser.capture();
    if (landing.barrier) {
      return { ...base, outcome: 'blocked', detail: `Landing page barrier: ${landing.barrier}`, chars: 0, namesCompany: false };
    }

    let before = landing.observation.text.replace(/\s+/g, ' ').length;
    let searched = await browser.searchOnPage(company);

    // A register's lookup usually lives behind a "Public Search" link rather
    // than on the landing page — Nigeria's CAC is at /public-search — so the
    // landing page alone reported "no search box" for a register that works
    // perfectly. Follow the link rather than guessing a URL (rule 2).
    let reachedVia = 'landing page';
    if (!searched) {
      for (const label of ['public search', 'company search', 'search the register', 'name search', 'search']) {
        if (await browser.clickText(label)) {
          const inner = await browser.capture();
          before = inner.observation.text.replace(/\s+/g, ' ').length;
          searched = await browser.searchOnPage(company);
          if (searched) { reachedVia = `"${label}" link`; break; }
        }
      }
    }
    if (!searched) {
      return { ...base, outcome: 'no_search_box', detail: 'No search field on the landing page or behind a search link', chars: before, namesCompany: false };
    }

    const after = await browser.capture();
    const text = after.observation.text.replace(/\s+/g, ' ');
    if (accessIssue(text)) {
      return { ...base, outcome: 'blocked', detail: `Barrier after search: ${accessIssue(text)}`, chars: text.length, namesCompany: false };
    }

    // A register answered if the page changed materially, and ideally if it now
    // echoes part of the company name. The first token is used because registers
    // hold the legal name, which rarely matches a job board's spelling exactly.
    const token = normalizedName(company).split(' ').find(word => word.length >= 4) ?? '';
    const namesCompany = token ? text.toLowerCase().includes(token) : false;
    const grew = Math.abs(text.length - before) > 80;

    if (namesCompany) {
      return { ...base, outcome: 'searchable', detail: `Lookup works — returned a record naming the company (via ${reachedVia})`, chars: text.length, namesCompany: true };
    }
    if (grew) {
      return { ...base, outcome: 'searchable', detail: `Lookup works — register answered, but no record matched "${company}" (via ${reachedVia})`, chars: text.length, namesCompany: false };
    }
    return { ...base, outcome: 'no_search_box', detail: 'A field was filled but the register never responded', chars: text.length, namesCompany: false };
  } catch (error) {
    return {
      ...base, outcome: 'unreachable',
      detail: error instanceof Error ? error.message.slice(0, 160) : 'failed',
      chars: 0, namesCompany: false,
    };
  } finally {
    await browser?.close().catch(() => {});
  }
}

/** One representative company per country, taken from the real inventory. */
export async function sampleCompanies(countries: string[]): Promise<Map<string, string>> {
  const rows = await dbPool().query<{ country: string; company_name: string }>(
    `SELECT DISTINCT ON (country) country, company_name
     FROM research.company
     WHERE country = ANY($1::text[]) AND identity_note IS NULL
     ORDER BY country, posting_count DESC, company_name`, [countries]);
  return new Map(rows.rows.map(row => [row.country, row.company_name]));
}

export async function checkAllRegistries(
  concurrency: number,
  onResult: (result: RegistryCheck) => void,
  only?: string,
): Promise<RegistryCheck[]> {
  const targets = only ? REGISTRIES.filter(row => row.country === only) : REGISTRIES;
  const samples = await sampleCompanies(targets.map(row => row.country));
  const results: RegistryCheck[] = [];
  const { pool: runPool } = await import('./queue');
  await runPool(targets, concurrency, async (registry: Registry) => {
    const company = samples.get(registry.country);
    if (!company) {
      const missing: RegistryCheck = {
        country: registry.country, host: registry.host, status: registry.status,
        company: '(none in database)', outcome: 'no_search_box',
        detail: 'No company from this country is in the job database to test with',
        chars: 0, namesCompany: false,
      };
      results.push(missing); onResult(missing); return;
    }
    const result = await checkRegistry(registry, company);
    results.push(result); onResult(result);
  });
  return results;
}

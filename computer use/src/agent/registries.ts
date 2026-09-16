/**
 * Official company registers, per African country.
 *
 * EVERY host below was verified to resolve and respond before being written
 * here (rule 2: never invent a URL). A country is listed only when its registry
 * host actually answered; countries whose registry could not be reached are in
 * UNVERIFIED at the bottom and are deliberately NOT given to the model, because
 * naming a dead host would send it hunting for a page that does not exist.
 *
 * `status` records what the check saw:
 *   'open'      — responded 200 to an ordinary browser request
 *   'protected' — responded 403 to automation; the registry exists and a human
 *                 can use it, but our browser will likely be turned away, so the
 *                 model is told to expect that rather than treat it as absence.
 */
export type Registry = {
  country: string;
  authority: string;
  host: string;
  /**
   * 'open'      — reachable, and a company search has been driven successfully
   * 'protected' — exists, but refuses automated browsers
   * 'candidate' — host responds, but no search has been proven yet. NOT given to
   *               the model as a searchable register until `check-registries`
   *               says otherwise, so it cannot be sent hunting a page that has
   *               no lookup at all.
   */
  status: 'open' | 'protected' | 'candidate';
  /**
   * Path where the lookup form actually lives, when it is not the host root.
   * Nigeria's CAC root carries a single checkbox and no search field at all —
   * the form is only on /public-search — so probing the root reported "no
   * search box" for a register that works. Only a path verified to serve the
   * form is recorded here; anything unknown is left undefined and discovered by
   * following a link.
   */
  searchPath?: string;
  /** Why a 'protected' register cannot be searched by us, shown in the UI. */
  barrier?: string;
};

export const REGISTRIES: Registry[] = [
  // Proven by `check-registries`: a query was typed into the register's own form
  // and the register answered. These are the only ones the model is told it can
  // cross-reference against.
  { country: 'Nigeria', authority: 'Corporate Affairs Commission (CAC) public search', host: 'icrp.cac.gov.ng', status: 'open', searchPath: '/public-search' },
  { country: 'Zambia', authority: 'Patents and Companies Registration Agency (PACRA)', host: 'pacra.org.zm', status: 'open' },
  { country: 'Egypt', authority: 'General Authority for Investment and Free Zones (GAFI)', host: 'www.gafi.gov.eg', status: 'open' },
  { country: 'Mauritius', authority: 'Corporate and Business Registration Department (CBRD)', host: 'companies.govmu.org', status: 'open' },

  // Exists and a human can use it, but it refuses automated browsers. The model
  // is told to expect that and to record a block as a limitation, never as the
  // company being unregistered.
  { country: 'Kenya', authority: 'Business Registration Service (BRS) via eCitizen', host: 'brs.ecitizen.go.ke', status: 'protected',
    barrier: 'Requires an eCitizen account. brs.ecitizen.go.ke redirects to accounts.ecitizen.go.ke/authorize, which is an SSO sign-in behind bot-protection ("Performing security verification"). Not reachable without credentials.' },
  { country: 'South Africa', authority: 'CIPC BizPortal', host: 'www.bizportal.gov.za', status: 'protected',
    barrier: 'Requires a CIPC account. bizprofile.aspx redirects to login.aspx, which asks for a South African ID number; CIPC eServices and enquiries are also sign-in only. Kept listed because the register is real — a page captured there still counts as government evidence.' },
];

/**
 * Countries whose registry we could not verify. Recorded so the gap is visible
 * and attributable rather than silently absent — and so nobody re-derives the
 * same negative result. Checked 2026-09-13; a host that did not resolve may
 * simply be unreachable from here rather than gone.
 */
export const UNVERIFIED: Record<string, string> = {
  // No anonymous public company lookup. Each was rendered in a real browser and
  // its form fields inspected — these are findings about the register, not
  // failures of ours, and they are recorded so nobody re-derives them.
  Namibia: 'BIPA (www.bipa.na) has only a site-wide "Search for..." box, not a company register lookup',
  'Ivory Coast': 'CEPICI (cepici.ci) has only a newsletter email field; no register lookup',
  Ghana: "Registrar General's Department (rgd.gov.gh) landing page carries no input fields",
  Rwanda: 'RDB Office of the Registrar General (org.rdb.rw) carries no input fields',
  Benin: 'monentreprise.bj carries no input fields',
  Madagascar: 'EDBM (www.edbm.mg) carries no input fields',
  Chad: 'ANIE (anie.td) carries no input fields',
  Burundi: 'ABR (www.abr.bi) carries no input fields',
  Botswana: 'CIPA (www.cipa.co.bw) landing page renders empty to our browser',
  'Cabo Verde': 'Casa do Cidadao (www.casadocidadao.cv) landing page renders empty to our browser',

  // Reachable by curl but not by the browser within the navigation timeout;
  // worth re-checking, unlike the above.
  Uganda: 'URSB (ursb.go.ug) navigation timed out',
  Tanzania: 'BRELA (www.brela.go.tz) redirected to a URL our URL guard rejected',
  Ethiopia: 'eTrade (etrade.gov.et) navigation timed out',
  Mozambique: 'Portal do Governo (www.portaldogoverno.gov.mz) navigation blocked',
  Guinea: 'APIP (apip.gov.gn) navigation timed out',

  // Never resolved at all.
  Morocco: 'OMPIC (www.ompic.ma) resolves but did not respond',
  Senegal: 'No RCCM search host resolved (registreducommerce.sn, cfe.apix.sn)',
  Malawi: 'Registrar General (www.registrargeneral.gov.mw) resolves but did not respond',
  Zimbabwe: 'No companies-registry host resolved',
};

/**
 * Open government sources that are NOT company registers.
 *
 * Where a country's register is behind an account — Kenya's eCitizen SSO, South
 * Africa's CIPC login — the state still publishes other pages that name a
 * company: procurement portals, licensed-contractor lists, tender awards. They
 * cannot supply a registration number, so they never prove incorporation. What
 * they do prove is that a government body has dealt with this company under
 * this name, which is still written by the state rather than by the company.
 *
 * Every host verified to respond and to expose a search without login.
 */
export type OpenSource = { country: string; authority: string; host: string; what: string };

export const OPEN_SOURCES: OpenSource[] = [
  { country: 'South Africa', authority: 'National Treasury eTender Publication Portal', host: 'www.etenders.gov.za',
    what: 'public-sector tenders and awards across all spheres of government' },
  { country: 'Kenya', authority: 'Public Procurement Information Portal (PPIP)', host: 'tenders.go.ke',
    what: 'tenders, contracts, suppliers and procuring entities' },
  { country: 'Kenya', authority: 'National Construction Authority (NCA)', host: 'www.nca.go.ke',
    what: 'registered contractors and construction projects' },
];

export const openSourcesFor = (country: string): OpenSource[] =>
  OPEN_SOURCES.filter(row => row.country === country);

const BY_COUNTRY = new Map(REGISTRIES.map(row => [row.country, row]));
export const registryFor = (country: string): Registry | undefined => BY_COUNTRY.get(country);

/** The page a run should open to reach the lookup form. */
export const registryUrl = (registry: Registry): string =>
  `https://${registry.host}${registry.searchPath ?? ''}`;

/** Hosts a run may treat as a searchable register. */
export const REGISTRY_HOSTS = new Set(REGISTRIES.map(row => row.host));

/**
 * Official registry hosts on non-government TLDs.
 *
 * Kept separate from REGISTRIES because being an official register and being
 * *searchable by us* are different questions. Botswana's CIPA is the state's
 * company registrar whether or not its landing page renders for our browser, so
 * a page captured there is still government evidence.
 */
const OFFICIAL_HOSTS = new Set([
  ...OPEN_SOURCES.map(row => row.host),
  'pacra.org.zm', 'www.pacra.org.zm',
  'www.cipa.co.bw', 'cipa.co.bw',
  'companies.govmu.org',
  'www.bipa.na', 'bipa.na',
  'cepici.ci', 'www.cepici.ci',
  'monentreprise.bj', 'www.abr.bi', 'www.anie.td', 'anie.td',
  'www.casadocidadao.cv', 'www.edbm.mg', 'www.fsaseychelles.sc',
]);

/**
 * A government or official-registry page.
 *
 * These carry more weight than a company's own site because the company does not
 * write them. The pattern covers the usual African government suffixes
 * (.gov.ng, .go.ke, .gov.za, .gouv.*) plus the verified registry hosts above,
 * some of which sit on non-government domains (pacra.org.zm, cipa.co.bw).
 */
export function isGovernmentDomain(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (REGISTRY_HOSTS.has(host) || OFFICIAL_HOSTS.has(host)) return true;
  return /(^|\.)(gov|gouv|go|govt)\.[a-z]{2,3}$/.test(host) || /(^|\.)gov$/.test(host);
}

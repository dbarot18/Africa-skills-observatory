import { accessIssue } from './access';
import { normalizedName, publicUrl } from './validation';
import type { Finding, Observation } from './types';

export type CompanyFact = {
  field: 'legal_name' | 'description' | 'industry' | 'location' | 'official_website'
    | 'registration_id' | 'phone' | 'email' | 'address' | 'linkedin_url' | 'contact_page'
    | 'employee_count' | 'revenue' | 'founded_year' | 'company_type' | 'business_model'
    | 'parent_company' | 'technologies' | 'funding_total' | 'last_funding' | 'certifications'
    | 'operating_status' | 'company_size_band';
  value: string;
  observationId: string;
  quote: string;
};
export type CompanyProfile = {
  name: string;
  country: string;
  facts: CompanyFact[];
  riskSignals: Finding[];
  status: 'evidence_collected' | 'unresolved';
  assessment: 'review_required' | 'risk_flagged';
  limitations: string[];
};

const FIELDS = ['legal_name', 'description', 'industry', 'location', 'official_website',
  'registration_id', 'phone', 'email', 'address', 'linkedin_url', 'contact_page',
  // Firmographics, modelled on a B2B sales-intelligence schema. Every one of
  // these is something a company states about itself on an observable page, so
  // it can carry a verbatim quote. Deliberately NOT included from that schema:
  //   - person-level fields (job title, college/degree, board members, new
  //     hires, individual contact info) — building profiles of individuals is a
  //     different activity with real privacy exposure, and contacts.ts already
  //     refuses employee details in favour of published business contacts;
  //   - vendor-proprietary scores (account fit, intent, scoops, domain rank,
  //     engagement, CRM sync) — nothing on a captured page can evidence them, so
  //     the columns could only ever be null or invented (rule 1).
  'employee_count', 'revenue', 'founded_year', 'company_type', 'business_model',
  'parent_company', 'technologies', 'funding_total', 'last_funding', 'certifications',
  'operating_status', 'company_size_band'];

/**
 * A page that may support a company fact.
 *
 * Search engines and job aggregators are excluded on purpose: they are where a
 * link is found, never where a fact comes from. A LinkedIn URL only counts when
 * it is a /company/ page — a personal profile is not the company.
 */
/**
 * A single job advert, on any host.
 *
 * A posting is the employer's own words re-hosted by a board, so it can restate
 * a company's name and description without corroborating that any of it is true.
 * Matching the URL shape rather than keeping a list of boards is deliberate:
 * the list can never keep up — an unknown board (edomatch.com) was grounding a
 * legal_name for a company with no other web presence at all.
 *
 * A company's own bare /careers page is not a posting and stays admissible.
 */
export function isJobPosting(url: URL): boolean {
  return /^\/(jobs?|listings?|vacanc(?:y|ies)|stellenangebote|offre-emploi)\/.+/i.test(url.pathname);
}

export function isEvidencePage(raw: string): boolean {
  try {
    const url = publicUrl(raw);
    const host = url.hostname;
    if (/(^|\.)linkedin\.com$/.test(host) && !url.pathname.startsWith('/company/')) return false;
    if (isJobPosting(url)) return false;
    return !/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yandex\.[a-z.]+|brightermonday\.[a-z.]+|jobberman\.com|myjobmag\.[a-z.]+|fuzu\.com|indeed\.[a-z.]+|glassdoor\.[a-z.]+|edomatch\.com)$/.test(host);
  } catch { return false; }
}

/**
 * The grounding gate. A proposed fact survives only if the quote appears
 * character-for-character in a page that was actually captured, that page is a
 * company page rather than a search result, it was not an access barrier, and a
 * screenshot exists. Model assertions alone never become evidence.
 */
export function groundedFacts(proposed: CompanyFact[], observations: Observation[]): CompanyFact[] {
  return proposed.filter(fact => {
    if (!fact || !FIELDS.includes(fact.field) || typeof fact.value !== 'string' || typeof fact.quote !== 'string') return false;
    if (fact.quote.length < 8 || fact.value.length > 1000 || !fact.value.trim()) return false;
    const page = observations.find(row => row.id === fact.observationId);
    if (!page || !isEvidencePage(page.url) || accessIssue(page.text) || !page.screenshot) return false;
    if (!page.text.includes(fact.quote)) return false;
    // A URL-valued field must belong to the page that vouches for it, so a
    // directory listing cannot nominate an arbitrary domain as the official site.
    if (['official_website', 'linkedin_url', 'contact_page'].includes(fact.field)) {
      try { return publicUrl(fact.value).origin === publicUrl(page.url).origin; } catch { return false; }
    }
    return normalizedName(fact.quote).includes(normalizedName(fact.value)) && normalizedName(fact.value).length > 1;
  });
}

import type { PoolClient } from 'pg';
import { businessContacts } from '../contacts';
import { withTransaction } from '../db/pool';
import { placeAddress, classifyContact, classifyPhone } from '../locality';
import type { Employer } from '../employers';
import type { ResearchOutcome } from '../agent/loop';
import type { CompanyFact } from '../company-profile';

export type AddressParts = { address: string | null; state_region: string | null; postal_code: string | null };

/**
 * Pull postal components out of an address string, and only out of one.
 *
 * A city on its own yields nothing here. Inferring a state or a postal code from
 * a city name would be fabrication (rule 1): the value would look evidenced
 * while no observed page ever stated it.
 */
export function parseAddress(address: string | null): AddressParts {
  if (!address) return { address: null, state_region: null, postal_code: null };
  const text = address.replace(/\s+/g, ' ').trim();
  // Kenya/Nigeria/Ghana style "P.O. Box 1234-00100", UK/ZA style "1234", US style "AZ 85281".
  const postal =
    /\bP\.?O\.?\s*BOX\s+[\dA-Z-]+\s*[-–]\s*(\d{4,6})\b/i.exec(text)?.[1]
    ?? /\b(\d{4,6})\b(?=[^\d]*$)/.exec(text)?.[1]
    ?? null;
  const state = /,\s*([A-Z][A-Za-z .'-]{2,30}?)\s*(?:,|\s+\d{4,6})?\s*$/.exec(text)?.[1]?.trim() ?? null;
  return {
    address: text,
    // A trailing token that is just the country is not a state.
    state_region: state && state.length > 1 ? state : null,
    postal_code: postal,
  };
}

const first = (facts: CompanyFact[], field: CompanyFact['field']): CompanyFact | undefined =>
  facts.find(fact => fact.field === field);

/**
 * Score what a salesperson actually cares about: can I reach them, and do I know
 * who they are. It is a reachability score, never a legitimacy score.
 */
export function scoreLead(facts: CompanyFact[], postings: number): number {
  let score = 0;
  if (first(facts, 'official_website')) score += 20;
  if (first(facts, 'email')) score += 25;
  if (first(facts, 'phone')) score += 20;
  if (first(facts, 'legal_name')) score += 10;
  if (first(facts, 'industry')) score += 5;
  if (first(facts, 'address') || first(facts, 'location')) score += 10;
  if (first(facts, 'linkedin_url')) score += 5;
  score += Math.min(5, Math.floor(postings / 5));
  return Math.min(100, score);
}

export async function saveLead(employer: Employer, outcome: ResearchOutcome): Promise<void> {
  const profile = outcome.profile;
  // Reuse the contact extractor: it refuses a directory's own support address
  // and unlabelled phone numbers, so every contact keeps a usable quote.
  const observations = outcome.pages.map(page => page.observation);
  const facts = [...profile.facts, ...businessContacts(profile, observations)];

  const risky = profile.riskSignals.length > 0;
  // A company with no captured evidence at all cannot be contacted, so it is not
  // a workable lead. It is held for review rather than disqualified: absence of
  // a web presence is not a finding against the company.
  const contactless = !risky && profile.facts.length === 0;
  const addressFact = first(facts, 'address');
  // Separate a local address from a foreign headquarters BEFORE parsing postal
  // components out of it. Parsing first would happily pull a US ZIP into
  // postal_code on a row whose country column says Kenya.
  const placed = placeAddress(addressFact?.value ?? null, employer.country);
  const parts = parseAddress(placed.local);
  const score = risky ? 0 : scoreLead(facts, employer.jobs);
  const qualification = risky
    ? null
    : contactless
    ? 'No independent web presence was found. That is unknown, not a finding against the company — review by hand before contacting.'
    : [
        first(facts, 'official_website') ? 'official website captured' : null,
        first(facts, 'email') ? 'business email published' : null,
        first(facts, 'phone') ? 'business phone published' : null,
        `${employer.jobs} posting(s) in the job database`,
      ].filter(Boolean).join('; ');

  await withTransaction(async (client: PoolClient) => {
    const result = await client.query<{ id: number }>(
      `INSERT INTO research.lead
         (company_id, company_name, country, stage, status, score, qualification, disqualified_reason,
          industry, website, linkedin_url, address, headquarters_address, address_locality,
          location, state_region, postal_code, address_observation_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (company_id) DO UPDATE SET
         stage = CASE WHEN research.lead.stage = 'new' THEN EXCLUDED.stage ELSE research.lead.stage END,
         status = EXCLUDED.status, score = EXCLUDED.score,
         qualification = EXCLUDED.qualification, disqualified_reason = EXCLUDED.disqualified_reason,
         industry = EXCLUDED.industry, website = EXCLUDED.website, linkedin_url = EXCLUDED.linkedin_url,
         address = EXCLUDED.address,
         headquarters_address = EXCLUDED.headquarters_address,
         address_locality = EXCLUDED.address_locality,
         location = EXCLUDED.location,
         state_region = EXCLUDED.state_region, postal_code = EXCLUDED.postal_code,
         address_observation_id = EXCLUDED.address_observation_id,
         updated_at = now()
       RETURNING id`,
      [employer.id, employer.company, employer.country,
       risky ? 'lost' : 'new',
       risky ? 'disqualified' : contactless ? 'on_hold' : 'open',
       score, qualification,
       // "A risk signal was observed and needs review" — never "this is a scam".
       risky ? 'risk_signal_observed: quoted concern requires human review' : null,
       first(facts, 'industry')?.value ?? null,
       first(facts, 'official_website')?.value ?? null,
       first(facts, 'linkedin_url')?.value ?? null,
       parts.address, placed.headquarters,
       addressFact ? placed.verdict.locality : null,
       first(facts, 'location')?.value ?? null,
       parts.state_region, parts.postal_code,
       addressFact?.observationId ?? null]);
    const leadId = result.rows[0].id;

    await client.query('DELETE FROM research.lead_contact WHERE lead_id = $1', [leadId]);
    for (const fact of facts) {
      if (!['email', 'phone', 'address', 'location', 'contact_page', 'linkedin_url'].includes(fact.field)) continue;
      // Every contact carries where it was evidenced to reach. A foreign head
      // office line is kept — it is real, and discarding it would lose
      // evidence — but it is labelled, so nothing downstream can read it as a
      // local contact.
      const locality = classifyContact(fact.field, fact.value, employer.country).locality;
      await client.query(
        `INSERT INTO research.lead_contact (lead_id, kind, value, observation_id, quote, locality)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (lead_id, kind, value) DO NOTHING`,
        [leadId, fact.field, fact.value, fact.observationId, fact.quote, locality]);
    }
    await client.query(
      `INSERT INTO research.lead_activity (lead_id, actor, type, note) VALUES ($1,$2,$3,$4)`,
      [leadId, 'researcher', 'research_completed', outcome.message]);
  });
}

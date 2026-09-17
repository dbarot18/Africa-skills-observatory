import { AFRICAN_COUNTRIES } from './countries';

/**
 * Decide whether an address is in the country being researched, or somewhere
 * else entirely.
 *
 * THE FAILURE THIS EXISTS TO STOP
 * ===============================
 * A multinational's website publishes its global headquarters. The model reads
 * "5CA, Weena 690, Rotterdam, Netherlands" off the About page of a company
 * hiring in Algeria, quotes it correctly, and the grounding gate passes it —
 * every rule was followed. The row then reads `country = Algeria` with a Dutch
 * address, and nothing in the system notices the contradiction.
 *
 * That is worse than having no address at all. An empty field is visibly
 * missing; a foreign headquarters in an African address column is a confident,
 * plausible, WRONG answer that reads as real data. Anyone filtering for
 * companies with a physical presence in Algeria gets a company whose Algerian
 * presence this dataset never established.
 *
 * So the address is classified deterministically, AFTER the model answers, in
 * the same spirit as the grounding gate: the model proposes, code disposes.
 */

/**
 * Countries that appear in the headquarters addresses of companies hiring in
 * Africa. Not exhaustive, and it does not need to be — an unrecognised country
 * name falls through to 'unspecified', which keeps the address but never claims
 * it is local. The list only has to catch the common cases confidently.
 */
const NON_AFRICAN = [
  'United States of America', 'United States', 'U.S.A.', 'USA', 'U.S.',
  'United Kingdom', 'England', 'Scotland', 'Wales', 'Northern Ireland', 'U.K.', 'UK',
  'Netherlands', 'Holland', 'Germany', 'Deutschland', 'France', 'Spain', 'Portugal',
  'Italy', 'Ireland', 'Belgium', 'Switzerland', 'Sweden', 'Norway', 'Denmark',
  'Finland', 'Poland', 'Austria', 'Luxembourg', 'Czech Republic', 'Romania',
  'Canada', 'Mexico', 'Brazil', 'Argentina', 'Chile',
  'India', 'China', 'Japan', 'South Korea', 'Singapore', 'Malaysia', 'Indonesia',
  'Philippines', 'Vietnam', 'Thailand', 'Pakistan', 'Bangladesh', 'Sri Lanka',
  'United Arab Emirates', 'U.A.E.', 'UAE', 'Saudi Arabia', 'Qatar', 'Kuwait',
  'Bahrain', 'Oman', 'Israel', 'Turkey', 'Jordan', 'Lebanon',
  'Australia', 'New Zealand', 'Russia', 'Ukraine', 'Greece', 'Hungary',
];

export type Locality =
  /** Names the country being researched. */
  | 'local'
  /** Names a different country — a headquarters, not a local office. */
  | 'foreign'
  /** Names no country at all. Most genuinely local addresses look like this. */
  | 'unspecified';

export type AddressVerdict = {
  locality: Locality;
  /** The country the address names, when it names one. */
  namedCountry: string | null;
  /** Why, in one sentence, for the UI and for `limitations`. */
  reason: string;
};

/** Whole-word, case-insensitive, punctuation-tolerant match for a country name. */
function names(text: string, country: string): boolean {
  const escaped = country.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Bounded by a non-letter on each side so "Chad" does not match "Chadwick"
  // and "Mali" does not match "Malindi".
  return new RegExp(`(^|[^\\p{L}])${escaped}([^\\p{L}]|$)`, 'iu').test(text);
}

/**
 * A US-style "CA 94103" or "TX 78701" tail.
 *
 * Worth special-casing because American addresses very often omit the country —
 * the state and ZIP carry it — and no African postal format collides with this
 * shape. Without it, a Californian headquarters reads as 'unspecified' and is
 * stored as though it were local.
 */
const US_STATE_ZIP =
  /(^|[^\p{L}])(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|P[AR]|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\s+\d{5}(-\d{4})?([^\p{L}]|$)/u;

export function classifyAddress(address: string | null, employerCountry: string): AddressVerdict {
  if (!address || !address.trim()) {
    return { locality: 'unspecified', namedCountry: null, reason: 'No address was found.' };
  }
  const text = address.replace(/\s+/g, ' ').trim();

  if (names(text, employerCountry)) {
    return {
      locality: 'local', namedCountry: employerCountry,
      reason: `The address names ${employerCountry}.`,
    };
  }

  // Check the employer's own country FIRST, above, so an address naming both —
  // "Nairobi, Kenya (a subsidiary of Acme Inc, USA)" — is treated as local.
  for (const country of [...NON_AFRICAN, ...AFRICAN_COUNTRIES]) {
    if (country === employerCountry) continue;
    if (names(text, country)) {
      return {
        locality: 'foreign', namedCountry: country,
        reason: `The address is in ${country}, not ${employerCountry}. It is a headquarters or another office, `
          + `not evidence of a presence in ${employerCountry}.`,
      };
    }
  }

  if (US_STATE_ZIP.test(text)) {
    return {
      locality: 'foreign', namedCountry: 'United States',
      reason: `The address carries a US state and ZIP code, so it is not in ${employerCountry}.`,
    };
  }

  return {
    locality: 'unspecified', namedCountry: null,
    reason: `The address names no country. It is kept as written and NOT asserted to be in ${employerCountry}.`,
  };
}

/**
 * Where a classified address belongs in the record.
 *
 * `address` means "an address in this company's country". A foreign one goes to
 * `headquarters_address` instead, where it is still useful and still true —
 * rather than being discarded, which would lose real evidence, or stored as
 * `address`, which would assert something never established.
 */
export function placeAddress(address: string | null, employerCountry: string): {
  local: string | null;
  headquarters: string | null;
  verdict: AddressVerdict;
} {
  const verdict = classifyAddress(address, employerCountry);
  if (!address) return { local: null, headquarters: null, verdict };
  return verdict.locality === 'foreign'
    ? { local: null, headquarters: address, verdict }
    : { local: address, headquarters: null, verdict };
}

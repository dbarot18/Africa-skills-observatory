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

/* ── phone numbers ───────────────────────────────────────────────────────── */

/**
 * ITU country calling codes.
 *
 * The same failure as the address, in a field that looks even more innocent: a
 * multinational's contact page lists a US support line, the model quotes it
 * correctly, and the row claims a Kenyan company is reachable on +1 512. Anyone
 * who rings it reaches a call centre in Texas.
 *
 * Every African code below is an ITU assignment, not a guess. An unlisted
 * country simply yields 'unspecified', which keeps the number without claiming
 * it is local — the safe direction.
 */
const AFRICAN_DIALLING: Record<string, string> = {
  Algeria: '213', Angola: '244', Benin: '229', Botswana: '267', 'Burkina Faso': '226',
  Burundi: '257', 'Cabo Verde': '238', Cameroon: '237', 'Central African Republic': '236',
  Chad: '235', Comoros: '269', 'Democratic Republic of the Congo': '243',
  'Republic of the Congo': '242', 'Ivory Coast': '225', Djibouti: '253', Egypt: '20',
  'Equatorial Guinea': '240', Eritrea: '291', Eswatini: '268', Ethiopia: '251',
  Gabon: '241', Gambia: '220', Ghana: '233', Guinea: '224', 'Guinea-Bissau': '245',
  Kenya: '254', Lesotho: '266', Liberia: '231', Libya: '218', Madagascar: '261',
  Malawi: '265', Mali: '223', Mauritania: '222', Mauritius: '230', Morocco: '212',
  Mozambique: '258', Namibia: '264', Niger: '227', Nigeria: '234', Rwanda: '250',
  'Sao Tome and Principe': '239', Senegal: '221', Seychelles: '248', 'Sierra Leone': '232',
  Somalia: '252', 'South Africa': '27', 'South Sudan': '211', Sudan: '249',
  Tanzania: '255', Togo: '228', Tunisia: '216', Uganda: '256', Zambia: '260',
  Zimbabwe: '263',
};

/** Where a foreign support line actually rings. Not exhaustive by design. */
const FOREIGN_DIALLING: Record<string, string> = {
  'United States or Canada': '1', 'United Kingdom': '44', Netherlands: '31',
  Germany: '49', France: '33', Spain: '34', Italy: '39', Portugal: '351',
  Ireland: '353', Belgium: '32', Switzerland: '41', Sweden: '46', Norway: '47',
  Denmark: '45', Finland: '358', Poland: '48', Austria: '43', Luxembourg: '352',
  'Czech Republic': '420', Romania: '40', Greece: '30', Hungary: '36', Ukraine: '380',
  India: '91', China: '86', Japan: '81', 'South Korea': '82', Singapore: '65',
  Malaysia: '60', Indonesia: '62', Philippines: '63', Vietnam: '84', Thailand: '66',
  Pakistan: '92', Bangladesh: '880', 'Sri Lanka': '94',
  'United Arab Emirates': '971', 'Saudi Arabia': '966', Qatar: '974', Kuwait: '965',
  Bahrain: '973', Oman: '968', Israel: '972', Turkey: '90',
  Australia: '61', 'New Zealand': '64', Russia: '7',
  Brazil: '55', Mexico: '52', Argentina: '54', Chile: '56',
};

/**
 * Longest code first.
 *
 * Without this, "+2547…" matches nothing sensible and "+212…" (Morocco) could
 * be read as a shorter code. Sorting by length means the most specific
 * assignment always wins.
 */
const ALL_DIALLING: [string, string][] =
  [...Object.entries(AFRICAN_DIALLING), ...Object.entries(FOREIGN_DIALLING)]
    .sort((a, b) => b[1].length - a[1].length);

export function classifyPhone(phone: string | null, employerCountry: string): AddressVerdict {
  if (!phone || !phone.trim()) {
    return { locality: 'unspecified', namedCountry: null, reason: 'No phone number was found.' };
  }

  // Only a number written in international form can be placed at all. A local
  // format — "0712 345 678", "(021) 555 0100" — carries no country, and
  // guessing one from the digits would be fabrication.
  const normalised = phone.replace(/[^\d+]/g, '');
  const international = /^(\+|00)/.test(normalised);
  if (!international) {
    return {
      locality: 'unspecified', namedCountry: null,
      reason: 'The number is in local format and names no country code, so where it rings is unestablished.',
    };
  }
  const digits = normalised.replace(/^(\+|00)/, '');
  const own = AFRICAN_DIALLING[employerCountry];

  // The employer's own code is checked first, exactly as with addresses.
  if (own && digits.startsWith(own)) {
    return { locality: 'local', namedCountry: employerCountry, reason: `+${own} is ${employerCountry}.` };
  }
  for (const [country, code] of ALL_DIALLING) {
    if (country === employerCountry) continue;
    if (digits.startsWith(code)) {
      return {
        locality: 'foreign', namedCountry: country,
        reason: `+${code} rings in ${country}, not ${employerCountry}. It is a head-office or support line, `
          + `not a local contact.`,
      };
    }
  }
  return {
    locality: 'unspecified', namedCountry: null,
    reason: 'The country code was not recognised, so where it rings is unestablished.',
  };
}

/**
 * Where a contact value belongs, for any kind.
 *
 * Email is deliberately NOT classified: a domain says nothing about geography.
 * `info@acme.com` may be answered in Nairobi or in Texas, and there is no
 * evidence either way — inventing a verdict would be exactly the fabrication
 * these checks exist to prevent.
 */
export function classifyContact(kind: string, value: string, employerCountry: string): AddressVerdict {
  if (kind === 'phone') return classifyPhone(value, employerCountry);
  // `location` is a place name and is judged the same way as an address: it
  // counts as foreign only when it actually names another country.
  if (kind === 'address' || kind === 'location') return classifyAddress(value, employerCountry);
  return {
    locality: 'unspecified', namedCountry: null,
    reason: `A ${kind} carries no reliable geography.`,
  };
}

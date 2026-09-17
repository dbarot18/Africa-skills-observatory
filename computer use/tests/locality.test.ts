import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAddress, placeAddress, classifyPhone, classifyContact } from '../src/locality';
import { AFRICAN_COUNTRIES } from '../src/countries';

/**
 * The calling codes this suite checks against, written out INDEPENDENTLY of the
 * implementation. Asserting the module against its own table would prove only
 * that it equals itself; a wrong code is the failure that matters, because it
 * silently relocates every number from that country.
 */
const DIAL: Record<string, string> = {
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

/**
 * The bug: a multinational hiring in Algeria publishes its Rotterdam
 * headquarters on its About page. The model quotes it correctly, the grounding
 * gate passes it, and the row reads `country = Algeria` with a Dutch address.
 *
 * Every existing rule was satisfied, which is exactly why this needed its own
 * deterministic check rather than a line in the prompt.
 */

test('a foreign headquarters is never stored as the local address', () => {
  const placed = placeAddress('5CA, Weena 690, 3012 CN Rotterdam, Netherlands', 'Algeria');
  assert.equal(placed.local, null, 'a Dutch address must not sit in an Algerian row');
  assert.equal(placed.headquarters, '5CA, Weena 690, 3012 CN Rotterdam, Netherlands');
  assert.equal(placed.verdict.locality, 'foreign');
  assert.equal(placed.verdict.namedCountry, 'Netherlands');
});

test('an address in the company own country is kept', () => {
  const placed = placeAddress('12 Adeola Odeku Street, Victoria Island, Lagos, Nigeria', 'Nigeria');
  assert.equal(placed.headquarters, null);
  assert.ok(placed.local?.includes('Lagos'));
  assert.equal(placed.verdict.locality, 'local');
});

test('an address naming no country is kept but never asserted to be local', () => {
  // The common shape of a genuinely local address. Discarding it would lose
  // real evidence; calling it 'local' would claim something unverified.
  const placed = placeAddress('12 Adeola Odeku Street, Victoria Island, Lagos', 'Nigeria');
  assert.ok(placed.local?.includes('Lagos'));
  assert.equal(placed.headquarters, null);
  assert.equal(placed.verdict.locality, 'unspecified');
});

test('a US address is caught even when it never names the country', () => {
  // American addresses usually omit "USA" because the state and ZIP carry it.
  // Without this the row would read 'unspecified' and be stored as local.
  const placed = placeAddress('500 Congress Ave, Austin, TX 78701', 'Kenya');
  assert.equal(placed.local, null);
  assert.equal(placed.verdict.locality, 'foreign');
  assert.equal(placed.verdict.namedCountry, 'United States');
});

test('an address naming both countries is local, not foreign', () => {
  // "Nairobi, Kenya — a subsidiary of Acme Inc, USA" is evidence of a Kenyan
  // presence. Matching the foreign name first would throw away the local one.
  const verdict = classifyAddress('Westlands Road, Nairobi, Kenya (a subsidiary of Acme Inc, USA)', 'Kenya');
  assert.equal(verdict.locality, 'local');
});

test('one African country is not mistaken for another', () => {
  // A Ghanaian address on a company hiring in Nigeria is still the wrong
  // country, and being African does not make it local.
  const placed = placeAddress('15 Independence Avenue, Accra, Ghana', 'Nigeria');
  assert.equal(placed.local, null);
  assert.equal(placed.verdict.namedCountry, 'Ghana');
});

test('country names are matched as whole words', () => {
  // "Chad" inside "Chadwick" and "Mali" inside "Malindi" would otherwise
  // relocate a company to the wrong country on a substring.
  assert.equal(classifyAddress('42 Chadwick Lane, Nairobi', 'Kenya').locality, 'unspecified');
  assert.equal(classifyAddress('Malindi Road, Mombasa', 'Kenya').locality, 'unspecified');
});

test('no address at all is unspecified, not foreign', () => {
  const placed = placeAddress(null, 'Kenya');
  assert.equal(placed.local, null);
  assert.equal(placed.headquarters, null);
  assert.equal(placed.verdict.locality, 'unspecified');
});

test('the reason always names the country being researched', () => {
  // The string is shown in the UI and written into limitations, so it has to
  // explain itself without the reader knowing the code.
  const verdict = classifyAddress('1 Infinite Loop, Cupertino, CA 95014', 'Ethiopia');
  assert.match(verdict.reason, /Ethiopia/);
});

/* ── phone numbers ───────────────────────────────────────────────────────── */

test('a foreign support line is not passed off as a local number', () => {
  const v = classifyPhone('+1 512 555 0199', 'Kenya');
  assert.equal(v.locality, 'foreign');
  assert.equal(v.namedCountry, 'United States or Canada');
});

test('a number in the company own country is local', () => {
  assert.equal(classifyPhone('+254 20 271 1000', 'Kenya').locality, 'local');
  assert.equal(classifyPhone('+234 1 448 9200', 'Nigeria').locality, 'local');
  assert.equal(classifyPhone('+27 11 245 6000', 'South Africa').locality, 'local');
});

test('formatting never changes the verdict', () => {
  // The same Kenyan number as a person might write it five different ways.
  for (const written of ['+254202711000', '+254 20 271 1000', '+254-20-271-1000',
                         '00254 20 271 1000', '(+254) 20 271 1000']) {
    assert.equal(classifyPhone(written, 'Kenya').locality, 'local', written);
  }
});

test('a local-format number is unspecified, never guessed at', () => {
  // "0712 345 678" is the ordinary shape of a Kenyan mobile and carries no
  // country code. Inferring Kenya from the digits would be fabrication; calling
  // it foreign would throw away a real contact.
  assert.equal(classifyPhone('0712 345 678', 'Kenya').locality, 'unspecified');
  assert.equal(classifyPhone('(021) 555 0100', 'South Africa').locality, 'unspecified');
});

test('the longest matching country code wins', () => {
  // +254 must not be read as some shorter code, and +27 (South Africa) must not
  // swallow +271 or be confused with +2 (which is not a code at all).
  assert.equal(classifyPhone('+254712345678', 'Kenya').namedCountry, 'Kenya');
  assert.equal(classifyPhone('+27824567890', 'Kenya').namedCountry, 'South Africa');
  assert.equal(classifyPhone('+2348012345678', 'Kenya').namedCountry, 'Nigeria');
  assert.equal(classifyPhone('+212600112233', 'Kenya').namedCountry, 'Morocco');
});

test('one African country is not mistaken for another', () => {
  const v = classifyPhone('+233 30 273 0000', 'Nigeria');
  assert.equal(v.locality, 'foreign');
  assert.equal(v.namedCountry, 'Ghana');
});

test('email is never given a geography', () => {
  // A domain says nothing about where it is answered. info@acme.com may be
  // handled in Nairobi or in Texas, and there is no evidence either way.
  assert.equal(classifyContact('email', 'info@acme.com', 'Kenya').locality, 'unspecified');
  assert.equal(classifyContact('email', 'support@acme.co.uk', 'Kenya').locality, 'unspecified');
});

test('every African country has a calling code, and they are distinct', () => {
  // A missing code silently downgrades that country's numbers to unspecified;
  // a duplicated one would attribute a number to the wrong country.
  const seen = new Map<string, string>();
  for (const country of AFRICAN_COUNTRIES) {
    const v = classifyPhone('+00000000', country);
    assert.ok(v, country);
  }
  for (const country of AFRICAN_COUNTRIES) {
    // Round-trip: a number built from a country's own code must read as local.
    const probe = classifyPhone(`+${DIAL[country]}700000000`, country);
    assert.equal(probe.locality, 'local', `${country} (+${DIAL[country]}) did not classify as local`);
    const clash = seen.get(DIAL[country]);
    assert.equal(clash, undefined, `${country} shares +${DIAL[country]} with ${clash}`);
    seen.set(DIAL[country], country);
  }
});

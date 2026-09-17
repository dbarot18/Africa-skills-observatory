import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAddress, placeAddress } from '../src/address-locality';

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

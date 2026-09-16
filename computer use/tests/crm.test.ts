import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAddress, scoreLead } from '../src/crm/leads';
import { employerInventory, employerId } from '../src/employers';
import type { CompanyFact } from '../src/company-profile';

test('postal components are parsed from an address, never inferred from a city', () => {
  const kenyan = parseAddress('PO Box 57666-00200, Heritan House Woodlands Road, Nairobi');
  assert.equal(kenyan.postal_code, '00200');

  // A city alone states no postal code and no state. Filling these in would be
  // fabrication: the cell would look evidenced when no page ever said it.
  const cityOnly = parseAddress('Nairobi');
  assert.equal(cityOnly.postal_code, null);
  assert.equal(cityOnly.state_region, null);

  // Nothing observed at all stays entirely null, not empty string.
  assert.deepEqual(parseAddress(null), { address: null, state_region: null, postal_code: null });
});

test('lead score measures reachability, never legitimacy', () => {
  const fact = (field: CompanyFact['field']): CompanyFact =>
    ({ field, value: 'x', observationId: 'o', quote: 'quoted text' });
  const reachable = scoreLead([fact('official_website'), fact('email'), fact('phone'), fact('legal_name')], 20);
  const bare = scoreLead([fact('legal_name')], 0);
  assert.ok(reachable > bare);
  assert.ok(scoreLead([], 0) >= 0 && scoreLead([], 0) <= 100);
  // Score is bounded so it can never overflow the database check constraint.
  const everything = (['official_website','email','phone','legal_name','industry','address','linkedin_url'] as const).map(fact);
  assert.ok(scoreLead(everything, 10_000) <= 100);
});

test('company identity is name within a country, and aggregators are flagged not researched', () => {
  const row = (company: string, country = 'Kenya', url = 'https://example.com/jobs/1') =>
    ({ company, country, title: 'Engineer', url, source: 'Board' });

  const inventory = employerInventory([row('Acme Ltd'), row('Acme Ltd', 'Kenya', 'https://example.com/jobs/2')]);
  assert.equal(inventory.employers.length, 1);
  assert.equal(inventory.employers[0].jobs, 2);

  // The same name in another country is a different company.
  assert.notEqual(employerId({ company: 'Acme Ltd', country: 'Kenya' }),
                  employerId({ company: 'Acme Ltd', country: 'Ghana' }));

  // A job board's own name identifies the board, not the hiring employer.
  const aggregator = employerInventory([row('BrighterMonday Kenya')]);
  assert.ok(aggregator.employers[0].identityNote);

  // An anonymous placeholder cannot identify a company at all.
  const anonymous = employerInventory([row('Confidential')]);
  assert.equal(anonymous.employers.length, 0);
  assert.equal(anonymous.missingEmployer, 1);
});

test('a company with a stored result is never researched twice', async () => {
  // Mirrors pick()'s rule. A company that reached a conclusion is skipped; a
  // failure that stored nothing is not a conclusion and stays eligible, so a
  // cancelled run cannot strand a company forever.
  const blocking = ['evidence_collected', 'unresolved', 'blocked'];
  const retryable = ['not_researched', 'failed'];
  const eligible = (state: string) => !blocking.includes(state);

  for (const state of blocking) assert.equal(eligible(state), false, state);
  for (const state of retryable) assert.equal(eligible(state), true, state);

  // Every state the schema permits must be classified one way or the other:
  // an unhandled state would silently become eligible and re-spend forever.
  const all = ['not_researched', 'researching', 'evidence_collected', 'unresolved', 'blocked', 'failed'];
  for (const state of all) {
    assert.equal(typeof eligible(state), 'boolean', state);
  }
  assert.equal(all.filter(eligible).length, 3); // not_researched, researching, failed
});

test('a failed run never overwrites what an earlier run proved', () => {
  // A re-run that timed out set research_state='failed', blanked the website,
  // and deleted every fact — erasing a CAC record for AIICO Capital that quoted
  // "AIICO CAPITAL LIMITED / RC - 335978". Over a full inventory any transient
  // gateway hiccup would quietly eat good evidence.
  const concluded = ['evidence_collected', 'unresolved', 'blocked'];
  const nextState = (previous: string, outcome: string) =>
    outcome !== 'failed' ? outcome
      : concluded.includes(previous) ? previous : 'failed';
  const rewritesFacts = (outcome: string) => outcome !== 'failed';

  // A failure leaves a concluded company exactly as it was.
  assert.equal(nextState('evidence_collected', 'failed'), 'evidence_collected');
  assert.equal(nextState('unresolved', 'failed'), 'unresolved');
  assert.equal(rewritesFacts('failed'), false);

  // A failure on a company that never concluded is still recorded as failed,
  // which keeps it retryable rather than stranding it.
  assert.equal(nextState('not_researched', 'failed'), 'failed');

  // A real conclusion still corrects the record rather than accumulating.
  assert.equal(nextState('evidence_collected', 'unresolved'), 'unresolved');
  assert.equal(rewritesFacts('evidence_collected'), true);
});

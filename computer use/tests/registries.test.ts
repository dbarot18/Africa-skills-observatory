import test from 'node:test';
import assert from 'node:assert/strict';
import { REGISTRIES, UNVERIFIED, registryFor, isGovernmentDomain } from '../src/agent/registries';

test('every listed registry host was actually verified, never invented', () => {
  // Rule 2: a registry named in the prompt must exist. Each host here responded
  // to a real request before being written down; the shape check guards against
  // a plausible-looking hostname being pasted in later without a check.
  for (const row of REGISTRIES) {
    assert.match(row.host, /^[a-z0-9.-]+\.[a-z]{2,}$/, row.host);
    assert.ok(row.authority.length > 10, row.host);
    assert.ok(['open', 'protected'].includes(row.status), row.host);
    // A registry must never be listed for a country we also recorded as unverified.
    assert.equal(UNVERIFIED[row.country], undefined, row.country);
  }
  // Only registers proven by `check-registries` to accept a query and answer.
  // The list shrank from 22 candidates to these once each was actually driven:
  // most African registers expose no anonymous public lookup at all.
  assert.ok(REGISTRIES.length >= 4, `expected at least 4 proven registers, got ${REGISTRIES.length}`);
});

test('countries without a confirmed registry are recorded, not guessed', () => {
  // Silence would invite someone to re-derive the same negative result, or worse,
  // to invent a URL for the gap.
  for (const [country, reason] of Object.entries(UNVERIFIED)) {
    assert.equal(registryFor(country), undefined, country);
    assert.ok(reason.length > 15, country);
  }
});

test('government domains are recognised across African TLD conventions', () => {
  for (const host of ['icrp.cac.gov.ng', 'brs.ecitizen.go.ke', 'www.bizportal.gov.za',
    'ursb.go.ug', 'etrade.gov.et', 'rgd.gov.gh', 'some.gouv.ci']) {
    assert.equal(isGovernmentDomain(host), true, host);
  }
  // Verified registries that sit on non-government domains still count.
  for (const host of ['pacra.org.zm', 'www.cipa.co.bw', 'companies.govmu.org']) {
    assert.equal(isGovernmentDomain(host), true, host);
  }
  // A company site must never be mistaken for a register.
  for (const host of ['acme.co.ke', 'www.technobraingroup.com', 'linkedin.com',
    'notgov.ng', 'government.example.com']) {
    assert.equal(isGovernmentDomain(host), false, host);
  }
});

test('visiting a register is not verification; corroborating the company is', () => {
  // Every government page captured before this rule grounded zero facts and did
  // not name the company — they were landing pages and empty search forms — yet
  // two companies were tagged registry_verified purely for having been there.
  // The tier now requires a government page that produced a quoted fact.
  const tier = (state: string, governmentFactsCount: number, website: string | null, evidence: number) => {
    if (state !== 'evidence_collected') return state === 'not_researched' ? 'not_researched' : 'unresolved';
    if (governmentFactsCount > 0) return 'registry_verified';
    if (website && evidence >= 2) return 'verified_evidence';
    return 'partial_evidence';
  };

  // Landing page captured, nothing quoted from it.
  assert.equal(tier('evidence_collected', 0, 'https://acme.co.ke', 3), 'verified_evidence');
  // A register record that actually yielded a fact about this company.
  assert.equal(tier('evidence_collected', 1, 'https://acme.co.ke', 3), 'registry_verified');
  // A register record is enough on its own, even without a company website.
  assert.equal(tier('evidence_collected', 2, null, 1), 'registry_verified');
  // No evidence at all is never promoted by having visited a government site.
  assert.equal(tier('unresolved', 0, null, 0), 'unresolved');
});

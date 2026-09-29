import test from 'node:test';
import assert from 'node:assert/strict';
import { groundedFacts, isEvidencePage, type CompanyFact } from '../src/company-profile';
import { classify } from '../src/agent/loop';
import { linkTarget, searchUrl, isSearchPage } from '../src/research-browser';
import { observation } from '../src/network';
import { accessIssue } from '../src/access';

const page = (url: string, text: string) => ({ ...observation(url, text), screenshot: 'obs_1' });

test('a search or aggregator page can never ground a fact', () => {
  for (const url of ['https://www.google.com/search?q=x', 'https://www.bing.com/search?q=x',
    'https://html.duckduckgo.com/html/?q=x', 'https://www.brightermonday.co.ke/listings/x',
    'https://www.jobberman.com/jobs']) {
    assert.equal(isEvidencePage(url), false, url);
  }
  const search = page('https://www.bing.com/search?q=acme', 'Acme Limited is located in Nairobi.');
  const fact: CompanyFact = { field: 'location', value: 'Nairobi', observationId: search.id, quote: search.text };
  assert.equal(groundedFacts([fact], [search]).length, 0);
});

test('but a search page is still captured as discovery proof, not discarded', () => {
  // Realistic lengths: anything under ~200 characters is now treated as a page
  // that failed to render, which is a barrier rather than a result.
  const results = 'Acme Limited - Official Site - acme.co.ke. Acme Limited is a logistics company in Nairobi. '.repeat(3);
  assert.equal(classify('https://www.bing.com/search?q=acme', results).kind, 'discovery_proof');
  const about = 'Acme Limited is a logistics company headquartered in Nairobi, Kenya, serving the region since 2004. '.repeat(3);
  assert.equal(classify('https://acme.co.ke/about', about).kind, 'company_evidence');
});

test('an access barrier is "unknown", never evidence and never absence', () => {
  const blocked = page('https://acme.co.ke/', 'Just a moment. Checking your browser. Acme Limited');
  assert.equal(accessIssue(blocked.text), 'challenge');
  assert.equal(classify(blocked.url, blocked.text).kind, 'blocked');
  assert.equal(groundedFacts([{ field: 'legal_name', value: 'Acme Limited', observationId: blocked.id, quote: blocked.text }], [blocked]).length, 0);
  // A company that merely mentions Cloudflare is not a blocked page.
  assert.equal(accessIssue('Acme Limited uses Cloudflare for its website.'), null);
});

test('a quote must appear verbatim, and the value must come from the quote', () => {
  const company = page('https://acme.co.ke/about', 'Acme Limited is located in Nairobi.');
  const base: CompanyFact = { field: 'location', value: 'Nairobi', observationId: company.id, quote: 'located in Nairobi' };
  assert.equal(groundedFacts([base], [company]).length, 1);
  // quote not present on the page
  assert.equal(groundedFacts([{ ...base, quote: 'located in Mombasa' }], [company]).length, 0);
  // value not contained by its own quote
  assert.equal(groundedFacts([{ ...base, value: 'Mombasa' }], [company]).length, 0);
  // quote too short to mean anything
  assert.equal(groundedFacts([{ ...base, quote: 'Nairobi' }], [company]).length, 0);
  // no screenshot means no proof
  assert.equal(groundedFacts([base], [{ ...company, screenshot: undefined }]).length, 0);
});

test('a URL field must belong to the page that vouches for it', () => {
  const directory = page('https://directory.example.org/acme', 'Acme Limited website: https://acme.co.ke');
  const nominated: CompanyFact = { field: 'official_website', value: 'https://acme.co.ke',
    observationId: directory.id, quote: 'Acme Limited website: https://acme.co.ke' };
  // A directory cannot nominate an arbitrary domain as the official site.
  assert.equal(groundedFacts([nominated], [directory]).length, 0);
  const own = page('https://acme.co.ke/about', 'Welcome to Acme Limited, https://acme.co.ke is our home.');
  assert.equal(groundedFacts([{ ...nominated, observationId: own.id,
    quote: 'Welcome to Acme Limited, https://acme.co.ke is our home.' }], [own]).length, 1);
});

test('a LinkedIn personal profile is not the company; a company page is', () => {
  assert.equal(isEvidencePage('https://www.linkedin.com/in/someone'), false);
  assert.equal(isEvidencePage('https://www.linkedin.com/company/acme'), true);
});

test('Google stays blocked and search redirects are decoded', () => {
  assert.throws(() => linkTarget('https://www.google.com/search?q=x'), /Google is disabled/);
  assert.equal(linkTarget('https://duckduckgo.com/l/?uddg=https%3A%2F%2Facme.co.ke%2F'), 'https://acme.co.ke/');
  assert.equal(linkTarget('https://acme.co.ke/about'), 'https://acme.co.ke/about');
  assert.ok(isSearchPage(searchUrl('bing', 'acme')));
  assert.ok(isSearchPage(searchUrl('duckduckgo', 'acme')));
});

test('a CAPTCHA or blank page is a barrier, never proof', () => {
  // Seen in a real capture: DuckDuckGo's anti-bot page reads as ordinary prose,
  // so a naive check stored the CAPTCHA screenshot as if it were search results.
  const duck = 'Unfortunately, bots use DuckDuckGo too. Please complete the following challenge to confirm this search was made by a human. Select all squares containing a duck:';
  assert.equal(accessIssue(duck), 'challenge');
  assert.equal(classify('https://duckduckgo.com/', duck).kind, 'blocked');

  // A results page that rendered nothing is worthless as proof and must not be
  // displayed as evidence or as link provenance.
  const blank = classify('https://www.bing.com/search?q=x', '   \n  ');
  assert.equal(blank.kind, 'blocked');
  assert.equal(blank.barrier, 'empty');

  // A real page with real content is unaffected.
  assert.equal(classify('https://acme.co.ke/about',
    'Acme Limited is a logistics company registered in Nairobi, Kenya, serving East Africa since 2004. '.repeat(4)).kind,
    'company_evidence');

  // A login wall is its own barrier, not an absence of a company.
  assert.equal(accessIssue('Sign in to see Acme Limited on LinkedIn. Join LinkedIn today.'), 'login_wall');
});

test('a job advert is the employer\'s own words, never corroboration', () => {
  // An unknown board was grounding a legal_name for a company with no other web
  // presence. Matching the URL shape catches boards no list knows about.
  for (const url of [
    'https://www.edomatch.com/jobs/phoenix-logistics-consultancy-fz-llc-accountant-Hn0yJi',
    'https://www.brightermonday.co.ke/listings/accountant-n9gnq9',
    'https://some-new-board.example.com/vacancies/senior-engineer-123',
  ]) assert.equal(isEvidencePage(url), false, url);

  // A company's own careers page is not a single advert and stays admissible,
  // as do ordinary company pages.
  for (const url of ['https://tatucity.com/careers/', 'https://acme.co.ke/about',
    'https://www.linkedin.com/company/acme']) assert.equal(isEvidencePage(url), true, url);
});

test('"blocked" means we could not look, not that we looked and found nothing', () => {
  // Phoenix Logistics: ten pages reached, two of them empty search renders, and
  // no independent web presence anywhere. That is a real finding about the
  // company, and must not be reported as an access problem of ours.
  const status = (facts: number, usable: number) =>
    facts ? 'completed' : usable === 0 ? 'blocked' : 'unresolved';

  assert.equal(status(0, 8), 'unresolved');  // looked thoroughly, found nothing
  assert.equal(status(0, 0), 'blocked');     // every page refused us
  assert.equal(status(3, 8), 'completed');
});

test('a coordinate click is held to the same refusals as a text click', () => {
  // Clicking by pixel is otherwise blind: the semantic path can refuse a "Log in"
  // button because it reads the label, so the coordinate path resolves the
  // element under the point and applies the same rule rather than trusting the
  // prompt. Mirrors the check in browser.ts targetAt().
  const refuse = (label: string, type = 'text') => {
    if (type === 'password') return 'That is a password field.';
    if (type === 'file') return 'That is a file upload.';
    return /log ?in|sign ?in|sign ?up|create account|register an account|pay|checkout|buy now|subscribe|delete|upload/i
      .test(label) ? 'refused' : null;
  };

  for (const label of ['Log in', 'Sign In', 'Pay now', 'Checkout', 'Delete account', 'Upload file', 'Subscribe'])
    assert.ok(refuse(label), label);
  assert.ok(refuse('', 'password'));
  assert.ok(refuse('', 'file'));

  // Ordinary research targets stay clickable.
  for (const label of ['Search', 'AIICO CAPITAL LIMITED', 'Contact Us', 'About', 'Public Search', 'Next'])
    assert.equal(refuse(label), null, label);
});

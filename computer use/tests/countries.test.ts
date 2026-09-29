import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AFRICAN_COUNTRIES } from '../src/countries';

/**
 * `src/countries.ts` is a COPY of the repository root's `lib/constants.ts`,
 * because a Docker build context cannot reach a parent directory and the image
 * would otherwise be missing it — a failure that does not appear in the UI and
 * surfaces only when a run starts.
 *
 * A copy that nobody checks is a copy that drifts. This is the check.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const parent = path.join(here, '..', '..', 'lib', 'constants.ts');

test('the vendored country list matches the repository root', async t => {
  // The parent is absent inside the container, which is the whole reason the
  // copy exists. Skipping there is correct; the assertion runs wherever the
  // source of truth is actually present, which is any developer machine and CI.
  if (!existsSync(parent)) {
    t.skip('lib/constants.ts is not present (expected inside the container)');
    return;
  }
  const upstream = (await import('../../lib/constants')).AFRICAN_COUNTRIES;
  assert.deepEqual(
    [...AFRICAN_COUNTRIES], [...upstream],
    'src/countries.ts has drifted from lib/constants.ts — re-copy it');
});

test('the list covers all 54 African countries with no duplicates', () => {
  assert.equal(AFRICAN_COUNTRIES.length, 54);
  assert.equal(new Set(AFRICAN_COUNTRIES).size, 54, 'a duplicated country would double-count a market');
});

test('countries the research pipeline actually depends on are present', () => {
  // Not decoration: `validateJob` rejects a posting whose country is not in
  // this list, so a missing name silently drops every company from that
  // country. These five carry most of the dataset.
  for (const country of ['South Africa', 'Nigeria', 'Kenya', 'Ethiopia', 'Ghana']) {
    assert.ok(AFRICAN_COUNTRIES.includes(country as never), `${country} is missing`);
  }
  // The app's canonical spelling is "Ivory Coast", not "Côte d'Ivoire" — the
  // French form would match nothing in Job.country.
  assert.ok(AFRICAN_COUNTRIES.includes('Ivory Coast' as never));
});

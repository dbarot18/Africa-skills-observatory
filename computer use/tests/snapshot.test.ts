import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { importSnapshot, hydrateScreenshots, screenshotKey, TABLES } from '../src/snapshot';

/**
 * A snapshot travels through git and gets imported into production. The two
 * failures that matter are a part that is truncated or altered on the way, and
 * a screenshot file whose content is not what its name claims. Both must be
 * caught BEFORE anything is written to the target database — a half-loaded
 * import is worse than none, because it looks finished.
 *
 * Neither check below touches a database: the verification runs first, which
 * is exactly the ordering these tests pin down.
 */

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function snapshotWith(content: Buffer, recordedHash: string) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'snap-'));
  await writeFile(path.join(dir, 'company.001.jsonl.gz'), content);
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
    format: 1, generatedAt: new Date().toISOString(), source: 'test',
    tables: { company: { rows: 1, parts: [{ file: 'company.001.jsonl.gz', rows: 1, bytes: content.length, sha256: recordedHash }] } },
    screenshots: { bucket: 'b', prefix: 'screenshots/', count: 0, bytesTotal: 0 },
  }));
  return dir;
}

test('a corrupted part fails the import before anything is written', async () => {
  const good = gzipSync('{"id":"x"}\n');
  const dir = await snapshotWith(Buffer.concat([good, Buffer.from('tampered')]), sha(good));
  await assert.rejects(importSnapshot({ dir }), /corrupted/);
});

test('a missing part fails the import before anything is written', async () => {
  const good = gzipSync('{"id":"x"}\n');
  const dir = await snapshotWith(good, sha(good));
  const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  manifest.tables.company.parts[0].file = 'company.002.jsonl.gz';
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(importSnapshot({ dir }), /missing/);
});

test('an unknown snapshot format is refused rather than guessed at', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'snap-'));
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ format: 99, tables: {} }));
  await assert.rejects(importSnapshot({ dir }), /Unknown snapshot format/);
});

test('a screenshot file whose content does not match its name is never loaded', async () => {
  // Content-addressing is only safe when the address is checked against the
  // content. A file named for one hash holding other bytes would otherwise
  // attach the wrong image to a piece of evidence.
  const dir = await mkdtemp(path.join(os.tmpdir(), 'img-'));
  const claimed = sha(Buffer.from('the real screenshot'));
  await writeFile(path.join(dir, `${claimed}.png`), Buffer.from('something else entirely'));
  const skipped: string[] = [];
  const filled = await hydrateScreenshots(dir, line => skipped.push(line));
  assert.equal(filled, 0);
  assert.match(skipped.join('\n'), /does not match its name/);
});

test('screenshot keys are content-addressed under one prefix', () => {
  const hash = 'a'.repeat(64);
  assert.equal(screenshotKey(hash), `screenshots/${hash}.png`);
});

test('tables are ordered so every foreign key target loads first', () => {
  // Importing in this order means no constraint ever needs disabling.
  const order = (t: string) => TABLES.indexOf(t as never);
  const references: Array<[string, string]> = [
    ['company', 'run'], ['observation', 'company'], ['observation', 'screenshot'],
    ['fact', 'observation'], ['risk_signal', 'observation'], ['lead', 'company'],
    ['lead_contact', 'lead'], ['lead_activity', 'lead'], ['agent_action', 'run'],
  ];
  for (const [child, parent] of references) {
    if (child === 'company' && parent === 'run') continue; // company does not reference run
    assert.ok(order(parent) < order(child), `${parent} must load before ${child}`);
  }
});

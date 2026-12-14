/**
 * Move the research dataset between databases without moving 4 GB through git.
 *
 * The research lives in `research.*`, and nearly all of its size is screenshot
 * image bytes. Those cannot go through GitHub (100 MB per-file limit, and a
 * 4 GB blob would sit in every clone's history forever), but the research
 * itself — companies, facts and their quotes, contacts, verification state —
 * is text, and it can.
 *
 * So a snapshot splits the two:
 *
 *   research-snapshot/            committed to git
 *     manifest.json               counts, part hashes, where the images are
 *     <table>.<n>.jsonl.gz        one row per line, gzip, split under the limit
 *
 *   s3://<bucket>/screenshots/<sha256>.png    the image bytes, content-addressed
 *
 * Importing into a fresh database — production Neon, say — restores every row,
 * with each screenshot's bytes either pulled back from S3 or left there behind
 * `s3_key`. Either way the next run sees 2,826 companies as already researched
 * and skips them, which is the whole point: the work is not redone.
 */
import { createGunzip, createGzip } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { pool } from './db/pool';

/**
 * Dependency order. Every table appears after everything it references, so an
 * import never trips a foreign key and never needs constraints disabled.
 */
export const TABLES = [
  'run', 'company', 'screenshot', 'observation',
  'fact', 'risk_signal', 'lead', 'lead_contact', 'lead_activity', 'agent_action',
] as const;
type Table = (typeof TABLES)[number];

/** Primary key per table — the ordering key for export and the conflict target. */
const KEY: Record<Table, string> = {
  run: 'id', company: 'id', screenshot: 'id', observation: 'id', fact: 'id',
  risk_signal: 'id', lead: 'id', lead_contact: 'id', lead_activity: 'id', agent_action: 'id',
};

/** Tables whose ids come from a sequence, which must be advanced after import. */
const SERIAL: Table[] = ['fact', 'risk_signal', 'lead', 'lead_contact', 'lead_activity', 'agent_action'];

/**
 * Well under GitHub's 100 MB hard limit and its 50 MB warning, so no part ever
 * produces a push that is rejected or nagged about.
 */
const PART_LIMIT = 40 * 1024 * 1024;

export const screenshotKey = (sha256: string) => `screenshots/${sha256}.png`;

type Part = { file: string; rows: number; bytes: number; sha256: string };
export type Manifest = {
  format: 1;
  generatedAt: string;
  source: string;
  tables: Record<string, { rows: number; parts: Part[] }>;
  screenshots: { bucket: string; prefix: string; count: number; bytesTotal: number };
};

const sha256File = async (file: string): Promise<string> => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
};

/** A gzip writer that starts a new file whenever the current one nears PART_LIMIT. */
class PartWriter {
  private index = 0;
  private gzip: ReturnType<typeof createGzip> | null = null;
  private out: ReturnType<typeof createWriteStream> | null = null;
  private file = '';
  private rows = 0;
  readonly parts: Part[] = [];

  constructor(private readonly dir: string, private readonly table: string) {}

  private open() {
    this.index++;
    this.file = `${this.table}.${String(this.index).padStart(3, '0')}.jsonl.gz`;
    this.out = createWriteStream(path.join(this.dir, this.file));
    this.gzip = createGzip({ level: 9 });
    this.gzip.pipe(this.out);
    this.rows = 0;
  }

  async write(line: string) {
    if (!this.gzip) this.open();
    if (!this.gzip!.write(line + '\n')) await new Promise(resolve => this.gzip!.once('drain', resolve));
    this.rows++;
    // bytesWritten lags the gzip buffer slightly, which the 60 MB of headroom
    // under GitHub's limit absorbs.
    if (this.out!.bytesWritten > PART_LIMIT) await this.close();
  }

  async close() {
    if (!this.gzip) return;
    const out = this.out!;
    await new Promise<void>(resolve => { out.once('finish', () => resolve()); this.gzip!.end(); });
    const full = path.join(this.dir, this.file);
    this.parts.push({ file: this.file, rows: this.rows, bytes: (await stat(full)).size, sha256: await sha256File(full) });
    this.gzip = null; this.out = null;
  }
}

/**
 * Write every research table as gzipped JSONL, and optionally every screenshot
 * as a file named by its hash, ready for `aws s3 sync`.
 *
 * Screenshot rows are exported WITHOUT their bytes but WITH `s3_key`, so the
 * imported row satisfies `screenshot_retrievable` and points at exactly the
 * object `imagesDir` produces.
 */
export async function exportSnapshot(opts: {
  dir: string; source: string; bucket: string; imagesDir?: string;
  log?: (line: string) => void;
}): Promise<Manifest> {
  const log = opts.log ?? (() => {});
  await rm(opts.dir, { recursive: true, force: true });
  await mkdir(opts.dir, { recursive: true });

  const manifest: Manifest = {
    format: 1, generatedAt: new Date().toISOString(), source: opts.source,
    tables: {}, screenshots: { bucket: opts.bucket, prefix: 'screenshots/', count: 0, bytesTotal: 0 },
  };

  for (const table of TABLES) {
    const writer = new PartWriter(opts.dir, table);
    const select = table === 'screenshot'
      ? `SELECT id, sha256, content_type, width, height, byte_size, captured_at,
                'screenshots/' || sha256 || '.png' AS s3_key FROM research.screenshot`
      : `SELECT * FROM research.${table}`;
    let offset = 0, total = 0;
    const batch = table === 'observation' ? 250 : 2000;
    for (;;) {
      const result = await pool().query<{ j: string }>(
        `SELECT row_to_json(t)::text AS j FROM (${select} ORDER BY ${KEY[table]} LIMIT $1 OFFSET $2) t`,
        [batch, offset]);
      for (const row of result.rows) await writer.write(row.j);
      total += result.rows.length;
      offset += batch;
      if (result.rows.length < batch) break;
    }
    await writer.close();
    manifest.tables[table] = { rows: total, parts: writer.parts };
    log(`[snapshot] ${table}: ${total} rows in ${writer.parts.length} part(s)`);
  }

  if (opts.imagesDir) {
    await mkdir(opts.imagesDir, { recursive: true });
    let offset = 0;
    for (;;) {
      const result = await pool().query<{ sha256: string; bytes: Buffer }>(
        `SELECT sha256, bytes FROM research.screenshot WHERE bytes IS NOT NULL
         ORDER BY id LIMIT 200 OFFSET $1`, [offset]);
      for (const row of result.rows) {
        // Verified on the way out as well as the way in: a corrupt row exported
        // under its claimed hash would poison the content-addressed store.
        if (createHash('sha256').update(row.bytes).digest('hex') !== row.sha256) {
          throw new Error(`Screenshot ${row.sha256} does not match its own hash; refusing to export it`);
        }
        await writeFile(path.join(opts.imagesDir, `${row.sha256}.png`), row.bytes);
        manifest.screenshots.count++;
        manifest.screenshots.bytesTotal += row.bytes.length;
      }
      offset += 200;
      if (result.rows.length < 200) break;
    }
    log(`[snapshot] ${manifest.screenshots.count} screenshot files written to ${opts.imagesDir}`);
  }

  await writeFile(path.join(opts.dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

async function* readRows(file: string): AsyncGenerator<string> {
  const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) if (line) yield line;
}

export type ImportReport = Record<string, { inSnapshot: number; inserted: number; skipped: number }>;

/**
 * Load a snapshot into whatever database DATABASE_URL points at.
 *
 * Refuses a target that already holds research of its own unless `merge` is
 * set. The concern is silent loss, not duplication: with ON CONFLICT DO
 * NOTHING, a snapshot row whose serial id collides with an unrelated live row
 * would simply vanish, and the report would be the only place it showed.
 *
 * A company already registered there as `not_researched` — which `run.ts sync`
 * produces for every employer — is updated with the snapshot's research. A
 * company the target has itself researched is left alone: that work is newer.
 */
export async function importSnapshot(opts: {
  dir: string; merge?: boolean; log?: (line: string) => void;
}): Promise<ImportReport> {
  const log = opts.log ?? (() => {});
  const manifest = JSON.parse(await readFile(path.join(opts.dir, 'manifest.json'), 'utf8')) as Manifest;
  if (manifest.format !== 1) throw new Error(`Unknown snapshot format ${manifest.format}`);

  // Every part is checked BEFORE anything is written, so a truncated clone or a
  // corrupted file fails the import whole rather than half-loading it.
  for (const [table, entry] of Object.entries(manifest.tables)) {
    for (const part of entry.parts) {
      const full = path.join(opts.dir, part.file);
      if (!existsSync(full)) throw new Error(`Snapshot part missing: ${part.file}`);
      if (await sha256File(full) !== part.sha256) throw new Error(`Snapshot part corrupted: ${part.file} (${table})`);
    }
  }
  log(`[import] ${Object.keys(manifest.tables).length} tables verified against the manifest`);

  if (!opts.merge) {
    const existing = await pool().query<{ n: number }>(
      `SELECT (SELECT count(*) FROM research.observation)::int
            + (SELECT count(*) FROM research.fact)::int AS n`);
    if (existing.rows[0].n > 0) {
      throw new Error(`The target database already holds ${existing.rows[0].n} research rows of its own. `
        + 'Importing could collide on serial ids and silently drop rows. Re-run with --merge to accept that, '
        + 'after checking the report it prints.');
    }
  }

  const report: ImportReport = {};
  for (const table of TABLES) {
    const entry = manifest.tables[table];
    if (!entry) continue;
    const columns = (await pool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'research' AND table_name = $1`, [table])).rows.map(r => r.column_name);
    const updates = columns.filter(c => c !== 'id').map(c => `"${c}" = EXCLUDED."${c}"`).join(', ');
    const conflict = table === 'company'
      // Fill in employers the target only knows as registered-but-unresearched.
      ? `ON CONFLICT (id) DO UPDATE SET ${updates} WHERE research.company.research_state = 'not_researched'`
      : 'ON CONFLICT DO NOTHING';

    let inserted = 0, batch: string[] = [];
    const flush = async () => {
      if (!batch.length) return;
      // The target table's own row type does every cast — timestamps, arrays,
      // jsonb, uuid — so no value is reinterpreted by this code on the way in.
      const result = await pool().query(
        `INSERT INTO research.${table}
         SELECT * FROM jsonb_populate_recordset(NULL::research.${table}, $1::jsonb) ${conflict}`,
        [`[${batch.join(',')}]`]);
      inserted += result.rowCount ?? 0;
      batch = [];
    };
    for (const part of entry.parts) {
      for await (const line of readRows(path.join(opts.dir, part.file))) {
        batch.push(line);
        if (batch.length >= 500) await flush();
      }
    }
    await flush();
    report[table] = { inSnapshot: entry.rows, inserted, skipped: entry.rows - inserted };
    log(`[import] ${table}: ${inserted} of ${entry.rows} written`);
  }

  // Imported rows carry their original ids, so each sequence must move past
  // them or the next insert from a live run collides on the primary key.
  for (const table of SERIAL) {
    await pool().query(
      `SELECT setval(pg_get_serial_sequence('research.${table}', 'id'),
                     GREATEST(COALESCE((SELECT max(id) FROM research.${table}), 0), 1))`);
  }
  return report;
}

/** Fill screenshot bytes back in from a directory of `<sha256>.png` files. */
export async function hydrateScreenshots(imagesDir: string, log: (line: string) => void = () => {}): Promise<number> {
  let filled = 0;
  for (const name of await readdir(imagesDir)) {
    const match = /^([0-9a-f]{64})\.png$/.exec(name);
    if (!match) continue;
    const bytes = await readFile(path.join(imagesDir, name));
    // Never trust a file because of its name: content-addressing is only safe
    // when the address is checked against the content.
    if (createHash('sha256').update(bytes).digest('hex') !== match[1]) {
      log(`[hydrate] skipping ${name}: content does not match its name`);
      continue;
    }
    const result = await pool().query(
      `UPDATE research.screenshot SET bytes = $1 WHERE sha256 = $2 AND bytes IS NULL`, [bytes, match[1]]);
    filled += result.rowCount ?? 0;
  }
  return filled;
}

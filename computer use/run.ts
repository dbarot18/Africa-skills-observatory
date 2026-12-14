import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createModelClient, resolveModelConfig } from './src/model/client';
import { researchCompany } from './src/agent/loop';
import { pool } from './src/queue';
import { checkNotes } from './src/agent/notes';
import { checkAllRegistries, type RegistryCheck } from './src/registry-check';
import { HostRateLimit } from './src/browser/stealth';
import { browserExecutable } from './src/browser';
import { employerInventory, type Employer } from './src/employers';
import { migrate } from './src/db/migrate';
import { closePool } from './src/db/pool';
import { saveOutcome, startRun, finishRun, syncInventory, researchedIds, clearEmptyFailures } from './src/db/repository';
import { saveLead } from './src/crm/leads';
import { exportSnapshot, importSnapshot, hydrateScreenshots } from './src/snapshot';

const root = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.join(root, '..', '.env'), quiet: true });
loadEnv({ path: path.join(root, '.env'), override: true, quiet: true });

const args = process.argv.slice(2);
let command = args.shift() ?? 'help';
const flag = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
};
const has = (name: string) => args.includes(name);
const number = (name: string, fallback: number, max: number): number => {
  const raw = flag(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${name} must be an integer between 1 and ${max}`);
  return value;
};

/**
 * `backfill` is `research` over the entire remaining inventory, with the
 * defaults an unattended server needs rather than the cautious ones an
 * interactive laptop wants.
 *
 * It exists so the instance has ONE command to run with no arguments, and so a
 * spot reclaim is a plain restart: already-researched companies are skipped by
 * `researchedIds()`, so the same command resumes where it stopped instead of
 * redoing work.
 */
const backfill = command === 'backfill';
if (backfill) {
  command = 'research';
  if (!args.includes('--limit')) args.push('--limit', '5000');
  if (!args.includes('--concurrency')) args.push('--concurrency', process.env.RESEARCH_CONCURRENCY ?? '8');
  if (!args.includes('--steps')) args.push('--steps', '12');
}

/**
 * Power the machine off when the queue is empty.
 *
 * This is the guardrail that actually bounds the bill. AWS Budgets refreshes
 * about three times a day, so it cannot stop a forgotten instance in any useful
 * window; the instance ending itself can. Paired with
 * InstanceInitiatedShutdownBehavior=terminate in the launch template, a clean
 * finish deletes the instance and its volume.
 *
 * Opt-in, never inferred: it must not fire on a laptop, and it must not fire
 * when the run ended badly, because a failed run is exactly when someone needs
 * to log in and look at it.
 */
async function shutdownIfRequested(exitCode: number): Promise<void> {
  if (process.env.RESEARCH_SHUTDOWN_WHEN_DONE !== '1') return;
  if (process.platform !== 'linux') {
    console.error('[run] RESEARCH_SHUTDOWN_WHEN_DONE ignored: not Linux.');
    return;
  }
  if (exitCode !== 0) {
    console.error(`[run] not shutting down: the run exited ${exitCode}. Investigate, then terminate manually.`);
    return;
  }
  console.error('[run] backfill complete; powering off (the launch template terminates on shutdown).');
  const { spawn } = await import('node:child_process');
  spawn('sudo', ['-n', 'shutdown', '-h', 'now'], { detached: true, stdio: 'ignore' }).unref();
}

/** Job rows are read with a read-only transaction: this process never writes to Job. */
async function readJobs(limit: number): Promise<Record<string, unknown>[]> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is missing');
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000,
    options: '-c default_transaction_read_only=on -c statement_timeout=30000' });
  try {
    const result = await pool.query(
      `SELECT "externalId", title, company, country, city, url, source, "postedAt",
              "postedAtEstimated", "salaryMinUsd", "salaryMaxUsd"
       FROM "Job" ORDER BY id DESC LIMIT $1`, [limit]);
    return result.rows.map(row => ({ ...row, postedAt: row.postedAt instanceof Date ? row.postedAt.toISOString() : null }));
  } finally { await pool.end(); }
}

/**
 * A frozen copy of the employer inventory, so a run needs no `Job` table.
 *
 * `Job` lives only in the production Neon database and in a developer's local
 * Postgres — it is not in the repository and cannot be. That makes the employer
 * list the one thing standing between a fresh machine and a usable run. Exporting
 * it once turns a live dependency into a file that can be shipped with the
 * image, which is what lets the pipeline run somewhere that has never seen the
 * job database.
 *
 * It is a SNAPSHOT, and named like one. Postings keep arriving, so a seed goes
 * stale; re-export rather than letting one drift for months. The generation
 * timestamp is recorded so staleness is visible rather than guessed at.
 */
type Seed = { generatedAt: string; sourceRows: number; employers: Employer[] };

const SEED_DEFAULT = path.join(root, 'data', 'employers.seed.json');

/** Where a seed should be read from, or null to read the live `Job` table. */
function seedPath(): string | null {
  const explicit = flag('--seed') ?? process.env.RESEARCH_SEED_FILE;
  if (explicit) return explicit;
  // Falling back to a seed only when there is no database at all keeps the
  // live table authoritative wherever one exists; a stale snapshot must never
  // silently shadow real data.
  if (!process.env.DATABASE_URL && existsSync(SEED_DEFAULT)) return SEED_DEFAULT;
  return null;
}

async function inventory(): Promise<ReturnType<typeof employerInventory>> {
  const seed = seedPath();
  if (seed) {
    const parsed = JSON.parse(await readFile(seed, 'utf8')) as Seed;
    if (!Array.isArray(parsed.employers) || !parsed.employers.length) {
      throw new Error(`Seed file ${seed} contains no employers`);
    }
    const age = Math.round((Date.now() - Date.parse(parsed.generatedAt)) / 86_400_000);
    console.error(`[seed] ${parsed.employers.length} employers from ${seed}`
      + ` (captured ${parsed.generatedAt.slice(0, 10)}${Number.isFinite(age) ? `, ${age} day(s) ago` : ''})`);
    // employerInventory() has already run over these; re-deriving would need the
    // postings, which is exactly what the seed exists to avoid carrying.
    return { rows: parsed.sourceRows, missingEmployer: 0, invalidRows: 0, employers: parsed.employers };
  }
  return employerInventory(await readJobs(number('--scan', 100_000, 200_000)));
}

/**
 * Companies to research this run.
 *
 * Already-researched companies are skipped unless --refresh, so "research 1,000"
 * means a thousand NEW companies rather than re-spending on ones that already
 * have a result. An explicit --company always wins, so a single company can be
 * re-run deliberately.
 */
function pick(all: Employer[], done: Set<string>): Employer[] {
  const id = flag('--company');
  const name = flag('--name');
  const country = flag('--country');
  let rows = all.filter(employer => !employer.identityNote);
  if (id) return rows.filter(employer => employer.id === id).slice(0, 1);
  if (name) rows = rows.filter(employer => employer.company.toLowerCase().includes(name.toLowerCase()));
  if (country) rows = rows.filter(employer => employer.country === country);
  if (!has('--refresh')) rows = rows.filter(employer => !done.has(employer.id));
  return rows.slice(0, number('--limit', 1, 5000));
}

async function main() {
  if (command === 'doctor') {
    let model = 'not configured', modelError: string | undefined;
    try { const resolved = resolveModelConfig(); model = `${resolved.model} @ ${resolved.baseUrl}`; }
    catch (error) { modelError = error instanceof Error ? error.message : 'unavailable'; }
    const chrome = await browserExecutable();
    console.log(JSON.stringify({
      model, modelError,
      browser: chrome ?? 'NOT FOUND — run: npx puppeteer browsers install chrome',
      database: process.env.DATABASE_URL ? 'configured' : 'missing',
      writesToJobTable: false,
    }, null, 2));
    return;
  }

  if (command === 'migrate') { await migrate(console.error); await closePool(); return; }

  if (command === 'export-snapshot') {
    // The research itself, as text that git can carry. Screenshot BYTES go to
    // --images (for `aws s3 sync`), never into the snapshot directory.
    await migrate(() => {});
    const dir = flag('--out') ?? path.join(root, 'research-snapshot');
    const manifest = await exportSnapshot({
      dir,
      source: flag('--source') ?? 'unspecified',
      bucket: flag('--bucket') ?? 'employer-verification-126679582787',
      imagesDir: flag('--images'),
      log: line => console.error(line),
    });
    const bytes = Object.values(manifest.tables).flatMap(t => t.parts).reduce((sum, p) => sum + p.bytes, 0);
    console.log(JSON.stringify({
      wrote: dir,
      tables: Object.fromEntries(Object.entries(manifest.tables).map(([k, v]) => [k, v.rows])),
      megabytes: Number((bytes / 1e6).toFixed(1)),
      largestPartMB: Number((Math.max(...Object.values(manifest.tables).flatMap(t => t.parts.map(p => p.bytes))) / 1e6).toFixed(1)),
      screenshotFiles: manifest.screenshots.count,
    }, null, 2));
    return;
  }

  if (command === 'import-snapshot') {
    // Loads into whatever DATABASE_URL points at — production Neon included.
    // migrate() first, so a database that has never seen research.* gets it.
    await migrate(console.error);
    const report = await importSnapshot({
      dir: flag('--from') ?? path.join(root, 'research-snapshot'),
      merge: has('--merge'),
      log: line => console.error(line),
    });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (command === 'hydrate-screenshots') {
    const dir = flag('--images');
    if (!dir) throw new Error('--images <dir of <sha256>.png files> is required');
    const filled = await hydrateScreenshots(dir, line => console.error(line));
    console.log(JSON.stringify({ filled }, null, 2));
    return;
  }

  if (command === 'export-seed') {
    // Deliberately reads the LIVE table, never another seed: exporting a seed
    // from a seed would launder a stale snapshot into a fresh-looking one.
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required to export a seed — it reads the Job table');
    const result = employerInventory(await readJobs(number('--scan', 100_000, 200_000)));
    const out = flag('--out') ?? SEED_DEFAULT;
    const seed: Seed = {
      generatedAt: new Date().toISOString(),
      sourceRows: result.rows,
      employers: result.employers,
    };
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, JSON.stringify(seed, null, 1));
    const bytes = (await stat(out)).size;
    console.log(JSON.stringify({
      wrote: out,
      employers: result.employers.length,
      fromPostings: result.rows,
      megabytes: Number((bytes / 1e6).toFixed(2)),
      countries: new Set(result.employers.map(e => e.country)).size,
      note: 'A snapshot. Re-export when postings have moved on; runs print its age.',
    }, null, 2));
    return;
  }

  if (command === 'sync') {
    await migrate(() => {});
    const result = await inventory();
    const written = await syncInventory(result.employers);
    console.log(JSON.stringify({
      scanned: result.rows, companies: result.employers.length, written,
      missingEmployer: result.missingEmployer,
      note: 'Every identified company is registered as not_researched. Researching one only updates its row.',
    }, null, 2));
    return;
  }

  if (command === 'check-registries') {
    await migrate(() => {});
    const only = flag('--country');
    const width = 26;
    console.error('Driving each official register against a real company from that country.\n');
    const results = await checkAllRegistries(number('--concurrency', 3, 8), result => {
      const mark = result.outcome === 'searchable' ? (result.namesCompany ? 'MATCH' : 'OK   ')
        : result.outcome === 'blocked' ? 'BLOCK'
        : result.outcome === 'no_search_box' ? 'NOBOX' : 'DOWN ';
      console.error(`${mark} ${result.country.padEnd(width)} ${result.host.padEnd(28)} ${result.company.slice(0, 28).padEnd(28)} ${result.detail}`);
    }, only);

    const by = (outcome: RegistryCheck['outcome']) => results.filter(r => r.outcome === outcome);
    console.log(JSON.stringify({
      checked: results.length,
      searchable: by('searchable').map(r => r.country),
      matchedTheTestCompany: results.filter(r => r.namesCompany).map(r => r.country),
      noSearchBox: by('no_search_box').map(r => r.country),
      blocked: by('blocked').map(r => r.country),
      unreachable: by('unreachable').map(r => r.country),
      note: 'searchable = a search was driven and the register returned a page naming the company. Anything else is a real finding about that register, not a retryable error.',
      results,
    }, null, 2));
    await closePool();
    return;
  }

  if (command === 'inventory') {
    const result = await inventory();
    const byCountry = new Map<string, number>();
    for (const employer of result.employers) byCountry.set(employer.country, (byCountry.get(employer.country) ?? 0) + 1);
    console.log(JSON.stringify({
      rows: result.rows, companies: result.employers.length,
      missingEmployer: result.missingEmployer, invalidRows: result.invalidRows,
      countries: Object.fromEntries([...byCountry].sort((a, b) => b[1] - a[1])),
      sample: result.employers.slice(0, 10).map(e => ({ id: e.id, company: e.company, country: e.country, jobs: e.jobs })),
    }, null, 2));
    return;
  }

  if (command === 'research') {
    if (has('--visible')) process.env.VERIFY_BROWSER_HEADLESS = 'false';
    const complete = createModelClient();
    const persist = !has('--no-save');
    if (persist) await migrate(() => {});
    if (persist) {
      const cleared = await clearEmptyFailures();
      if (cleared) console.error(`[run] ${cleared} earlier failure(s) stored nothing and are eligible again`);
    }
    const done = persist ? await researchedIds() : new Set<string>();
    const targets = pick((await inventory()).employers, done);
    if (!targets.length) throw new Error(has('--refresh')
      ? 'No company matched those filters.'
      : 'No unresearched company matched. Add --refresh to re-research ones that already have a result.');
    const concurrency = number('--concurrency', 4, 16);
    const checked = checkNotes(flag('--notes'));
    if (!checked.ok) throw new Error(checked.reason);
    const notes = checked.notes;
    if (notes) console.error(`[run] operator notes attached (${notes.length} chars)`);
    const runId = persist ? await startRun(complete.config.model, concurrency, notes || undefined) : '';
    console.error(`[run] model ${complete.config.model} · ${targets.length} company(ies) · ${concurrency} at a time${persist ? ` · run ${runId}` : ' · not saved'}`);

    // A cancel from the UI arrives as SIGTERM. Abort the in-flight loop so the
    // browser closes cleanly and whatever was already saved stays saved.
    const cancel = new AbortController();
    let cancelled = false;
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      process.on(signal, () => {
        if (cancelled) return;
        cancelled = true;
        console.error('[run] cancel requested; finishing the current page and closing the browser');
        cancel.abort();
      });
    }

    let saved = 0;
    // One shared limiter, so N concurrent workers still space their requests to
    // any single host instead of arriving together.
    const rateLimit = new HostRateLimit();

    /**
     * Stop the run if the model gateway itself goes down.
     *
     * Over a full inventory this loop makes tens of thousands of calls across
     * many hours. Without this, an outage would march through every remaining
     * company marking each one failed — burning the queue to record nothing but
     * our own downtime. Consecutive gateway failures trip it; any success
     * resets it, so ordinary one-off errors are absorbed by the client's retries.
     */
    const GATEWAY_FAILURE_LIMIT = Number(process.env.RESEARCH_GATEWAY_FAILURE_LIMIT ?? 5);
    let consecutiveGatewayFailures = 0;
    let gatewayDown = false;
    const looksLikeGatewayFailure = (outcome: { status: string; message: string; pages: unknown[] }) =>
      outcome.status === 'failed' && outcome.pages.length === 0 &&
      /model (?:gateway|request)|exhausted its retries|fetch failed|ECONN|ETIMEDOUT/i.test(outcome.message);

    await pool(targets, concurrency, async employer => {
      const name = `${employer.company} (${employer.country})`;
      console.error(`[company] ${name} · ${employer.jobs} postings · ${employer.id}`);
      const started = Date.now();
      const outcome = await researchCompany(employer.representative, {
        complete,
        signal: cancel.signal,
        rateLimit,
        notes,
        maxSteps: number('--steps', 14, 40),
        // Interleaved workers make an unprefixed trace unreadable.
        onTrace: event => console.error(`  ${employer.company.slice(0, 18).padEnd(18)} ${event.actor.padEnd(6)} ${event.event}${event.url ? ' → ' + event.url.slice(0, 90) : ''}`),
      });
      if (looksLikeGatewayFailure(outcome)) {
        consecutiveGatewayFailures++;
        if (consecutiveGatewayFailures >= GATEWAY_FAILURE_LIMIT && !gatewayDown) {
          gatewayDown = true;
          console.error(`[run] stopping: ${consecutiveGatewayFailures} consecutive model-gateway failures. `
            + `Last error: ${outcome.message}. Nothing already saved is affected; re-run to continue.`);
          cancel.abort();
        }
      } else if (outcome.status !== 'failed') {
        consecutiveGatewayFailures = 0;
      }

      // A cancelled company that captured nothing is not a result. Writing it as
      // 'failed' would block it from ever being researched again.
      const emptyCancel = cancel.signal.aborted && outcome.status === 'failed' && !outcome.pages.length;
      if (persist && !emptyCancel) {
        await saveOutcome(employer, outcome, runId, complete.config.model);
        await saveLead(employer, outcome);
        saved++;
      }
      console.log(JSON.stringify({
        company: employer.company, country: employer.country, id: employer.id, saved: persist,
        status: outcome.status, message: outcome.message,
        seconds: Math.round((Date.now() - started) / 1000),
        pages: outcome.pages.map(page => ({ ref: page.ref, kind: page.kind, barrier: page.barrier,
          url: page.observation.url, bytes: page.image.length })),
        facts: outcome.profile.facts,
        risks: outcome.profile.riskSignals,
        limitations: outcome.profile.limitations,
      }, null, 2));
    }, () => cancel.signal.aborted);

    if (persist) await finishRun(runId, saved);
    if (gatewayDown) {
      console.error('[run] the model gateway was unreachable; companies not reached stay eligible.');
      process.exitCode = 75;
    } else if (cancelled) process.exitCode = 130;
    if (backfill) await shutdownIfRequested(Number(process.exitCode ?? 0));
    return;
  }

  console.log([
    'Company research — local',
    '',
    '  doctor                        check model, browser and database configuration',
    '  migrate                       create or update the research schema',
    '  sync                          register every company from the job database',
    '  export-snapshot               write research.* as gzipped JSONL for git (--images <dir> for screenshot bytes)',
    '  import-snapshot               load a snapshot into DATABASE_URL (--from <dir>, --merge)',
    '  hydrate-screenshots           fill screenshot bytes back in from --images <dir>',
    '  export-seed [--out <path>]    freeze the employer list to a file, so a machine',
    '                                with no Job table can still run (a SNAPSHOT)',
    '  check-registries              drive every official register against a real company',
    '  inventory                     list hiring companies found in the job database',
    '  research --name "Acme"        research matching companies',
    '  research --company <id>       research one company by inventory id',
    '  backfill                      research every remaining company, unattended',
    '                                (server defaults; RESEARCH_SHUTDOWN_WHEN_DONE=1 powers off when clean)',
    '',
    'Flags: --country <name> --name <text> --limit <n> --concurrency <n> --steps <n>',
    '       --visible --refresh --notes "<hint about where to look>"',
  ].join('\n'));
}

main()
  .catch(error => {
    console.error(error instanceof Error ? error.message.replace(/(?:sk-|tml-)[\w-]+/g, '[redacted]') : 'Run failed');
    process.exitCode = 1;
  })
  .finally(() => closePool().catch(() => {}));

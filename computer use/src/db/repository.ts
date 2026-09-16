import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { withTransaction, pool } from './pool';
import type { PoolClient } from 'pg';
import type { Employer } from '../employers';
import type { ResearchOutcome, CapturedPage } from '../agent/loop';
import { isGovernmentDomain } from '../agent/registries';

/**
 * Companies that already have a result, so a run never re-spends on them.
 *
 * 'failed' is deliberately NOT included. A failure means the run errored or was
 * cancelled before it concluded anything — no evidence was stored, so blocking a
 * retry would strand the company forever. 'unresolved' IS included: there the
 * model did look and concluded it could not establish anything, which is a
 * result.
 */
export async function researchedIds(): Promise<Set<string>> {
  const rows = await pool().query<{ id: string }>(
    `SELECT id FROM research.company
     WHERE research_state IN ('evidence_collected', 'unresolved', 'blocked')`);
  return new Set(rows.rows.map(row => row.id));
}

/**
 * Clear failures that stored nothing, so they read as never-attempted rather
 * than as a judgement about the company.
 */
export async function clearEmptyFailures(): Promise<number> {
  const result = await pool().query(
    `UPDATE research.company SET research_state = 'not_researched',
            assessment = NULL, limitations = '{}', model = NULL, last_researched_at = NULL
     WHERE research_state = 'failed'
       AND NOT EXISTS (SELECT 1 FROM research.observation o WHERE o.company_id = research.company.id)
       AND NOT EXISTS (SELECT 1 FROM research.fact f WHERE f.company_id = research.company.id)`);
  return result.rowCount ?? 0;
}

export async function startRun(model: string, concurrency: number, note?: string): Promise<string> {
  const id = randomUUID();
  await pool().query(
    'INSERT INTO research.run (id, model, concurrency, note, pid, host) VALUES ($1,$2,$3,$4,$5,$6)',
    [id, model, concurrency, note ?? null, process.pid, hostname()]);
  return id;
}

/**
 * Close runs whose process is gone.
 *
 * A run started from the CLI outlives a UI restart, so closing every open run on
 * startup marked live work as finished. Only a run on this host whose pid no
 * longer exists is genuinely orphaned; anything else is left alone.
 */
export async function closeOrphanedRuns(): Promise<number> {
  const open = await pool().query<{ id: string; pid: number | null; host: string | null }>(
    'SELECT id, pid, host FROM research.run WHERE finished_at IS NULL');
  const here = hostname();
  const dead = open.rows.filter(row => {
    if (row.host && row.host !== here) return false;   // another machine: not ours to judge
    if (!row.pid) return true;                          // pre-migration row
    try { process.kill(row.pid, 0); return false; }     // signal 0 only tests existence
    catch { return true; }
  });
  if (!dead.length) return 0;
  await pool().query(
    `UPDATE research.run SET finished_at = now(),
       note = COALESCE(note || ' · ', '') || 'interrupted: process ended before the run finished'
     WHERE id = ANY($1::uuid[])`, [dead.map(row => row.id)]);
  return dead.length;
}

export async function finishRun(runId: string, companies: number): Promise<void> {
  await pool().query(
    'UPDATE research.run SET finished_at = now(), companies = $2 WHERE id = $1', [runId, companies]);
}

/**
 * Register every company from the job database, so the UI lists the whole
 * population by country rather than only the handful already researched.
 *
 * Existing research is never disturbed: research_state, facts and evidence are
 * left alone, and only the posting counts and sources are refreshed.
 */
export async function syncInventory(employers: Employer[]): Promise<number> {
  let written = 0;
  for (let index = 0; index < employers.length; index += 500) {
    const batch = employers.slice(index, index + 500);
    await withTransaction(async client => {
      for (const employer of batch) {
        const result = await client.query(
          `INSERT INTO research.company
             (id, company_name, normalized_name, country, posting_count, job_sources, identity_note, research_state)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'not_researched')
           ON CONFLICT (id) DO UPDATE SET
             company_name = EXCLUDED.company_name,
             posting_count = EXCLUDED.posting_count,
             job_sources = EXCLUDED.job_sources,
             identity_note = EXCLUDED.identity_note`,
          [employer.id, employer.company, employer.company.toLowerCase(), employer.country,
           employer.jobs, employer.sources, employer.identityNote ?? null]);
        written += result.rowCount ?? 0;
      }
    });
  }
  return written;
}

/** Register a company before research so the UI can show it as pending. */
export async function upsertCompany(client: PoolClient, employer: Employer, state: string): Promise<void> {
  await client.query(
    `INSERT INTO research.company
       (id, company_name, normalized_name, country, posting_count, job_sources, identity_note, research_state)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (id) DO UPDATE SET
       company_name = EXCLUDED.company_name,
       posting_count = EXCLUDED.posting_count,
       job_sources = EXCLUDED.job_sources,
       identity_note = EXCLUDED.identity_note,
       research_state = EXCLUDED.research_state`,
    [employer.id, employer.company, employer.company.toLowerCase(), employer.country,
     employer.jobs, employer.sources, employer.identityNote ?? null, state]);
}

/** Identical bytes are stored once; the hash is the identity. */
async function saveScreenshot(client: PoolClient, image: Buffer): Promise<string> {
  const sha256 = createHash('sha256').update(image).digest('hex');
  const existing = await client.query<{ id: string }>(
    'SELECT id FROM research.screenshot WHERE sha256 = $1', [sha256]);
  if (existing.rows.length) return existing.rows[0].id;
  const id = randomUUID();
  await client.query(
    `INSERT INTO research.screenshot (id, bytes, sha256, byte_size, width, height)
     VALUES ($1,$2,$3,$4,1280,800) ON CONFLICT (sha256) DO NOTHING`,
    [id, image, sha256, image.length]);
  const row = await client.query<{ id: string }>('SELECT id FROM research.screenshot WHERE sha256 = $1', [sha256]);
  return row.rows[0].id;
}

async function savePage(client: PoolClient, companyId: string, page: CapturedPage): Promise<void> {
  const screenshotId = await saveScreenshot(client, page.image);
  const host = new URL(page.observation.url).hostname;
  await client.query(
    `INSERT INTO research.observation
       (id, company_id, url, website_name, website_domain, kind, access_barrier,
        page_text, text_sha256, retrieved_at, screenshot_id, is_government)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (id) DO UPDATE SET screenshot_id = EXCLUDED.screenshot_id,
                                    is_government = EXCLUDED.is_government`,
    [page.observation.id, companyId, page.observation.url, page.observation.websiteName ?? null,
     host, page.kind, page.barrier,
     page.observation.text, page.observation.sha256, page.observation.retrievedAt, screenshotId,
     isGovernmentDomain(host)]);
}

/**
 * One company's research, written atomically. A partial write would leave facts
 * whose supporting observation is missing, which is worse than no row at all.
 */
export async function saveOutcome(
  employer: Employer, outcome: ResearchOutcome, runId: string, model: string,
): Promise<void> {
  await withTransaction(async client => {
    // A run that died before concluding has nothing to say about the company, so
    // it must not overwrite what an earlier run proved. Previously a re-run that
    // timed out set research_state='failed', blanked the website and limitations,
    // then deleted every fact — erasing a CAC record for AIICO Capital that
    // quoted "AIICO CAPITAL LIMITED / RC - 335978". Over a full inventory any
    // transient gateway hiccup would quietly eat good evidence.
    //
    // Pages captured before the failure are still kept: they cost real requests
    // and are honest observations.
    if (outcome.status === 'failed') {
      const existing = await client.query<{ research_state: string }>(
        'SELECT research_state FROM research.company WHERE id = $1', [employer.id]);
      const concluded = ['evidence_collected', 'unresolved', 'blocked']
        .includes(existing.rows[0]?.research_state ?? '');
      await upsertCompany(client, employer, concluded ? existing.rows[0].research_state : 'failed');
      for (const page of outcome.pages) await savePage(client, employer.id, page);
      await client.query(
        `INSERT INTO research.agent_action (run_id, company_id, actor, event, action)
         VALUES ($1,$2,'runner','attempt_failed',$3)`,
        [runId, employer.id, JSON.stringify({ message: outcome.message, keptEarlierResult: concluded })]);
      return;
    }

    const state = outcome.status === 'completed' ? 'evidence_collected'
      : outcome.status === 'blocked' ? 'blocked' : 'unresolved';
    await upsertCompany(client, employer, state);

    for (const page of outcome.pages) await savePage(client, employer.id, page);

    const website = outcome.profile.facts.find(fact => fact.field === 'official_website');
    const websitePage = website && outcome.pages.find(page => page.observation.id === website.observationId);
    await client.query(
      `UPDATE research.company SET
         assessment = $2, official_website = $3, official_website_name = $4,
         limitations = $5, model = $6,
         first_researched_at = COALESCE(first_researched_at, now()),
         last_researched_at = now()
       WHERE id = $1`,
      [employer.id, outcome.profile.assessment, website?.value ?? null,
       websitePage?.observation.websiteName ?? null, outcome.profile.limitations, model]);

    // Rewrite this company's facts so a re-run corrects rather than accumulates.
    // Only reached when the run concluded; a failure returned above.
    await client.query('DELETE FROM research.fact WHERE company_id = $1', [employer.id]);
    for (const fact of outcome.profile.facts) {
      await client.query(
        `INSERT INTO research.fact (company_id, field, value, observation_id, quote)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [employer.id, fact.field, fact.value, fact.observationId, fact.quote]);
    }
    await client.query('DELETE FROM research.risk_signal WHERE company_id = $1', [employer.id]);
    for (const risk of outcome.profile.riskSignals) {
      await client.query(
        `INSERT INTO research.risk_signal (company_id, kind, observation_id, quote)
         VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [employer.id, risk.kind, risk.observationId, risk.quote]);
    }

    for (const event of outcome.trace) {
      await client.query(
        `INSERT INTO research.agent_action (run_id, company_id, at, actor, event, url, action)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [runId, employer.id, event.at, event.actor, event.event, event.url ?? null,
         event.action === undefined ? null : JSON.stringify(event.action)]);
    }
  });
}

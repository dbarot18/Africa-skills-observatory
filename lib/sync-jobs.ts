import { detectCountry } from "@/lib/city-country";
import {
  extractSkillsFromText,
  parseSalaryFromText,
  runSourceSync,
  upsertIngestedJob,
  type SyncResult,
} from "@/lib/ingest/shared";
import { runAiFallbackFor, syncManualEndpointsWithLog } from "@/lib/sources/ai-parser";
import { syncAfricanJobBoards } from "@/lib/sources/african-boards";
import { syncAdzunaWithLog } from "@/lib/sources/adzuna";
import { syncApifyWithLog } from "@/lib/sources/apify";
import { syncFreehireWithLog } from "@/lib/sources/freehire";
import { syncFuzuWithLog } from "@/lib/sources/fuzu";
import { syncJoobleWithLog } from "@/lib/sources/jooble";
import { syncReliefWebWithLog } from "@/lib/sources/reliefweb";
import { syncRemoteOkWithLog } from "@/lib/sources/remoteok";
import { syncUndpWithLog } from "@/lib/sources/undp";
import { syncUnCareersWithLog } from "@/lib/sources/un-careers";
import { syncUnWomenWithLog } from "@/lib/sources/un-women";

type RemotiveJob = {
  id: number;
  title: string;
  company_name: string;
  candidate_required_location: string;
  salary: string | null;
  url: string;
  publication_date: string;
  category: string;
  tags: string[];
  description: string;
};

function detectCity(location: string): string {
  const cleaned = location.replace("Only", "").trim();
  if (!cleaned) return "Unknown";
  const city = cleaned.split(",")[0].split("|")[0].trim();
  return city || "Unknown";
}

async function syncRemotiveJobs(limit = 300) {
  const response = await fetch("https://remotive.com/api/remote-jobs", { next: { revalidate: 0 } });
  if (!response.ok) throw new Error(`Remotive fetch failed: ${response.status}`);

  const data = (await response.json()) as { jobs: RemotiveJob[] };
  let inserted = 0;
  let updated = 0;

  for (const job of data.jobs.slice(0, limit)) {
    const country = detectCountry(job.candidate_required_location);
    if (!country) continue;

    const salary = parseSalaryFromText(job.salary);
    const skills = extractSkillsFromText(job.title, job.description, job.tags, job.category);
    const hasSalary = salary.min !== undefined;

    const { isNew } = await upsertIngestedJob({
      externalId: `remotive-${job.id}`,
      title: job.title,
      company: job.company_name || "Unknown",
      country,
      city: detectCity(job.candidate_required_location),
      salaryMinUsd: salary.min,
      salaryMaxUsd: salary.max,
      currency: hasSalary ? "USD" : undefined,
      source: "Remotive",
      url: job.url,
      technologies: job.tags.join(", "),
      postedAt: new Date(job.publication_date),
      skills,
    });

    if (isNew) inserted += 1;
    else updated += 1;
  }

  return { inserted, updated };
}

type ArbeitnowJob = {
  slug: string;
  company_name: string;
  title: string;
  description: string;
  url: string;
  tags: string[];
  location: string;
  created_at: number;
};

async function syncArbeitnowJobs(): Promise<SyncResult> {
  const response = await fetch("https://www.arbeitnow.com/api/job-board-api", {
    next: { revalidate: 0 },
  });
  if (!response.ok) throw new Error(`Arbeitnow fetch failed: ${response.status}`);

  const payload = (await response.json()) as { data: ArbeitnowJob[] };
  let inserted = 0;
  let updated = 0;

  for (const job of payload.data) {
    const country = detectCountry(job.location);
    if (!country) continue;

    const skills = extractSkillsFromText(job.title, job.description, job.tags);
    const { isNew } = await upsertIngestedJob({
      externalId: `arbeitnow-${job.slug}`,
      title: job.title,
      company: job.company_name || "Unknown",
      country,
      city: detectCity(job.location),
      source: "Arbeitnow",
      url: job.url,
      technologies: job.tags.join(", "),
      postedAt: new Date(job.created_at * 1000),
      skills,
    });

    if (isNew) inserted += 1;
    else updated += 1;
  }

  return { inserted, updated };
}

type SourceOutcome = SyncResult & { source: string };

/**
 * Tier 1: the API and scraper adapters.
 *
 * One registry, replacing the three parallel hardcoded lists this function used to
 * carry (a positional destructure, a positional array, and an object literal) —
 * adding a source meant editing all three in step, and `syncAfricanJobBoards`
 * returning two results had to be special-cased in each.
 *
 * `key` is the field name on the returned summary; `name` is the source string in
 * SyncRun and on Job rows, and is what an AI fallback is matched against.
 */
const JOB_SOURCES: {
  key: string;
  run: (limit: number) => Promise<SourceOutcome | SourceOutcome[]>;
}[] = [
  { key: "adzuna", run: () => syncAdzunaWithLog() },
  {
    key: "africanBoards",
    // The only source that reports two boards from one fetch pass.
    run: async () => {
      const { brighterMonday, jobberman } = await syncAfricanJobBoards();
      return [brighterMonday, jobberman];
    },
  },
  { key: "apify", run: () => syncApifyWithLog() },
  { key: "freehire", run: () => syncFreehireWithLog() },
  { key: "fuzu", run: () => syncFuzuWithLog() },
  { key: "jooble", run: () => syncJoobleWithLog() },
  { key: "reliefweb", run: () => syncReliefWebWithLog() },
  { key: "remoteok", run: () => syncRemoteOkWithLog() },
  { key: "undp", run: () => syncUndpWithLog() },
  { key: "unCareers", run: () => syncUnCareersWithLog() },
  { key: "unWomen", run: () => syncUnWomenWithLog() },
  { key: "remotive", run: (limit) => runSourceSync("Remotive", () => syncRemotiveJobs(limit)) },
  { key: "arbeitnow", run: () => runSourceSync("Arbeitnow", syncArbeitnowJobs) },
];

/** A source produced no rows at all, so tier 2 is worth attempting. */
function producedNothing(result: SyncResult): boolean {
  return result.inserted === 0 && result.updated === 0;
}

/**
 * How many model-driven parses may run at once.
 *
 * Not unbounded: each one drives a model over several page fetches, and the
 * boards rate-limit. Not one, either — see the scheduling note below.
 */
const MAX_CONCURRENT_AI_RUNS = Math.max(
  1,
  Math.min(Number(process.env.AI_SYNC_CONCURRENCY) || 2, 6),
);

/** Admission control for the model-driven tiers. */
function aiRunGate(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];

  return async function withSlot<T>(run: () => Promise<T>): Promise<T> {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    active += 1;
    try {
      return await run();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

/**
 * Tiers 1-3.
 *
 * Scheduling note, learned the hard way. This used to await ALL of tier 1 before
 * starting any tier-2 fallback. Twelve of the thirteen sources settle inside a
 * minute — including the four that fail instantly because their API key is not
 * configured, which are exactly the ones a fallback exists for — while Freehire
 * pages through ~11,500 records for fifteen minutes. So a fallback that could
 * have started at second two started at minute fifteen, and the six of them then
 * ran strictly one at a time at roughly 90 seconds each.
 *
 * That is not merely slow. In production the sync runs in GitHub Actions on a
 * 30-minute budget, so the whole AI tier could be cut off before it began, and
 * the symptom — tier-1 rows in Sync History and no AI Parser rows — is
 * indistinguishable from the parser being broken.
 *
 * Now each source's fallback is dispatched the moment THAT source settles, and
 * tier 3 starts immediately since it never depended on tier 1 at all. Wall-clock
 * becomes the slowest single chain rather than the sum of every stage.
 */
export type TieredSyncOptions = {
  sources: { key: string; run: (limit: number) => Promise<SourceOutcome | SourceOutcome[]> }[];
  limit: number;
  /** Tier 2 for one tier-1 source. Returns null when no fallback is configured. */
  runFallback: (sourceName: string) => Promise<SourceOutcome | null>;
  /** Tier 3. */
  runManual: () => Promise<SourceOutcome>;
  concurrency?: number;
};

/**
 * The scheduler, with its inputs injected so the ordering can be tested without
 * calling thirteen live job boards — the bug this replaced was purely one of
 * ordering, and ordering is exactly what a full live sync makes hardest to see.
 */
export async function runTieredSync(options: TieredSyncOptions) {
  const byName = new Map<string, SourceOutcome>();
  const results: SourceOutcome[] = [];
  const fallbacks: SourceOutcome[] = [];
  const withAiSlot = aiRunGate(options.concurrency ?? MAX_CONCURRENT_AI_RUNS);

  // Tier 3 — hand-added endpoints. Independent of tier 1, so it need not wait for
  // it. Started here and awaited at the end.
  const tier3 = withAiSlot(() => options.runManual());

  // Tiers 1 and 2 — each source chained straight into its own fallback.
  await Promise.all(
    options.sources.map(async (source) => {
      let outcome: SourceOutcome | SourceOutcome[];
      try {
        outcome = await source.run(options.limit);
      } catch (error) {
        // runSourceSync normally catches its own failures; this is a backstop so
        // one source throwing cannot abandon the other twelve and both AI tiers.
        console.error(`[sync] ${source.key} threw and was skipped:`, error);
        return;
      }

      const pending: Promise<SourceOutcome | null>[] = [];
      for (const one of Array.isArray(outcome) ? outcome : [outcome]) {
        results.push(one);
        byName.set(one.source, one);

        // A source that delivered rows is never second-guessed: APIs have
        // priority by construction.
        if (producedNothing(one)) {
          pending.push(
            withAiSlot(() => options.runFallback(one.source)).catch((error) => {
              console.error(`[sync] AI fallback for ${one.source} failed:`, error);
              return null;
            }),
          );
        }
      }

      for (const fallback of await Promise.all(pending)) {
        if (!fallback) continue;
        fallbacks.push(fallback);
        results.push(fallback);
      }
    }),
  );

  const manual = await tier3;
  results.push(manual);

  return { results, byName, fallbacks, manual };
}

export async function syncAllJobSources(limit = 300) {
  const { results, byName, fallbacks, manual } = await runTieredSync({
    sources: JOB_SOURCES,
    limit,
    runFallback: runAiFallbackFor,
    runManual: syncManualEndpointsWithLog,
  });

  const inserted = results.reduce((sum, r) => sum + r.inserted, 0);
  const updated = results.reduce((sum, r) => sum + r.updated, 0);

  return {
    adzuna: byName.get("Adzuna"),
    brighterMonday: byName.get("BrighterMonday"),
    jobberman: byName.get("Jobberman"),
    apify: byName.get("Apify"),
    freehire: byName.get("Freehire"),
    fuzu: byName.get("Fuzu"),
    jooble: byName.get("Jooble"),
    reliefweb: byName.get("ReliefWeb"),
    remoteok: byName.get("RemoteOK"),
    undp: byName.get("UNDP"),
    unCareers: byName.get("UN Careers"),
    unWomen: byName.get("UN Women"),
    remotive: byName.get("Remotive"),
    arbeitnow: byName.get("Arbeitnow"),
    aiFallbacks: fallbacks,
    aiParser: manual,
    inserted,
    updated,
  };
}

export { syncRemotiveJobs, syncArbeitnowJobs };

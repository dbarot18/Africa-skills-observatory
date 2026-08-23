import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { extractSkillsFromText as escoExtract } from "@/lib/esco-extractor";
import { parseSalaryToUsd } from "@/lib/salary";
import { isTechnologySkill } from "@/lib/technology-skills";
import taxonomy from "@/lib/esco-taxonomy.json";

/** tier1 for a skill name, read from the taxonomy the extractor itself uses. */
const TIER1_BY_SKILL = new Map(
  (taxonomy.entries as { tier2: string; tier1: string }[]).map((e) => [
    e.tier2.toLowerCase(),
    e.tier1,
  ]),
);
const taxonomyTier1 = (skill: string) => TIER1_BY_SKILL.get(skill.toLowerCase()) ?? null;

/**
 * Upsert a Skill by its unique name, tolerant of concurrent creation.
 *
 * Job sources run in parallel (`runTieredSync` in lib/sync-jobs.ts, which now
 * also overlaps the AI tiers with tier 1) and share one skill namespace, so two
 * writers can race to create the same new skill: both
 * see it missing, both INSERT, and one fails the unique constraint on
 * Skill.name (Postgres error P2002). SQLite serialized writes locally so this
 * never surfaced there; Neon allows real concurrency, so it does. On a P2002,
 * the row was just created by the other writer — read it back instead.
 */
async function upsertSkillByName(name: string) {
  try {
    return await prisma.skill.upsert({ where: { name }, create: { name }, update: {} });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return prisma.skill.findUniqueOrThrow({ where: { name } });
    }
    throw error;
  }
}

/**
 * Parses annual USD salaries from free-form text. Delegates to the shared
 * multi-currency parser (lib/salary), which understands local African
 * currencies and pay periods and converts them to annual USD. Kept as a thin
 * wrapper so existing callers keep the { min, max } shape they expect.
 */
export function parseSalaryFromText(salaryText: string | null | undefined): {
  min?: number;
  max?: number;
} {
  const { min, max } = parseSalaryToUsd(salaryText);
  return { min, max };
}

export function extractSkillsFromText(
  title: string,
  description: string,
  tags: string[] = [],
  category = "",
): string[] {
  return escoExtract(title, description, tags, category).map((s) => s.tier2);
}

export type IngestJobInput = {
  externalId: string;
  title: string;
  company: string;
  country: string;
  city: string;
  source: string;
  url: string;
  description?: string;
  technologies?: string;
  salaryMinUsd?: number;
  salaryMaxUsd?: number;
  currency?: string;
  postedAt: Date;
  /**
   * Set when the source published no usable date and `postedAt` is the ingest
   * timestamp. Recorded rather than left implicit — see Job.postedAtEstimated.
   */
  postedAtEstimated?: boolean;
  skills: string[];
};

/**
 * Normalised identity for the cross-source duplicate check: lowercased, with
 * punctuation stripped and whitespace collapsed.
 *
 * This is stored on Job.dedupKey and queried, rather than computed and thrown
 * away. It previously was the latter — the value was assigned and then discarded
 * with `void key`, while the actual query matched the raw title/company/country
 * columns exactly. So punctuation and case variants of the same posting both
 * survived: "Sr. Software Engineer" vs "Sr Software Engineer", "ACME Ltd." vs
 * "ACME Ltd". That matters much more now the AI parser scrapes the same boards
 * the APIs already cover, where near-miss titles are the norm.
 */
/**
 * Normalised posting URL: fragment, query string and scheme removed, trailing
 * slash dropped.
 *
 * Aggregators re-list one page under many tracking parameters
 * (?utm_source=…, ?geoID=…), so comparing the raw URL treats the same posting as
 * several. 304 such rows survived a cleanup that matched on the exact URL.
 * Returns null when there is nothing usable, so the row is exempt from the
 * unique index rather than colliding with every other keyless row.
 */
export function urlKey(url: string | null | undefined): string | null {
  if (!url) return null;
  const k = url
    .split("#")[0]
    .split("?")[0]
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  return k || null;
}

export function dedupKey(title: string, company: string, country: string) {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  return `${n(title)}||${n(company)}||${n(country)}`;
}

export async function upsertIngestedJob(job: IngestJobInput) {
  // Same posting URL under a different externalId is the same posting. Freehire
  // re-lists a role with a lightly reworded title ("Senior Software Engineer
  // (Backend): Cards" -> "Senior Software Engineer Backend Cards"), which
  // changes its slug and therefore the externalId, so the title+company+country
  // check below cannot see it. The URL is the stable identity. This caught 113
  // groups / 174 rows on the deployed database.
  if (job.url) {
    const sameUrl = await prisma.job.findFirst({
      where: { url: job.url, NOT: { externalId: job.externalId } },
      select: { id: true },
    });
    if (sameUrl) return { isNew: false };
  }

  // Cross-source duplicate check. A posting already stored under a different
  // externalId is skipped, matched either on the normalised
  // title||company||country key — so punctuation and case variants collapse
  // together — or on the normalised URL, which catches the same page re-listed
  // under different tracking parameters.
  //
  // Unknown-company rows are included. Exempting them left 122 duplicates among
  // 593 postings: not knowing the employer is no reason to store one twice.
  const key = dedupKey(job.title, job.company, job.country);
  const uKey = urlKey(job.url);
  const existing = await prisma.job.findFirst({
    where: {
      OR: [{ dedupKey: key }, ...(uKey ? [{ urlKey: uKey }] : [])],
      NOT: { externalId: job.externalId },
    },
    select: { id: true },
  });
  // Already stored from another source — treat as seen, not new
  if (existing) return { isNew: false };

  // The findFirst above is a fast path, not a guarantee. Thirteen sources run
  // concurrently (runTieredSync), so two can both read "not present" and both
  // insert the same posting — the check cannot see a row that does not exist
  // yet. The unique indexes on dedupKey and urlKey settle that race in the
  // database, and P2002 here means the other writer won: treat it as seen, which
  // is exactly what the pre-check would have done a moment later.
  let createdJob;
  try {
    createdJob = await prisma.job.upsert({
        where: { externalId: job.externalId },
        create: {
        externalId: job.externalId,
        title: job.title,
        company: job.company,
        country: job.country,
        city: job.city,
        salaryMinUsd: job.salaryMinUsd,
        salaryMaxUsd: job.salaryMaxUsd,
        currency: job.currency ?? "USD",
        source: job.source,
        url: job.url,
        technologies: job.technologies,
        postedAt: job.postedAt,
        postedAtEstimated: job.postedAtEstimated ?? false,
        dedupKey: key,
        urlKey: uKey,
        },
        update: {
        title: job.title,
        company: job.company,
        country: job.country,
        city: job.city,
        // Recomputed on update so a title correction keeps the key in step.
        dedupKey: key,
        urlKey: uKey,
        // Coalesce to null (not undefined) so a re-parse that no longer finds a
        // salary clears a previously stored one, letting parser fixes propagate.
        salaryMinUsd: job.salaryMinUsd ?? null,
        salaryMaxUsd: job.salaryMaxUsd ?? null,
        url: job.url,
        technologies: job.technologies,
        postedAt: job.postedAt,
        postedAtEstimated: job.postedAtEstimated ?? false,
        },
      select: { id: true, createdAt: true, updatedAt: true },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { isNew: false };
    }
    throw error;
  }

  const isNew = createdJob.createdAt.getTime() === createdJob.updatedAt.getTime();

  for (const skillName of new Set(job.skills)) {
    // Technology only, at the point of storage. The platform reports a
    // technology gap and filters non-technology skills out of every read, so
    // storing them just accumulates rows nothing displays. Filtering here also
    // stops a cleanup being undone by the next sync six hours later.
    //
    // tier1 comes from the taxonomy rather than the Skill row, because the row
    // may not exist yet on first sighting.
    if (!isTechnologySkill(skillName, taxonomyTier1(skillName))) continue;
    const skill = await upsertSkillByName(skillName);
    await prisma.jobSkill.upsert({
      where: { jobId_skillId: { jobId: createdJob.id, skillId: skill.id } },
      create: { jobId: createdJob.id, skillId: skill.id, weight: 1 },
      update: {},
    });
  }

  return { isNew };
}

export type SyncStatus = "success" | "error" | "skipped";

/**
 * A source that has no API key configured is not broken, and reporting it as an
 * error is actively misleading — four of the five red rows on the Reports page
 * were only ever "no key set". `skipped` is that third state. SyncRun.status is a
 * free-form String, so this needs no migration.
 */
const NOT_CONFIGURED = /not configured|no api key|missing key|keys not configured/i;

export function isNotConfigured(errors: string[] | undefined): boolean {
  return Boolean(errors?.length) && errors!.every((e) => NOT_CONFIGURED.test(e));
}

export async function recordSyncRun(
  source: string,
  inserted: number,
  updated: number,
  status: SyncStatus,
  message?: string,
) {
  await prisma.syncRun.create({
    data: { source, inserted, updated, status, message },
  });
}

export type SyncResult = { inserted: number; updated: number; errors?: string[] };

export async function runSourceSync(
  source: string,
  fn: () => Promise<SyncResult>,
): Promise<SyncResult & { source: string }> {
  // All 13 sources run concurrently and the caller prints nothing until every
  // one has settled, so without these lines a sync looks frozen for its whole
  // duration — in CI that is indistinguishable from a hang, and the run gets
  // cancelled on suspicion. Log start and finish per source so the tail of the
  // log always shows what is still outstanding.
  const startedAt = Date.now();
  console.log(`[sync] ${source}: started`);
  const elapsed = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;

  try {
    const result = await fn();
    const hasErrors = (result.errors?.length ?? 0) > 0;
    const producedNothing = result.inserted === 0 && result.updated === 0;
    const status: SyncStatus = !hasErrors || !producedNothing
      ? "success"
      : isNotConfigured(result.errors)
        ? "skipped"
        : "error";
    await recordSyncRun(
      source,
      result.inserted,
      result.updated,
      status,
      result.errors?.join("; "),
    );
    console.log(
      `[sync] ${source}: ${status} in ${elapsed()} — ${result.inserted} new, ${result.updated} updated` +
        (hasErrors ? ` (${result.errors?.join("; ")})` : ""),
    );
    return { ...result, source };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    await recordSyncRun(source, 0, 0, "error", message);
    console.log(`[sync] ${source}: failed in ${elapsed()} — ${message}`);
    return { inserted: 0, updated: 0, source, errors: [message] };
  }
}

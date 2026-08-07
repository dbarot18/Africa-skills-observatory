import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { extractSkillsFromText as escoExtract } from "@/lib/esco-extractor";
import { parseSalaryToUsd } from "@/lib/salary";

/**
 * Upsert a Skill by its unique name, tolerant of concurrent creation.
 *
 * Job sources run in parallel (Promise.all in syncAllJobSources) and share one
 * skill namespace, so two sources can race to create the same new skill: both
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
  skills: string[];
};

function dedupKey(title: string, company: string, country: string) {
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

  // Cross-source duplicate check: if a known-company job with the same
  // title+company+country already exists under a different externalId, skip it.
  if (job.company !== "Unknown") {
    const key = dedupKey(job.title, job.company, job.country);
    const existing = await prisma.job.findFirst({
      where: {
        title: job.title,
        company: job.company,
        country: job.country,
        NOT: { externalId: job.externalId },
      },
      select: { id: true },
    });
    if (existing) {
      // Already stored from another source — treat as seen, not new
      void key;
      return { isNew: false };
    }
  }

  const createdJob = await prisma.job.upsert({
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
    },
    update: {
      title: job.title,
      company: job.company,
      country: job.country,
      city: job.city,
      // Coalesce to null (not undefined) so a re-parse that no longer finds a
      // salary clears a previously stored one, letting parser fixes propagate.
      salaryMinUsd: job.salaryMinUsd ?? null,
      salaryMaxUsd: job.salaryMaxUsd ?? null,
      url: job.url,
      technologies: job.technologies,
      postedAt: job.postedAt,
    },
    select: { id: true, createdAt: true, updatedAt: true },
  });

  const isNew = createdJob.createdAt.getTime() === createdJob.updatedAt.getTime();

  for (const skillName of new Set(job.skills)) {
    const skill = await upsertSkillByName(skillName);
    await prisma.jobSkill.upsert({
      where: { jobId_skillId: { jobId: createdJob.id, skillId: skill.id } },
      create: { jobId: createdJob.id, skillId: skill.id, weight: 1 },
      update: {},
    });
  }

  return { isNew };
}

export async function recordSyncRun(
  source: string,
  inserted: number,
  updated: number,
  status: "success" | "error",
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
    const status =
      hasErrors && result.inserted === 0 && result.updated === 0 ? "error" : "success";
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

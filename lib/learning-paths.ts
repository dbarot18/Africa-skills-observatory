import rulesJson from "./learning-paths/rules.json";
import { makeMatcher, type Rules } from "./learning-paths-match";
import { rulesFor } from "./learning-paths/content";
import { getVersion } from "./learning-paths/versions";
import { prisma } from "./prisma";

/**
 * Live job counts for the TEC learning paths (served at /api/learning-paths and
 * read by the learning-paths page, public/learning-paths/index.html).
 *
 * A posting belongs to a path by the rule in onet/scripts/learning_paths.py
 * (`in_path`, ported in ./learning-paths-match.ts from the exported rules): its
 * O*NET occupation code must start with one of the path's prefixes, its title
 * must match the path's pattern where it has one, and fallback paths take only
 * codes no specific path claims. The occupation comes from the "JobOccupation"
 * table, filled by onet/scripts/classify_live.py after each sync.
 *
 * On the 10,512 analysis postings these counts reproduce the analysis exactly
 * (onet/scripts/check_learning_paths_match.mts checks it).
 */

const BASE_RULES = rulesJson as Rules;

/**
 * The paths students see: the version faculty approved (faculty mode, lib/learning-paths/versions.ts).
 * A retired path's postings flow to the paths that would otherwise have taken them, and an added
 * path counts by its own rule. If the version store cannot be read, the generated rules (version 1).
 */
export async function publishedRules(): Promise<Rules> {
  try {
    return rulesFor((await getVersion("published")).content);
  } catch (error) {
    console.error("learning paths: published version unavailable, counting with the generated rules", error);
    return BASE_RULES;
  }
}

/** One row per distinct (occupation, title): path membership depends on nothing else. */
export async function liveGroups(): Promise<{ code: string; title: string; n: number }[]> {
  const groups = await prisma.$queryRaw<{ code: string; title: string; n: bigint }[]>`
    SELECT o."onetCode" AS code, j.title, count(*)::bigint AS n
    FROM "JobOccupation" o JOIN "Job" j ON j.id = o."jobId"
    WHERE o."onetCode" IS NOT NULL
    GROUP BY o."onetCode", j.title`;
  return groups.map((g) => ({ code: g.code, title: g.title, n: Number(g.n) }));
}

export type LearningPathCounts = {
  source: "dashboard";
  /** Every job posting in the database: the dashboard's own "total jobs". */
  totalJobs: number;
  /** Postings classified to an O*NET occupation. */
  classifiedJobs: number;
  /** Postings classified and judged to name no identifiable occupation. */
  unidentified: number;
  /** Postings the classifier has not reached yet (added since its last run). */
  awaitingClassification: number;
  /** Postings in at least one learning path. */
  inPaths: number;
  /** The newest posting write: the dashboard's "last updated". */
  lastUpdatedAt: string | null;
  /** The newest classification. */
  classifiedAt: string | null;
  paths: Record<string, number>;
  /** Postings per career area, each posting counted once even when it fits two paths. */
  areas: Record<string, number>;
  snapshot: { postings: number; label: string };
};

export async function learningPathCounts(rulesIn?: Rules): Promise<LearningPathCounts> {
  const rules = rulesIn ?? (await publishedRules());
  const matcher = makeMatcher(rules);
  const [totalJobs, lastSync, stats, groups] = await Promise.all([
    prisma.job.count(),
    prisma.job.findFirst({ orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
    prisma.$queryRaw<{ classified: bigint; identified: bigint; last: Date | null }[]>`
      SELECT count(*)::bigint AS classified, count("onetCode")::bigint AS identified, max("decidedAt") AS last
      FROM "JobOccupation"`,
    liveGroups(),
  ]);
  const { paths, areas, inPaths } = matcher.count(groups);
  const classified = Number(stats[0]?.classified ?? 0);
  const identified = Number(stats[0]?.identified ?? 0);
  return {
    source: "dashboard",
    totalJobs,
    classifiedJobs: identified,
    unidentified: classified - identified,
    awaitingClassification: Math.max(0, totalJobs - classified),
    inPaths,
    lastUpdatedAt: lastSync?.updatedAt.toISOString() ?? null,
    classifiedAt: stats[0]?.last ? new Date(stats[0].last).toISOString() : null,
    paths,
    areas,
    snapshot: BASE_RULES.snapshot,
  };
}

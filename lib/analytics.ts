import { prisma } from "@/lib/prisma";
import { categorizeSkill, TECH_KEYWORDS } from "@/lib/skill-categories";
import {
  COUNTRY_CURRICULA,
  getCurriculumCoverage,
  programCoverageOf,
  totalSupplyWeight,
} from "@/lib/syllabus-data";

const MS_DAY = 24 * 60 * 60 * 1000;

export function growthPct(recent: number, prior: number): number | null {
  // No meaningful % when the prior window is empty — avoid fake +100% / +600% swings.
  if (prior <= 0) return null;
  const pct = Number((((recent - prior) / prior) * 100).toFixed(1));
  // Tiny baselines produce absurd percentages; treat as unavailable for display.
  if (!Number.isFinite(pct) || Math.abs(pct) > 300) return null;
  return pct;
}

export async function getSkillMentionsInPeriod(
  where: Record<string, unknown>,
  from: Date,
  to: Date,
) {
  // Filter through the relation instead of an IN(...) list of job IDs, which
  // exceeds SQLite's bound-parameter limit on large datasets.
  const mentions = await prisma.jobSkill.groupBy({
    by: ["skillId"],
    where: { job: { ...where, postedAt: { gte: from, lt: to } } },
    _count: { skillId: true },
  });
  if (mentions.length === 0) return new Map<string, number>();

  const skills = await prisma.skill.findMany({
    where: { id: { in: mentions.map((m) => m.skillId) } },
    select: { id: true, name: true },
  });
  const nameMap = new Map(skills.map((s) => [s.id, s.name]));

  const result = new Map<string, number>();
  for (const row of mentions) {
    const name = nameMap.get(row.skillId);
    if (name) result.set(name, row._count.skillId);
  }
  return result;
}

export async function getEmergingTechnologies(where: Record<string, unknown>) {
  const now = Date.now();
  const recentFrom = new Date(now - 30 * MS_DAY);
  const priorFrom = new Date(now - 60 * MS_DAY);

  const [recent, prior] = await Promise.all([
    getSkillMentionsInPeriod(where, recentFrom, new Date(now)),
    getSkillMentionsInPeriod(where, priorFrom, recentFrom),
  ]);

  const candidates = new Set<string>([...recent.keys(), ...prior.keys(), ...TECH_KEYWORDS]);
  const ranked = [...candidates]
    .map((name) => {
      const recentCount = recent.get(name) ?? 0;
      const priorCount = prior.get(name) ?? 0;
      const growth = growthPct(recentCount, priorCount) ?? 0;
      return { name, growthPct: growth, recentCount, priorCount };
    })
    .filter((item) => item.recentCount > 0 || item.priorCount > 0)
    .sort((a, b) => b.growthPct - a.growthPct || b.recentCount - a.recentCount)
    .slice(0, 8);

  return ranked.length > 0 ? ranked : TECH_KEYWORDS.map((name) => ({
    name,
    growthPct: 0,
    recentCount: 0,
    priorCount: 0,
  })).slice(0, 5);
}

/**
 * Share of categorized skill mentions per category. This is a DEMAND MIX — it
 * describes what employers ask for. It is NOT a gap: no curriculum supply enters
 * this calculation. A real gap requires a curriculum, which only exists for the
 * countries in COUNTRY_CURRICULA — see getSyllabusGap.
 */
export async function getDemandMix(
  where: Record<string, unknown>,
  totalJobs: number,
) {
  const topSkills = await prisma.jobSkill.groupBy({
    by: ["skillId"],
    where: { job: where },
    _count: { skillId: true },
    orderBy: { _count: { skillId: "desc" } },
    take: 50,
  });

  const skills = await prisma.skill.findMany({
    where: { id: { in: topSkills.map((s) => s.skillId) } },
    select: { id: true, name: true },
  });
  const nameMap = new Map(skills.map((s) => [s.id, s.name]));

  const categoryDemand: Record<string, number> = {
    technical: 0,
    digital: 0,
    soft: 0,
    business: 0,
  };

  for (const row of topSkills) {
    const name = nameMap.get(row.skillId);
    if (!name) continue;
    const cat = categorizeSkill(name);
    if (cat !== "other") categoryDemand[cat] += row._count.skillId;
  }

  const totalDemand = Object.values(categoryDemand).reduce((a, b) => a + b, 0) || 1;
  const shares = {
    technical: Math.round((categoryDemand.technical / totalDemand) * 100),
    digital: Math.round((categoryDemand.digital / totalDemand) * 100),
    soft: Math.round((categoryDemand.soft / totalDemand) * 100),
    business: Math.round((categoryDemand.business / totalDemand) * 100),
  };

  // Demand concentration: how much of demand sits in the largest category.
  const topCategoryShare = Math.max(shares.technical, shares.digital, shares.soft, shares.business);

  return { ...shares, topCategoryShare, totalJobs };
}

export type SkillGapRow = {
  skill: string;
  tier1: string;
  mentions: number;
  demandPct: number;  // skill's share of total job-skill mentions (0-100)
  /** Share of the country's total curriculum weight. NULL when the source publishes no weights. */
  supplyPct: number | null;
  /** Raw weight in the country's own unit — not cross-country comparable. Null if unweighted. */
  supplyWeight: number | null;
  /** % of the country's programmes teaching it; null for course-granularity sources. */
  programCoverage: number | null;
  /** demandPct - supplyPct. NULL when there is no supply share to subtract. */
  gapScore: number | null;
  /** Whether the curriculum names this skill at all. Independent of whether it is weighted. */
  present: boolean;
  evidence: string[]; // what in the source document backs the supply figure
};

export type SyllabusGapResult = {
  country: string;
  source: string;
  sourceFile?: string;
  supplyUnit: string;
  weighting: "weighted" | "presence-only";
  granularity: "programme" | "course";
  coverageNote: string;
  unmappedWeight: number;
  unmappedNote?: string;
  unmappedSupplyPct: number; // share of curriculum weight the taxonomy cannot match
  statedButUnweighted?: { skills: string[]; note: string };
  programNames: string[];
  totalPrograms: number;
  /** What one of `totalPrograms` is — "programme" is wrong for most sources. */
  programUnit: string;
  programUnitPlural?: string;
  coverageRate: number;   // mention-weighted curriculum coverage
  gapRate: number;        // 100 - coverageRate
  /** 0.5 * sum|gapScore| — total variation distance (0-100). NULL for presence-only sources. */
  gapIndex: number | null;
  allSkills: SkillGapRow[];      // all skills, sorted by mentions desc
  gapSkills: SkillGapRow[];      // skills with gapScore > 0, sorted by gapScore desc
  coveredSkills: SkillGapRow[];  // skills with supplyPct > 0, sorted by supplyPct desc
  totalMentions: number;
};

export async function getSyllabusGap(
  country: string,
  where: Record<string, unknown>,
): Promise<SyllabusGapResult | null> {
  const curriculum = COUNTRY_CURRICULA[country];
  if (!curriculum) return null;

  const jobCount = await prisma.job.count({ where });
  if (jobCount === 0) return null;

  // Filter through the relation instead of an IN(...) list of job IDs, which
  // exceeds SQLite's bound-parameter limit on large datasets.
  const skillRows = await prisma.jobSkill.groupBy({
    by: ["skillId"],
    where: { job: where },
    _count: { skillId: true },
    orderBy: { _count: { skillId: "desc" } },
  });

  const skillRecords = await prisma.skill.findMany({
    where: { id: { in: skillRows.map((r) => r.skillId) } },
    select: { id: true, name: true, tier1: true },
  });
  const skillMap = new Map(skillRecords.map((s) => [s.id, s]));

  const totalMentions = skillRows.reduce((s, r) => s + r._count.skillId, 0) || 1;

  // Demand is a skill's share of all mentions; supply is its share of the whole
  // curriculum's weight. Both sum to 100 across their own universe, so
  // subtracting them compares like with like. Using programme breadth instead
  // (programs.length / totalPrograms) mixes units and swamps the result.
  const totalWeight = totalSupplyWeight(curriculum) || 1;

  const allSkills: SkillGapRow[] = [];
  let coveredMentions = 0;
  const matchedCurriculumSkills = new Set<string>();
  // The taxonomy contains case-variant duplicates ("Machine Learning" and
  // "Machine learning" are separate Skill rows). Both match the same curriculum
  // entry case-insensitively, so without this the entry's weight is counted once
  // per variant and the supply side sums past 100%. skillRows is ordered by
  // mentions desc, so the weight lands on the variant employers actually use.
  const claimedEntries = new Set<string>();

  for (const row of skillRows) {
    const rec = skillMap.get(row.skillId);
    if (!rec) continue;
    const mentions = row._count.skillId;
    const demandPct = Number(((mentions / totalMentions) * 100).toFixed(1));
    const { programCoverage, weight, present, evidence } = getCurriculumCoverage(
      rec.name,
      curriculum,
    );
    const key = rec.name.toLowerCase();
    // A duplicate variant is still taught — it just must not re-bank the weight.
    const alreadyClaimed = present && claimedEntries.has(key);
    if (present) {
      coveredMentions += mentions;
      matchedCurriculumSkills.add(key);
      claimedEntries.add(key);
    }
    // Presence-only sources publish no emphasis, so there is no supply share and
    // no gap score to compute — null, never 0. Coverage above is still real.
    const effectiveWeight = alreadyClaimed || weight === null ? null : weight;
    const supplyPct =
      effectiveWeight === null ? null : Number(((effectiveWeight / totalWeight) * 100).toFixed(1));
    const gapScore = supplyPct === null ? null : Number((demandPct - supplyPct).toFixed(1));
    allSkills.push({
      skill: rec.name,
      tier1: rec.tier1 ?? "other",
      mentions,
      demandPct,
      supplyPct,
      supplyWeight: effectiveWeight,
      programCoverage,
      gapScore,
      present,
      evidence,
    });
  }

  // A curriculum skill with no demand is over-taught, not absent. Omitting these
  // rows would drop the negative half of the distribution and stop the per-skill
  // gaps summing to zero.
  for (const entry of curriculum.curriculum) {
    if (matchedCurriculumSkills.has(entry.skill.toLowerCase())) continue;
    const supplyPct =
      entry.weight === null ? null : Number(((entry.weight / totalWeight) * 100).toFixed(1));
    allSkills.push({
      skill: entry.skill,
      tier1: "other",
      mentions: 0,
      demandPct: 0,
      supplyPct,
      supplyWeight: entry.weight,
      programCoverage: programCoverageOf(entry, curriculum),
      gapScore: supplyPct === null ? null : Number((0 - supplyPct).toFixed(1)),
      present: true,
      evidence: entry.evidence,
    });
  }

  const coverageRate = Math.round((coveredMentions / totalMentions) * 100);

  // Total variation distance: the share of curriculum emphasis that would have
  // to be reallocated to match demand. Relative mismatch, not absolute shortfall.
  //
  // Curriculum weight the taxonomy cannot map has no row of its own, but it is
  // still supply carrying zero demand. Including it keeps the supply side
  // summing to 100 — without it the two distributions have different totals and
  // the distance is understated.
  const unmappedSupplyPct = (curriculum.unmappedWeight / totalWeight) * 100;
  // A presence-only source has no emphasis distribution, so there is no distance
  // between two distributions to measure. Null, not zero — zero would read as
  // "curriculum emphasis already matches demand perfectly".
  const gapIndex =
    curriculum.weighting === "presence-only"
      ? null
      : Number(
          (
            0.5 *
            (allSkills.reduce((sum, r) => sum + Math.abs(r.gapScore ?? 0), 0) + unmappedSupplyPct)
          ).toFixed(1),
        );

  const gapSkills = allSkills
    .filter((r) => (r.gapScore ?? 0) > 0)
    .sort((a, b) => (b.gapScore ?? 0) - (a.gapScore ?? 0));

  // For presence-only sources "covered" is presence, not a positive share.
  const coveredSkills = allSkills
    .filter((r) => (curriculum.weighting === "presence-only" ? r.present : (r.supplyPct ?? 0) > 0))
    .sort((a, b) => (b.supplyPct ?? 0) - (a.supplyPct ?? 0) || b.demandPct - a.demandPct);

  return {
    country,
    source: curriculum.source,
    sourceFile: curriculum.sourceFile,
    supplyUnit: curriculum.supplyUnit,
    weighting: curriculum.weighting,
    granularity: curriculum.granularity,
    coverageNote: curriculum.coverageNote,
    unmappedWeight: curriculum.unmappedWeight,
    unmappedNote: curriculum.unmappedNote,
    unmappedSupplyPct: Number(unmappedSupplyPct.toFixed(1)),
    statedButUnweighted: curriculum.statedButUnweighted,
    programNames: curriculum.programNames,
    totalPrograms: curriculum.totalPrograms,
    programUnit: curriculum.programUnit,
    programUnitPlural: curriculum.programUnitPlural,
    coverageRate,
    gapRate: 100 - coverageRate,
    gapIndex,
    allSkills,
    gapSkills,
    coveredSkills,
    totalMentions,
  };
}

// NOTE: there is deliberately no getDemandVsSupply() and no getWeeklyGapTrend()
// here. Both previously used *older job postings* as a stand-in for labour or
// curriculum supply, which is not supply of anything — it is the same demand
// signal shifted in time. Supply comes only from a country's curriculum
// (COUNTRY_CURRICULA); where that is absent the site shows nothing rather than a
// proxy. A weekly gap trend would likewise need a dated curriculum series, and
// no country has one — CCMAS 2022 is a single snapshot.

export async function generateInsights(
  where: Record<string, unknown>,
  jobsLast30Days: number,
  topSkillName: string | undefined,
  avgSalary: number,
) {
  const insights: { icon: string; text: string; href: string }[] = [];

  const dataRoles = await prisma.job.count({
    where: {
      ...where,
      OR: [
        { title: { contains: "Data" } },
        { title: { contains: "Analyst" } },
      ],
    },
  });

  if (dataRoles > 0) {
    insights.push({
      icon: "chart",
      text: `Data and analyst roles represent ${dataRoles} active postings in the current dataset.`,
      href: "/jobs",
    });
  }

  if (topSkillName) {
    insights.push({
      icon: "excel",
      text: `${topSkillName} is the most frequently requested skill across tracked job postings.`,
      href: "/skills",
    });
  }

  const aiJobs = await prisma.job.count({
    where: {
      ...where,
      OR: [
        { title: { contains: "AI" } },
        { technologies: { contains: "ai" } },
        { title: { contains: "Machine Learning" } },
      ],
    },
  });

  if (aiJobs > 0) {
    insights.push({
      icon: "ai",
      text: `${aiJobs} postings reference AI or machine learning capabilities.`,
      href: "/tech",
    });
  }

  insights.push({
    icon: "salary",
    text: `Average posted salary is ${avgSalary > 0 ? `$${avgSalary.toLocaleString()}` : "not widely disclosed"} across current postings.`,
    href: "/salary",
  });

  if (insights.length < 4) {
    insights.push({
      icon: "chart",
      text: `${jobsLast30Days} job postings ingested in the last 30 days across current filters.`,
      href: "/",
    });
  }

  return insights.slice(0, 4);
}

export async function generateAlerts(
  where: Record<string, unknown>,
  demandMix: { topCategoryShare: number; technical: number },
  emerging: { name: string; growthPct: number }[],
) {
  const alerts: { type: "warning" | "info" | "trend"; text: string; time: string; href: string }[] = [];

  if (demandMix.topCategoryShare >= 50) {
    alerts.push({
      type: "warning",
      text: `Demand is concentrated: the top skill category accounts for ${demandMix.topCategoryShare}% of categorized skill mentions.`,
      time: "Based on current postings",
      href: "/gaps",
    });
  }

  const topEmerging = emerging.find((e) => e.growthPct > 20);
  if (topEmerging) {
    alerts.push({
      type: "info",
      text: `Emerging demand detected: ${topEmerging.name} (+${topEmerging.growthPct}% vs prior 30 days).`,
      time: "Recently",
      href: "/tech",
    });
  }

  const recentJobs = await prisma.job.findMany({
    where,
    orderBy: { postedAt: "desc" },
    take: 1,
    select: { postedAt: true, country: true, title: true },
  });

  if (recentJobs[0]) {
    const hoursAgo = Math.round((Date.now() - recentJobs[0].postedAt.getTime()) / (1000 * 60 * 60));
    alerts.push({
      type: "trend",
      text: `Latest ingestion: "${recentJobs[0].title}" in ${recentJobs[0].country}.`,
      time: hoursAgo < 1 ? "Just now" : hoursAgo < 24 ? `${hoursAgo}h ago` : `${Math.round(hoursAgo / 24)}d ago`,
      href: "/jobs",
    });
  }

  if (demandMix.technical >= 40) {
    alerts.push({
      type: "info",
      text: `Technical skills are ${demandMix.technical}% of categorized demand — employers are hiring heavily for tech capabilities.`,
      time: "Based on current postings",
      href: "/gaps",
    });
  }

  return alerts.slice(0, 6);
}

export type WeeklyPoint = { weekStart: string; weekEnd: string; value: number };

export async function getWeeklyJobTrend(where: Record<string, unknown>, weeks = 8): Promise<WeeklyPoint[]> {
  const points: WeeklyPoint[] = [];
  const now = Date.now();
  for (let i = weeks - 1; i >= 0; i--) {
    const end = new Date(now - i * 7 * MS_DAY);
    const start = new Date(end.getTime() - 7 * MS_DAY);
    const count = await prisma.job.count({
      where: { ...where, postedAt: { gte: start, lt: end } },
    });
    points.push({ weekStart: start.toISOString(), weekEnd: end.toISOString(), value: count });
  }
  return points;
}

export async function getWeeklyCompanyTrend(where: Record<string, unknown>, weeks = 8): Promise<WeeklyPoint[]> {
  const points: WeeklyPoint[] = [];
  const now = Date.now();
  for (let i = weeks - 1; i >= 0; i--) {
    const end = new Date(now - i * 7 * MS_DAY);
    const start = new Date(end.getTime() - 7 * MS_DAY);
    const companies = await prisma.job.findMany({
      where: { ...where, postedAt: { gte: start, lt: end } },
      distinct: ["company"],
      select: { company: true },
    });
    points.push({ weekStart: start.toISOString(), weekEnd: end.toISOString(), value: companies.length });
  }
  return points;
}

export async function getWeeklySkillTrend(where: Record<string, unknown>, weeks = 8): Promise<WeeklyPoint[]> {
  const points: WeeklyPoint[] = [];
  const now = Date.now();
  for (let i = weeks - 1; i >= 0; i--) {
    const end = new Date(now - i * 7 * MS_DAY);
    const start = new Date(end.getTime() - 7 * MS_DAY);
    const skills = await prisma.jobSkill.groupBy({
      by: ["skillId"],
      where: { job: { ...where, postedAt: { gte: start, lt: end } } },
    });
    points.push({ weekStart: start.toISOString(), weekEnd: end.toISOString(), value: skills.length });
  }
  return points;
}

export async function getWeeklySalaryTrend(where: Record<string, unknown>, weeks = 8): Promise<WeeklyPoint[]> {
  const points: WeeklyPoint[] = [];
  const now = Date.now();
  for (let i = weeks - 1; i >= 0; i--) {
    const end = new Date(now - i * 7 * MS_DAY);
    const start = new Date(end.getTime() - 7 * MS_DAY);
    const avg = await prisma.job.aggregate({
      where: { ...where, postedAt: { gte: start, lt: end }, salaryMinUsd: { not: null } },
      _avg: { salaryMinUsd: true },
    });
    points.push({ weekStart: start.toISOString(), weekEnd: end.toISOString(), value: Math.round(avg._avg.salaryMinUsd ?? 0) });
  }
  return points;
}

/**
 * Employer demand, derived entirely from Job.company.
 *
 * Two things this deliberately does NOT do:
 *
 * 1. No pay-by-employer. Only ~1.7% of postings disclose a salary at all, and
 *    the largest employers disclose none — ranking them by pay would be built
 *    on a handful of rows. Coverage is reported instead so the absence is
 *    visible rather than implied.
 * 2. No industry, size, or rating. The database stores a company NAME and
 *    nothing else; there is no employer reference data behind it.
 *
 * Names are merged on a normalised key because one source (Freehire) emits
 * lowercase slugs: "standardbankgroup" and "Standard Bank Group" are the same
 * employer and were splitting 162 postings across two rows. This is the same
 * class of defect as invariant 9 in the skill taxonomy.
 */
export type EmployerRow = {
  employer: string;
  postings: number;
  demandPct: number;
  countries: number;
  topSkills: string[];
  /** How many raw spellings merged into this row; >1 means normalisation fired. */
  variantsMerged: number;
};

export type EmployerInsights = {
  namedEmployers: number;
  namedPostings: number;
  unknownPostings: number;
  unknownPct: number;
  /** Share of NAMED postings from the ten largest employers — demand concentration. */
  top10SharePct: number;
  singlePostingEmployers: number;
  mergedNameCount: number;
  salaryDisclosure: { withSalary: number; total: number; pct: number };
  rows: EmployerRow[];
};

/** Collapses spelling variants: case, spacing, punctuation. */
function employerKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Prefers the most human-readable spelling of a merged employer: one with
 * internal capitals or spaces ("Standard Bank Group") over a slug
 * ("standardbankgroup"), then the most frequent.
 */
function bestDisplayName(variants: { name: string; postings: number }[]): string {
  return [...variants].sort((a, b) => {
    const score = (s: string) => (/[A-Z]/.test(s) ? 2 : 0) + (/[\s.]/.test(s) ? 1 : 0);
    const diff = score(b.name) - score(a.name);
    return diff !== 0 ? diff : b.postings - a.postings;
  })[0].name;
}

const UNKNOWN_EMPLOYER = "Unknown";
const TOP_EMPLOYERS = 15;

export async function getEmployerInsights(
  where: Record<string, unknown>,
  totalJobs: number,
): Promise<EmployerInsights> {
  // One pass gives both posting counts and country reach per raw name.
  const [byCompanyCountry, withSalary] = await Promise.all([
    prisma.job.groupBy({
      by: ["company", "country"],
      where,
      _count: { _all: true },
    }),
    prisma.job.count({ where: { ...where, salaryMinUsd: { not: null } } }),
  ]);

  const merged = new Map<
    string,
    { variants: Map<string, number>; countries: Set<string>; postings: number }
  >();
  let unknownPostings = 0;

  for (const row of byCompanyCountry) {
    const name = row.company?.trim() ?? "";
    const n = row._count._all;
    if (!name || name === UNKNOWN_EMPLOYER) {
      unknownPostings += n;
      continue;
    }
    const key = employerKey(name);
    if (!key) {
      unknownPostings += n;
      continue;
    }
    const entry = merged.get(key) ?? { variants: new Map(), countries: new Set(), postings: 0 };
    entry.variants.set(name, (entry.variants.get(name) ?? 0) + n);
    entry.countries.add(row.country);
    entry.postings += n;
    merged.set(key, entry);
  }

  const namedPostings = totalJobs - unknownPostings;
  const ranked = [...merged.values()].sort((a, b) => b.postings - a.postings);
  const top = ranked.slice(0, TOP_EMPLOYERS);

  // Skills for the top employers only — the full join across 2,000+ employers
  // would be far more data than the page shows.
  const topRawNames = top.flatMap((e) => [...e.variants.keys()]);
  const skillLinks = topRawNames.length
    ? await prisma.jobSkill.findMany({
        where: { job: { ...where, company: { in: topRawNames } } },
        select: { job: { select: { company: true } }, skill: { select: { name: true } } },
      })
    : [];

  const skillsByEmployer = new Map<string, Map<string, number>>();
  for (const link of skillLinks) {
    const key = employerKey(link.job.company ?? "");
    if (!key) continue;
    const counts = skillsByEmployer.get(key) ?? new Map<string, number>();
    counts.set(link.skill.name, (counts.get(link.skill.name) ?? 0) + 1);
    skillsByEmployer.set(key, counts);
  }

  const rows: EmployerRow[] = top.map((entry) => {
    const variants = [...entry.variants.entries()].map(([name, postings]) => ({ name, postings }));
    const key = employerKey(variants[0].name);
    const skills = [...(skillsByEmployer.get(key) ?? new Map<string, number>()).entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name]) => name);
    return {
      employer: bestDisplayName(variants),
      postings: entry.postings,
      demandPct: namedPostings ? Number(((entry.postings / namedPostings) * 100).toFixed(1)) : 0,
      countries: entry.countries.size,
      topSkills: skills,
      variantsMerged: variants.length,
    };
  });

  const top10 = ranked.slice(0, 10).reduce((sum, e) => sum + e.postings, 0);

  return {
    namedEmployers: merged.size,
    namedPostings,
    unknownPostings,
    unknownPct: totalJobs ? Number(((unknownPostings / totalJobs) * 100).toFixed(1)) : 0,
    top10SharePct: namedPostings ? Number(((top10 / namedPostings) * 100).toFixed(1)) : 0,
    singlePostingEmployers: ranked.filter((e) => e.postings === 1).length,
    mergedNameCount: ranked.filter((e) => e.variants.size > 1).length,
    salaryDisclosure: {
      withSalary,
      total: totalJobs,
      pct: totalJobs ? Number(((withSalary / totalJobs) * 100).toFixed(1)) : 0,
    },
    rows,
  };
}

/**
 * Proactive insights, detected in code.
 *
 * The model does not discover anything here. Every candidate below is produced by
 * a threshold over figures that existing analytics functions computed, and each
 * ships a deterministic `fallbackSentence`. The model's only job — in
 * `narrateInsights` — is to phrase a candidate more readably, using figures it was
 * handed. It cannot introduce a number, and if its wording fails verification the
 * fallback sentence is shown instead.
 *
 * This is DataSTORM's (arXiv 2604.06474) discover -> validate -> narrate with the
 * first two stages moved entirely into code, because "discover" is exactly where
 * an LLM would invent a finding. It also answers InsightEval's (arXiv 2511.22884)
 * complaint about redundant insights: candidates are deduped by dimension and
 * capped, and the ordering is stable so the panel does not reshuffle on refresh
 * and read as new findings.
 *
 * Every detector is a pure function of a snapshot, so the whole panel is testable
 * offline without a database.
 */

import { getDemandMix, getEmergingTechnologies, getEmployerInsights, getSyllabusGap } from "@/lib/analytics";
import { getTopSkills } from "@/lib/dashboard-data";
import { COUNTRY_CURRICULA } from "@/lib/syllabus-data";
import { prisma } from "@/lib/prisma";

export type InsightFigure = {
  id: string;
  label: string;
  value: number | null;
  valueText: string;
  unit: string;
  from: string;
};

export type InsightCandidate = {
  id: string;
  family: "demand" | "curriculum" | "trend" | "employers" | "quality";
  /** Dedup key — at most one candidate per dimension survives curation. */
  dimension: string;
  severity: "info" | "notable" | "caveat";
  /** How far past this rule's own threshold, normalised. Used only for ranking. */
  strength: number;
  figures: InsightFigure[];
  /** Deterministic prose. Shown verbatim when no model is configured. */
  fallbackSentence: string;
  /** The rule that fired, so the panel can show why. */
  detectedBy: string;
  href: string;
};

export type InsightSnapshot = {
  country: string;
  totalJobs: number;
  topSkills: { name: string; tier1: string; demandPct: number; mentions: number }[];
  demandMix: { technical: number; digital: number; soft: number; business: number; topCategoryShare: number };
  emerging: { name: string; growthPct: number | null; recentCount: number; priorCount: number }[];
  employers: {
    top10SharePct: number;
    singlePostingEmployers: number;
    namedEmployers: number;
    unknownPct: number;
    salaryDisclosure: { withSalary: number; total: number; pct: number };
  };
  gap: {
    country: string;
    coverageRate: number;
    weighting: string;
    supplyUnit: string;
    unmappedSupplyPct: number | null;
    statedButUnweighted: { skills: string[]; note: string } | null;
    topGapSkill: { skill: string; demandPct: number; supplyPct: number | null; gapScore: number | null } | null;
    mostOverTaught: { skill: string; demandPct: number; supplyPct: number | null; gapScore: number | null } | null;
  } | null;
};

/** Postings below this make every share unstable — warn, never smooth (Rwanda precedent). */
const WEAK_SAMPLE = 200;
/** A growth figure over a tiny base is noise, not a trend. */
const MIN_RECENT_COUNT = 5;

function fmt(value: number, decimals = 1): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(decimals);
}

function figure(
  id: string,
  label: string,
  value: number | null,
  unit: string,
  from: string,
): InsightFigure {
  return {
    id,
    label,
    value,
    // Null renders as an em dash, never as zero (CLAUDE.md rule 5).
    valueText: value === null ? "—" : fmt(value),
    unit,
    from,
  };
}

export function detectInsightCandidates(snapshot: InsightSnapshot): InsightCandidate[] {
  const out: InsightCandidate[] = [];
  const { country, totalJobs } = snapshot;
  const scope = country === "All Countries" ? "across all countries" : `in ${country}`;

  // An empty slice produces no insights at all. "0 postings are concentrated in
  // technical skills" is not a finding.
  if (totalJobs === 0) return out;

  const weak = totalJobs < WEAK_SAMPLE;
  const weakNote = weak
    ? ` Based on only ${totalJobs} postings, so treat the share as indicative.`
    : "";

  // --- demand ---------------------------------------------------------------
  if (snapshot.demandMix.topCategoryShare >= 50) {
    const share = snapshot.demandMix.topCategoryShare;
    out.push({
      id: "category-concentration",
      family: "demand",
      dimension: "category-mix",
      severity: weak ? "caveat" : "notable",
      strength: Math.min((share - 50) / 50, 1),
      figures: [figure("f1", "Top category share", share, "% of categorised skill mentions", "getDemandMix")],
      fallbackSentence:
        `Demand ${scope} is concentrated: one skill category accounts for ${fmt(share)}% of categorised ` +
        `skill mentions. This is demand mix, not a gap.${weakNote}`,
      detectedBy: "demandMix.topCategoryShare >= 50",
      href: "/gaps",
    });
  }

  const [first, second] = snapshot.topSkills;
  if (first && second && first.demandPct - second.demandPct >= 3) {
    out.push({
      id: `top-skill-lead:${first.name}`,
      family: "demand",
      dimension: `skill:${first.name}`,
      severity: "info",
      strength: Math.min((first.demandPct - second.demandPct) / 20, 1),
      figures: [
        figure("f1", `${first.name} share`, first.demandPct, "% of skill mentions", "getTopSkills"),
        figure("f2", `${second.name} share`, second.demandPct, "% of skill mentions", "getTopSkills"),
        figure("f3", `${first.name} mentions`, first.mentions, "postings", "getTopSkills"),
      ],
      fallbackSentence:
        `${first.name} leads demand ${scope} at ${fmt(first.demandPct)}% of skill mentions ` +
        `(${first.mentions} postings), ahead of ${second.name} at ${fmt(second.demandPct)}%.${weakNote}`,
      detectedBy: "topSkills[0].demandPct - topSkills[1].demandPct >= 3",
      href: "/",
    });
  }

  // --- trend ----------------------------------------------------------------
  for (const tech of snapshot.emerging) {
    // A null growth is "not comparable" and must never become a candidate; a tiny
    // recent count makes a large percentage meaningless.
    if (tech.growthPct === null || tech.growthPct <= 20) continue;
    if (tech.recentCount < MIN_RECENT_COUNT) continue;
    out.push({
      id: `emerging:${tech.name}`,
      family: "trend",
      dimension: `skill:${tech.name}`,
      severity: "notable",
      strength: Math.min(tech.growthPct / 200, 1),
      figures: [
        figure("f1", `${tech.name} growth`, tech.growthPct, "% vs prior 30 days", "getEmergingTechnologies"),
        figure("f2", "Mentions, last 30 days", tech.recentCount, "postings", "getEmergingTechnologies"),
        figure("f3", "Mentions, prior 30 days", tech.priorCount, "postings", "getEmergingTechnologies"),
      ],
      fallbackSentence:
        `${tech.name} is rising ${scope}: ${tech.recentCount} mentions in the last 30 days against ` +
        `${tech.priorCount} in the 30 before, up ${fmt(tech.growthPct)}%.`,
      detectedBy: `growthPct > 20 and recentCount >= ${MIN_RECENT_COUNT}`,
      href: "/tech",
    });
  }

  // --- employers ------------------------------------------------------------
  if (snapshot.employers.top10SharePct >= 40) {
    const share = snapshot.employers.top10SharePct;
    out.push({
      id: "employer-concentration",
      family: "employers",
      dimension: "employer-concentration",
      severity: "notable",
      strength: Math.min((share - 40) / 60, 1),
      figures: [
        figure("f1", "Top 10 employer share", share, "% of postings", "getEmployerInsights"),
        figure("f2", "Named employers", snapshot.employers.namedEmployers, "employers", "getEmployerInsights"),
      ],
      fallbackSentence:
        `Hiring ${scope} is concentrated: the ten largest employers account for ${fmt(share)}% of ` +
        `postings across ${snapshot.employers.namedEmployers} named employers.`,
      detectedBy: "employerInsights.top10SharePct >= 40",
      href: "/employers",
    });
  }

  // --- data quality ---------------------------------------------------------
  if (snapshot.employers.salaryDisclosure.pct < 5) {
    const disclosure = snapshot.employers.salaryDisclosure;
    out.push({
      id: "salary-coverage",
      family: "quality",
      dimension: "salary-coverage",
      severity: "caveat",
      strength: 1 - disclosure.pct / 5,
      figures: [
        figure("f1", "Postings with a salary", disclosure.withSalary, "postings", "getEmployerInsights"),
        figure("f2", "Postings in scope", disclosure.total, "postings", "getEmployerInsights"),
        figure("f3", "Disclosure rate", disclosure.pct, "% of postings", "getEmployerInsights"),
      ],
      fallbackSentence:
        `Pay data ${scope} is thin: only ${disclosure.withSalary} of ${disclosure.total} postings ` +
        `(${fmt(disclosure.pct)}%) state a salary, so any average rests on that subset alone.`,
      detectedBy: "salaryDisclosure.pct < 5",
      href: "/salary",
    });
  }

  // --- curriculum -----------------------------------------------------------
  // Only ever fires when a curriculum was actually ingested. No curriculum means
  // unknown, and an insight would imply a finding (CLAUDE.md rule 1).
  const gap = snapshot.gap;
  if (gap) {
    const presenceOnly = gap.weighting === "presence-only";

    out.push({
      id: `coverage:${gap.country}`,
      family: "curriculum",
      dimension: `curriculum:${gap.country}`,
      severity: "notable",
      strength: 1 - gap.coverageRate / 100,
      figures: [figure("f1", `${gap.country} curriculum coverage`, gap.coverageRate, "% of demand mentions", "getSyllabusGap")],
      fallbackSentence:
        `The ${gap.country} curriculum covers ${fmt(gap.coverageRate)}% of skill demand measured here. ` +
        `Coverage is scope-sensitive: a narrow curriculum measured against all-sector postings reads low ` +
        `for scope reasons as much as any shortfall.`,
      detectedBy: "curriculum ingested for this country",
      href: "/gaps",
    });

    if (presenceOnly) {
      // The limitation IS the insight. Carries no supply number at all (rule 11).
      out.push({
        id: `presence-only:${gap.country}`,
        family: "curriculum",
        dimension: `curriculum-weighting:${gap.country}`,
        severity: "caveat",
        strength: 0.5,
        figures: [],
        fallbackSentence:
          `The ${gap.country} source names skills but publishes no weights, so supply share and gap ` +
          `scores cannot be computed and are shown as "—". Coverage rate is the only supply-side ` +
          `figure this source supports.`,
        detectedBy: 'weighting === "presence-only"',
        href: "/gaps",
      });
    } else if (gap.topGapSkill && gap.topGapSkill.gapScore !== null) {
      const row = gap.topGapSkill;
      out.push({
        id: `gap-skill:${gap.country}:${row.skill}`,
        family: "curriculum",
        dimension: `gap-skill:${gap.country}`,
        severity: "notable",
        strength: Math.min((row.gapScore ?? 0) / 20, 1),
        figures: [
          figure("f1", `${row.skill} demand`, row.demandPct, "% of skill mentions", "getSyllabusGap"),
          figure("f2", `${row.skill} curriculum share`, row.supplyPct, `% of ${gap.supplyUnit}`, "getSyllabusGap"),
          figure("f3", "Gap", row.gapScore, "percentage points", "getSyllabusGap"),
        ],
        fallbackSentence:
          `${row.skill} is the largest gap in the ${gap.country} curriculum: ${fmt(row.demandPct)}% of ` +
          `skill demand against ${row.supplyPct === null ? "—" : `${fmt(row.supplyPct)}%`} of ` +
          `${gap.supplyUnit}. Units are specific to ${gap.country} and are not comparable with another country.`,
        detectedBy: "largest positive gapScore",
        href: "/gaps",
      });

      if (gap.mostOverTaught && (gap.mostOverTaught.gapScore ?? 0) < -1) {
        const row2 = gap.mostOverTaught;
        out.push({
          id: `over-taught:${gap.country}:${row2.skill}`,
          family: "curriculum",
          dimension: `over-taught:${gap.country}`,
          severity: "info",
          strength: Math.min(Math.abs(row2.gapScore ?? 0) / 20, 1),
          figures: [
            figure("f1", `${row2.skill} demand`, row2.demandPct, "% of skill mentions", "getSyllabusGap"),
            figure("f2", `${row2.skill} curriculum share`, row2.supplyPct, `% of ${gap.supplyUnit}`, "getSyllabusGap"),
          ],
          fallbackSentence:
            `${row2.skill} gets more curriculum weight in ${gap.country} than measured demand suggests: ` +
            `${row2.supplyPct === null ? "—" : `${fmt(row2.supplyPct)}%`} of ${gap.supplyUnit} against ` +
            `${fmt(row2.demandPct)}% of skill demand.`,
          detectedBy: "most negative gapScore",
          href: "/gaps",
        });
      }
    }

    if (gap.statedButUnweighted && gap.statedButUnweighted.skills.length > 0) {
      out.push({
        id: `stated-unweighted:${gap.country}`,
        family: "curriculum",
        dimension: `stated-unweighted:${gap.country}`,
        severity: "caveat",
        strength: 0.4,
        figures: [
          figure("f1", "Skills declared but not assessed", gap.statedButUnweighted.skills.length, "skills", "getSyllabusGap"),
        ],
        fallbackSentence:
          `The ${gap.country} source names ${gap.statedButUnweighted.skills.length} skill(s) for graduates ` +
          `without assigning them any assessed weight. That is a third state — declared but not assessed — ` +
          `not a weight of zero.`,
        detectedBy: "statedButUnweighted present",
        href: "/gaps",
      });
    }

    if (gap.unmappedSupplyPct !== null && gap.unmappedSupplyPct >= 10) {
      out.push({
        id: `unmapped:${gap.country}`,
        family: "curriculum",
        dimension: `unmapped:${gap.country}`,
        severity: "caveat",
        strength: Math.min(gap.unmappedSupplyPct / 50, 1),
        figures: [
          figure("f1", "Curriculum weight with no taxonomy match", gap.unmappedSupplyPct, `% of ${gap.supplyUnit}`, "getSyllabusGap"),
        ],
        fallbackSentence:
          `${fmt(gap.unmappedSupplyPct)}% of the ${gap.country} curriculum has no counterpart in the skill ` +
          `taxonomy. It stays in the denominator, so mapped skills are not inflated.`,
        detectedBy: "unmappedSupplyPct >= 10",
        href: "/gaps",
      });
    }
  }

  return out;
}

const FAMILY_PRIORITY: Record<InsightCandidate["family"], number> = {
  curriculum: 0,
  trend: 1,
  demand: 2,
  employers: 3,
  quality: 4,
};

/**
 * Dedup and rank.
 *
 * Ordering is fully deterministic, including the id tiebreak, because a panel that
 * reshuffles between refreshes reads as new findings when nothing has changed.
 */
export function curateCandidates(candidates: InsightCandidate[], cap = 5): InsightCandidate[] {
  const byDimension = new Map<string, InsightCandidate>();
  for (const candidate of candidates) {
    const held = byDimension.get(candidate.dimension);
    if (!held || candidate.strength > held.strength) byDimension.set(candidate.dimension, candidate);
  }

  const perFamily = new Map<string, number>();
  return [...byDimension.values()]
    .sort((a, b) => {
      const family = FAMILY_PRIORITY[a.family] - FAMILY_PRIORITY[b.family];
      if (family !== 0) return family;
      if (b.strength !== a.strength) return b.strength - a.strength;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .filter((candidate) => {
      const seen = perFamily.get(candidate.family) ?? 0;
      if (seen >= 2) return false;
      perFamily.set(candidate.family, seen + 1);
      return true;
    })
    .slice(0, cap);
}

/**
 * Read everything the detectors need.
 *
 * Deliberately not `getDashboardData()`, which runs roughly forty queries to build
 * an entire page. This asks for the seven things the rules actually threshold on.
 */
export async function loadInsightSnapshot(country: string): Promise<InsightSnapshot> {
  const where = country === "All Countries" ? {} : { country };
  const totalJobs = await prisma.job.count({ where });

  if (totalJobs === 0) {
    return {
      country,
      totalJobs: 0,
      topSkills: [],
      demandMix: { technical: 0, digital: 0, soft: 0, business: 0, topCategoryShare: 0 },
      emerging: [],
      employers: {
        top10SharePct: 0,
        singlePostingEmployers: 0,
        namedEmployers: 0,
        unknownPct: 0,
        salaryDisclosure: { withSalary: 0, total: 0, pct: 0 },
      },
      gap: null,
    };
  }

  const [topSkills, demandMix, emerging, employers] = await Promise.all([
    getTopSkills(where, totalJobs),
    getDemandMix(where, totalJobs),
    getEmergingTechnologies(where),
    getEmployerInsights(where, totalJobs),
  ]);

  let gap: InsightSnapshot["gap"] = null;
  if (country !== "All Countries" && COUNTRY_CURRICULA[country]) {
    const result = await getSyllabusGap(country, where);
    if (result) {
      const ranked = [...result.allSkills].sort((a, b) => (b.gapScore ?? 0) - (a.gapScore ?? 0));
      const withSupply = ranked.filter((row) => row.gapScore !== null);
      gap = {
        country,
        coverageRate: result.coverageRate,
        weighting: result.weighting,
        supplyUnit: result.supplyUnit,
        unmappedSupplyPct: result.weighting === "presence-only" ? null : result.unmappedSupplyPct,
        statedButUnweighted: result.statedButUnweighted ?? null,
        topGapSkill: withSupply[0]
          ? {
              skill: withSupply[0].skill,
              demandPct: withSupply[0].demandPct,
              supplyPct: withSupply[0].supplyPct,
              gapScore: withSupply[0].gapScore,
            }
          : null,
        mostOverTaught: withSupply.length
          ? (() => {
              const row = withSupply[withSupply.length - 1];
              return {
                skill: row.skill,
                demandPct: row.demandPct,
                supplyPct: row.supplyPct,
                gapScore: row.gapScore,
              };
            })()
          : null,
      };
    }
  }

  return {
    country,
    totalJobs,
    topSkills: topSkills.map((s) => ({
      name: s.name,
      tier1: s.tier1,
      demandPct: s.demandPct,
      mentions: s.mentions,
    })),
    demandMix: {
      technical: demandMix.technical,
      digital: demandMix.digital,
      soft: demandMix.soft,
      business: demandMix.business,
      topCategoryShare: demandMix.topCategoryShare,
    },
    emerging: emerging.map((e) => ({
      name: e.name,
      growthPct: e.growthPct,
      recentCount: e.recentCount,
      priorCount: e.priorCount,
    })),
    employers: {
      top10SharePct: employers.top10SharePct,
      singlePostingEmployers: employers.singlePostingEmployers,
      namedEmployers: employers.namedEmployers,
      unknownPct: employers.unknownPct,
      salaryDisclosure: employers.salaryDisclosure,
    },
    gap,
  };
}

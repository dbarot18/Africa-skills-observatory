import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { PROFILE_SOURCE, allCountryProfiles } from "@/lib/country-profiles";
import { INDICATORS, type IndicatorId } from "@/lib/insights-indicators";
import youthIlo from "@/lib/data/youth-employment-ilo.json";
import { OTHER_GROUP } from "@/app/components/insights-shared";

/**
 * Cross-country data for the Insights page.
 *
 * Every indicator here comes from ONE source — the "Africa All Data" layer on
 * Africa GeoPortal (ArcGIS Online) that already backs the country profiles. That
 * matters more than it sounds: charts on this page put two indicators on the
 * same pair of axes, and two indicators are only comparable when they were
 * measured on the same universe. Mixing a World Bank rate with an ILO rate and a
 * scraped count would produce a chart that looks fine and means nothing.
 *
 * ## There is no year axis, and there cannot be one
 *
 * The layer publishes ONE value per country per indicator, with no year
 * attached — its own caveat says figures are "transcribed from CIA World
 * Factbook and World Bank at dates the layer does not state". So a time axis
 * would have to invent the dates, which rule 1 forbids. The posting side cannot
 * supply one either: 23,365 of 24,369 rows are dated 2026 and the remainder is a
 * stale-date tail, so a year axis would be one real bar beside thirteen
 * artefacts. Country is the axis this data actually supports.
 *
 * ## Postings are a sample, indicators are a population
 *
 * `postings` is a count of what 13 scrapers happened to collect. Every indicator
 * beside it is a national statistic. South Africa having three times Nigeria's
 * postings is a fact about our sources, not about the two labour markets, so the
 * two are never divided into each other here — `postings ÷ unemployment%` has no
 * unit anyone can name (rule 4). They are carried side by side and compared as
 * SHARES of their own totals, which is a comparison that survives the sampling
 * bias because it states what each is a share of.
 */

export type InsightsRow = {
  country: string;
  /** Postings in the corpus. A SAMPLE — see the module note. */
  postings: number;
  /** This country's share of all postings, as a percentage. */
  postingsSharePct: number;
  /** Indicator values, null where the layer publishes none. Never zero-filled. */
  values: Partial<Record<IndicatorId, number | null>>;
};

/**
 * ILOSTAT youth indicators, kept in their OWN block rather than merged into the
 * indicator registry.
 *
 * They are a different source with a different methodology, so they must not
 * share a pair of axes with the Esri layer — "unemployment" there and "youth
 * unemployment" here are not two points on one scale (rule 4). Holding them
 * apart in the type is what stops them being mixed by accident later.
 */
export type IloRow = {
  country: string;
  /** Not in employment, education or training — the closest thing to "needs work". */
  neetPct: number | null;
  youthUnemploymentPct: number | null;
  labourForceParticipationPct: number | null;
  informalEmploymentPct: number | null;
  youthPopulationThousands: number | null;
};

/** One country's technology-skill demand split across ESCO tier-1 groups. */
export type SkillMixRow = {
  country: string;
  /** Total skill mentions behind the shares. */
  mentions: number;
  /** Group label -> percentage of this country's mentions. Sums to 100. */
  shares: Record<string, number>;
};

export type InsightsData = {
  rows: InsightsRow[];
  totalPostings: number;
  source: typeof PROFILE_SOURCE;
  /** Countries carrying a value for each indicator, for the coverage note. */
  coverage: Record<IndicatorId, number>;
  ilo: IloRow[];
  iloSource: string;
  iloAgeGroup: string;
  skillMix: SkillMixRow[];
  /** Group labels in continent-wide order, so every country's bar stacks alike. */
  skillGroups: string[];
  /** Countries below this many mentions are left out of the mix chart. */
  skillMixMinMentions: number;
};

/**
 * One row per country that the profile layer covers.
 *
 * Countries with no postings are KEPT, with `postings: 0`. Zero is a real
 * measurement here — the corpus genuinely contains none — unlike a missing
 * indicator, which stays null because the layer never published it (rule 5).
 */
async function buildInsightsData(): Promise<InsightsData> {
  const profiles = allCountryProfiles();

  const byCountry = await prisma.job.groupBy({
    by: ["country"],
    _count: { country: true },
  });
  const postingsFor = new Map(byCountry.map((r) => [r.country, r._count.country]));
  const totalPostings = byCountry.reduce((sum, r) => sum + r._count.country, 0);

  const coverage = Object.fromEntries(INDICATORS.map((i) => [i.id, 0])) as Record<
    IndicatorId,
    number
  >;

  const rows: InsightsRow[] = Object.entries(profiles).map(([country, p]) => {
    const values: Partial<Record<IndicatorId, number | null>> = {};
    for (const { id } of INDICATORS) {
      const v = (p as unknown as Record<string, number | null>)[id] ?? null;
      values[id] = v;
      if (v !== null) coverage[id] += 1;
    }
    const postings = postingsFor.get(country) ?? 0;
    return {
      country,
      postings,
      postingsSharePct: totalPostings > 0 ? (postings / totalPostings) * 100 : 0,
      values,
    };
  });

  // ── ILOSTAT youth block ──
  const iloBundle = youthIlo as unknown as {
    source: string;
    ageGroup: string;
    countries: Record<string, Partial<IloRow>>;
  };
  const ilo: IloRow[] = Object.entries(iloBundle.countries).map(([country, r]) => ({
    country,
    neetPct: r.neetPct ?? null,
    youthUnemploymentPct: r.youthUnemploymentPct ?? null,
    labourForceParticipationPct: r.labourForceParticipationPct ?? null,
    informalEmploymentPct: r.informalEmploymentPct ?? null,
    youthPopulationThousands: r.youthPopulationThousands ?? null,
  }));

  // ── Skill composition ──
  //
  // Grouped by the taxonomy's own tier-1, then collapsed to the largest groups
  // continent-wide with the rest as "Other". ESCO publishes 20-odd ICT groups and
  // a 20-segment stacked bar is unreadable; collapsing by TOTAL size rather than
  // per country keeps every bar stacked in the same order, which is what makes
  // two countries comparable at a glance.
  const mix = await prisma.jobSkill.findMany({
    select: { job: { select: { country: true } }, skill: { select: { tier1: true } } },
  });

  const countryTotals = new Map<string, number>();
  const groupTotals = new Map<string, number>();
  const perCountry = new Map<string, Map<string, number>>();
  for (const row of mix) {
    const country = row.job.country;
    const group = row.skill.tier1 ?? "Unclassified";
    countryTotals.set(country, (countryTotals.get(country) ?? 0) + 1);
    groupTotals.set(group, (groupTotals.get(group) ?? 0) + 1);
    const byGroup = perCountry.get(country) ?? new Map<string, number>();
    byGroup.set(group, (byGroup.get(group) ?? 0) + 1);
    perCountry.set(country, byGroup);
  }

  const TOP_GROUPS = 7;
  const OTHER = OTHER_GROUP;
  const topGroups = [...groupTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_GROUPS)
    .map(([g]) => g);
  const skillGroups = [...topGroups, OTHER];

  // Below this the shares are noise: one posting moves a share by tens of points.
  const skillMixMinMentions = 20;
  const skillMix: SkillMixRow[] = [...perCountry.entries()]
    .filter(([, byGroup]) => [...byGroup.values()].reduce((a, b) => a + b, 0) >= skillMixMinMentions)
    .map(([country, byGroup]) => {
      const mentions = countryTotals.get(country) ?? 0;
      const shares: Record<string, number> = Object.fromEntries(skillGroups.map((g) => [g, 0]));
      for (const [group, n] of byGroup) {
        const key = topGroups.includes(group) ? group : OTHER;
        shares[key] += (n / mentions) * 100;
      }
      for (const k of Object.keys(shares)) shares[k] = Number(shares[k].toFixed(1));
      return { country, mentions, shares };
    })
    .sort((a, b) => b.mentions - a.mentions);

  return {
    rows,
    totalPostings,
    source: PROFILE_SOURCE,
    coverage,
    ilo,
    iloSource: iloBundle.source,
    iloAgeGroup: iloBundle.ageGroup,
    skillMix,
    skillGroups,
    skillMixMinMentions,
  };
}

/**
 * Cached for an hour, for the same reason lib/dashboard-cache.ts is: the
 * indicator layer is a committed file that only changes when the build script
 * reruns, and the posting counts move twice a month when the sync writes. The
 * groupBy behind this is one query, but it is one query per visitor otherwise.
 */
export const getInsightsData = unstable_cache(buildInsightsData, ["insights-data"], {
  revalidate: 60 * 60,
  tags: ["dashboard-data"],
});

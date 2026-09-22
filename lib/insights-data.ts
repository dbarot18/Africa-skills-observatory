import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { PROFILE_SOURCE, allCountryProfiles } from "@/lib/country-profiles";
import { INDICATORS, type IndicatorId } from "@/lib/insights-indicators";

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

export type InsightsData = {
  rows: InsightsRow[];
  totalPostings: number;
  source: typeof PROFILE_SOURCE;
  /** Countries carrying a value for each indicator, for the coverage note. */
  coverage: Record<IndicatorId, number>;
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

  return { rows, totalPostings, source: PROFILE_SOURCE, coverage };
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

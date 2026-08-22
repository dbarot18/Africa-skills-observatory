/**
 * Workforce-readiness (education attainment) data for the right-hand map panel.
 *
 * Reads the build-time cache written by scripts/build-education-attainment.mjs.
 * NOTHING here calls the DHS or geoBoundaries APIs at render time — run
 * `npm run build:attainment` to refresh.
 *
 * Metric: % of the de facto household population age 6+ with secondary
 * education or higher, both sexes (DHS ED_EDAT_B_CSC + ED_EDAT_B_HGH, which are
 * mutually exclusive attainment tiers). Supply-side population education, not a
 * labour-demand signal.
 *
 * Survey years differ by country — always render `surveyYear`, never a fixed year.
 */
import raw from "@/lib/data/education-attainment.json";

export type AttainmentRegion = {
  /** geoBoundaries ADM1 shapeName — the join key for the polygons. */
  shapeName: string;
  /** The DHS region label this value came from, kept for provenance. */
  dhsName: string;
  value: number;
  /**
   * Median years of education completed (DHS ED_EDAT_B_MYR). Optional because a
   * region can report an attainment rate without one — absent means the survey
   * did not publish it, which is not the same as zero years of schooling.
   */
  medianYears?: number;
};

export type CountryAttainment = {
  country: string;
  iso3: string;
  dhsCountryCode: string;
  surveyYear: number;
  adminLevelRank: string;
  geoJsonPath: string;
  source: string;
  boundarySource: string;
  regions: AttainmentRegion[];
  /** Surveyed regions with no boundary polygon — reported, never zero-filled. */
  unmatchedDhsRegions: string[];
  /** Polygons with no surveyed value — rendered grey, never zero-filled. */
  shapesWithoutData: string[];
};

export type NationalAttainment = {
  countryName: string;
  value: number;
  surveyYear: number;
  dhsCountryCode: string;
};

type Cache = {
  generatedAt: string;
  indicators: string[];
  indicatorNote: string;
  source: string;
  boundarySource: string;
  national: Record<string, NationalAttainment | undefined>;
  countries: Record<string, CountryAttainment | null | undefined>;
};

const cache = raw as unknown as Cache;

export const ATTAINMENT_SOURCE = cache.source;
export const ATTAINMENT_BOUNDARY_SOURCE = cache.boundarySource;
export const ATTAINMENT_NOTE = cache.indicatorNote;

/** National attainment keyed by ISO3, for the Africa-wide view. */
export function getNationalAttainment(): Record<string, NationalAttainment | undefined> {
  return cache.national;
}

/**
 * Subnational attainment for one country, or null when DHS has never surveyed it
 * or the boundaries could not be resolved. Null means "not available" — callers
 * must render that state, never 0%.
 */
export function getCountryAttainment(country: string): CountryAttainment | null {
  return cache.countries[country] ?? null;
}

/**
 * Oldest and newest survey year across the national roll-up. Countries are NOT
 * observed in the same year — the span is wide enough (three decades) that the
 * Africa view must say so rather than read as a same-year ranking.
 */
export function nationalSurveyYearSpan(): { min: number; max: number } | null {
  const years = Object.values(cache.national)
    .filter((n): n is NationalAttainment => n != null)
    .map((n) => n.surveyYear);
  if (years.length === 0) return null;
  return { min: Math.min(...years), max: Math.max(...years) };
}

/** Countries with an ingested subnational breakdown. */
export function attainmentCountries(): string[] {
  return Object.entries(cache.countries)
    .filter(([, v]) => v != null)
    .map(([k]) => k)
    .sort();
}

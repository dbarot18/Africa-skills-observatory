import cache from "./data/country-profiles.json";

/**
 * Country socio-economic attributes for the Spatial Atlas profile.
 *
 * Read from a build-time cache (scripts/build-country-profiles.mjs), so no
 * ArcGIS request happens at render and the page keeps working when the upstream
 * service is down.
 *
 * Every numeric field is `number | null`. Null means the source did not report
 * it and must render as an em-dash — 0% poverty and "not reported" are different
 * claims, and the distinction is the whole point of rule 5.
 */

export type SectorSplit = {
  primary: number | null;
  secondary: number | null;
  tertiary: number | null;
};

export type CountryProfile = {
  country: string;
  iso: string | null;
  region: string | null;
  incomeGroup: string | null;
  population: number | null;
  growthRate: number | null;
  areaSqKm: number | null;
  densitySqMi: number | null;
  urbanPct: number | null;
  populationSeries: { year: number; value: number }[];
  gdpTotalUsdM: number | null;
  gdpPerCapitaPpp: number | null;
  gdpPerCapitaWb: number | null;
  gdpGrowth: number | null;
  gdpGrowth2021: number | null;
  unemploymentPct: number | null;
  belowPovertyPct: number | null;
  gdpBySector: SectorSplit;
  labourBySector: SectorSplit;
  ageStructure: { young: number | null; working: number | null; old: number | null };
  lifeExpectancy: number | null;
  lifeExpectancyMale: number | null;
  lifeExpectancyFemale: number | null;
  literacyPct: number | null;
  literacyMalePct: number | null;
  literacyFemalePct: number | null;
  infantMortality: number | null;
  maternalMortality: number | null;
  birthRate: number | null;
  deathRate: number | null;
  fertilityRate: number | null;
  netMigration: number | null;
  physiciansPer1000: number | null;
};

export type ProfileSource = {
  title: string;
  publisher: string;
  portal: string;
  itemUrl: string;
  licence: string;
  caveat: string;
};

const store = cache as unknown as {
  generatedAt: string;
  source: ProfileSource;
  profiles: Record<string, CountryProfile>;
};

export const PROFILE_SOURCE = store.source;
export const PROFILE_GENERATED_AT = store.generatedAt;

export function getCountryProfile(country: string): CountryProfile | null {
  return store.profiles[country] ?? null;
}

/**
 * Every profile, keyed by country name.
 *
 * SERVER ONLY, like `atlasIndicators()` and for the same reason: this is the
 * whole 92 KB layer, and importing it into a client component would ship all of
 * it to the browser. The Insights page reads it on the server and passes down
 * only the fields it plots.
 */
export function allCountryProfiles(): Record<string, CountryProfile> {
  return store.profiles;
}

/** The handful of fields the Africa-wide choropleth shades countries by. */
export type AtlasIndicators = {
  gdpPerCapitaPpp: number | null;
  literacyPct: number | null;
  unemploymentPct: number | null;
  belowPovertyPct: number | null;
  lifeExpectancy: number | null;
};

/**
 * Compact per-country indicators for the continent map.
 *
 * Deliberately NOT an export of the full profile record: the map is a client
 * component, and importing all 54 profiles there would put the whole 92 KB JSON
 * into the browser bundle to read five numbers per country. Same reason
 * education-attainment is passed through server data rather than imported.
 */
export function atlasIndicators(): Record<string, AtlasIndicators> {
  const out: Record<string, AtlasIndicators> = {};
  for (const [name, p] of Object.entries(store.profiles)) {
    out[name] = {
      gdpPerCapitaPpp: p.gdpPerCapitaPpp,
      literacyPct: p.literacyPct,
      unemploymentPct: p.unemploymentPct,
      belowPovertyPct: p.belowPovertyPct,
      lifeExpectancy: p.lifeExpectancy,
    };
  }
  return out;
}

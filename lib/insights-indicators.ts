/**
 * The plottable indicator registry, and the row/response types that travel with
 * it.
 *
 * Split out of lib/insights-data.ts because that module imports Prisma, and the
 * charts are a client component that needs `INDICATORS` at runtime to build its
 * pickers. Importing the registry from there pulled `pg` into the browser bundle
 * and failed the build — a type-only import would have been erased, but a value
 * import is not. Nothing in this file may import the database.
 */

/** A numeric field on the profile that can be plotted. */
export type IndicatorId =
  | "unemploymentPct"
  | "belowPovertyPct"
  | "literacyPct"
  | "literacyMalePct"
  | "literacyFemalePct"
  | "gdpPerCapitaPpp"
  | "gdpPerCapitaWb"
  | "gdpGrowth2021"
  | "gdpTotalUsdM"
  | "population"
  | "growthRate"
  | "urbanPct"
  | "densitySqMi"
  | "lifeExpectancy"
  | "infantMortality"
  | "maternalMortality"
  | "physiciansPer1000"
  | "birthRate"
  | "deathRate"
  | "fertilityRate"
  | "netMigration";

export type IndicatorMeta = {
  id: IndicatorId;
  label: string;
  /** Rendered on the axis and in tooltips. */
  unit: string;
  /** Short grouping for the picker. */
  group: "Labour & poverty" | "Education" | "Economy" | "Population" | "Health";
  /**
   * Which end of this indicator means MORE need for work, or null where the
   * question does not apply.
   *
   * A scatter never had to answer this — it plots a value and lets the reader
   * judge. Anything that RANKS countries by need does, and gets it silently
   * backwards otherwise: high unemployment means more need, but high literacy
   * means less, so ranking both descending would place the best-educated
   * countries at the top of a "needs work" list.
   *
   * `null` is the third state and it is load-bearing (rule 5). Population,
   * density, urban share, migration, birth and fertility rates describe the
   * SHAPE of a population rather than its welfare — a big country is not a needy
   * one — so they have no defensible direction and must not be given a guessed
   * one. Panels that rank by need drop them rather than inventing a polarity.
   */
  needDirection: "higher" | "lower" | null;
};

/**
 * The plottable set, in picker order. Deliberately excludes `areaSqKm` and the
 * male/female life-expectancy splits: they are on the profile but say nothing
 * about workforce readiness, and a picker that lists everything makes the two
 * indicators that matter harder to find.
 */
export const INDICATORS: IndicatorMeta[] = [
  { id: "unemploymentPct", label: "Unemployment", unit: "% of labour force", group: "Labour & poverty", needDirection: "higher" },
  { id: "belowPovertyPct", label: "Below poverty line", unit: "% of population", group: "Labour & poverty", needDirection: "higher" },
  { id: "literacyPct", label: "Literacy", unit: "% of adults", group: "Education", needDirection: "lower" },
  { id: "literacyMalePct", label: "Literacy — male", unit: "% of adult men", group: "Education", needDirection: "lower" },
  { id: "literacyFemalePct", label: "Literacy — female", unit: "% of adult women", group: "Education", needDirection: "lower" },
  { id: "gdpPerCapitaPpp", label: "GDP per capita (PPP)", unit: "US$", group: "Economy", needDirection: "lower" },
  { id: "gdpPerCapitaWb", label: "GDP per capita (nominal)", unit: "US$", group: "Economy", needDirection: "lower" },
  { id: "gdpGrowth2021", label: "GDP growth (2021)", unit: "%", group: "Economy", needDirection: "lower" },
  { id: "gdpTotalUsdM", label: "Total GDP", unit: "US$ million", group: "Economy", needDirection: null },
  { id: "population", label: "Population", unit: "people", group: "Population", needDirection: null },
  { id: "growthRate", label: "Population growth", unit: "% per year", group: "Population", needDirection: null },
  { id: "urbanPct", label: "Urban population", unit: "% of population", group: "Population", needDirection: null },
  { id: "densitySqMi", label: "Population density", unit: "people / mi²", group: "Population", needDirection: null },
  { id: "lifeExpectancy", label: "Life expectancy", unit: "years at birth", group: "Health", needDirection: "lower" },
  { id: "infantMortality", label: "Infant mortality", unit: "per 1,000 live births", group: "Health", needDirection: "higher" },
  { id: "maternalMortality", label: "Maternal mortality", unit: "per 100,000 births", group: "Health", needDirection: "higher" },
  { id: "physiciansPer1000", label: "Physicians", unit: "per 1,000 people", group: "Health", needDirection: "lower" },
  { id: "birthRate", label: "Birth rate", unit: "per 1,000", group: "Health", needDirection: null },
  { id: "deathRate", label: "Death rate", unit: "per 1,000", group: "Health", needDirection: "higher" },
  { id: "fertilityRate", label: "Fertility rate", unit: "births per woman", group: "Health", needDirection: null },
  { id: "netMigration", label: "Net migration", unit: "per 1,000", group: "Population", needDirection: null },
];

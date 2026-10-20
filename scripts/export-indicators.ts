/**
 * Export the Insights page's per-country data as CSV.
 *
 * Writes two files, because the data and its provenance answer different
 * questions and cramming both into one sheet makes neither readable:
 *
 *   africa-country-indicators.csv             one row per country
 *   africa-country-indicators-dictionary.csv  one row per column
 *
 * ## There is no year column for most of this, and there cannot be
 *
 * The socio-economic indicators come from the "Africa All Data" layer on Africa
 * GeoPortal, which publishes ONE value per country per indicator with NO date
 * attached. Its own caveat says the figures are "transcribed from CIA World
 * Factbook and World Bank at dates the layer does not state". So a year column
 * for those would have to be invented, and inventing it is exactly what rule 1
 * forbids — a spreadsheet is worse than a chart for this, because a date sitting
 * in a cell reads as a fact about the measurement rather than as a guess.
 *
 * Two dates ARE stated and both are carried: the layer's caveat names 2019
 * population and 2021 GDP growth as its newest values, and `gdpGrowth2021` says
 * so in its own name.
 *
 * The ILOSTAT youth block is different — it publishes a year PER OBSERVATION, so
 * those columns each get a real `…Year` beside them. That asymmetry is the
 * honest state of the two sources and is spelled out in the dictionary rather
 * than smoothed over.
 *
 * ## Postings are a sample
 *
 * `postings` and `postings_share_pct` are counts from this project's own scraped
 * corpus, not a statistic about any labour market. They are included because the
 * Insights page shows them, and labelled in the dictionary so nobody reads a
 * country's share as its share of African vacancies.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { prisma } from "@/lib/prisma";
import { PROFILE_GENERATED_AT, PROFILE_SOURCE, allCountryProfiles } from "@/lib/country-profiles";
import { INDICATORS } from "@/lib/insights-indicators";
import { dbTargetBanner } from "@/lib/db-target";
import youthIlo from "@/lib/data/youth-employment-ilo.json";

type IloCountry = Record<string, number | string | undefined>;

const ILO_METRICS = [
  "youthPopulationThousands",
  "labourForceParticipationPct",
  "neetPct",
  "youthUnemploymentPct",
  "informalEmploymentPct",
] as const;

/** RFC 4180: quote when the value could otherwise break the row. */
function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows: unknown[][]): string {
  // CRLF and a UTF-8 BOM, so Excel opens it with the accents in "Côte" and the
  // em-dashes in the caveats intact instead of as mojibake.
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  console.log(dbTargetBanner(connectionString));

  const byCountry = await prisma.job.groupBy({
    by: ["country"],
    _count: { country: true },
  });
  await prisma.$disconnect();

  const postingsFor = new Map(byCountry.map((r) => [r.country, r._count.country]));
  const totalPostings = byCountry.reduce((sum, r) => sum + r._count.country, 0);

  const profiles = allCountryProfiles();
  const ilo = (youthIlo as unknown as { countries: Record<string, IloCountry> }).countries;

  // ── data file ──
  const header = [
    "country",
    "iso",
    "region",
    "income_group",
    "postings",
    "postings_share_pct",
    ...INDICATORS.map((i) => i.id),
    ...ILO_METRICS.flatMap((m) => [`ilo_${m}`, `ilo_${m}_year`]),
  ];

  const rows = Object.entries(profiles)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([country, p]) => {
      const record = p as unknown as Record<string, unknown>;
      const postings = postingsFor.get(country) ?? 0;
      const youth = ilo[country] ?? {};
      return [
        country,
        record.iso,
        record.region,
        record.incomeGroup,
        postings,
        totalPostings > 0 ? ((postings / totalPostings) * 100).toFixed(4) : "0",
        ...INDICATORS.map((i) => record[i.id] ?? null),
        ...ILO_METRICS.flatMap((m) => [youth[m] ?? null, youth[`${m}Year`] ?? null]),
      ];
    });

  writeFileSync("africa-country-indicators.csv", toCsv([header, ...rows]), "utf8");

  // ── dictionary ──
  const esriProvenance = [
    PROFILE_SOURCE.title,
    PROFILE_SOURCE.publisher,
    PROFILE_SOURCE.portal,
    PROFILE_SOURCE.itemUrl,
    PROFILE_SOURCE.licence,
  ];
  const iloProvenance = [
    "ILOSTAT youth indicators",
    "International Labour Organization",
    "ILOSTAT (rplumber.ilo.org)",
    "https://ilostat.ilo.org/",
    "ILO terms of use — attribution required",
  ];
  const corpusProvenance = [
    "Skills Observatory posting corpus",
    "This project",
    "13 public job boards and APIs",
    "",
    "Derived data, read from the deployed database at export time — see the site's Data Sources page",
  ];

  const dict: unknown[][] = [
    [
      "column",
      "label",
      "unit",
      "group",
      "year_of_value",
      "source_title",
      "publisher",
      "portal",
      "item_url",
      "licence",
      "notes",
    ],
    [
      "country",
      "Country",
      "name",
      "Key",
      "",
      ...corpusProvenance,
      "The app's canonical English name. Ivory Coast, not Côte d'Ivoire.",
    ],
    ["iso", "ISO code", "code", "Key", "", ...esriProvenance, ""],
    ["region", "Region", "name", "Key", "", ...esriProvenance, ""],
    ["income_group", "Income group", "class", "Key", "", ...esriProvenance, ""],
    [
      "postings",
      "Postings collected",
      "count",
      "Corpus",
      "live at export",
      ...corpusProvenance,
      "A SAMPLE from 13 scrapers, not a count of vacancies. Not comparable between countries as a measure of market size.",
    ],
    [
      "postings_share_pct",
      "Share of all postings",
      "% of corpus",
      "Corpus",
      "live at export",
      ...corpusProvenance,
      `Share of ${totalPostings} postings held at export time. Reflects source coverage, not labour-market size.`,
    ],
    ...INDICATORS.map((i) => [
      i.id,
      i.label,
      i.unit,
      i.group,
      i.id === "gdpGrowth2021"
        ? "2021 (stated in the layer's caveat)"
        : i.id === "population"
          ? "2019 (stated in the layer's caveat as its newest population)"
          : "NOT PUBLISHED — the layer states no date for this value",
      ...esriProvenance,
      i.needDirection === null
        ? "No 'more need' direction: describes population shape, not welfare."
        : `More need = ${i.needDirection} value.`,
    ]),
    ...ILO_METRICS.flatMap((m) => [
      [
        `ilo_${m}`,
        m,
        m.endsWith("Pct") ? "%" : "thousands of people",
        "ILO youth (15-24)",
        "see the _year column beside this one",
        ...iloProvenance,
        "Age group 15-24. Different methodology from the GeoPortal columns — do not place on one scale with them.",
      ],
      [
        `ilo_${m}_year`,
        `${m} — reference year`,
        "year",
        "ILO youth (15-24)",
        "",
        ...iloProvenance,
        "The year ILOSTAT attaches to the observation. Blank where ILOSTAT published none.",
      ],
    ]),
  ];

  writeFileSync("africa-country-indicators-dictionary.csv", toCsv(dict), "utf8");

  console.log(`\nWrote africa-country-indicators.csv — ${rows.length} countries, ${header.length} columns`);
  console.log(`Wrote africa-country-indicators-dictionary.csv — ${dict.length - 1} columns described`);
  console.log(`\nGeoPortal layer cached at: ${PROFILE_GENERATED_AT}`);
  console.log(`Layer caveat: ${PROFILE_SOURCE.caveat}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * Build-time cache of country socio-economic attributes for the Spatial Atlas
 * country profile.
 *
 * Source: "Layer: Africa All Data" on the Africa GeoPortal (ArcGIS Feature
 * Service). Attributes ONLY — the geometry is discarded. The app already has
 * country outlines, and the polygons are several MB the profile does not need.
 *
 * LICENCE, and it travels with the data: CC BY-NC-SA 4.0, published by the
 * Georgia Department of Education "for educational use only". NonCommercial and
 * ShareAlike both apply. The attribution is written into the output and rendered
 * wherever these numbers appear.
 *
 * PROVENANCE CAVEAT, also carried through: this is a schools teaching layer, not
 * a statistical release. Its figures are transcribed from CIA World Factbook
 * (the field is literally named GDPpercappppcia) and World Bank at dates the
 * layer does not state. Newest data present is 2019 population and 2021 GDP
 * growth. Do not cite it where the World Bank series already in this app
 * (lib/demographics.ts, lib/workforce-context.ts) covers the same indicator.
 *
 * Run: npm run build:profiles
 */
import fs from "node:fs";

const SERVICE =
  "https://services4.arcgis.com/9lICIlhSEuRFezSF/arcgis/rest/services/Africa%20All%20Data/FeatureServer/0";
const OUT_FILE = "lib/data/country-profiles.json";

/** The service caps a response at 2,000 records; page rather than assume one call suffices. */
const PAGE = 1000;

const SOURCE = {
  title: "Layer: Africa All Data",
  publisher: "Georgia Department of Education",
  portal: "Africa GeoPortal (ArcGIS Online)",
  itemUrl:
    "https://africageoportal.maps.arcgis.com/home/item.html?id=f0c8f87b699a4229af92dd363bf607ca",
  licence: "CC BY-NC-SA 4.0 — NonCommercial, ShareAlike, educational use only",
  caveat:
    "A schools teaching layer, not a statistical release: figures are transcribed from CIA World " +
    "Factbook and World Bank at dates the layer does not state. Newest values are 2019 population " +
    "and 2021 GDP growth.",
};

/**
 * ISO2 in the layer -> app display name (lib/constants.ts). Only the countries
 * whose names differ need listing; the rest are matched on the COUNTRY field.
 */
const NAME_FIXES = {
  // Verified against the layer's actual COUNTRY values, not guessed: it uses the
  // bare "Congo" for the Republic and "Congo DRC" for the DRC.
  "Congo DRC": "Democratic Republic of the Congo",
  Congo: "Republic of the Congo",
  "Cote d'Ivoire": "Ivory Coast",
  "Côte d'Ivoire": "Ivory Coast",
  "Cabo Verde": "Cabo Verde",
  "Gambia, The": "Gambia",
  "Tanzania, United Republic of": "Tanzania",
  Swaziland: "Eswatini",
  "Sao Tome and Principe": "Sao Tome and Principe",
};

async function getJson(url, label) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
  const json = await res.json();
  // ArcGIS returns HTTP 200 with an error object in the body.
  if (json.error) throw new Error(`${label}: ${json.error.message ?? "ArcGIS error"}`);
  return json;
}

/** Null rather than 0 for absent values — 0% poverty and "not reported" are different claims. */
const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

async function main() {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const url =
      `${SERVICE}/query?where=1%3D1&outFields=*&returnGeometry=false&f=json` +
      `&resultOffset=${offset}&resultRecordCount=${PAGE}`;
    const page = await getJson(url, `ArcGIS offset ${offset}`);
    const feats = page.features ?? [];
    rows.push(...feats.map((f) => f.attributes));
    console.log(`  fetched ${feats.length} (offset ${offset})`);
    if (!page.exceededTransferLimit && feats.length < PAGE) break;
    if (feats.length === 0) break;
  }

  const profiles = {};
  for (const a of rows) {
    const raw = (a.COUNTRY ?? "").trim();
    if (!raw) continue;
    const country = NAME_FIXES[raw] ?? raw;
    profiles[country] = {
      country,
      iso: a.ISO ?? null,
      region: a.region ?? null,
      incomeGroup: a.WBRanking ?? null,

      population: num(a.Population),
      growthRate: num(a.GrowthRate),
      areaSqKm: num(a.AnalysisArea),
      densitySqMi: num(a.popdensity_2019_sqmi),
      urbanPct: num(a.urban),

      // Decade series behind the population chart.
      populationSeries: [
        { year: 1960, value: num(a.F1960) },
        { year: 1970, value: num(a.F1970) },
        { year: 1980, value: num(a.F1980) },
        { year: 1990, value: num(a.F1990) },
        { year: 2000, value: num(a.F2000) },
        { year: 2010, value: num(a.F2010) },
        { year: 2019, value: num(a.F2019) },
      ].filter((p) => p.value !== null),

      gdpTotalUsdM: num(a.totgdpwb),
      gdpPerCapitaPpp: num(a.GDPpercappppcia),
      gdpPerCapitaWb: num(a.GPD_percapwb),
      gdpGrowth: num(a.gdpgrowth),
      gdpGrowth2021: num(a.gdpgrowth2021),
      unemploymentPct: num(a.unemply),
      belowPovertyPct: num(a.below_pov),

      // The sector comparison: where output comes from vs where people work.
      gdpBySector: { primary: num(a.gpdprimary), secondary: num(a.gdpsecond), tertiary: num(a.gdpter) },
      labourBySector: { primary: num(a.lfprimary), secondary: num(a.lfsecondary), tertiary: num(a.lftertiary) },

      ageStructure: { young: num(a.F0_14), working: num(a.F15_64), old: num(a.F65plus) },

      lifeExpectancy: num(a.lifeexpectancy),
      lifeExpectancyMale: num(a.lemale),
      lifeExpectancyFemale: num(a.lefemale),
      literacyPct: num(a.literacyh),
      literacyMalePct: num(a.litm),
      literacyFemalePct: num(a.litf),
      infantMortality: num(a.infantmortality),
      maternalMortality: num(a.maternal),
      birthRate: num(a.birthrate),
      deathRate: num(a.deathrate),
      fertilityRate: num(a.Fertilrate),
      netMigration: num(a.netmigration),
      physiciansPer1000: num(a.physicians),
    };
  }

  fs.mkdirSync("lib/data", { recursive: true });
  fs.writeFileSync(
    OUT_FILE,
    JSON.stringify({ generatedAt: new Date().toISOString(), source: SOURCE, profiles }, null, 2) + "\n",
  );
  console.log(`\n${Object.keys(profiles).length} country profiles → ${OUT_FILE}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

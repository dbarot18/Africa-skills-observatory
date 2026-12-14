/**
 * Build the open-data baseline behind the /kpis page.
 *
 * Run: node scripts/build-kpi-baseline.mjs
 *
 * Only what the repo does not already bundle. NEET rates by sex come from
 * lib/data/africa-demographics.json (ILOSTAT EIP_NEET_SEX_RT, ages 15–24) and
 * are NOT re-fetched here; this script adds the denominators and price levels
 * those rates need to become counts and thresholds:
 *
 *   SP.POP.1519.{FE,MA}.5Y   population 15–19, % of female/male population
 *   SP.POP.2024.{FE,MA}.5Y   population 20–24, % of female/male population
 *   SP.POP.TOTL.{FE,MA}.IN   female/male population
 *   PA.NUS.PRVT.PP           PPP conversion factor, private consumption (LCU per 2021 international $)
 *   PA.NUS.FCRF              official exchange rate (LCU per US$, period average)
 *   IT.NET.USER.{ZS,FE.ZS,MA.ZS}  individuals using the internet, total / female / male (ITU)
 *   /v2/country incomeLevel  World Bank income classification
 *
 * plus ILOSTAT (SDMX): ILO modelled working-age population and employment by
 * sex and age; and employment-to-population ratio by disability from national
 * surveys.
 *
 * All World Bank WDI (UN WPP for the population series, ICP 2021 for PPP).
 * Every value carries its own year; a missing value is written as null, never
 * filled. Scoped to the eight TEC launch countries (TEC_Year1_Launch_Brief,
 * May 2026) because that is the catchment every KPI on the page is defined for.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const outPath = path.join(root, "lib", "data", "kpi-baseline.json");

/** ISO3 → the app's canonical country label (note "Ivory Coast", not "Côte d'Ivoire"). */
const TEC_COUNTRIES = {
  NGA: "Nigeria",
  ETH: "Ethiopia",
  CIV: "Ivory Coast",
  GHA: "Ghana",
  RWA: "Rwanda",
  KEN: "Kenya",
  ZAF: "South Africa",
  SEN: "Senegal",
};

const INDICATORS = [
  { id: "SP.POP.1519.FE.5Y", key: "pct15to19Female" },
  { id: "SP.POP.1519.MA.5Y", key: "pct15to19Male" },
  { id: "SP.POP.2024.FE.5Y", key: "pct20to24Female" },
  { id: "SP.POP.2024.MA.5Y", key: "pct20to24Male" },
  { id: "SP.POP.TOTL.FE.IN", key: "populationFemale" },
  { id: "SP.POP.TOTL.MA.IN", key: "populationMale" },
  { id: "PA.NUS.PRVT.PP", key: "pppPrivateConsumption" },
  { id: "PA.NUS.FCRF", key: "lcuPerUsd" },
  { id: "IT.NET.USER.ZS", key: "internetPct" },
  { id: "IT.NET.USER.FE.ZS", key: "internetFemalePct" },
  { id: "IT.NET.USER.MA.ZS", key: "internetMalePct" },
];

async function fetchJson(url, attempts = 5) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return await res.json();
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  throw lastError;
}

const iso = Object.keys(TEC_COUNTRIES).join(";");

async function fetchIndicator(id) {
  // mrnev=1: most recent NON-EMPTY value per country, so a country whose latest
  // year is blank reports its last real observation (with that year) rather
  // than null-by-recency.
  const url = `https://api.worldbank.org/v2/country/${iso}/indicator/${id}?format=json&mrnev=1&per_page=100`;
  const json = await fetchJson(url);
  const rows = Array.isArray(json) ? (json[1] ?? []) : [];
  const out = new Map();
  for (const row of rows) {
    if (row.value == null) continue;
    out.set(row.countryiso3code, { value: Number(row.value), year: Number(row.date) });
  }
  return out;
}

const countries = {};
for (const [code, name] of Object.entries(TEC_COUNTRIES)) {
  countries[name] = { country: name, iso3: code };
}

for (const ind of INDICATORS) {
  console.log(`Fetching ${ind.id}…`);
  const data = await fetchIndicator(ind.id);
  for (const [code, name] of Object.entries(TEC_COUNTRIES)) {
    const hit = data.get(code);
    countries[name][ind.key] = hit ? hit.value : null;
    countries[name][`${ind.key}Year`] = hit ? hit.year : null;
  }
}

console.log("Fetching income classifications…");
const meta = await fetchJson(`https://api.worldbank.org/v2/country/${iso}?format=json&per_page=100`);
for (const row of meta[1] ?? []) {
  const name = TEC_COUNTRIES[row.id];
  if (name) countries[name].incomeLevel = row.incomeLevel?.value ?? null;
}

// Mean household size, DHS Program STATcompiler indicator HC_MEMB_H_MNM. Turns a
// per-person poverty line into the income one earner needs to keep an average
// household above it. Standard DHS surveys only: MIS rounds use a different
// sampling frame and are not a like-for-like substitute.
const DHS_CODES = { NGA: "NG", ETH: "ET", CIV: "CI", GHA: "GH", RWA: "RW", KEN: "KE", ZAF: "ZA", SEN: "SN" };
console.log("Fetching DHS mean household size…");
const dhs = await fetchJson(
  `https://api.dhsprogram.com/rest/dhs/data?indicatorIds=HC_MEMB_H_MNM&countryIds=${Object.values(DHS_CODES).join(",")}&f=json&perpage=500`,
);
for (const [code, name] of Object.entries(TEC_COUNTRIES)) {
  const rows = (dhs.Data ?? [])
    .filter((r) => r.DHS_CountryCode === DHS_CODES[code] && r.SurveyType === "DHS" && r.IsTotal === 1)
    .sort((a, b) => Number(b.SurveyYear) - Number(a.SurveyYear));
  countries[name].householdSize = rows[0] ? Number(rows[0].Value) : null;
  countries[name].householdSizeYear = rows[0] ? Number(rows[0].SurveyYear) : null;
}

// ── ILOSTAT (SDMX API) ─────────────────────────────────────────────────────
// ILO modelled estimates: complete, harmonised coverage for every country, so
// the catchment can be aggregated as counts (Σ employed ÷ Σ population) rather
// than by averaging rates. Thousands of persons.
const ILO_YEAR = 2025;
const SDMX = "https://sdmx.ilo.org/rest/data/ILO";

/** One request per country with every other dimension wildcarded; filtering happens here. */
async function fetchSdmx(flow, params) {
  const out = [];
  for (const code of Object.keys(TEC_COUNTRIES)) {
    let text = null;
    for (let attempt = 0; attempt < 4 && text == null; attempt++) {
      const res = await fetch(`${SDMX},${flow},1.0/${code}.A....?${params}`, {
        // Node's fetch sends "Accept-Language: *", which this server rejects
        // with a 500 ("languageTag1"); a concrete tag is required.
        headers: { Accept: "application/vnd.sdmx.data+csv", "Accept-Language": "en" },
      });
      if (res.ok) text = await res.text();
      else if (res.status === 404) text = "";
      else await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    if (text == null) throw new Error(`${flow} ${code}: ILO SDMX kept failing`);
    if (!text.trim()) continue;
    const [header, ...lines] = text.trim().split(/\r?\n/);
    const cols = header.split(",");
    // Values here never contain commas in the columns read (codes and numbers);
    // free-text note columns come after them.
    out.push(...lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [cols[i], v]))));
  }
  return out;
}

const MODELLED = [
  { flow: "DF_POP_2WAP_SEX_AGE_NB", key: "population" },
  { flow: "DF_EMP_2EMP_SEX_AGE_NB", key: "employed" },
];
const AGES = { "AGE_YTHADULT_YGE15": "15plus", "AGE_YTHADULT_Y15-24": "15to24", "AGE_YTHADULT_YGE25": "25plus" };
const SEXES = { SEX_T: "total", SEX_F: "female", SEX_M: "male" };
for (const name of Object.values(TEC_COUNTRIES)) countries[name].ilo = { year: ILO_YEAR };
for (const m of MODELLED) {
  console.log(`Fetching ILO ${m.flow}…`);
  const rows = await fetchSdmx(m.flow, `startPeriod=${ILO_YEAR}&endPeriod=${ILO_YEAR}`);
  for (const r of rows) {
    const name = TEC_COUNTRIES[r.REF_AREA];
    const sex = SEXES[r.SEX];
    const age = AGES[r.AGE];
    if (!name || !sex || !age || r.OBS_VALUE === "") continue;
    countries[name].ilo[`${m.key}_${sex}_${age}`] = Number(r.OBS_VALUE);
  }
}

// Disability: national labour-force surveys only (there is no modelled series),
// so each country carries its own survey year and some may have none. The
// survey's own all-persons rate is kept beside the disability rate so the gap
// is read within one survey, never against a different source's total.
console.log("Fetching ILO employment-to-population ratio by disability…");
const dsb = (await fetchSdmx("DF_EMP_DWAP_SEX_DSB_RT", "startPeriod=2010")).filter(
  (r) => r.SEX === "SEX_T",
);
for (const name of Object.values(TEC_COUNTRIES)) countries[name].disability = null;
for (const [code, name] of Object.entries(TEC_COUNTRIES)) {
  const mine = dsb.filter((r) => r.REF_AREA === code && r.OBS_VALUE !== "");
  const years = [...new Set(mine.map((r) => Number(r.TIME_PERIOD)))].sort((a, b) => b - a);
  for (const y of years) {
    const dis = mine.find((r) => Number(r.TIME_PERIOD) === y && r.DSB === "DSB_STATUS_DIS");
    const tot = mine.find((r) => Number(r.TIME_PERIOD) === y && r.DSB === "DSB_STATUS_TOTAL");
    if (dis && tot) {
      countries[name].disability = { year: y, employmentRatePct: Number(dis.OBS_VALUE), surveyTotalPct: Number(tot.OBS_VALUE) };
      break;
    }
  }
}

fs.writeFileSync(
  outPath,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      source:
        "World Bank World Development Indicators API (UN WPP population; ICP 2021 PPP); " +
        "DHS Program STATcompiler API (HC_MEMB_H_MNM); " +
        "ILOSTAT SDMX API (ILO modelled estimates; EMP_DWAP_SEX_DSB_RT national surveys)",
      indicators: [
        ...INDICATORS.map((i) => i.id),
        "DHS:HC_MEMB_H_MNM",
        ...MODELLED.map((m) => `ILO:${m.flow}`),
        "ILO:DF_EMP_DWAP_SEX_DSB_RT",
      ],
      countries,
    },
    null,
    2,
  )}\n`,
);
console.log(`Wrote ${path.relative(root, outPath)}`);

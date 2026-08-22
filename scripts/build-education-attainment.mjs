/**
 * Build-time cache for the "Workforce Readiness" panel.
 *
 * Fetches, for every target country:
 *   - DHS subnational secondary-or-higher attainment (ED_EDAT_B_CSC + ED_EDAT_B_HGH)
 *   - geoBoundaries ADM1 simplified boundaries (CC BY 4.0)
 *
 * and writes them to disk so nothing is fetched at page render.
 *
 *   public/data/adm1/{iso3}.geojson       simplified ADM1 boundaries
 *   lib/data/education-attainment.json    values + survey year + join report
 *
 * DHS names do not match geoBoundaries shapeNames. The join is driven ONLY by
 * data/region_aliases.json — there is no fuzzy matching. A DHS region with no
 * alias and no exact shapeName match is reported as unmatched and rendered grey
 * by the UI, never as 0%.
 *
 * Run: npm run build:attainment
 */
import fs from "node:fs";
import path from "node:path";
import { geoBounds } from "d3-geo";

// App display names (lib/constants.ts). DHS codes are resolved from the API.
//
// Second group added after confirming against the DHS API that every country on
// the national map also publishes SUBNATIONAL data — the count came back 77 with
// 0 exceptions, so the old nine were a build-list limit, not a data limit. These
// ten are the African surveys from 2020 onward; the vintage spread already runs
// 1990–2024 and older surveys would widen it further, so they are held back
// rather than added wholesale.
const TARGET_COUNTRIES = [
  "Nigeria", "Kenya", "Ghana", "Rwanda", "Tanzania",
  "Ethiopia", "Senegal", "Ivory Coast", "South Africa",
  // 2020+ surveys
  "Malawi", "Zambia", "Angola", "Democratic Republic of the Congo", "Lesotho",
  "Mali", "Mozambique", "Burkina Faso", "Madagascar", "Mauritania",
];

// Only needed where the app's display name differs from DHS's country name.
const DHS_COUNTRY_NAME = {
  "Ivory Coast": "Cote d'Ivoire",
  "Democratic Republic of the Congo": "Congo Democratic Republic",
};

// Population age 6+. The _B_ variant is both sexes (there are also _W_ / _M_
// sex-split variants — do not use those, they would need reweighting by the
// sex composition of each region, which DHS does not publish here).
const IND_SECONDARY = "ED_EDAT_B_CSC"; // some/completed secondary education
const IND_HIGHER = "ED_EDAT_B_HGH"; // attended higher education
/**
 * Median years of education completed. A single number per region rather than a
 * share, so it separates regions that the secondary-or-higher rate flattens
 * together. Also _B_ — literacy and employment exist ONLY as _W_/_M_, which
 * would need a per-region sex split DHS does not publish alongside them, so
 * they are not fetched here.
 */
const IND_MEDIAN_YEARS = "ED_EDAT_B_MYR";

const GEO_DIR = "public/data/adm1";
const OUT_FILE = "lib/data/education-attainment.json";
const ALIAS_FILE = "data/region_aliases.json";

const norm = (s) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Signed area of a ring (planar shoelace). Positive = clockwise in lng/lat.
 * Country-scale rings are small enough that the planar sign is reliable.
 */
function isClockwise(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  }
  return sum > 0;
}

/**
 * Rewind rings to d3-geo's winding convention: exterior CLOCKWISE, holes
 * counter-clockwise.
 *
 * Note this is the INVERSE of RFC 7946 §3.1.6, which mandates counter-clockwise
 * exteriors. d3-geo does spherical geometry, where a ring divides the sphere
 * into two finite areas and the winding order alone says which one is the
 * interior. geoBoundaries ships RFC-compliant (counter-clockwise) exteriors, so
 * d3 reads each polygon as its COMPLEMENT — everything on Earth except that
 * region. Symptom: geoBounds returns the whole globe for every feature,
 * fitExtent fits the world, and each path paints as one filled rectangle over
 * the entire viewport.
 *
 * Verified empirically, not assumed: for Nigeria's first ring, the shipped
 * orientation yields bounds -180..180/-90..90 and the reversed one yields
 * 7.84..9.47 / 4.69..6.90. Do not "correct" this to match RFC 7946.
 */
function rewindRings(geometry) {
  const fixPolygon = (rings) =>
    rings.map((ring, i) => {
      const cw = isClockwise(ring);
      // exterior (i === 0) must be clockwise; holes must be counter-clockwise
      const needsReverse = i === 0 ? !cw : cw;
      return needsReverse ? [...ring].reverse() : ring;
    });

  if (geometry.type === "Polygon") {
    return { ...geometry, coordinates: fixPolygon(geometry.coordinates) };
  }
  if (geometry.type === "MultiPolygon") {
    return { ...geometry, coordinates: geometry.coordinates.map(fixPolygon) };
  }
  return geometry;
}

async function getJson(url, label) {
  const res = await fetch(url, { headers: { "User-Agent": "africa-skills-observatory" } });
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
  return res.json();
}

function loadAliases() {
  if (!fs.existsSync(ALIAS_FILE)) return {};
  return JSON.parse(fs.readFileSync(ALIAS_FILE, "utf8"));
}

async function main() {
  fs.mkdirSync(GEO_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

  const aliases = loadAliases();
  const dhsCountries = (await getJson(
    "https://api.dhsprogram.com/rest/dhs/countries?f=json",
    "DHS countries",
  )).Data;

  const out = {};
  const unmatchedReport = [];

  for (const country of TARGET_COUNTRIES) {
    const wanted = DHS_COUNTRY_NAME[country] ?? country;
    const hit = dhsCountries.find((c) => norm(c.CountryName) === norm(wanted));
    if (!hit) {
      console.warn(`! ${country}: no DHS country entry — skipping`);
      out[country] = null;
      continue;
    }
    const { DHS_CountryCode: code, ISO3_CountryCode: iso3 } = hit;

    // ── boundaries ──────────────────────────────────────────────────────────
    let features;
    const geoPath = path.join(GEO_DIR, `${iso3.toLowerCase()}.geojson`);
    try {
      const meta = await getJson(
        `https://www.geoboundaries.org/api/current/gbOpen/${iso3}/ADM1/`,
        `geoBoundaries ${iso3}`,
      );
      // Simplified geometry only — full-resolution polygons for nine countries
      // make the map unusable.
      const gj = await getJson(meta.simplifiedGeometryGeoJSON, `geoBoundaries ${iso3} geojson`);
      features = gj.features
        .filter((f) => f.geometry)
        .map((f) => ({
          type: "Feature",
          properties: { shapeName: f.properties.shapeName },
          geometry: rewindRings(f.geometry),
        }));
      // Verify with d3-geo itself rather than re-checking the winding rule with
      // the same helper that produced it — that would only prove self-consistency.
      // A complement-wound feature reports the whole globe as its extent.
      const inverted = features.filter((f) => {
        const [[w, s], [e, n]] = geoBounds(f);
        return e - w > 180 || n - s > 90;
      });
      if (inverted.length) {
        throw new Error(
          `${country}: ${inverted.length} feature(s) project to the whole globe after rewind ` +
            `(e.g. ${inverted[0].properties.shapeName}). Their rings are wound as the complement ` +
            `and would paint the viewport as one solid rectangle.`,
        );
      }

      fs.writeFileSync(
        geoPath,
        JSON.stringify({ type: "FeatureCollection", features }),
      );
      console.log(
        `  ${country}: ${features.length} ADM1 shapes (${meta.boundaryCanonical ?? "ADM1"}, ${meta.boundaryYearRepresented}) → ${geoPath}`,
      );
    } catch (e) {
      console.warn(`! ${country}: boundaries failed — ${e.message}`);
      out[country] = null;
      continue;
    }

    // ── DHS values ──────────────────────────────────────────────────────────
    let rows;
    try {
      rows = (await getJson(
        `https://api.dhsprogram.com/rest/dhs/data?countryIds=${code}` +
          `&indicatorIds=${IND_SECONDARY},${IND_HIGHER},${IND_MEDIAN_YEARS}` +
          `&breakdown=subnational&f=json&perpage=5000`,
        `DHS ${code}`,
      )).Data;
    } catch (e) {
      console.warn(`! ${country}: DHS fetch failed — ${e.message}`);
      out[country] = null;
      continue;
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      console.warn(`! ${country}: no DHS data`);
      out[country] = null;
      continue;
    }

    const year = Math.max(...rows.map((r) => r.SurveyYear));
    const inYear = rows.filter((r) => r.SurveyYear === year);

    // LevelRank is NOT comparable across countries: Nigeria's admin-1 is rank 2
    // (rank 1 is its 6 zones), Kenya's is rank 1. Blank ranks are deprecated
    // groupings from earlier survey definitions. Resolve admin-1 empirically as
    // the rank whose region count is closest to the ADM1 boundary count.
    const ranks = new Map();
    for (const r of inYear.filter((x) => x.IndicatorId === IND_SECONDARY)) {
      const key = r.LevelRank === undefined || r.LevelRank === null || r.LevelRank === ""
        ? "blank"
        : String(r.LevelRank);
      ranks.set(key, (ranks.get(key) ?? new Set()).add(r.CharacteristicLabel));
    }
    let adminLevel = null;
    let best = Infinity;
    for (const [rank, set] of ranks) {
      const d = Math.abs(set.size - features.length);
      if (d < best || (d === best && set.size > (ranks.get(adminLevel)?.size ?? 0))) {
        best = d;
        adminLevel = rank;
      }
    }
    const matchesLevel = (r) =>
      adminLevel === "blank"
        ? r.LevelRank === undefined || r.LevelRank === null || r.LevelRank === ""
        : String(r.LevelRank) === adminLevel;

    const levelRows = inYear.filter(matchesLevel);
    const higher = new Map(
      levelRows.filter((r) => r.IndicatorId === IND_HIGHER).map((r) => [r.CharacteristicLabel, r.Value]),
    );
    // Median years is reported per region independently; a region can carry an
    // attainment rate without one, so it stays optional rather than defaulting
    // to 0 — zero years of schooling is a real and very different claim.
    const medianYears = new Map(
      levelRows
        .filter((r) => r.IndicatorId === IND_MEDIAN_YEARS)
        .map((r) => [r.CharacteristicLabel, r.Value]),
    );

    // ── join ────────────────────────────────────────────────────────────────
    const shapeByNorm = new Map(features.map((f) => [norm(f.properties.shapeName), f.properties.shapeName]));
    const countryAliases = aliases[country] ?? {};
    if (country in aliases === false) {
      console.warn(`  ${country}: no alias block in ${ALIAS_FILE} — exact matches only`);
    }
    const regions = [];
    const unmatched = [];

    for (const r of levelRows.filter((x) => x.IndicatorId === IND_SECONDARY)) {
      const dhsName = r.CharacteristicLabel.replace(/^\.+/, "").trim();
      const aliased = countryAliases[dhsName];
      // An alias pointing at a shapeName that does not exist must fail loudly.
      // Silently "joining" to a missing shape paints nothing and reports success.
      if (aliased && !shapeByNorm.has(norm(aliased))) {
        throw new Error(
          `${country}: alias "${dhsName}" -> "${aliased}" is not an ADM1 shapeName in ${iso3}. ` +
            `Valid names: ${[...shapeByNorm.values()].join(", ")}`,
        );
      }
      const shapeName = (aliased ? shapeByNorm.get(norm(aliased)) : null)
        ?? shapeByNorm.get(norm(dhsName))
        ?? null;
      if (!shapeName) {
        unmatched.push(dhsName);
        continue;
      }
      // Secondary and higher are mutually exclusive DHS attainment tiers, so
      // "secondary or higher" is their sum.
      const value = Number((r.Value + (higher.get(r.CharacteristicLabel) ?? 0)).toFixed(1));
      const my = medianYears.get(r.CharacteristicLabel);
      regions.push({
        shapeName,
        dhsName,
        value,
        ...(my === undefined ? {} : { medianYears: Number(my.toFixed(1)) }),
      });
    }

    if (unmatched.length) {
      unmatchedReport.push({ country, unmatched });
      console.warn(
        `! ${country}: ${unmatched.length} DHS region(s) with no geoBoundaries match — rendered grey, NOT 0%:\n    ${unmatched.join(", ")}`,
      );
    }

    const covered = new Set(regions.map((r) => r.shapeName));
    const shapesWithoutData = features
      .map((f) => f.properties.shapeName)
      .filter((n) => !covered.has(n));
    if (shapesWithoutData.length) {
      console.warn(
        `  ${country}: ${shapesWithoutData.length} ADM1 shape(s) with no DHS value — grey: ${shapesWithoutData.join(", ")}`,
      );
    }

    out[country] = {
      country,
      iso3,
      dhsCountryCode: code,
      surveyYear: year,
      adminLevelRank: adminLevel,
      geoJsonPath: `/data/adm1/${iso3.toLowerCase()}.geojson`,
      source: "DHS Program (Demographic and Health Survey)",
      boundarySource: "geoBoundaries (CC BY 4.0)",
      regions,
      unmatchedDhsRegions: unmatched,
      shapesWithoutData,
    };
    console.log(
      `  ${country}: DHS ${year}, LevelRank ${adminLevel}, ${regions.length}/${levelRows.filter((x) => x.IndicatorId === IND_SECONDARY).length} regions joined\n`,
    );
  }

  // ── national roll-up, for the Africa (no country selected) view ───────────
  const nationalRows = await getJson(
    `https://api.dhsprogram.com/rest/dhs/data?indicatorIds=${IND_SECONDARY},${IND_HIGHER}` +
      `&breakdown=national&f=json&perpage=20000`,
    "DHS national",
  );
  // Keyed by ISO3 so it joins straight onto africa-continent.geojson feature ids.
  const iso3ByDhsCode = new Map(
    dhsCountries.map((c) => [c.DHS_CountryCode, c.ISO3_CountryCode]),
  );
  const national = {};
  const byCountry = new Map();
  for (const r of nationalRows.Data ?? []) {
    const k = r.DHS_CountryCode ?? r.CountryName;
    if (!byCountry.has(k)) byCountry.set(k, []);
    byCountry.get(k).push(r);
  }
  for (const [code, rs] of byCountry) {
    const iso3 = iso3ByDhsCode.get(code);
    if (!iso3) continue;
    const year = Math.max(...rs.map((r) => r.SurveyYear));
    const latest = rs.filter((r) => r.SurveyYear === year);
    const sec = latest.find((r) => r.IndicatorId === IND_SECONDARY);
    if (!sec) continue;
    const hgh = latest.find((r) => r.IndicatorId === IND_HIGHER);
    national[iso3] = {
      countryName: sec.CountryName,
      value: Number((sec.Value + (hgh?.Value ?? 0)).toFixed(1)),
      surveyYear: year,
      dhsCountryCode: code,
    };
  }
  console.log(`national roll-up: ${Object.keys(national).length} countries (keyed by ISO3)`);

  fs.writeFileSync(
    OUT_FILE,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        indicators: [IND_SECONDARY, IND_HIGHER],
        indicatorNote:
          "Population age 6+ with secondary education or higher. Both sexes (_B_ variant); " +
          "the two DHS attainment tiers are mutually exclusive, so the metric is their sum.",
        source: "DHS Program (Demographic and Health Survey), api.dhsprogram.com",
        boundarySource: "geoBoundaries gbOpen ADM1 simplified, CC BY 4.0",
        national,
        countries: out,
      },
      null,
      2,
    ),
  );
  console.log(`\nwrote ${OUT_FILE}`);
  if (unmatchedReport.length) {
    console.log(`\n=== UNMATCHED REGIONS — add to ${ALIAS_FILE} ===`);
    for (const { country, unmatched } of unmatchedReport) {
      console.log(`\n"${country}": {`);
      for (const u of unmatched) console.log(`  "${u}": "",`);
      console.log(`}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

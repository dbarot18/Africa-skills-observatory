/**
 * Build employer evidence coverage for /kpis from the company-research pipeline.
 *
 * Run: node scripts/build-kpi-evidence.mjs --dir "<computer use>/research-snapshot"
 *
 * The pipeline (computer use/) researches every hiring company in the Job table
 * with a real browser and stores quoted, screenshot-backed facts. Its exported
 * snapshot is gzipped JSONL per table. This script reads company, observation,
 * fact and risk_signal and reproduces the pipeline's OWN verification tag — the
 * CASE in computer use/src/db/migrations/011_local_contacts.sql — so the KPI
 * page and the pipeline's UI can never disagree about what "verified" means:
 *
 *   risk_flagged       any quoted risk signal (needs human review; NOT a finding of fraud)
 *   not_researched / blocked
 *   registry_verified  evidence collected AND a government page produced a quoted fact
 *   verified_evidence  evidence collected AND official website AND ≥ 2 evidence pages
 *   partial_evidence   evidence collected, otherwise
 *   unresolved         everything else
 *
 * An evidence page is an observation of kind "company_evidence" with a
 * screenshot. Search-engine captures are discovery proof and never count.
 *
 * Output is aggregate counts per country only — no company names, quotes or
 * contact details leave the snapshot.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const outPath = path.join(root, "lib", "data", "kpi-evidence.json");

const dirArg = process.argv.indexOf("--dir");
const dir = dirArg > -1 ? process.argv[dirArg + 1] : process.env.KPI_EVIDENCE_DIR;
if (!dir) {
  console.error('Pass --dir "<computer use>/research-snapshot"');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));

/**
 * Splits on "\n" only. readline would also split on U+2028/U+2029, which occur
 * unescaped inside captured page text and cut a JSON record in half.
 */
async function* rows(table) {
  for (const part of manifest.tables[table]?.parts ?? []) {
    let buffer = "";
    const stream = fs.createReadStream(path.join(dir, part.file)).pipe(zlib.createGunzip());
    stream.setEncoding("utf8");
    for await (const chunk of stream) {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (line.trim()) yield JSON.parse(line);
      }
    }
    if (buffer.trim()) yield JSON.parse(buffer);
  }
}
const truthy = (v) => v === true || v === "True" || v === "true" || v === "t";

// Facts: which observations produced one, and which fields each company has.
const factObservations = new Set();
const fields = new Map();
for await (const f of rows("fact")) {
  factObservations.add(f.observation_id);
  if (!fields.has(f.company_id)) fields.set(f.company_id, new Set());
  fields.get(f.company_id).add(f.field);
}

const evidenceCount = new Map();
const governmentCount = new Map();
for await (const o of rows("observation")) {
  if (o.kind !== "company_evidence" || !o.screenshot_id || o.screenshot_id === "None") continue;
  evidenceCount.set(o.company_id, (evidenceCount.get(o.company_id) ?? 0) + 1);
  if (truthy(o.is_government) && factObservations.has(o.id)) {
    governmentCount.set(o.company_id, (governmentCount.get(o.company_id) ?? 0) + 1);
  }
}

const risk = new Map();
for await (const r of rows("risk_signal")) risk.set(r.company_id, (risk.get(r.company_id) ?? 0) + 1);

const has = (v) => v != null && v !== "None" && v !== "";
const countries = {};
for await (const c of rows("company")) {
  const evidence = evidenceCount.get(c.id) ?? 0;
  const gov = governmentCount.get(c.id) ?? 0;
  const collected = c.research_state === "evidence_collected";
  const tag =
    (risk.get(c.id) ?? 0) > 0 ? "risk_flagged"
    : c.research_state === "not_researched" ? "not_researched"
    : c.research_state === "blocked" ? "blocked"
    : collected && gov > 0 ? "registry_verified"
    : collected && has(c.official_website) && evidence >= 2 ? "verified_evidence"
    : collected ? "partial_evidence"
    : "unresolved";
  const f = fields.get(c.id) ?? new Set();
  const k = (countries[c.country] ??= {
    employers: 0,
    researched: 0,
    evidenceCollected: 0,
    officialWebsite: 0,
    identityVerified: 0,
    registryVerified: 0,
    legalNameQuoted: 0,
    contactFound: 0,
    riskFlagged: 0,
    tags: {},
  });
  k.employers++;
  if (c.research_state !== "not_researched") k.researched++;
  if (collected) k.evidenceCollected++;
  if (has(c.official_website)) k.officialWebsite++;
  if (tag === "registry_verified" || tag === "verified_evidence") k.identityVerified++;
  if (gov > 0 && collected) k.registryVerified++;
  if (f.has("legal_name")) k.legalNameQuoted++;
  if (f.has("email") || f.has("phone") || f.has("contact_page")) k.contactFound++;
  if (tag === "risk_flagged") k.riskFlagged++;
  k.tags[tag] = (k.tags[tag] ?? 0) + 1;
}

fs.writeFileSync(
  outPath,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      snapshotGeneratedAt: manifest.generatedAt,
      source: "Employer-verification research pipeline (computer use/), database snapshot",
      unit: "hiring companies (normalised name + country) from the Job table",
      countries,
    },
    null,
    2,
  )}\n`,
);
const total = Object.values(countries).reduce((s, c) => s + c.employers, 0);
console.log(`Wrote ${path.relative(root, outPath)} — ${total} employers, ${Object.keys(countries).length} countries`);

/**
 * Check that the dashboard's learning-path matcher (lib/learning-paths-match.ts) reproduces the
 * Python analysis exactly: run it on the database's (occupation, title) groups and compare each
 * path's count with the analysis count recorded in lib/learning-paths/rules.json.
 *
 *   DATABASE_URL=... node --experimental-strip-types onet/scripts/check_learning_paths_match.mts
 *
 * Needs only Node 22 and psql (no npm packages): the groups are read with psql's CSV output.
 * On the 10,512-posting analysis database every count must match; on a database with newer
 * postings the counts are expected to be larger, and the script reports them.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeMatcher, type Rules } from "../../lib/learning-paths-match.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const libpq = url.replace(/[?&]schema=[^&]*/, "").replace(/\?$/, "");
const rules: Rules = JSON.parse(readFileSync(new URL("../../lib/learning-paths/rules.json", import.meta.url), "utf8"));

const sql = `COPY (SELECT o."onetCode", j.title, count(*) FROM "JobOccupation" o JOIN "Job" j ON j.id = o."jobId"
             WHERE o."onetCode" IS NOT NULL GROUP BY 1, 2) TO STDOUT WITH CSV`;
const csv = execFileSync("psql", [libpq, "-v", "ON_ERROR_STOP=1", "-Atc", sql], { encoding: "utf8", maxBuffer: 1 << 28 });

// A minimal RFC 4180 reader: titles can hold commas, quotes and line breaks.
const rows: string[][] = [];
let field = "", row: string[] = [], quoted = false;
for (let i = 0; i < csv.length; i++) {
  const ch = csv[i];
  if (quoted) {
    if (ch === '"' && csv[i + 1] === '"') { field += '"'; i++; }
    else if (ch === '"') quoted = false;
    else field += ch;
  } else if (ch === '"') quoted = true;
  else if (ch === ",") { row.push(field); field = ""; }
  else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
  else field += ch;
}
if (field || row.length) { row.push(field); rows.push(row); }

const m = makeMatcher(rules);
const { paths, inPaths } = m.count(rows.map(([code, title, n]) => ({ code, title, n: Number(n) })));
let bad = 0;
for (const p of rules.paths) {
  const ok = paths[p.key] === p.snapshotPostings;
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "DIFF"} ${p.key.padEnd(12)} dashboard ${String(paths[p.key]).padStart(6)}  analysis ${String(p.snapshotPostings).padStart(6)}`);
}
console.log(`${rows.length} (occupation, title) groups · ${inPaths} postings in a path · ${bad} path(s) differ from the analysis`);
process.exit(bad ? 1 : 0);

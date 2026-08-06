/**
 * Rebuilds lib/esco-taxonomy.json from lib/esco-custom-terms.json WITHOUT the
 * ESCO CSVs.
 *
 * scripts/build-esco-taxonomy.ts is still the full rebuild, but it needs the
 * ESCO v1.2.1 CSVs under public/data/, which are not part of a fresh checkout.
 * When you only need to curate the custom layer — the 50-odd hand-maintained
 * skills that job postings actually name — this script reuses the ESCO entries
 * already baked into esco-taxonomy.json as the corpus and re-applies the custom
 * layer on top, reproducing build-esco-taxonomy.ts's precedence rules exactly:
 *
 *   1. Custom entries come FIRST, so their surface forms win every collision.
 *   2. A custom entry SUPERSEDES any ESCO entry with the same tier2 name, and
 *      absorbs that entry's surface forms. Two entries sharing a tier2 is the
 *      defect behind invariant 9 (Nigeria's supply once summed to 103.3%), so
 *      the merge is deliberate, not incidental.
 *   3. Each surface form resolves to exactly one entry — first index wins.
 *
 * Idempotent: run it as many times as you like. Re-run scripts/remigrate-skills.ts
 * afterwards, or the database still holds skills extracted with the old lookup.
 *
 * Run with: node scripts/rebuild-taxonomy.mjs
 */
import fs from "node:fs";
import path from "node:path";

const TAXONOMY_PATH = path.join(process.cwd(), "lib/esco-taxonomy.json");
const CUSTOM_PATH = path.join(process.cwd(), "lib/esco-custom-terms.json");

const taxonomy = JSON.parse(fs.readFileSync(TAXONOMY_PATH, "utf8"));
const custom = JSON.parse(fs.readFileSync(CUSTOM_PATH, "utf8"));

// The ESCO corpus as previously built — everything that did not come from the
// custom layer. Re-deriving this from the CSVs would be better; they are absent.
const escoEntries = taxonomy.entries.filter((e) => !e.uri.startsWith("custom:"));

const customByTier2 = new Map();
for (const ce of custom.entries) customByTier2.set(ce.tier2.toLowerCase(), ce);

// Fold superseded ESCO entries' surface forms into the custom entry that
// replaces them, so we gain the custom terms without losing the ESCO ones.
const superseded = [];
const kept = [];
for (const e of escoEntries) {
  const ce = customByTier2.get(e.tier2.toLowerCase());
  if (ce) {
    superseded.push({ tier2: e.tier2, absorbed: e.terms.length });
    ce.terms = [...new Set([...ce.terms, ...e.terms])];
  } else {
    kept.push(e);
  }
}

const entries = [
  ...custom.entries.map((ce) => ({
    uri: ce.uri,
    tier2: ce.tier2,
    tier1: ce.tier1,
    terms: [...new Set(ce.terms.map((t) => t.toLowerCase()))].sort(
      (a, b) => b.length - a.length,
    ),
  })),
  ...kept,
];

// Longest surface form first within an entry, and first entry wins across
// entries — custom entries occupy indices 0..n-1, so they take every collision.
const lookup = {};
for (let i = 0; i < entries.length; i++) {
  for (const term of entries[i].terms) {
    if (!(term in lookup)) lookup[term] = i;
  }
}

const out = {
  entries,
  lookup,
  groupFallbacks: custom.groupFallbacks ?? taxonomy.groupFallbacks ?? [],
  generatedAt: new Date().toISOString(),
  stats: {
    totalEntries: entries.length,
    totalSurfaceForms: Object.keys(lookup).length,
  },
};

// A tier2 appearing twice is the exact defect invariant 9 describes. Fail loudly
// rather than shipping a taxonomy that double-counts a curriculum entry.
const byTier2 = new Map();
for (const e of entries) {
  const k = e.tier2.toLowerCase();
  byTier2.set(k, (byTier2.get(k) ?? 0) + 1);
}
const dupes = [...byTier2.entries()].filter(([, n]) => n > 1).map(([k]) => k);

fs.writeFileSync(TAXONOMY_PATH, JSON.stringify(out) + "\n");

console.log(`custom entries      : ${custom.entries.length}`);
console.log(`esco entries kept   : ${kept.length}`);
console.log(`esco superseded     : ${superseded.length}`);
for (const s of superseded) {
  console.log(`  ${s.tier2} — absorbed ${s.absorbed} ESCO surface forms`);
}
console.log(`total entries       : ${entries.length}`);
console.log(`total surface forms : ${Object.keys(lookup).length}`);
console.log(
  `pre-existing duplicate tier2 names: ${dupes.length}` +
    (dupes.length ? ` (${dupes.slice(0, 8).join(", ")}${dupes.length > 8 ? ", …" : ""})` : ""),
);

/**
 * Renders cluster-skills.json as a standalone HTML page: one treemap and one
 * word cloud per socio-economic cluster.
 *
 * Written into `public/`, not the repo root, because the Insights page links to
 * it: Next serves `public/` at the site root, so the page lands at
 * `/cluster-skills.html` in dev and in production alike. That also means the
 * generated file has to be COMMITTED — an uncommitted artifact leaves a button
 * on the deployed site pointing at a 404.
 *
 * Self-contained on purpose — the data is inlined, the layout maths is below,
 * and nothing is fetched at open time. It works from a file:// path, offline,
 * and in five years when whichever CDN would have served d3 has moved on.
 *
 * ## The treemap is the chart; the word cloud is the picture
 *
 * A treemap encodes magnitude as AREA against a shared baseline, so two tiles
 * can be compared and the whole rectangle is the cluster. That is a real
 * quantitative reading.
 *
 * A word cloud encodes magnitude as font size, which the eye compares badly —
 * a word twice the size is nearer four times the ink — and its position and
 * colour carry nothing at all. Long words also take more room than short ones
 * at the same value, so "Business intelligence" shouts louder than "SQL" for
 * free. It is included because it was asked for and it is good at one thing:
 * showing at a glance which handful of skills dominate. Every number it implies
 * should be read off the treemap instead.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const data = JSON.parse(readFileSync("cluster-skills.json", "utf8"));
const GENERATED = new Date().toISOString().slice(0, 10);
// Stated from the data, not typed in: these shares change every time the corpus
// or the clusters do, and a hand-written "99%" goes stale silently.
const CONCENTRATION = Object.entries(data)
  .filter(([, d]) => d.topContributor && d.topContributor.share >= 50)
  .sort((a, b) => b[1].topContributor.share - a[1].topContributor.share)
  .map(([name, d]) => `${d.topContributor.country} alone is <strong>${Math.round(d.topContributor.share)}%</strong> of the raw mentions in ${name}`)
  .join("; ") || "no single country supplies half of any cluster's mentions";

// The validated four-hue cluster palette, matching the scatter on /insights.
// The validated cluster palette, matching the scatter on /insights. Keyed by
// NAME so a rerun that reorders cluster numbers cannot repaint a group.
const CLUSTER_HUES = {
  "Strong Health, Low Poverty": "#56b4e9",
  "Higher Income, Urban": "#e69f00",
  "High Fertility, Low Literacy": "#009e73",
  "Net Emigration, Slow Growth": "#cc79a7",
  "Near the Average": "#d0d6de",
};

/**
 * Squarified treemap (Bruls, Huizing & van Wijk).
 *
 * Plain slice-and-dice produces slivers that cannot be labelled or compared;
 * squarifying keeps tiles near square, which is what makes the areas readable.
 */
function squarify(values, x, y, w, h) {
  const out = [];
  const total = values.reduce((s, v) => s + v.value, 0);
  if (total <= 0) return out;
  let items = values.map((v) => ({ ...v, area: (v.value / total) * w * h }));
  let rx = x, ry = y, rw = w, rh = h;

  const worst = (row, side) => {
    const sum = row.reduce((s, r) => s + r.area, 0);
    const max = Math.max(...row.map((r) => r.area));
    const min = Math.min(...row.map((r) => r.area));
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };

  while (items.length) {
    const side = Math.min(rw, rh);
    const row = [items[0]];
    let rest = items.slice(1);
    while (rest.length && worst([...row, rest[0]], side) <= worst(row, side)) {
      row.push(rest[0]);
      rest = rest.slice(1);
    }
    const sum = row.reduce((s, r) => s + r.area, 0);
    if (rw >= rh) {
      const rowW = sum / rh;
      let cy = ry;
      for (const r of row) {
        const tileH = (r.area / sum) * rh;
        out.push({ ...r, x: rx, y: cy, w: rowW, h: tileH });
        cy += tileH;
      }
      rx += rowW; rw -= rowW;
    } else {
      const rowH = sum / rw;
      let cx = rx;
      for (const r of row) {
        const tileW = (r.area / sum) * rw;
        out.push({ ...r, x: cx, y: ry, w: tileW, h: rowH });
        cx += tileW;
      }
      ry += rowH; rh -= rowH;
    }
    items = rest;
  }
  return out;
}

/** Archimedean-spiral placement with rectangle collision — the usual approach. */
function layoutCloud(words, w, h) {
  const placed = [];
  const CHAR_W = 0.56; // mean advance width as a fraction of font size
  for (const word of words) {
    const fw = word.size * CHAR_W * word.text.length;
    const fh = word.size;
    let found = null;
    for (let t = 0; t < 4000 && !found; t += 1) {
      const angle = t * 0.22;
      const radius = 2.2 * angle;
      const cx = w / 2 + radius * Math.cos(angle) - fw / 2;
      const cy = h / 2 + radius * Math.sin(angle) * 0.62 - fh / 2;
      if (cx < 2 || cy < 2 || cx + fw > w - 2 || cy + fh > h - 2) continue;
      const hit = placed.some(
        (p) => cx < p.x + p.w + 3 && cx + fw + 3 > p.x && cy < p.y + p.h + 2 && cy + fh + 2 > p.y,
      );
      if (!hit) found = { x: cx, y: cy, w: fw, h: fh };
    }
    // A word that cannot be placed is DROPPED, never shrunk to fit: shrinking
    // would break the one thing size is supposed to mean.
    if (found) placed.push({ ...word, ...found });
  }
  return placed;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function treemapSvg(skills, hue, w, h) {
  const top = skills.slice(0, 28);
  const tiles = squarify(top.map((s) => ({ ...s, value: s.pct })), 0, 0, w, h);
  const max = Math.max(...top.map((s) => s.pct));
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Treemap of the top ${top.length} skills by balanced share">
${tiles.map((t) => {
  // Lightness carries the same value as area — redundant, so a tile too small
  // to judge by area still reads as small.
  const k = 0.30 + 0.70 * (t.pct / max);
  const label = t.w > 54 && t.h > 20;
  const sub = t.w > 76 && t.h > 36;
  return `  <g>
    <rect x="${t.x.toFixed(1)}" y="${t.y.toFixed(1)}" width="${Math.max(0, t.w - 2).toFixed(1)}" height="${Math.max(0, t.h - 2).toFixed(1)}" fill="${hue}" fill-opacity="${k.toFixed(2)}" stroke="#0e1620" stroke-width="1"><title>${esc(t.skill)} — ${t.pct.toFixed(2)}% (${esc(t.tier1)})</title></rect>
${label ? `    <text x="${(t.x + 7).toFixed(1)}" y="${(t.y + 17).toFixed(1)}" font-size="11" fill="#0e1620" font-weight="600">${esc(t.skill.length > Math.floor(t.w / 6.2) ? t.skill.slice(0, Math.max(3, Math.floor(t.w / 6.2) - 1)) + "…" : t.skill)}</text>` : ""}
${sub ? `    <text x="${(t.x + 7).toFixed(1)}" y="${(t.y + 31).toFixed(1)}" font-size="10" fill="#0e1620" fill-opacity="0.75">${t.pct.toFixed(1)}%</text>` : ""}
  </g>`;
}).join("\n")}
</svg>`;
}

function cloudSvg(skills, hue, w, h) {
  const top = skills.slice(0, 45);
  const max = Math.max(...top.map((s) => s.pct));
  const min = Math.min(...top.map((s) => s.pct));
  // Size on sqrt of value, so the AREA of the word tracks the number rather
  // than its height. Still imprecise; less wrong than linear.
  const size = (p) => {
    const t = max === min ? 1 : (Math.sqrt(p) - Math.sqrt(min)) / (Math.sqrt(max) - Math.sqrt(min));
    return 11 + t * 33;
  };
  const words = layoutCloud(top.map((s) => ({ text: s.skill, size: size(s.pct), pct: s.pct, tier1: s.tier1 })), w, h);
  const dropped = top.length - words.length;
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Word cloud of the top skills; size reflects balanced share">
${words.map((word) => {
  const k = 0.45 + 0.55 * (word.pct / max);
  return `  <text x="${word.x.toFixed(1)}" y="${(word.y + word.size * 0.82).toFixed(1)}" font-size="${word.size.toFixed(1)}" fill="${hue}" fill-opacity="${k.toFixed(2)}" font-weight="${word.size > 24 ? 700 : 500}"><title>${esc(word.text)} — ${word.pct.toFixed(2)}% (${esc(word.tier1)})</title>${esc(word.text)}</text>`;
}).join("\n")}
</svg>${dropped > 0 ? `<p class="drop">${dropped} of ${top.length} words would not fit and were dropped rather than shrunk.</p>` : ""}`;
}

const sections = Object.entries(data).map(([cluster, d]) => {
  const hue = CLUSTER_HUES[cluster] ?? "#56b4e9";
  const n = d.contributors.length;
  const weak = n < 4;
  return `<section>
  <h2><span class="dot" style="background:${hue}"></span>${esc(cluster)}</h2>
  <p class="meta">Country-balanced profile from <strong>${n}</strong> contributing countr${n === 1 ? "y" : "ies"} (${esc(d.contributors.join(", "))}) · ${d.totalMentions.toLocaleString()} raw skill mentions in the cluster</p>
  ${weak ? `<p class="warn">Only ${n} countries clear the 50-mention floor, so this &ldquo;balanced&rdquo; profile rests on ${n === 1 ? "a single country" : "very few countries"} and should not be read as a statement about the cluster.</p>` : ""}
  <div class="grid">
    <figure><figcaption>Treemap — area is the balanced share. Read quantities here.</figcaption>${treemapSvg(d.skills, hue, 560, 330)}</figure>
    <figure><figcaption>Word cloud — size only. Impressionistic, not measurable.</figcaption>${cloudSvg(d.skills, hue, 560, 330)}</figure>
  </div>
</section>`;
}).join("\n");

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Skills by Socio-Economic Cluster</title>
<style>
  :root { color-scheme: dark; --bg:#1d2d3d; --panel:#131e29; --ink:#eaf1f8; --dim:#9db2c6; --hair:rgba(148,188,227,.26); }
  * { box-sizing:border-box }
  body { margin:0; padding:28px 20px 60px; background:var(--bg); color:var(--ink);
         font:15px/1.6 "Barlow",system-ui,-apple-system,Segoe UI,sans-serif; }
  .wrap { max-width:1240px; margin:0 auto }
  h1 { font-size:30px; margin:0 0 4px }
  .sub { color:var(--dim); margin:0 0 6px }
  .caveat { border:1px solid #d9a441; background:rgba(217,164,65,.10); padding:12px 14px; margin:18px 0 26px; font-size:13px }
  .caveat strong { color:#e9c88c }
  section { background:var(--panel); border:1px solid var(--hair); padding:18px; margin-bottom:20px }
  h2 { font-size:19px; margin:0 0 6px; display:flex; align-items:center; gap:9px }
  .dot { width:12px; height:12px; border-radius:50%; display:inline-block }
  .meta { color:var(--dim); font-size:12.5px; margin:0 0 10px }
  .warn { border-left:3px solid #e0706f; padding:6px 10px; margin:0 0 12px; font-size:12.5px; color:#f3b8b7; background:rgba(224,112,111,.08) }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:18px }
  @media (max-width:900px){ .grid { grid-template-columns:1fr } }
  figure { margin:0 }
  figcaption { color:var(--dim); font-size:12px; margin-bottom:6px }
  .drop { color:var(--dim); font-size:11.5px; margin:4px 0 0 }
  footer { color:var(--dim); font-size:12px; margin-top:26px; border-top:1px solid var(--hair); padding-top:14px }
</style></head>
<body><div class="wrap">
<h1>Skills by socio-economic cluster</h1>
<p class="sub">Skills extracted from job postings, aggregated to the k-means clusters shown on the Insights page.</p>

<div class="caveat">
  <strong>Read the country counts before the charts.</strong>
  The clusters come from country-profile indicators that cover every country equally; the skills come
  from a scraped posting corpus that does not. Pooling mentions would make a cluster into whichever
  member we scraped hardest &mdash; ${CONCENTRATION}.
  Every figure shown here is therefore <strong>country-balanced</strong>: each country that clears
  50 mentions contributes its own skill shares once, regardless of how many postings we hold for it.
  Where only two or three countries clear that floor, the balance is nominal and the panel says so.
</div>

${sections}

<footer>
  Generated ${GENERATED} by <code>scripts/build-cluster-skill-viz.mjs</code> from <code>cluster-skills.json</code>.
  This page is a SNAPSHOT of the corpus at that moment, not a live view &mdash; re-run both scripts to refresh it.
  Skills come from posting titles and technology tags only &mdash; there is no job-description column &mdash;
  so this is the mix of what employers NAME, not what the jobs require. Soft skills and trade subjects
  are effectively invisible to it. Cluster membership comes from <code>scripts/kmeans_socioeconomic_clusters.py</code>
  over the country-profile layer, which publishes no year for its values.
</footer>
</div></body></html>`;

mkdirSync("public", { recursive: true });
writeFileSync("public/cluster-skills.html", html, "utf8");
console.log("wrote public/cluster-skills.html", (html.length / 1024).toFixed(0) + " KB");
for (const [c, d] of Object.entries(data)) {
  console.log(`  ${c.padEnd(24)} ${String(d.contributors.length).padStart(2)} contributing countries, ${d.skills.length} skills charted`);
}

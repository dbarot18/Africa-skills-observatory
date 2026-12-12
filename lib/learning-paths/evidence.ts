/**
 * The evidence pack for the faculty assistant: everything it may rely on, built by the server
 * in one pass (the model is slow, so it gets the evidence up front rather than fetching it over
 * many round trips). Each item has a short id the reply must cite, and every number in the pack
 * is recorded, so the server can reject a reply that states a figure the evidence does not hold
 * (the copilot's verifier, lib/copilot/verify.ts).
 *
 * Sources: the draft (picks, relevance and its basis, core-task fit), the live dashboard
 * (postings, occupations, skills, employers with their verification tags) and O*NET 31.0.
 * Scraped text (employer names) is kept apart so digits inside it never license a figure.
 */
import { buildAllowSet } from "../copilot/verify";
import type { StoredResult } from "../copilot/result-store";
import { makeMatcher } from "../learning-paths-match";
import { EXCEL, MODEL, ROLES, TIERS, TIER_NAME, resolve, rulesFor, scoreOf, validate, type CatalogCourse, type Content, type EffectivePath, type Tier } from "./content";
import { allSignals, liveData, ONET, pathSignals, type PathSignals } from "./signals";
import { TAG, type Tag } from "./employers";

export type Pack = {
  text: string;
  ids: Map<string, string>;
  /** every figure anywhere in the evidence */
  allow: Set<string>;
  /** the figures each item states: a figure in a reply must be in an item cited with it */
  itemAllow: Map<string, Set<string>>;
  /** program constants a reply may state without a citation (the relevance floor, the limited-match line) */
  globalAllow: Set<string>;
  focus: string[];
  codes: Set<string>;
  catalog: Set<string>;
  pathKeys: Set<string>;
};

const STOP = new Set(("the a an and or of to in on for with without from by is are be this that these those it its into as at our we you i me my " +
  "path paths course courses tier tiers add remove replace change make should could would can will please suggest new more less better best job jobs " +
  "learning student students faculty skill skills demand what which why how about there their them they than then also any some all each " +
  "want wants need needs show shows most posting postings have does into only many much very like when where give make help think look teach taught " +
  "able good well more most other others such been being here just over under same").split(" "));

const r1 = (x: number) => Math.round(x * 10) / 10;
const pct = (share: number) => r1(share * 100);

class Builder {
  lines: string[] = [];
  ids = new Map<string, string>();
  nums: number[] = [];
  trustedText: string[] = [];
  untrustedText: string[] = [];
  codes = new Set<string>();
  items = new Map<string, { trusted: string; nums: number[] }>();
  private n: Record<string, number> = {};
  id(prefix: string) {
    this.n[prefix] = (this.n[prefix] ?? 0) + 1;
    return `${prefix}${this.n[prefix]}`;
  }
  /** One cited line; `nums` are the figures it states, `scraped` any third-party text in it. */
  item(prefix: string, text: string, nums: number[] = [], scraped: string[] = []) {
    const id = this.id(prefix);
    this.ids.set(id, text);
    this.lines.push(`[${id}] ${text}`);
    this.nums.push(...nums);
    let trusted = text;
    for (const s of scraped) { trusted = trusted.split(s).join(" "); this.untrustedText.push(s); }
    this.trustedText.push(trusted);
    this.items.set(id, { trusted, nums });
    return id;
  }
  line(text: string, nums: number[] = []) {
    this.lines.push(text);
    this.nums.push(...nums);
    this.trustedText.push(text);
  }
}

const roleText = (r: string) => ({ career: "career-specific", foundation: "foundation", employability: "employability", readiness: "optional career readiness", certificate: "certificate", course: "Tier 3 course", trending: "trending", elective: "elective", orientation: "orientation" })[r] ?? r;

function tokens(message: string): string[] {
  return [...new Set(message.toLowerCase().replace(/[^a-z0-9+#. -]/g, " ").split(/\s+/).map((t) => t.replace(/^[.-]+|[.-]+$/g, "")).filter((t) => t.length >= 4 && !STOP.has(t)))].slice(0, 8);
}

/** Paths the message names, as whole phrases (the full name, or a short label of two or more words), then the path open on the page. */
export function focusOf(content: Content, message: string, selected?: string | null): string[] {
  const norm = (x: string) => ` ${x.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim()} `;
  const m = norm(message);
  const out: string[] = [];
  for (const p of content.paths.filter((x) => x.status === "active")) {
    // keys and one-word labels ("analyst", "design", "legal") are ordinary words: "Cybersecurity Analyst" is not the Data Analyst path
    const phrases = [p.name, p.short].map(norm).filter((x) => x.trim().split(" ").length >= 2);
    if (phrases.some((x) => m.includes(x))) out.push(p.key);
  }
  if (selected && content.paths.some((p) => p.key === selected) && !out.includes(selected)) out.unshift(selected);
  return out.slice(0, 3);
}

function pathBlock(b: Builder, p: EffectivePath, s: PathSignals, eff: ReturnType<typeof resolve>) {
  const area = MODEL.areas.find((a) => a.key === p.area)?.name ?? p.area;
  const P = s.postings;
  b.item("P", `Path key "${p.key}": ${p.name} (area: ${area}; ${p.status}${p.added ? "; added by faculty" : ""}). Live postings now ${P.now.toLocaleString("en-US")} (${pct(P.shareNow)}% of all postings)` +
    (P.atApproval != null ? `; at the last approval ${P.atApproval.toLocaleString("en-US")} (${P.approvalBasis})` : "") + `; analysis snapshot ${P.snapshot.toLocaleString("en-US")}. ` +
    `Core-path skill coverage ${pct(s.coverage.value)}%${s.coverage.pending ? " (pending course records)" : ""}: the share of the path's 20 most requested posting skills that its core courses teach.`,
    [P.now, pct(P.shareNow), P.atApproval ?? 0, P.snapshot, pct(s.coverage.value)]);
  if (s.trend.length)
    b.item("T", `${p.name}: monthly share of all postings, ` + s.trend.map((t) => `${t.month} ${r1(t.share * 100)}% (${t.postings} of ${t.total.toLocaleString("en-US")})`).join("; "),
      s.trend.flatMap((t) => [r1(t.share * 100), t.postings, t.total]));
  // what retiring the path, or removing a course from it, would leave behind: the courses no other active path uses
  const elsewhere = new Set<string>();
  for (const q of eff.paths) if (q.key !== p.key && q.status === "active") for (const t of TIERS) for (const [n] of q.picks[t] ?? []) elsewhere.add(n);
  const sole = [...new Set(TIERS.flatMap((t) => (p.picks[t] ?? []).map(([n]) => n)))].filter((n) => !elsewhere.has(n)).sort();
  b.item("P", `${p.name}: courses in no other active path: ${sole.length ? sole.join("; ") : "none"}. ` +
    (sole.length ? "Retiring this path, or removing one of these from it, leaves that course in no active path: a rule warning that faculty can accept at approval and resolve by placing the course in another path." : "Retiring this path leaves no course without a path."),
    [sole.length]);
  b.line(`${p.name}: the draft's picks (tier · role · relevance 0-1 · the evidence behind it · O*NET core-task fit):`);
  for (const t of TIERS) {
    for (const [name, role] of p.picks[t] ?? []) {
      const sc = p.scores[name];
      const fit = sc?.[3];
      b.item("C", `${p.name} · ${TIER_NAME[t]} · ${roleText(role)} · "${name}" · relevance ${sc ? sc[0].toFixed(2) : "not scored"}${sc ? ` · ${sc[1]}` : ""}${fit != null ? ` · core-task fit ${fit.toFixed(2)}` : ""}`,
        [sc?.[0] ?? 0, fit ?? 0]);
    }
  }
  b.line(`${p.name}: the highest-relevance courses NOT in this path, by tier:`);
  for (const t of ["1", "2", "3"] as Tier[]) {
    const inPath = new Set((p.picks[t] ?? []).map((x) => x[0]));
    const cands = Object.values(eff.catalog).filter((c) => (t === "3" ? c.tier === 3 : c.tier === Number(t) && c.kind === "course") && !inPath.has(c.name) && p.scores[c.name])
      .sort((a, c) => scoreOf(p, c.name) - scoreOf(p, a.name) || a.name.localeCompare(c.name)).slice(0, t === "3" ? 5 : 6);
    for (const c of cands) {
      const sc = p.scores[c.name];
      b.item("K", `${p.name} · candidate for ${TIER_NAME[t]} · "${c.name}" (${c.kind === "certificate" ? "certificate" : c.kind === "t3course" ? "Tier 3 course" : "course"}${c.uploaded ? ", uploaded by faculty" : ""}${EXCEL.has(c.name) ? ", an Excel course" : ""}) · relevance ${sc[0].toFixed(2)} · ${sc[1]}${sc[3] != null ? ` · core-task fit ${sc[3].toFixed(2)}` : ""}`,
        [sc[0], sc[3] ?? 0]);
    }
  }
  const inPath = new Map<string, string>();
  for (const t of TIERS) for (const [n, r] of p.picks[t] ?? []) inPath.set(n, `${TIER_NAME[t]}, ${roleText(r)}`);
  for (const k of s.skills.slice(0, 10)) {
    b.item("S", `${p.name} · live skill "${k.name}": in ${pct(k.share)}% of the path's live postings (${k.postings}) · ${k.taught ? "taught by a core course" : "NOT taught by any core course"}${k.note ? ` · note: ${k.note}` : ""}`,
      [pct(k.share), k.postings]);
    if (k.taught) continue;
    // who in the catalogue could close the gap: a course plan that evidences the skill (quoted), or only the catalogue's listing
    const where = (c: CatalogCourse) => `${c.tier === 3 ? (c.kind === "certificate" ? "Tier 3 certificate" : "Tier 3 course") : `Tier ${c.tier}${c.kind === "readiness" ? " career readiness" : ""}`}` +
      `; relevance on this path ${p.scores[c.name] ? p.scores[c.name][0].toFixed(2) : "not scored"}; ${inPath.has(c.name) ? `in this path (${inPath.get(c.name)})` : "not in this path"}`;
    const all = Object.values(eff.catalog).filter((c) => c.kind !== "orientation");
    const shown = all.filter((c) => c.skills?.[k.key]).slice(0, 4);
    const listed = all.filter((c) => !c.skills?.[k.key] && c.teaches?.includes(k.key)).slice(0, 3);
    const quotes = shown.map((c) => c.evidence?.[k.key]?.[0]).filter((q): q is string => Boolean(q)).map((q) => q.slice(0, 140));
    b.item("G", `${p.name} · who teaches "${k.name}": ` +
      (shown.length ? `course plans that evidence it: ${shown.map((c, i) => `"${c.name}" (${where(c)})${c.evidence?.[k.key]?.[0] ? ` - plan text: "${quotes[i] ?? ""}"` : ""}`).join("; ")}` : "no course plan in the catalogue evidences it") +
      (listed.length ? `. Listed in the catalogue description only (its course plan does not show it): ${listed.map((c) => `"${c.name}" (${where(c)})`).join("; ")}` : "") +
      (!shown.length && !listed.length ? ". A new course, or an uploaded course structure, would be needed to teach it." : ""),
      [...shown, ...listed].map((c) => p.scores[c.name]?.[0] ?? 0), quotes);
  }
  for (const o of s.occupations.slice(0, 5)) {
    b.codes.add(o.code);
    b.item("O", `${p.name} · live occupation ${o.title} (O*NET ${o.code}${o.jz ? `, Job Zone ${o.jz}` : ""}): ${o.postings} postings`, [o.postings, o.jz ?? 0]);
  }
  const E = s.employers;
  if (E.available) {
    const tagLine = (Object.entries(E.postingsByTag) as [Tag | "none", number][]).sort((a, c) => c[1] - a[1])
      .map(([t, n]) => `${t === "none" ? "no employer named" : TAG[t].label.toLowerCase()} ${n}`).join("; ");
    const top = E.top.slice(0, 6);
    b.item("E", `${p.name} · employers (from the employer-verification pipeline): ${E.distinct} distinct; ${pct(E.verifiedShare)}% of postings from verified employers; postings by status: ${tagLine}. ` +
      `Largest: ${top.map((e) => `${e.name} ${e.postings} (${e.label.toLowerCase()}${e.aggregator ? ", a job board, not the employer" : ""})`).join("; ")}.`,
      [E.distinct, pct(E.verifiedShare), ...Object.values(E.postingsByTag), ...top.map((e) => e.postings)], top.map((e) => e.name));
  }
  for (const o of s.onet.slice(0, 2)) {
    b.codes.add(o.code);
    b.item("N", `O*NET 31.0 ${o.title} (${o.code}${o.jz ? `, Job Zone ${o.jz}` : ""}; ${Math.round(o.weight * 100)}% of the path's task-fit weight): core tasks (importance 0-100): ` +
      o.tasks.map(([imp, t]) => `(${imp}) ${t}`).join(" ") +
      (o.hot.length ? ` O*NET lists ${o.hotTotal} Hot Technology tools for it, ${o.hotInDemand} of them also In Demand; the first ${o.hot.length}, In Demand first: ${o.hot.join(", ")}.` : ""),
      [Math.round(o.weight * 100), o.jz ?? 0, ...o.tasks.map(([imp]) => imp), o.hotTotal, o.hotInDemand, o.hot.length]);
  }
  for (const a of s.alerts) b.item("A", `${p.name} · alert: ${a.message}`, []);
}

/** Occupations behind the message's words - by live posting titles (what employers call the job) and by O*NET titles -
 *  and specific occupations that only a catch-all path holds. Words that pick out few postings come first, so
 *  "cybersecurity" leads and "analyst" (in hundreds of titles) does not crowd it out. */
async function occupationBlock(b: Builder, content: Content, message: string) {
  const d = await liveData();
  const rules = rulesFor(content);
  const matcher = makeMatcher(rules);
  const name = Object.fromEntries(content.paths.map((p) => [p.key, p.name]));
  const fallback = new Set(rules.paths.filter((r) => r.fallback).map((r) => r.key));
  const byCode = new Map<string, { n: number; paths: Set<string>; titles: string[] }>();
  for (const j of d.jobs) {
    if (!j.code) continue;
    let e = byCode.get(j.code);
    if (!e) {
      e = { n: 0, paths: new Set<string>(), titles: [] };
      for (const r of matcher.paths) if (matcher.inPath(r, j.code, j.title)) e.paths.add(r.key);
      byCode.set(j.code, e);
    }
    e.n++;
    e.titles.push(j.title.toLowerCase());
  }
  const counted = (code: string) => {
    const e = byCode.get(code);
    return e?.paths.size ? `now counted in: ${[...e.paths].map((k) => `${name[k] ?? k}${fallback.has(k) ? " (catch-all)" : ""}`).join(", ")}` : "in no path";
  };
  const shown = new Set<string>();
  const show = (code: string, why: string, nums: number[]) => {
    const o = ONET.occupations[code];
    if (!o || shown.has(code)) return;
    shown.add(code);
    b.codes.add(code);
    const e = byCode.get(code);
    b.item("W", `O*NET ${o.title} (${code}${o.jz ? `, Job Zone ${o.jz}` : ""}) · ${why} · live postings ${e?.n ?? 0} · ${counted(code)}` +
      (o.tasks.length ? ` · top core task: (${o.tasks[0][0]}) ${o.tasks[0][1]}` : ""), [e?.n ?? 0, o.jz ?? 0, o.tasks[0]?.[0] ?? 0, ...nums]);
  };
  const wordRe = (w: string) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  const words = tokens(message).map((w) => {
    const re = wordRe(w.replace(/s$/, ""));
    let live = 0;
    const per = new Map<string, number>();
    for (const [code, e] of byCode) {
      const k = e.titles.filter((t) => re.test(t)).length;
      if (k) { per.set(code, k); live += k; }
    }
    const onet = Object.entries(ONET.occupations).filter(([, o]) => re.test(o.title.toLowerCase())).map(([c]) => c);
    return { w, re, live, per, onet };
  }).filter((x) => x.live >= 3 || x.onet.length)
    // the more specific a word, the fewer postings and O*NET titles it picks out
    .sort((a, c) => (a.live + 20 * a.onet.length) - (c.live + 20 * c.onet.length) || a.w.localeCompare(c.w)).slice(0, 3);
  for (const x of words) {
    const top = [...x.per.entries()].sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0])).slice(0, 5);
    if (top.length) {
      b.line(`Occupations of the ${x.live.toLocaleString("en-US")} live postings whose titles contain "${x.w}":`, [x.live]);
      for (const [code, k] of top) show(code, `${k} live posting titles contain "${x.w}"`, [k]);
    }
    const onet = x.onet.filter((c) => !shown.has(c)).sort((a, c) => (byCode.get(c)?.n ?? 0) - (byCode.get(a)?.n ?? 0) || a.localeCompare(c)).slice(0, 3);
    if (onet.length) {
      b.line(`O*NET occupations whose titles contain "${x.w}":`);
      for (const code of onet) show(code, "the O*NET title matches", []);
    }
  }
  const catchAll = [...byCode.entries()].filter(([, e]) => e.paths.size && [...e.paths].every((k) => fallback.has(k)))
    .sort((a, c) => c[1].n - a[1].n || a[0].localeCompare(c[0])).slice(0, 6);
  if (catchAll.length) {
    b.line("Specific occupations that only a catch-all path holds (candidates for a path of their own), by live postings:");
    for (const [code] of catchAll) show(code, "only in a catch-all path", []);
  }
}

export async function buildPack(content: Content, message: string, selected?: string | null): Promise<Pack> {
  const b = new Builder();
  const eff = resolve(content);
  const focus = focusOf(content, message, selected);
  const active = eff.paths.filter((p) => p.status === "active");
  const R = MODEL.rules;
  b.item("R", `Program: ${active.length} active paths in ${MODEL.areas.length} career areas; ${Object.keys(eff.catalog).length} catalogue courses. Tiers 0-3. Slots: Tier 1 up to 3 career + 3 foundation; ` +
    `Tier 2 up to 5 career + 4 foundation + 3 employability, plus 4 optional career-readiness courses; Tier 3 the main certificate, an alternative certificate, a Tier 3 course where clearly relevant, and the trending course. ` +
    `Relevance floor for career and foundation picks ${R.min_career}; a main certificate below ${R.weak_certificate} is a limited match.`,
    [active.length, MODEL.areas.length, Object.keys(eff.catalog).length, 0, 1, 2, 3, 4, 5, 6, 12, R.min_career, R.weak_certificate]);
  const v = validate(content);
  const unused = v.warnings.filter((w) => w.code === "unused-course").map((w) => w.course!);
  const other = v.warnings.filter((w) => w.code !== "unused-course");
  b.item("R", `Rule check of the draft: ${v.errors.length} errors. Catalogue courses in no active path: ${unused.length ? unused.join("; ") : "none"}. ` +
    (other.length ? `Warnings (${other.length}): ${other.slice(0, 12).map((w) => w.message).join(" | ")}` : "No other warnings."),
    [v.errors.length, unused.length, other.length]);

  const groups: Record<string, string[]> = {};
  for (const c of Object.values(eff.catalog)) {
    const g = c.kind === "orientation" ? "Orientation (fixed first step of every path)" : c.kind === "readiness" ? "Tier 2 career readiness (employability and optional roles only)"
      : c.tier === 3 ? (c.kind === "certificate" ? "Tier 3 certificates" : "Tier 3 standalone courses") : `Tier ${c.tier} courses`;
    (groups[g] ??= []).push(c.name + (c.uploaded ? " [uploaded]" : ""));
  }
  b.line("Catalogue (use these exact names; Excel at Intermediate only, one Excel course per path: " + [...EXCEL].join(" / ") + "):");
  for (const [g, names] of Object.entries(groups)) b.line(`  ${g}: ${names.sort().join("; ")}`);
  b.line(`Roles by tier: ${TIERS.map((t) => `${t}: ${ROLES[t].join(", ")}`).join(" | ")}`);

  if (focus.length) {
    for (const key of focus) {
      const s = await pathSignals(content, key);
      if (s) pathBlock(b, eff.byKey[key], s.path, eff);
    }
  } else {
    const all = await allSignals(content);
    b.line("Every active path (no single path is in focus):");
    for (const s of all.paths) {
      const top = s.alerts.find((a) => a.code === "untaught-skill");
      b.item("P", `Path key "${s.key}": ${s.name} · live postings ${s.postings.now.toLocaleString("en-US")} (${pct(s.postings.shareNow)}%) · coverage ${pct(s.coverage.value)}% · ${pct(s.verifiedShare)}% of postings from verified employers` +
        (top ? ` · ${top.message}` : "") + ` · ${s.alerts.length} alert${s.alerts.length === 1 ? "" : "s"}`,
        [s.postings.now, pct(s.postings.shareNow), pct(s.coverage.value), pct(s.verifiedShare), s.alerts.length]);
    }
    if (all.stale) b.line(`Data note: ${all.stale}`);
  }
  await occupationBlock(b, content, message);

  const results: StoredResult[] = [
    { id: "pack", tool: "learning_paths_evidence", args: { message }, result: { text: b.trustedText, nums: b.nums }, isError: false, ms: 0 },
    { id: "scraped", tool: "search_postings", args: {}, result: { names: b.untrustedText }, isError: false, ms: 0 },
  ];
  const itemAllow = new Map<string, Set<string>>();
  for (const [id, it] of b.items) itemAllow.set(id, buildAllowSet([{ id, tool: "learning_paths_evidence", args: {}, result: { text: it.trusted, nums: it.nums }, isError: false, ms: 0 }]));
  return {
    text: b.lines.join("\n"), ids: b.ids, allow: buildAllowSet(results), itemAllow,
    globalAllow: buildAllowSet([{ id: "rules", tool: "learning_paths_evidence", args: {}, result: { nums: [MODEL.rules.min_career, MODEL.rules.weak_certificate] }, isError: false, ms: 0 }]),
    focus, codes: b.codes, catalog: new Set(Object.keys(eff.catalog)), pathKeys: new Set(content.paths.map((p) => p.key)),
  };
}

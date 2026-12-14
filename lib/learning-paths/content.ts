/**
 * What a learning-path version holds, and the pure functions faculty mode is built on:
 * applying changes, comparing versions, checking the program's rules, skill coverage and
 * the job-matching rules a version implies. No database here: lib/learning-paths/versions.ts
 * stores versions, and scripts/check-learning-paths-faculty.ts tests these functions.
 *
 * A version holds only what faculty can change: each path's name, short label, texts,
 * status and tier picks; the paths faculty added, and the jobs faculty changed on a generated
 * path (each with its scores, from onet/scripts/learning_paths_score.py); and the course
 * records faculty added or edited (from an uploaded document or in the course catalogue), with
 * their scores on every path. Everything else (the generated catalogue and its relevance
 * scores, skill-coverage inputs, occupations) is the generated baseline, model.json,
 * written by onet/scripts/learning_paths_page.py from the same data as the page.
 */
import { createHash } from "node:crypto";
import modelJson from "./model.json";
import onetJson from "./onet.json";
import rulesJson from "./rules.json";
import vocabJson from "./vocab.json";
import type { PathRule, Rules } from "../learning-paths-match";

export type Tier = "0" | "1" | "2" | "3";
export const TIERS: Tier[] = ["0", "1", "2", "3"];
export const TIER_NAME: Record<Tier, string> = {
  "0": "Start here",
  "1": "Tier 1: Foundational Skills",
  "2": "Tier 2: Applied & Professional Skills",
  "3": "Tier 3: Certifications",
};
export type Pick = [name: string, role: string];
export type Picks = Record<Tier, Pick[]>;
/** A course's relevance to a path, as the page holds it: score (2 dp), basis, Hot Technology share, core-task fit, task fit by occupation. */
export type ScoreTuple = [number, string, number | null, number | null, [string, number, number][] | null];

export type CatalogCourse = {
  tier: number;
  name: string;
  desc: string;
  kind: string;
  units: string[];
  duration: string | null;
  level: string | null;
  tools: string[];
  basis_kind: string;
  teaches: string[];
  status: string;
  plans: string[];
  codes: string[];
  summary: string;
  effort: string;
  modules: { title: string; topics: string[] }[];
  skills: Record<string, string>;
  evidence: Record<string, [string, string]>;
  other: string[];
  source: string[];
  /** a faculty record: an uploaded document's, or one edited in the course catalogue */
  uploaded?: boolean;
  /** a faculty record that takes a generated course's place (a new syllabus for a course the folders already hold) */
  revises?: boolean;
  uploadId?: string;
  /** what onet/scripts/learning_paths_score.py needs to score it again (on a path added later) */
  spec?: Record<string, unknown>;
};

export type ModelPath = {
  key: string;
  area: string;
  name: string;
  short: string;
  postings: number;
  occupations: [string, number][];
  why: string;
  gap: string;
  weak: boolean;
  scores: Record<string, ScoreTuple>;
  picks: Picks;
  cov: [string, number][];
  jz: { mean: number | null; distribution?: Record<string, number> };
  trend: { ai_postings: number; ai_hot_tools: number };
};

export type Area = { key: string; name: string; fill: string; fg: string; line: string; postings: number };

export type Model = {
  postings: number;
  mapped: number;
  areas: Area[];
  catalog: CatalogCourse[];
  rules: {
    orientation: string;
    employability: string[];
    readiness: string[];
    trending: string;
    min_career: number;
    weak_certificate: number;
  };
  onetSource: string;
  live: { snapshot: string };
  paths: ModelPath[];
};

export const MODEL = modelJson as unknown as Model;
const BASE_RULES = rulesJson as Rules;

/** Evidence as the scorer reads it: [kind, keys] with kind posting, rating, unstated (or outside, for career readiness). */
export type Evidence = [string, string[]][];
/** What each generated course's relevance rests on (learning_paths_mix.CATALOG, via vocab.json): the catalogue holds only its posting keys. */
export const GENERATED_EVIDENCE = (vocabJson as unknown as { evidence: Record<string, Evidence> }).evidence;
export type Relevance = { posting: string[]; rating: string[]; unstated: string[] };
/** The evidence a course's relevance was scored from: its own (an upload or a faculty edit that was scored), else the generated course's. */
export function relevanceOf(c: CatalogCourse): Relevance {
  const ev = (c.spec as { evidence?: Evidence } | undefined)?.evidence ?? GENERATED_EVIDENCE[c.name];
  if (!ev) return { posting: [...(c.teaches ?? [])], rating: [], unstated: [...(c.tools ?? [])] };
  const r: Relevance = { posting: [], rating: [], unstated: [] };
  for (const [kind, keys] of ev) if (kind === "posting" || kind === "rating" || kind === "unstated") r[kind].push(...keys);
  return r;
}
/** each generated path's job-matching rule */
export const BASE_RULE: Record<string, PathRule> = Object.fromEntries(BASE_RULES.paths.map((r) => [r.key, r]));
const ONET_TITLE = (onetJson as unknown as { occupations: Record<string, { title: string }> }).occupations;
/** "Software Developers" for 15-1252.00; a rule's code prefix ("41-") reads as such */
export const jobTitle = (code: string) => ONET_TITLE[code]?.title ?? (ONET_TITLE[`${code}.00`]?.title ?? `every ${code} job`);

/** One Excel course per path, at Intermediate level (CIS 105 is mostly Excel): learning_paths_mix.EXCEL. */
export const EXCEL = new Set(["Excel: Intermediate", "Computer Applications and Information Technology"]);
const ADVANCED_EXCEL = /advanced\s+excel|excel[^a-z]*advanced/i;

export type PathStatus = "active" | "retired";

/** A path in a version. Generated paths hold only the editable fields; an added path also holds what the page needs to draw it. */
export type ContentPath = {
  key: string;
  area: string;
  name: string;
  short: string;
  why: string;
  gap: string;
  status: PathStatus;
  picks: Picks;
  /** true for a path faculty added */
  added?: boolean;
  /** the jobs an added path is for, or the jobs faculty changed a generated path to; with them, what scoring them gave */
  rule?: { occ: string[]; title: string | null };
  postings?: number;
  occupations?: [string, number][];
  weak?: boolean;
  scores?: Record<string, ScoreTuple>;
  cov?: [string, number][];
  jz?: { mean: number | null; distribution?: Record<string, number> };
  trend?: { ai_postings: number; ai_hot_tools: number };
  taskOccupations?: { code: string; title: string; weight: number }[];
};

export type Content = {
  schema: 1;
  paths: ContentPath[];
  /** the course records faculty added or edited, catalogue-shaped */
  courses: Record<string, CatalogCourse>;
  /** a faculty record that was scored -> path key -> relevance; empty when an edit left the course's relevance as it was */
  courseScores: Record<string, Record<string, ScoreTuple>>;
};

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Version 1: today's generated paths. */
export function baselineContent(): Content {
  return {
    schema: 1,
    paths: MODEL.paths.map((p) => ({
      key: p.key, area: p.area, name: p.name, short: p.short, why: p.why, gap: p.gap, status: "active" as const, picks: clone(p.picks),
    })),
    courses: {},
    courseScores: {},
  };
}

/** JSON with sorted keys, so equal content always hashes equally. */
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return "[" + x.map(canonical).join(",") + "]";
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonical(o[k])).join(",") + "}";
  }
  return JSON.stringify(x);
}
export const contentHash = (c: Content) => createHash("sha256").update(canonical(c)).digest("hex");

// ── the effective model: the baseline with a version applied (the page's applyContent, server side) ──

export type EffectivePath = ModelPath & { status: PathStatus; added: boolean; rule?: { occ: string[]; title: string | null } };
export type Effective = { paths: EffectivePath[]; byKey: Record<string, EffectivePath>; catalog: Record<string, CatalogCourse> };

const BASE_PATHS: Record<string, ModelPath> = Object.fromEntries(MODEL.paths.map((p) => [p.key, p]));
const BASE_CATALOG: Record<string, CatalogCourse> = Object.fromEntries(MODEL.catalog.map((c) => [c.name, c]));

export function resolve(content: Content): Effective {
  const catalog: Record<string, CatalogCourse> = { ...BASE_CATALOG };
  for (const [n, c] of Object.entries(content.courses)) catalog[n] = { ...c, uploaded: true };
  const paths = content.paths.map((c): EffectivePath => {
    const b = BASE_PATHS[c.key];
    const p: EffectivePath = b
      ? {
          ...b, name: c.name, short: c.short, why: c.why, gap: c.gap, picks: c.picks, status: c.status, added: false,
          // faculty changed its jobs: what scoring the new jobs gave replaces the generated figures
          ...(c.rule ? {
            rule: c.rule, postings: c.postings ?? b.postings, occupations: c.occupations ?? b.occupations, weak: c.weak ?? b.weak,
            scores: c.scores ?? b.scores, cov: c.cov ?? b.cov, jz: c.jz ?? b.jz, trend: c.trend ?? b.trend,
          } : {}),
        }
      : {
          key: c.key, area: c.area, name: c.name, short: c.short, why: c.why, gap: c.gap, picks: c.picks, status: c.status, added: true,
          postings: c.postings ?? 0, occupations: c.occupations ?? [], weak: c.weak ?? false, scores: c.scores ?? {},
          cov: c.cov ?? [], jz: c.jz ?? { mean: null }, trend: c.trend ?? { ai_postings: 0, ai_hot_tools: 0 }, rule: c.rule,
        };
    p.scores = { ...p.scores };
    for (const [name, byPath] of Object.entries(content.courseScores)) if (byPath[p.key]) p.scores[name] = byPath[p.key];
    return p;
  });
  return { paths, byKey: Object.fromEntries(paths.map((p) => [p.key, p])), catalog };
}

export const scoreOf = (p: { scores: Record<string, ScoreTuple> }, name: string): number => p.scores[name]?.[0] ?? 0;

// ── skill coverage: the page's coverage(), exactly ──

const CORE = new Set(["orientation", "career", "foundation", "employability", "swapped"]);
export function corePicks(picks: Picks): string[] {
  const out: string[] = [];
  for (const t of ["0", "1", "2"] as Tier[]) for (const [n, r] of picks[t] ?? []) if (CORE.has(r)) out.push(n);
  const main = (picks["3"] ?? []).find((x) => x[1] === "certificate");
  if (main) out.push(main[0]);
  for (const [n, r] of picks["3"] ?? []) if (r === "course") out.push(n);
  return out;
}
export function coverage(p: { cov: [string, number][] }, picks: Picks, catalog: Record<string, CatalogCourse>) {
  const chosen = corePicks(picks);
  const pending = chosen.some((n) => catalog[n]?.status === "pending");
  const taught = new Set<string>();
  for (const n of chosen) for (const s of Object.keys(catalog[n]?.skills ?? {})) taught.add(s);
  let num = 0, den = 0;
  for (const [s, v] of p.cov) { den += v; if (taught.has(s)) num += v; }
  return { value: den ? num / den : 0, pending, taught };
}

// ── changes ──

export type Op =
  | { op: "replace"; path: string; tier: Tier; from: string; to: string }
  | { op: "add"; path: string; tier: Tier; course: string; role: string; index?: number }
  | { op: "remove"; path: string; tier: Tier; course: string }
  | { op: "move"; path: string; tier: Tier; course: string; index: number }
  | { op: "role"; path: string; tier: Tier; course: string; role: string }
  | { op: "edit"; path: string; field: "name" | "short" | "why" | "gap"; value: string }
  | { op: "retire"; path: string }
  | { op: "reinstate"; path: string }
  | { op: "addPath"; path: ContentPath }
  | { op: "setJobs"; path: string; rule: { occ: string[]; title: string | null }; scored: ScoredJobs }
  | { op: "addCourse"; course: CatalogCourse; scores: Record<string, ScoreTuple> }
  | { op: "updateCourse"; course: CatalogCourse; scores: Record<string, ScoreTuple> };

/** What onet/scripts/learning_paths_score.py gives for a path's jobs: its courses picked anew, and the figures behind them. */
export type ScoredJobs = {
  picks: Picks; postings: number; occupations: [string, number][]; weak: boolean; scores: Record<string, ScoreTuple>;
  cov: [string, number][]; jz: { mean: number | null; distribution?: Record<string, number> }; trend: { ai_postings: number; ai_hot_tools: number };
  taskOccupations: { code: string; title: string; weight: number }[];
};

export class OpError extends Error {}

export const ROLES: Record<Tier, string[]> = {
  "0": ["orientation"],
  "1": ["career", "foundation", "elective"],
  "2": ["career", "foundation", "employability", "readiness", "elective"],
  "3": ["certificate", "course", "trending", "elective"],
};

function pathOf(c: Content, key: string): ContentPath {
  const p = c.paths.find((x) => x.key === key);
  if (!p) throw new OpError(`there is no path "${key}"`);
  return p;
}
function tierOf(p: ContentPath, tier: Tier): Pick[] {
  if (!TIERS.includes(tier)) throw new OpError(`there is no tier "${tier}"`);
  p.picks[tier] = p.picks[tier] ?? [];
  return p.picks[tier];
}
function indexIn(list: Pick[], name: string, p: ContentPath, tier: Tier): number {
  const i = list.findIndex((x) => x[0] === name);
  if (i < 0) throw new OpError(`"${name}" is not in ${p.name}, ${TIER_NAME[tier]}`);
  return i;
}

/** Apply changes to a copy of the content. Throws OpError on a change that cannot be made; validate() judges the result. */
export function applyOps(content: Content, ops: Op[]): Content {
  const c = clone(content);
  for (const o of ops) {
    switch (o.op) {
      case "replace": {
        const p = pathOf(c, o.path), list = tierOf(p, o.tier), i = indexIn(list, o.from, p, o.tier);
        if (o.from === o.to) throw new OpError(`"${o.from}" would replace itself`);
        list[i] = [o.to, list[i][1]];
        break;
      }
      case "add": {
        const p = pathOf(c, o.path), list = tierOf(p, o.tier);
        if (list.some((x) => x[0] === o.course)) throw new OpError(`"${o.course}" is already in ${p.name}, ${TIER_NAME[o.tier]}`);
        const at = o.index == null ? list.length : Math.max(0, Math.min(list.length, o.index));
        list.splice(at, 0, [o.course, o.role]);
        break;
      }
      case "remove": {
        const p = pathOf(c, o.path), list = tierOf(p, o.tier);
        list.splice(indexIn(list, o.course, p, o.tier), 1);
        break;
      }
      case "move": {
        const p = pathOf(c, o.path), list = tierOf(p, o.tier), i = indexIn(list, o.course, p, o.tier);
        const [x] = list.splice(i, 1);
        list.splice(Math.max(0, Math.min(list.length, o.index)), 0, x);
        break;
      }
      case "role": {
        const p = pathOf(c, o.path), list = tierOf(p, o.tier), i = indexIn(list, o.course, p, o.tier);
        list[i] = [list[i][0], o.role];
        break;
      }
      case "edit": {
        const p = pathOf(c, o.path);
        if (!["name", "short", "why", "gap"].includes(o.field)) throw new OpError(`"${o.field}" cannot be edited`);
        p[o.field] = String(o.value ?? "").trim();
        break;
      }
      case "retire": {
        const p = pathOf(c, o.path);
        if (p.status === "retired") throw new OpError(`${p.name} is already retired`);
        p.status = "retired";
        break;
      }
      case "reinstate": {
        const p = pathOf(c, o.path);
        if (p.status !== "retired") throw new OpError(`${p.name} is not retired`);
        p.status = "active";
        break;
      }
      case "addPath": {
        if (c.paths.some((x) => x.key === o.path.key) || BASE_PATHS[o.path.key]) throw new OpError(`a path with key "${o.path.key}" already exists`);
        c.paths.push({ ...clone(o.path), status: "active", added: true });
        break;
      }
      case "setJobs": {
        const p = pathOf(c, o.path);
        if (BASE_RULE[p.key]?.fallback) throw new OpError(`${p.name} takes the jobs in its area that no other path takes: its jobs follow from the other paths`);
        if (!o.rule || !Array.isArray(o.rule.occ) || !o.rule.occ.length) throw new OpError(`${p.name} needs at least one job`);
        const s = clone(o.scored);
        Object.assign(p, {
          rule: { occ: [...o.rule.occ], title: o.rule.title ?? null }, picks: s.picks, postings: s.postings, occupations: s.occupations,
          weak: s.weak, scores: s.scores, cov: s.cov, jz: s.jz, trend: s.trend, taskOccupations: s.taskOccupations,
        });
        // The scorer scored every course for the new jobs, faculty courses included; their own per-path scores (resolve
        // lays them over the path's) were for the old jobs, so the new figures replace them on this path.
        for (const [n, byPath] of Object.entries(c.courseScores)) if (byPath[p.key] && s.scores[n]) byPath[p.key] = s.scores[n];
        break;
      }
      case "addCourse": {
        if (BASE_CATALOG[o.course.name] || c.courses[o.course.name]) throw new OpError(`a course named "${o.course.name}" is already in the catalogue`);
        c.courses[o.course.name] = { ...clone(o.course), uploaded: true };
        c.courseScores[o.course.name] = clone(o.scores);
        break;
      }
      case "updateCourse": {
        const n = o.course.name, was = c.courses[n] ?? BASE_CATALOG[n];
        if (!was) throw new OpError(`there is no course named "${n}" to update`);
        if (was.kind !== o.course.kind || was.tier !== o.course.tier)
          throw new OpError(`"${n}" is a Tier ${was.tier} ${was.kind}; a new course structure keeps the course's tier and kind`);
        c.courses[n] = { ...clone(o.course), uploaded: true, revises: Boolean(BASE_CATALOG[n]) };
        c.courseScores[n] = clone(o.scores);
        break;
      }
      default:
        throw new OpError(`unknown change ${JSON.stringify(o)}`);
    }
  }
  return c;
}

// ── the program's rules ──

export type Issue = { code: string; message: string; path?: string; tier?: Tier; course?: string };
export type Validation = { errors: Issue[]; warnings: Issue[] };

/** Errors block a commit; warnings are shown with it. The rules are the 30 Nov 2026 program design (learning_paths_mix.py). */
export function validate(content: Content): Validation {
  const errors: Issue[] = [], warnings: Issue[] = [];
  const eff = resolve(content);
  const R = MODEL.rules;
  const areas = new Set(MODEL.areas.map((a) => a.key));
  const keys = new Set<string>();
  for (const name of EXCEL) if (!BASE_CATALOG[name]) errors.push({ code: "excel-rule", message: `The Excel rule names "${name}", which is not in the catalogue` });

  for (const p of eff.paths) {
    if (keys.has(p.key)) errors.push({ code: "duplicate-path", path: p.key, message: `Two paths have the key "${p.key}"` });
    keys.add(p.key);
    if (!p.name.trim()) errors.push({ code: "path-name", path: p.key, message: `Path "${p.key}" has no name` });
    if (!areas.has(p.area)) errors.push({ code: "path-area", path: p.key, message: `${p.name}: "${p.area}" is not one of the ${areas.size} career areas` });
    if (p.status !== "active") continue;
    const where = (t: Tier) => `${p.name}, ${TIER_NAME[t]}`;

    const t0 = p.picks["0"] ?? [];
    if (t0.length !== 1 || t0[0][0] !== R.orientation || t0[0][1] !== "orientation")
      errors.push({ code: "orientation", path: p.key, tier: "0", message: `${p.name}: every path starts with "${R.orientation}" and nothing else` });

    const seen = new Set<string>();
    let excel = 0;
    for (const t of TIERS) {
      for (const [n, role] of p.picks[t] ?? []) {
        const c = eff.catalog[n];
        if (!c) { errors.push({ code: "unknown-course", path: p.key, tier: t, course: n, message: `${where(t)}: "${n}" is not in the catalogue` }); continue; }
        if (seen.has(n)) errors.push({ code: "duplicate-course", path: p.key, tier: t, course: n, message: `${p.name}: "${n}" appears twice` });
        seen.add(n);
        if (EXCEL.has(n)) excel++;
        if (!ROLES[t].includes(role)) errors.push({ code: "role", path: p.key, tier: t, course: n, message: `${where(t)}: "${role}" is not a role in this tier` });
        const okTier = t === "0" ? c.kind === "orientation" : t === "3" ? c.tier === 3 : c.tier === Number(t) && c.kind !== "orientation";
        if (!okTier) errors.push({ code: "tier", path: p.key, tier: t, course: n, message: `${where(t)}: "${n}" is a ${c.kind === "orientation" ? "orientation" : `Tier ${c.tier}`} course` });
        if (t === "3" && role === "certificate" && c.kind !== "certificate") errors.push({ code: "role", path: p.key, tier: t, course: n, message: `${where(t)}: "${n}" is not a certificate program` });
        if (t === "3" && role === "course" && c.kind !== "t3course") errors.push({ code: "role", path: p.key, tier: t, course: n, message: `${where(t)}: "${n}" is not a standalone Tier 3 course` });
        if ((role === "employability" || role === "readiness") && c.kind !== "readiness") errors.push({ code: "role", path: p.key, tier: t, course: n, message: `${where(t)}: "${n}" is not a career-readiness course` });
        if ((role === "career" || role === "foundation") && c.kind !== "course") errors.push({ code: "role", path: p.key, tier: t, course: n, message: `${where(t)}: a career or foundation slot takes a course, not "${n}"` });
        if ((role === "career" || role === "foundation") && p.scores[n] && scoreOf(p, n) < R.min_career)
          warnings.push({ code: "low-relevance", path: p.key, tier: t, course: n, message: `${where(t)}: "${n}" has relevance ${scoreOf(p, n).toFixed(2)}, below the ${R.min_career} floor for a ${role} pick` });
        if (!p.scores[n] && c.kind !== "orientation") warnings.push({ code: "unscored", path: p.key, tier: t, course: n, message: `${where(t)}: "${n}" has no relevance score on this path` });
        if (ADVANCED_EXCEL.test(n)) warnings.push({ code: "advanced-excel", path: p.key, tier: t, course: n, message: `${where(t)}: "${n}": the program uses Excel at Intermediate level only` });
      }
    }
    if (excel > 1) errors.push({ code: "excel", path: p.key, message: `${p.name}: one Excel course per path (Intermediate); it has ${excel}` });

    const t3 = p.picks["3"] ?? [];
    const main = t3.find((x) => x[1] === "certificate");
    if (!main) warnings.push({ code: "no-certificate", path: p.key, tier: "3", message: `${p.name}: no certificate program in Tier 3` });
    else if (p.scores[main[0]] && scoreOf(p, main[0]) < R.weak_certificate)
      warnings.push({ code: "weak-certificate", path: p.key, tier: "3", course: main[0], message: `${p.name}: the main certificate's relevance is ${scoreOf(p, main[0]).toFixed(2)}, below ${R.weak_certificate} (a limited match)` });
    if (!t3.some((x) => x[0] === R.trending)) warnings.push({ code: "no-trending", path: p.key, tier: "3", message: `${p.name}: "${R.trending}" (the trending course) is not in the path` });
    // The slots are a ceiling filled only with courses at or above the relevance floor, so a short tier is by design
    // unless a relevant course is left out of the path.
    for (const [t, roles, quota, design] of [["1", ["career", "foundation"], 6, "3 + 3"], ["2", ["career", "foundation", "employability"], 12, "5 + 4 + 3"]] as const) {
      const list = p.picks[t] ?? [];
      const core = list.filter((x) => (roles as readonly string[]).includes(x[1])).length;
      if (core > quota) warnings.push({ code: "quota", path: p.key, tier: t, message: `${p.name}: ${TIER_NAME[t]} has ${core} core courses; the program design is at most ${quota} (${design})` });
      else if (core < quota) {
        const inPath = new Set(list.map((x) => x[0]));
        const left = Object.values(eff.catalog).filter((c) => c.tier === Number(t) && c.kind === "course" && !inPath.has(c.name) && scoreOf(p, c.name) >= R.min_career)
          .sort((a, b) => scoreOf(p, b.name) - scoreOf(p, a.name));
        if (left.length) warnings.push({ code: "quota", path: p.key, tier: t, message: `${p.name}: ${TIER_NAME[t]} has ${core} of ${quota} core slots filled while ${left.length} relevant course${left.length > 1 ? "s are" : " is"} not in the path (${left.slice(0, 3).map((c) => `${c.name} ${scoreOf(p, c.name).toFixed(2)}`).join(", ")})` });
      }
    }
  }
  // 30 Nov 2026: every course in the folders appears in at least one path
  const used = new Set(eff.paths.filter((p) => p.status === "active").flatMap((p) => TIERS.flatMap((t) => (p.picks[t] ?? []).map((x) => x[0]))));
  for (const n of Object.keys(eff.catalog)) if (!used.has(n)) warnings.push({ code: "unused-course", course: n, message: `"${n}" is in no active path (every catalogue course should appear in at least one)` });
  return { errors, warnings };
}

// ── comparing versions ──

export type Change =
  | { kind: "path-added"; path: string; name: string; area: string }
  | { kind: "path-retired"; path: string; name: string }
  | { kind: "path-reinstated"; path: string; name: string }
  | { kind: "text"; path: string; name: string; field: string; before: string; after: string }
  | { kind: "jobs"; path: string; name: string; added: string[]; removed: string[]; filter: "dropped" | "added" | null }
  | { kind: "course-added"; path: string; name: string; tier: Tier; course: string; role: string }
  | { kind: "course-removed"; path: string; name: string; tier: Tier; course: string; role: string }
  | { kind: "course-replaced"; path: string; name: string; tier: Tier; course: string; replaces: string; role: string }
  | { kind: "course-moved"; path: string; name: string; tier: Tier; course: string; from: number; to: number }
  | { kind: "role-changed"; path: string; name: string; tier: Tier; course: string; before: string; after: string }
  | { kind: "catalog-added"; course: string; tier: number; courseKind: string }
  /** fields: what differs in the course's record; rescored: its relevance changed (it was scored again) */
  | { kind: "catalog-updated"; course: string; tier: number; courseKind: string; fields?: string[]; rescored?: boolean }
  | { kind: "catalog-removed"; course: string; tier: number; courseKind: string; restored: boolean };

/** Longest common subsequence: the courses that kept their relative order. */
function lcs(a: string[], b: string[]): Set<string> {
  const m = a.length, n = b.length, d: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) d[i][j] = a[i] === b[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const out = new Set<string>();
  for (let i = 0, j = 0; i < m && j < n;) {
    if (a[i] === b[j]) { out.add(a[i]); i++; j++; } else if (d[i + 1][j] >= d[i][j + 1]) i++; else j++;
  }
  return out;
}

/** What differs between two records of one course, in words, for the history, the proposal and the CSV. */
export function recordFields(was: CatalogCourse, now: CatalogCourse): string[] {
  const sorted = (xs: string[] | undefined) => [...(xs ?? [])].sort();
  const F: [string, (c: CatalogCourse, r: Relevance) => unknown][] = [
    ["description", (c) => c.desc],
    ["content summary", (c) => c.summary ?? ""],
    ["modules", (c) => (c.modules ?? []).map((m) => m.title)],
    ["topics", (c) => (c.modules ?? []).map((m) => m.topics ?? [])],
    ["skills taught", (c) => [c.skills ?? {}, c.evidence ?? {}]],
    ["course code", (c) => (c.codes ?? []).filter((x) => x && !/^T3-/.test(x))],
    ["level", (c) => c.level ?? null],
    ["duration", (c) => c.duration ?? null],
    ["tools", (c) => sorted(c.tools)],
    ["relevance evidence", (_c, r) => [sorted(r.posting), sorted(r.rating), sorted(r.unstated)]],
  ];
  const rw = relevanceOf(was), rn = relevanceOf(now);
  return F.filter(([, f]) => canonical(f(was, rw)) !== canonical(f(now, rn))).map(([n]) => n);
}

export function diff(a: Content, b: Content): Change[] {
  const out: Change[] = [];
  const A = Object.fromEntries(a.paths.map((p) => [p.key, p]));
  for (const [n, c] of Object.entries(b.courses)) {
    const info = { course: n, tier: c.tier, courseKind: c.kind };
    const was = a.courses[n] ?? BASE_CATALOG[n];
    const rescored = canonical(a.courseScores[n] ?? {}) !== canonical(b.courseScores[n] ?? {});
    if (!was) out.push({ kind: "catalog-added", ...info });
    else if (!a.courses[n] || canonical(a.courses[n]) !== canonical(c) || rescored) out.push({ kind: "catalog-updated", ...info, fields: recordFields(was, c), rescored });
  }
  // only a restore takes an upload away: a revised course goes back to its catalogue record
  for (const [n, c] of Object.entries(a.courses)) if (!b.courses[n]) out.push({ kind: "catalog-removed", course: n, tier: c.tier, courseKind: c.kind, restored: Boolean(BASE_CATALOG[n]) });
  for (const q of b.paths) {
    const p = A[q.key];
    if (!p) { out.push({ kind: "path-added", path: q.key, name: q.name, area: q.area }); continue; }
    if (p.status !== q.status) out.push({ kind: q.status === "retired" ? "path-retired" : "path-reinstated", path: q.key, name: q.name });
    for (const f of ["name", "short", "why", "gap"] as const) if (p[f] !== q[f]) out.push({ kind: "text", path: q.key, name: q.name, field: f, before: p[f], after: q[f] });
    const ra = ruleOf(p), rb = ruleOf(q);
    if (ra && rb && canonical(ra) !== canonical(rb)) {
      out.push({
        kind: "jobs", path: q.key, name: q.name, added: rb.occ.filter((x) => !ra.occ.includes(x)), removed: ra.occ.filter((x) => !rb.occ.includes(x)),
        filter: ra.title && !rb.title ? "dropped" : !ra.title && rb.title ? "added" : null,
      });
    }
    for (const t of TIERS) {
      const x = p.picks[t] ?? [], y = q.picks[t] ?? [];
      const xn = x.map((v) => v[0]), yn = y.map((v) => v[0]);
      const removed = x.filter((v) => !yn.includes(v[0])), added = y.filter((v) => !xn.includes(v[0]));
      // a removal and an addition at the same position are a replacement
      const pairs = new Map<string, string>();
      for (const r of removed) {
        const at = xn.indexOf(r[0]);
        const s = added.find((v) => yn.indexOf(v[0]) === at && !pairs.has(v[0]));
        if (s) pairs.set(s[0], r[0]);
      }
      for (const v of added) {
        const was = pairs.get(v[0]);
        out.push(was ? { kind: "course-replaced", path: q.key, name: q.name, tier: t, course: v[0], replaces: was, role: v[1] }
          : { kind: "course-added", path: q.key, name: q.name, tier: t, course: v[0], role: v[1] });
      }
      const paired = new Set(pairs.values());
      for (const v of removed) if (!paired.has(v[0])) out.push({ kind: "course-removed", path: q.key, name: q.name, tier: t, course: v[0], role: v[1] });
      const common = xn.filter((n) => yn.includes(n)), commonB = yn.filter((n) => xn.includes(n));
      const kept = lcs(common, commonB);
      for (const n of commonB) if (!kept.has(n)) out.push({ kind: "course-moved", path: q.key, name: q.name, tier: t, course: n, from: xn.indexOf(n), to: yn.indexOf(n) });
      for (const v of y) {
        const old = x.find((w) => w[0] === v[0]);
        if (old && old[1] !== v[1]) out.push({ kind: "role-changed", path: q.key, name: q.name, tier: t, course: v[0], before: old[1], after: v[1] });
      }
    }
  }
  return out;
}

/** The jobs a path is for in a version: its own rule if it has one, else the generated rule. */
function ruleOf(p: ContentPath): { occ: string[]; title: string | null } | null {
  if (p.rule) return { occ: p.rule.occ, title: p.rule.title ?? null };
  const r = BASE_RULE[p.key];
  return r ? { occ: r.occ, title: r.title } : null;
}

const listOf = (xs: string[]) => xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/** One line per change, for commit messages, the history and the CSV. */
export function describe(ch: Change): string {
  switch (ch.kind) {
    case "path-added": return `Added path ${ch.name}`;
    case "path-retired": return `Retired ${ch.name}`;
    case "path-reinstated": return `Reinstated ${ch.name}`;
    case "text": return `${ch.name}: edited the ${ch.field === "why" ? "rationale" : ch.field === "gap" ? "catalogue gap" : ch.field}`;
    case "jobs": return `${ch.name}: jobs changed (${[
      ch.added.length ? `now also for ${listOf(ch.added.map(jobTitle))}` : "",
      ch.removed.length ? `no longer for ${listOf(ch.removed.map(jobTitle))}` : "",
      ch.filter === "dropped" ? "every job title counts" : ch.filter === "added" ? "only some job titles count" : "",
    ].filter(Boolean).join("; ")}); its courses were scored again`;
    case "course-added": return `${ch.name}, ${TIER_NAME[ch.tier]}: added ${ch.course} (${ch.role})`;
    case "course-removed": return `${ch.name}, ${TIER_NAME[ch.tier]}: removed ${ch.course}`;
    case "course-replaced": return `${ch.name}, ${TIER_NAME[ch.tier]}: ${ch.replaces} → ${ch.course}`;
    case "course-moved": return `${ch.name}, ${TIER_NAME[ch.tier]}: moved ${ch.course} from position ${ch.from + 1} to ${ch.to + 1}`;
    case "role-changed": return `${ch.name}, ${TIER_NAME[ch.tier]}: ${ch.course} is now ${ch.after} (was ${ch.before})`;
    case "catalog-added": return `Added ${ch.course} to the catalogue (Tier ${ch.tier} ${ch.courseKind === "certificate" ? "certificate" : "course"})`;
    case "catalog-updated": return `${ch.course}: ${ch.fields?.length ? `course record edited (${listOf(ch.fields)})` : "new course record"}; ${ch.rescored === false ? "relevance unchanged" : "relevance re-scored on every path"}`;
    case "catalog-removed": return ch.restored ? `${ch.course}: back to the catalogue's own course record` : `Removed ${ch.course} (an uploaded course) from the catalogue`;
  }
}

// ── the job-matching rules a version implies (for live counts) ──

/** The generated rules less retired paths (with any jobs faculty changed), plus each added path's rule: fallbacks and title exclusions shift accordingly. */
export function rulesFor(content: Content): Rules {
  const active = new Set(content.paths.filter((p) => p.status === "active").map((p) => p.key));
  const own = new Map(content.paths.filter((p) => !p.added && p.rule).map((p) => [p.key, p.rule!]));
  // a generated path keeps its place (fallback order) and its title exclusions; faculty may have changed its jobs
  const paths: PathRule[] = BASE_RULES.paths.filter((r) => active.has(r.key))
    .map((r) => own.has(r.key) ? { ...r, occ: own.get(r.key)!.occ, title: own.get(r.key)!.title } : r);
  for (const p of content.paths) {
    if (!p.added || p.status !== "active" || !p.rule) continue;
    paths.push({ key: p.key, area: p.area, name: p.name, occ: p.rule.occ, title: p.rule.title, notTitle: false, fallback: false, snapshotPostings: p.postings ?? 0 });
  }
  return { ...BASE_RULES, paths };
}

/** Title keywords as a pattern both Python's re and JavaScript read the same way: each keyword literal, matched at a word start. */
export function titlePattern(keywords: string[]): string | null {
  const ks = keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (!ks.length) return null;
  return "\\b(?:" + ks.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).join("|") + ")";
}

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 32) || "path";

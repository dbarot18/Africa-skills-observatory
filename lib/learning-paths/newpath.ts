/**
 * A path faculty want to add (from the editor or the assistant), or a change to a path that exists: checked
 * against O*NET 31.0 and the career areas, with an immediate live-count preview, before the scorer is asked
 * to fill it (onet/scripts/learning_paths_score.py path, through scorer.ts). Only a change of jobs is scored;
 * a change of name or texts goes straight to a proposal.
 */
import { liveGroups } from "../learning-paths";
import { makeMatcher } from "../learning-paths-match";
import { BASE_RULE, canonical, MODEL, rulesFor, slugify, titlePattern, type Content, type ContentPath, type Op, type Picks } from "./content";
import type { Progress } from "./jobs";
import { createProposal } from "./proposals";
import { runScorer, scorerContext } from "./scorer";
import { ONET } from "./signals";
import { getVersion, VersionError } from "./versions";

export type PathDraft = { area: string; name: string; short?: string; occ: string[]; keywords?: string[]; why?: string; gap?: string };

export type PathPreview = {
  key: string;
  area: string;
  name: string;
  short: string;
  why: string;
  gap: string;
  rule: { occ: string[]; title: string | null };
  keywords: string[];
  postings: number;
  occupations: { code: string; title: string; jz: number | null; postings: number }[];
  /** paths whose live count the new path changes (a specific path takes postings out of a catch-all) */
  shifted: { path: string; name: string; before: number; after: number }[];
  /** other specific paths that keep counting the same postings: the new path would sit beside them */
  overlap: { path: string; name: string; n: number }[];
  problems: string[];
};

/** Live postings needed before a path is scored: the scorer's MIN_POSTINGS on the analysis snapshot. */
export const MIN_POSTINGS = 10;

/** "15-1212" and "15-1212.00" both name the O*NET 31.0 occupation 15-1212.00. */
export function onetCode(raw: string): string | null {
  const c = String(raw ?? "").trim();
  if (ONET.occupations[c]) return c;
  if (/^\d{2}-\d{4}$/.test(c) && ONET.occupations[`${c}.00`]) return `${c}.00`;
  return null;
}

export async function previewPath(content: Content, d: PathDraft): Promise<PathPreview> {
  const problems: string[] = [];
  const area = MODEL.areas.find((a) => a.key === d.area || a.name.toLowerCase() === String(d.area ?? "").toLowerCase());
  if (!area) problems.push(`"${d.area}" is not one of the ${MODEL.areas.length} career areas: ${MODEL.areas.map((a) => `${a.key} (${a.name})`).join(", ")}`);
  const name = String(d.name ?? "").trim().slice(0, 80);
  if (!name) problems.push("The path needs a name.");
  const occ: string[] = [];
  for (const raw of d.occ ?? []) {
    const c = onetCode(raw);
    if (!c) problems.push(`"${raw}" is not an O*NET 31.0 occupation code`);
    else if (!occ.includes(c)) occ.push(c);
  }
  if (!occ.length && !(d.occ ?? []).length) problems.push("Pick at least one job (O*NET occupation) for the path.");
  const keywords = [...new Set((d.keywords ?? []).map((k) => String(k).trim()).filter(Boolean))].slice(0, 12);
  const title = titlePattern(keywords);

  const taken = new Set([...content.paths.map((p) => p.key), ...MODEL.paths.map((p) => p.key)]);
  let key = slugify(name), i = 2;
  while (taken.has(key)) key = `${slugify(name).slice(0, 29)}_${i++}`;
  if (content.paths.some((p) => p.status === "active" && p.name.toLowerCase() === name.toLowerCase())) problems.push(`A path named "${name}" already exists.`);

  const rule = { occ, title };
  const base = rulesFor(content);
  const withNew = { ...base, paths: [...base.paths, { key, area: area?.key ?? "", name, occ, title, notTitle: false, fallback: false, snapshotPostings: 0 }] };
  const groups = await liveGroups();
  const before = makeMatcher(base).count(groups), after = makeMatcher(withNew).count(groups);
  const postings = after.paths[key] ?? 0;
  const m = makeMatcher(withNew), mine = m.paths.find((p) => p.key === key)!;
  const byCode = new Map<string, number>();
  const overlap = new Map<string, number>();
  for (const g of groups) {
    if (!m.inPath(mine, g.code, g.title)) continue;
    byCode.set(g.code, (byCode.get(g.code) ?? 0) + g.n);
    for (const p of m.paths) if (p !== mine && !p.fallback && m.inPath(p, g.code, g.title)) overlap.set(p.key, (overlap.get(p.key) ?? 0) + g.n);
  }
  const names = Object.fromEntries(content.paths.map((p) => [p.key, p.name]));
  if (occ.length && postings < MIN_POSTINGS)
    problems.push(`Only ${postings} job${postings === 1 ? "" : "s"} on the dashboard match; a path needs at least ${MIN_POSTINGS}, or its course relevance figures mean little.`);
  return {
    key, area: area?.key ?? String(d.area ?? ""), name, short: String(d.short ?? "").trim().slice(0, 40) || name,
    why: String(d.why ?? "").trim().slice(0, 600), gap: String(d.gap ?? "").trim().slice(0, 600),
    rule, keywords, postings,
    occupations: [...byCode.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8)
      .map(([code, n]) => ({ code, title: ONET.occupations[code]?.title ?? code, jz: ONET.occupations[code]?.jz ?? null, postings: n })),
    shifted: Object.keys(before.paths).filter((k) => before.paths[k] !== after.paths[k])
      .map((k) => ({ path: k, name: names[k] ?? k, before: before.paths[k], after: after.paths[k] })),
    overlap: [...overlap.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ path: k, name: names[k] ?? k, n })),
    problems,
  };
}

/** Job: score a new path by the pipeline's method (all courses, quota and lift rules) and propose it. */
export async function scoreNewPath(preview: PathPreview, meta: { request: string; evidenceIds: string[]; source: string }, author: string, progress: Progress) {
  const draft = await getVersion("draft");
  const again = await previewPath(draft.content, { area: preview.area, name: preview.name, short: preview.short, occ: preview.rule.occ, keywords: preview.keywords, why: preview.why, gap: preview.gap });
  if (again.problems.length) throw new VersionError(422, again.problems.join(" "));
  const result = await runScorer("path", {
    ...scorerContext(draft.content), taskFit: true,
    path: { key: again.key, area: again.area, name: again.name, occ: again.rule.occ, title: again.rule.title, why: again.why, gap: again.gap },
  }, progress);
  progress("preparing the proposal");
  const r = result.path;
  const path: ContentPath = {
    key: again.key, area: again.area, name: again.name, short: again.short, why: again.why || r.why, gap: again.gap || r.gap, status: "active",
    picks: r.picks as Picks, added: true, rule: again.rule, postings: r.postings, occupations: r.occupations, weak: r.weak,
    scores: r.scores, cov: r.cov, jz: r.jz, trend: r.trend, taskOccupations: r.task_occupations,
  };
  const area = MODEL.areas.find((a) => a.key === again.area)?.name ?? again.area;
  const proposal = await createProposal({
    ops: [{ op: "addPath", path }], source: meta.source, request: meta.request || `Add the path ${again.name}`,
    summary: `Add the path ${again.name} (${area}): ${again.postings.toLocaleString("en-US")} live postings`, evidenceIds: meta.evidenceIds, author, baseId: draft.id,
  });
  return { proposal, preview: again, task: result.task, notes: result.notes, snapshotPostings: r.postings };
}

// ── changing a path that exists ──

export type PathEdit = { edit: string; name?: string; short?: string; why?: string; gap?: string; occ?: string[]; keepFilter?: boolean };

export type EditPreview = PathPreview & {
  edit: true;
  /** live postings in the path now */
  was: number;
  /** the path takes the jobs no other path takes: its jobs follow from the others and are not edited */
  fallback: boolean;
  jobsChanged: boolean;
  textOps: Op[];
  changed: boolean;
};

/**
 * The jobs faculty ticked, as a rule: a code prefix of the old rule ("41-", every sales job) stays as it is while
 * every job under it is still ticked, so leaving the jobs alone leaves the rule alone.
 */
export function jobsRule(ticked: string[], old: string[], live: Set<string>): string[] {
  const t = new Set(ticked), out: string[] = [], covered = new Set<string>();
  for (const x of old) {
    const under = [...live].filter((c) => c.startsWith(x));
    // a prefix with no live job under it was never shown, so it was never unticked
    if (under.every((c) => t.has(c))) { out.push(x); under.forEach((c) => covered.add(c)); }
  }
  for (const c of ticked) if (!covered.has(c) && !out.some((x) => c.startsWith(x))) out.push(c);
  return out;
}

export async function previewEdit(content: Content, d: PathEdit): Promise<EditPreview> {
  const c = content.paths.find((p) => p.key === d.edit);
  if (!c) throw new VersionError(404, `there is no path "${d.edit}"`);
  const problems: string[] = [];
  const name = String(d.name ?? c.name).trim().slice(0, 120);
  if (!name) problems.push("The path needs a name.");
  if (content.paths.some((p) => p.key !== c.key && p.status === "active" && p.name.toLowerCase() === name.toLowerCase())) problems.push(`A path named "${name}" already exists.`);
  const next = {
    name, short: String(d.short ?? c.short).trim().slice(0, 120) || name,
    why: String(d.why ?? c.why).trim().slice(0, 1200), gap: String(d.gap ?? c.gap).trim().slice(0, 1200),
  };
  const textOps: Op[] = [];
  for (const f of ["name", "short", "why", "gap"] as const) if (next[f] !== String(c[f] ?? "").trim()) textOps.push({ op: "edit", path: c.key, field: f, value: next[f] });

  const base = rulesFor(content);
  const current = base.paths.find((r) => r.key === c.key);   // none while the path is retired
  const fallback = Boolean(BASE_RULE[c.key]?.fallback);
  const old = current ? { occ: current.occ, title: current.title } : c.rule ?? (BASE_RULE[c.key] ? { occ: BASE_RULE[c.key].occ, title: BASE_RULE[c.key].title } : { occ: [], title: null });
  const groups = await liveGroups();
  const m0 = makeMatcher(base), mine0 = m0.paths.find((p) => p.key === c.key);
  const live = new Set(groups.filter((g) => mine0 && m0.inPath(mine0, g.code, g.title)).map((g) => g.code));

  let rule = old;
  if (Array.isArray(d.occ) && !fallback) {
    const ticked: string[] = [];
    for (const raw of d.occ) {
      const code = old.occ.includes(raw) ? raw : onetCode(raw);
      if (!code) problems.push(`"${raw}" is not an O*NET 31.0 occupation code`);
      else if (!ticked.includes(code)) ticked.push(code);
    }
    if (!ticked.length) problems.push("Tick at least one job for the path.");
    else rule = { occ: jobsRule(ticked, old.occ, live), title: d.keepFilter === false ? null : old.title };
  } else if (d.keepFilter === false && !fallback) rule = { occ: old.occ, title: null };
  const jobsChanged = canonical(rule) !== canonical(old);
  if (jobsChanged && !current) problems.push(`${c.name} is retired: reinstate it before changing its jobs.`);

  const after = jobsChanged && current ? { ...base, paths: base.paths.map((r) => r.key === c.key ? { ...r, occ: rule.occ, title: rule.title } : r) } : base;
  const before = m0.count(groups), now = after === base ? before : makeMatcher(after).count(groups);
  const m = after === base ? m0 : makeMatcher(after), mine = m.paths.find((p) => p.key === c.key);
  const byCode = new Map<string, number>(), overlap = new Map<string, number>();
  if (mine) for (const g of groups) {
    if (!m.inPath(mine, g.code, g.title)) continue;
    byCode.set(g.code, (byCode.get(g.code) ?? 0) + g.n);
    for (const p of m.paths) if (p !== mine && !p.fallback && !mine.fallback && m.inPath(p, g.code, g.title)) overlap.set(p.key, (overlap.get(p.key) ?? 0) + g.n);
  }
  const postings = now.paths[c.key] ?? 0, was = before.paths[c.key] ?? 0;
  if (jobsChanged && current && postings < MIN_POSTINGS)
    problems.push(`Only ${postings} job${postings === 1 ? "" : "s"} on the dashboard match; a path needs at least ${MIN_POSTINGS}, or its course relevance figures mean little.`);
  const names = Object.fromEntries(content.paths.map((p) => [p.key, p.name]));
  return {
    edit: true, key: c.key, area: c.area, ...next, rule, keywords: [], postings, was, fallback, jobsChanged, textOps,
    changed: jobsChanged || textOps.length > 0,
    occupations: [...byCode.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8)
      .map(([code, n]) => ({ code, title: ONET.occupations[code]?.title ?? code, jz: ONET.occupations[code]?.jz ?? null, postings: n })),
    shifted: Object.keys(before.paths).filter((k) => k !== c.key && before.paths[k] !== now.paths[k])
      .map((k) => ({ path: k, name: names[k] ?? k, before: before.paths[k], after: now.paths[k] })),
    overlap: [...overlap.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ path: k, name: names[k] ?? k, n })),
    problems,
  };
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** A change of name or texts only: proposed as it is. */
export async function proposeTextEdit(pv: EditPreview, meta: { request: string }, author: string, baseId: string) {
  const fields = pv.textOps.map((o) => (o.op === "edit" ? (o.field === "why" ? "rationale" : o.field === "gap" ? "catalogue gap" : o.field) : o.op));
  return createProposal({
    ops: pv.textOps, source: "editor", request: meta.request || `Edit ${pv.name}`, author, baseId,
    summary: `${pv.name}: edited the ${fields.join(", ")}`,
  });
}

/** Job: new jobs for a path, scored by the pipeline's method in the path's own place, then proposed with any text edits. */
export async function scoreEditedPath(d: PathEdit, meta: { request: string }, author: string, progress: Progress) {
  const draft = await getVersion("draft");
  const pv = await previewEdit(draft.content, d);
  if (pv.problems.length) throw new VersionError(422, pv.problems.join(" "));
  if (!pv.jobsChanged) return { proposal: await proposeTextEdit(pv, meta, author, draft.id), preview: pv };
  const c = draft.content.paths.find((p) => p.key === pv.key)!;
  const result = await runScorer("path", {
    ...scorerContext(draft.content), taskFit: true,
    path: { key: c.key, area: c.area, name: c.name, occ: pv.rule.occ, title: pv.rule.title, edit: true },
  }, progress);
  progress("preparing the proposal");
  const r = result.path;
  const ops: Op[] = [...pv.textOps, {
    op: "setJobs", path: c.key, rule: pv.rule,
    scored: {
      picks: r.picks as Picks, postings: r.postings, occupations: r.occupations, weak: r.weak, scores: r.scores, cov: r.cov,
      jz: r.jz, trend: r.trend, taskOccupations: r.task_occupations,
    },
  }];
  const proposal = await createProposal({
    ops, source: "editor", request: meta.request || `Change the jobs of ${pv.name}`, author, baseId: draft.id,
    summary: `${pv.name}: new jobs, ${fmt(pv.was)} → ${fmt(pv.postings)} live postings; courses scored again`,
  });
  return { proposal, preview: pv, task: result.task, notes: result.notes };
}

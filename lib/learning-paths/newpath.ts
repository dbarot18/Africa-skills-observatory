/**
 * A path faculty want to add (from the editor or the assistant): checked against O*NET 31.0 and
 * the career areas, with an immediate live-count preview, before the scorer is asked to fill it
 * (onet/scripts/learning_paths_score.py path, through scorer.ts).
 */
import { liveGroups } from "../learning-paths";
import { makeMatcher } from "../learning-paths-match";
import { MODEL, rulesFor, slugify, titlePattern, type Content, type ContentPath, type Picks } from "./content";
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
  if (!occ.length && !(d.occ ?? []).length) problems.push("Name at least one O*NET occupation.");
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
  for (const g of groups) if (m.inPath(mine, g.code, g.title)) byCode.set(g.code, (byCode.get(g.code) ?? 0) + g.n);
  const names = Object.fromEntries(content.paths.map((p) => [p.key, p.name]));
  if (occ.length && postings < MIN_POSTINGS)
    problems.push(`Only ${postings} live posting${postings === 1 ? "" : "s"} match this rule; a path needs at least ${MIN_POSTINGS} for its relevance figures to mean anything.`);
  return {
    key, area: area?.key ?? String(d.area ?? ""), name, short: String(d.short ?? "").trim().slice(0, 40) || name,
    why: String(d.why ?? "").trim().slice(0, 600), gap: String(d.gap ?? "").trim().slice(0, 600),
    rule, keywords, postings,
    occupations: [...byCode.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8)
      .map(([code, n]) => ({ code, title: ONET.occupations[code]?.title ?? code, jz: ONET.occupations[code]?.jz ?? null, postings: n })),
    shifted: Object.keys(before.paths).filter((k) => before.paths[k] !== after.paths[k])
      .map((k) => ({ path: k, name: names[k] ?? k, before: before.paths[k], after: after.paths[k] })),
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

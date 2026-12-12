/**
 * Proposals: every change to the draft, from the editor, the assistant, an upload or a new path,
 * is first a proposal faculty approve. The server applies the change to a copy, checks it
 * against the program's rules and computes its effects (coverage, relevance, count shifts);
 * the faculty page previews it on the map. Approving commits it to the draft; nothing reaches
 * students until a version is approved for them (versions.publish).
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { makeMatcher } from "../learning-paths-match";
import { liveGroups } from "../learning-paths";
import {
  applyOps, coverage, describe, diff, OpError, resolve, rulesFor, scoreOf, TIERS, validate,
  type Change, type Content, type Issue, type Op,
} from "./content";
import { commit, getVersion, newId, VersionError } from "./versions";

export type Effects = {
  changes: Change[];
  lines: string[];
  paths: {
    path: string;
    name: string;
    coverageBefore: { value: number; pending: boolean } | null;
    coverageAfter: { value: number; pending: boolean } | null;
    /** replaces / replacesScore: for a replacement, the course it takes the place of and that course's relevance */
    courses: { course: string; change: string; score: number | null; before?: number | null; basis: string | null; replaces?: string; replacesScore?: number | null }[];
  }[];
  counts: { shifted: { path: string; before: number | null; after: number | null }[]; inPathsBefore: number; inPathsAfter: number } | null;
};

const hasPath = (c: Change): c is Extract<Change, { path: string }> => "path" in c;

export async function effectsOf(before: Content, after: Content): Promise<Effects> {
  const changes = diff(before, after);
  const effB = resolve(before), effA = resolve(after);
  const keys = new Set(changes.filter(hasPath).map((c) => c.path));
  // a course record that changed moves relevance and coverage on every active path that picks it
  const records = changes.filter((c) => c.kind === "catalog-updated" || c.kind === "catalog-removed").map((c) => (c as { course: string }).course);
  for (const p of effA.paths) if (p.status === "active" && records.some((n) => TIERS.some((t) => (p.picks[t] ?? []).some((x) => x[0] === n)))) keys.add(p.key);
  const paths = [...keys].map((k) => {
    const a = effA.byKey[k], b = effB.byKey[k], p = a ?? b;
    const cb = b && b.status === "active" ? coverage(b, b.picks, effB.catalog) : null;
    const ca = a && a.status === "active" ? coverage(a, a.picks, effA.catalog) : null;
    const courses: Effects["paths"][number]["courses"] = changes.filter(hasPath).filter((c) => c.path === k && "course" in c).map((c) => {
      const name = (c as { course: string }).course;
      const rep = c.kind === "course-replaced" ? c.replaces : null, rp = b ?? p;
      return { course: name, change: c.kind, score: p.scores[name] ? scoreOf(p, name) : null, basis: p.scores[name]?.[1] ?? null,
        ...(rep ? { replaces: rep, replacesScore: rp.scores[rep] ? scoreOf(rp, rep) : null } : {}) };
    });
    for (const n of records) {
      if (!a || !TIERS.some((t) => (a.picks[t] ?? []).some((x) => x[0] === n))) continue;
      courses.push({ course: n, change: "catalog-updated", score: a.scores[n] ? scoreOf(a, n) : null, before: b?.scores[n] ? scoreOf(b, n) : null, basis: a.scores[n]?.[1] ?? null });
    }
    return { path: k, name: p.name, coverageBefore: cb && { value: cb.value, pending: cb.pending }, coverageAfter: ca && { value: ca.value, pending: ca.pending }, courses };
  });
  let counts: Effects["counts"] = null;
  if (changes.some((c) => c.kind === "path-added" || c.kind === "path-retired" || c.kind === "path-reinstated")) {
    const groups = await liveGroups();
    const mb = makeMatcher(rulesFor(before)).count(groups), ma = makeMatcher(rulesFor(after)).count(groups);
    const all = [...new Set([...Object.keys(mb.paths), ...Object.keys(ma.paths)])];
    counts = {
      shifted: all.filter((k) => (mb.paths[k] ?? null) !== (ma.paths[k] ?? null)).map((k) => ({ path: k, before: mb.paths[k] ?? null, after: ma.paths[k] ?? null })),
      inPathsBefore: mb.inPaths, inPathsAfter: ma.inPaths,
    };
  }
  return { changes, lines: changes.map(describe), paths, counts };
}

/** Warnings the change introduces (present after, not before), and every error after. */
export function newIssues(before: Content, after: Content): { errors: Issue[]; warnings: Issue[] } {
  const was = new Set(validate(before).warnings.map((w) => w.message));
  const now = validate(after);
  return { errors: now.errors, warnings: now.warnings.filter((w) => !was.has(w.message)) };
}

export type ProposalView = {
  id: string; baseId: string; baseNumber: number | null; source: string; request: string; summary: string; ops: Op[];
  effects: Effects; evidenceIds: string[]; warnings: { errors: Issue[]; warnings: Issue[] }; status: string;
  versionId: string | null; author: string; decidedBy: string | null; createdAt: string; decidedAt: string | null;
  after?: Content;
};

type Row = Awaited<ReturnType<typeof prisma.learningPathProposal.findFirstOrThrow>>;
async function view(r: Row, withAfter = false): Promise<ProposalView> {
  const base = await prisma.learningPathVersion.findUnique({ where: { id: r.baseId }, select: { number: true, content: true } });
  let after: Content | undefined;
  if (withAfter && base) {
    try { after = applyOps(base.content as unknown as Content, r.ops as unknown as Op[]); } catch { after = undefined; }
  }
  return {
    id: r.id, baseId: r.baseId, baseNumber: base?.number ?? null, source: r.source, request: r.request, summary: r.summary,
    ops: r.ops as unknown as Op[], effects: r.effects as unknown as Effects, evidenceIds: r.evidenceIds,
    warnings: r.warnings as unknown as ProposalView["warnings"], status: r.status, versionId: r.versionId, author: r.author,
    decidedBy: r.decidedBy, createdAt: r.createdAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null, ...(after ? { after } : {}),
  };
}

/** Apply `ops` to the draft head; refuse a change that cannot be made or breaks the program's rules. */
export async function createProposal(args: { ops: Op[]; source: string; request: string; summary?: string; evidenceIds?: string[]; author: string; baseId?: string; dryRun?: boolean }): Promise<ProposalView> {
  if (!Array.isArray(args.ops) || !args.ops.length) throw new VersionError(400, "A proposal needs at least one change.");
  const base = await getVersion(args.baseId ?? "draft");
  let after: Content;
  try {
    after = applyOps(base.content, args.ops);
  } catch (e) {
    if (e instanceof OpError) throw new VersionError(422, e.message);
    throw e;
  }
  const issues = newIssues(base.content, after);
  if (issues.errors.length) throw new VersionError(422, "The change breaks the program's rules", issues);
  const effects = await effectsOf(base.content, after);
  if (!effects.changes.length) throw new VersionError(422, "The change leaves the draft exactly as it is.");
  const summary = (args.summary?.trim() || effects.lines.slice(0, 3).join("; ") + (effects.lines.length > 3 ? `; and ${effects.lines.length - 3} more` : "")).slice(0, 500);
  if (args.dryRun) {
    // checked and measured exactly as a real proposal, but not stored (the assistant's evaluation)
    return {
      id: "dry-run", baseId: base.id, baseNumber: base.number, source: args.source, request: args.request, summary, ops: args.ops, effects,
      evidenceIds: args.evidenceIds ?? [], warnings: issues, status: "dry-run", versionId: null, author: args.author, decidedBy: null,
      createdAt: new Date().toISOString(), decidedAt: null, after,
    };
  }
  const row = await prisma.learningPathProposal.create({
    data: {
      id: newId(), baseId: base.id, source: args.source, request: args.request.slice(0, 4000), summary,
      ops: args.ops as unknown as Prisma.InputJsonValue, effects: effects as unknown as Prisma.InputJsonValue,
      evidenceIds: args.evidenceIds ?? [], warnings: issues as unknown as Prisma.InputJsonValue, author: args.author,
    },
  });
  return { ...(await view(row)), after };
}

export async function getProposal(id: string, withAfter = true): Promise<ProposalView> {
  const r = await prisma.learningPathProposal.findUnique({ where: { id } });
  if (!r) throw new VersionError(404, "There is no such proposal.");
  return view(r, withAfter);
}

export async function listProposals(status = "pending"): Promise<ProposalView[]> {
  const rows = await prisma.learningPathProposal.findMany({ where: status === "all" ? {} : { status }, orderBy: { createdAt: "desc" }, take: 100 });
  return Promise.all(rows.map((r) => view(r)));
}

/** Approve (commit to the draft), reject, or re-check on the latest draft. */
export async function decideProposal(id: string, action: "approve" | "reject" | "rebase", who: string) {
  const r = await prisma.learningPathProposal.findUnique({ where: { id } });
  if (!r) throw new VersionError(404, "There is no such proposal.");
  if (r.status !== "pending") throw new VersionError(409, `This proposal was already ${r.status}.`);
  if (action === "reject") {
    await prisma.learningPathProposal.update({ where: { id }, data: { status: "rejected", decidedBy: who, decidedAt: new Date() } });
    return { status: "rejected" as const };
  }
  const head = await getVersion("draft");
  if (action === "rebase") {
    const fresh = await createProposal({ ops: r.ops as unknown as Op[], source: r.source, request: r.request, summary: r.summary, evidenceIds: r.evidenceIds, author: r.author, baseId: head.id });
    await prisma.learningPathProposal.update({ where: { id }, data: { status: "stale", decidedBy: who, decidedAt: new Date() } });
    return { status: "rebased" as const, proposal: fresh };
  }
  if (r.baseId !== head.id) {
    throw new VersionError(409, `This proposal was made against an earlier draft (the draft has changed since). Re-check it on the latest draft before approving.`);
  }
  let content: Content;
  try {
    content = applyOps(head.content, r.ops as unknown as Op[]);
  } catch (e) {
    if (e instanceof OpError) throw new VersionError(422, e.message);
    throw e;
  }
  const v = await commit({ baseId: head.id, content, message: r.summary, author: who, source: r.source });
  await prisma.learningPathProposal.update({ where: { id }, data: { status: "approved", versionId: v.id, decidedBy: who, decidedAt: new Date() } });
  return { status: "approved" as const, version: v };
}

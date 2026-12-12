/**
 * Learning-path versions, stored like a git repository: immutable commits, a "draft" ref
 * (the faculty head) and a "published" ref (what students see). Students only ever see a
 * version faculty approved for them; every commit can be compared, restored or downloaded.
 */
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { applyOps, baselineContent, contentHash, diff, describe, MODEL, validate, type Content, type Op } from "./content";

export type Version = {
  id: string;
  number: number;
  parentId: string | null;
  message: string;
  author: string;
  source: string;
  contentHash: string;
  createdAt: string;
};
export type VersionWithContent = Version & { content: Content };

export class VersionError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) {
    super(message);
  }
}

export const newId = () => randomBytes(6).toString("hex");

type Row = {
  id: string; number: number; parentId: string | null; message: string; author: string; source: string;
  contentHash: string; createdAt: Date; content?: unknown;
};
const info = (r: Row): Version => ({
  id: r.id, number: r.number, parentId: r.parentId, message: r.message, author: r.author, source: r.source,
  contentHash: r.contentHash, createdAt: r.createdAt.toISOString(),
});
const withContent = (r: Row): VersionWithContent => ({ ...info(r), content: r.content as Content });

/** Version 1, today's generated paths, as both the draft and what students see. Created once, on first use. */
export async function ensureBaseline(): Promise<void> {
  if (await prisma.learningPathVersion.count()) return;
  const content = baselineContent();
  const id = newId();
  try {
    await prisma.$transaction([
      prisma.learningPathVersion.create({
        data: {
          id, number: 1, parentId: null, author: "generated", source: "baseline",
          message: "Version 1: the generated learning paths (TEC course folders, 30 Nov 2026 rules)",
          content: content as unknown as Prisma.InputJsonValue, contentHash: contentHash(content),
        },
      }),
      prisma.learningPathRef.create({ data: { name: "draft", versionId: id, updatedBy: "generated" } }),
      prisma.learningPathRef.create({ data: { name: "published", versionId: id, updatedBy: "generated" } }),
      prisma.learningPathPublication.create({
        data: {
          versionId: id, approvedBy: "generated", note: "Version 1: the generated paths students saw before faculty mode existed.",
          // version 1 was built from the analysis snapshot: its counts are the baseline later demand is compared with
          liveCounts: {
            basis: "snapshot", label: `${MODEL.live.snapshot} analysis snapshot`, totalJobs: MODEL.postings,
            paths: Object.fromEntries(MODEL.paths.map((p) => [p.key, p.postings])),
          },
        },
      }),
    ]);
  } catch (e) {
    // another request created it first
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
  }
}

async function refId(name: "draft" | "published"): Promise<string> {
  await ensureBaseline();
  const r = await prisma.learningPathRef.findUnique({ where: { name } });
  if (!r) throw new VersionError(500, `the ${name} ref is missing`);
  return r.versionId;
}

export async function getVersion(ref: string): Promise<VersionWithContent> {
  await ensureBaseline();
  const id = ref === "draft" || ref === "published" ? await refId(ref) : ref;
  const r = await prisma.learningPathVersion.findUnique({ where: { id } });
  if (!r) throw new VersionError(404, `there is no version ${ref}`);
  return withContent(r);
}

export async function getVersionByNumber(n: number): Promise<VersionWithContent> {
  const r = await prisma.learningPathVersion.findUnique({ where: { number: n } });
  if (!r) throw new VersionError(404, `there is no version ${n}`);
  return withContent(r);
}

/** "draft", "published", "approved" (= published), a 12-hex id, or a version number. */
export async function resolveRef(ref: string | null | undefined): Promise<VersionWithContent> {
  const r = (ref || "published").trim();
  if (r === "approved") return getVersion("published");
  if (/^\d{1,6}$/.test(r)) return getVersionByNumber(Number(r));
  return getVersion(r);
}

/** A new commit on the draft. `baseId` must still be the draft head (optimistic concurrency): otherwise 409. */
export async function commit(args: { baseId: string; content: Content; message: string; author: string; source: string }): Promise<Version> {
  const check = validate(args.content);
  if (check.errors.length) throw new VersionError(422, "The change breaks the program's rules", check);
  await ensureBaseline();
  const hash = contentHash(args.content);
  return prisma.$transaction(async (tx) => {
    const ref = await tx.$queryRaw<{ versionId: string }[]>`SELECT "versionId" FROM "LearningPathRef" WHERE name = 'draft' FOR UPDATE`;
    const head = ref[0]?.versionId;
    if (head !== args.baseId) throw new VersionError(409, "The draft changed since this was prepared. Reload to see the latest draft, then make the change again.");
    const base = await tx.learningPathVersion.findUnique({ where: { id: head }, select: { contentHash: true } });
    if (base?.contentHash === hash) throw new VersionError(422, "Nothing changed: the draft already has exactly this content.");
    const max = await tx.learningPathVersion.aggregate({ _max: { number: true } });
    const row = await tx.learningPathVersion.create({
      data: {
        id: newId(), number: (max._max.number ?? 0) + 1, parentId: head, message: args.message.slice(0, 2000),
        author: args.author, source: args.source, content: args.content as unknown as Prisma.InputJsonValue, contentHash: hash,
      },
    });
    await tx.learningPathRef.update({ where: { name: "draft" }, data: { versionId: row.id, updatedBy: args.author } });
    return info(row);
  });
}

/** Apply changes to the draft head and commit them (the editor's direct path, used after a proposal is approved). */
export async function commitOps(args: { baseId: string; ops: Op[]; message: string; author: string; source: string }): Promise<Version> {
  const base = await getVersion(args.baseId);
  const content = applyOps(base.content, args.ops);
  return commit({ baseId: args.baseId, content, message: args.message, author: args.author, source: args.source });
}

/** Approve a version for students. Any version can be approved (approving an older one rolls students back). */
export async function publish(args: { versionId: string; approvedBy: string; note: string; liveCounts?: unknown }) {
  const v = await getVersion(args.versionId);
  const check = validate(v.content);
  if (check.errors.length) throw new VersionError(422, "This version breaks the program's rules and cannot be approved for students", check);
  const current = await refId("published");
  if (current === v.id) throw new VersionError(422, `Students already see version ${v.number}.`);
  await prisma.$transaction([
    prisma.learningPathRef.update({ where: { name: "published" }, data: { versionId: v.id, updatedBy: args.approvedBy } }),
    prisma.learningPathPublication.create({
      data: {
        versionId: v.id, approvedBy: args.approvedBy, note: args.note.slice(0, 2000),
        liveCounts: args.liveCounts == null ? Prisma.JsonNull : (args.liveCounts as Prisma.InputJsonValue),
      },
    }),
  ]);
  return v;
}

/** Restore an earlier version as a new commit on the draft (history is never rewritten). */
export async function restore(args: { versionId: string; baseId: string; author: string }): Promise<Version> {
  const old = await getVersion(args.versionId);
  return commit({ baseId: args.baseId, content: old.content, message: `Restored version ${old.number}`, author: args.author, source: "restore" });
}

/**
 * Delete the latest change: the draft goes back to the version before it. Only the latest, and only a change
 * students have never been shown; delete again to go further back. The version leaves history but is not erased,
 * so its number is never reused and anything that cites it (a proposal, a downloaded CSV) still resolves.
 */
export async function deleteLatest(args: { versionId: string; author: string }): Promise<{ deleted: Version; draft: Version }> {
  await ensureBaseline();
  return prisma.$transaction(async (tx) => {
    const ref = await tx.$queryRaw<{ versionId: string }[]>`SELECT "versionId" FROM "LearningPathRef" WHERE name = 'draft' FOR UPDATE`;
    const v = await tx.learningPathVersion.findUnique({ where: { id: args.versionId } });
    if (!v) throw new VersionError(404, `there is no version ${args.versionId}`);
    if (ref[0]?.versionId !== v.id) throw new VersionError(409, `Only the latest change can be deleted, and v${v.number} is not the latest. Reload History: delete the later ones first, or restore an earlier version.`);
    if (!v.parentId) throw new VersionError(422, "Version 1, the generated paths, cannot be deleted.");
    const published = await tx.learningPathRef.findUnique({ where: { name: "published" } });
    if (published?.versionId === v.id || (await tx.learningPathPublication.count({ where: { versionId: v.id } })))
      throw new VersionError(422, `Students have been shown v${v.number}, so it stays in history. To undo it, restore an earlier version and approve that for students.`);
    const parent = await tx.learningPathVersion.findUnique({ where: { id: v.parentId } });
    if (!parent) throw new VersionError(500, `the version before v${v.number} is missing`);
    await tx.learningPathRef.update({ where: { name: "draft" }, data: { versionId: parent.id, updatedBy: args.author } });
    // the proposal this change came from no longer stands in the draft
    await tx.learningPathProposal.updateMany({ where: { versionId: v.id, status: "approved" }, data: { status: "deleted" } });
    return { deleted: info(v), draft: info(parent) };
  });
}

export type HistoryEntry = Version & { changes: string[]; approvals: { approvedBy: string; note: string; publishedAt: string }[] };

/**
 * The draft's own line of versions, newest first, with what changed from each one's parent and when it was approved
 * for students. A deleted change is off that line, so it is not listed (like a commit after `git reset`).
 */
export async function history(limit = 200): Promise<{ draftId: string; publishedId: string; versions: HistoryEntry[] }> {
  await ensureBaseline();
  const [all, pubs, draftId, publishedId] = await Promise.all([
    prisma.learningPathVersion.findMany({ select: { id: true, parentId: true } }),
    prisma.learningPathPublication.findMany({ orderBy: { publishedAt: "desc" } }),
    refId("draft"),
    refId("published"),
  ]);
  const parentOf = new Map(all.map((r) => [r.id, r.parentId]));
  const line: string[] = [];
  for (let id: string | null = draftId; id && parentOf.has(id) && line.length < limit; id = parentOf.get(id) ?? null) line.push(id);
  // students' version is on the draft's line (a version students were shown cannot be deleted); listed regardless
  if (!line.includes(publishedId)) line.push(publishedId);
  const want = new Set([...line, ...line.map((id) => parentOf.get(id)).filter((x): x is string => Boolean(x))]);
  const byId = new Map((await prisma.learningPathVersion.findMany({ where: { id: { in: [...want] } } })).map((r) => [r.id, r]));
  const rows = line.map((id) => byId.get(id)!).filter(Boolean).sort((a, b) => b.number - a.number);
  return {
    draftId,
    publishedId,
    versions: rows.map((r) => {
      const parent = r.parentId ? byId.get(r.parentId) : null;
      const changes = parent ? diff(parent.content as Content, r.content as Content).map(describe) : [];
      return {
        ...info(r), changes,
        approvals: pubs.filter((p) => p.versionId === r.id).map((p) => ({ approvedBy: p.approvedBy, note: p.note, publishedAt: p.publishedAt.toISOString() })),
      };
    }),
  };
}

export async function lastPublication() {
  await ensureBaseline();
  return prisma.learningPathPublication.findFirst({ orderBy: { publishedAt: "desc" } });
}

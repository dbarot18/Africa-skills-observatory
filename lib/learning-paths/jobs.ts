/**
 * Background jobs for work that outlasts a request: the assistant (1-5 minutes on ASU's gateway),
 * reading an uploaded course, and the Python scorer. A job is a LearningPathJob row the faculty page
 * polls (GET /api/learning-paths/faculty/jobs/[id]) for its stage and progress.
 *
 * Jobs run in this server process after the response is sent (next/server `after`). Jobs in a
 * lane run one at a time (the scorer: one Python process, one Decisions API budget). A job the
 * process no longer holds - the server restarted while it ran - reads as interrupted, not running.
 */
import { after } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { newId, VersionError } from "./versions";

export type Progress = (stage: string, done?: number, total?: number) => void;

const g = globalThis as unknown as { __lpJobs?: { live: Set<string>; lanes: Map<string, Promise<unknown>> } };
const state = (g.__lpJobs ??= { live: new Set(), lanes: new Map() });

export async function startJob(kind: string, request: unknown, author: string, run: (progress: Progress) => Promise<unknown>, lane?: string): Promise<string> {
  const id = newId();
  await prisma.learningPathJob.create({ data: { id, kind, status: "queued", stage: lane ? "waiting for the previous job" : "starting", request: request as Prisma.InputJsonValue, author } });
  state.live.add(id);
  const write = (data: Prisma.LearningPathJobUpdateInput) => prisma.learningPathJob.update({ where: { id }, data }).catch((e) => console.error("learning paths job update failed", id, e));
  const exec = async () => {
    let last = 0;
    const progress: Progress = (stage, done = 0, total = 0) => {
      const now = Date.now();
      if (now - last < 600 && done !== total) return;
      last = now;
      void write({ stage: stage.slice(0, 200), done, total });
    };
    await write({ status: "running", startedAt: new Date(), stage: "starting" });
    try {
      const result = await run(progress);
      await write({ status: "done", stage: "done", result: (result ?? null) as Prisma.InputJsonValue, finishedAt: new Date() });
    } catch (e) {
      const msg = e instanceof VersionError ? e.message : e instanceof Error ? e.message : String(e);
      if (!(e instanceof VersionError)) console.error("learning paths job failed", kind, id, e);
      await write({ status: "failed", error: msg.slice(0, 2000), finishedAt: new Date() });
    } finally {
      state.live.delete(id);
    }
  };
  const go = () => {
    if (!lane) return exec();
    const next = (state.lanes.get(lane) ?? Promise.resolve()).then(exec, exec);
    state.lanes.set(lane, next);
    return next;
  };
  try {
    after(go);
  } catch {
    void go(); // outside a request (a script): run it now
  }
  return id;
}

export async function getJob(id: string) {
  const r = await prisma.learningPathJob.findUnique({ where: { id } });
  if (!r) throw new VersionError(404, "There is no such job.");
  const interrupted = (r.status === "running" || r.status === "queued") && !state.live.has(r.id);
  return {
    id: r.id, kind: r.kind, status: interrupted ? "failed" : r.status, stage: r.stage, done: r.done, total: r.total,
    result: r.result, error: interrupted ? "The server restarted while this job ran. Start it again." : r.error,
    author: r.author, createdAt: r.createdAt.toISOString(), startedAt: r.startedAt?.toISOString() ?? null, finishedAt: r.finishedAt?.toISOString() ?? null,
    elapsedMs: (r.finishedAt ?? new Date()).getTime() - (r.startedAt ?? r.createdAt).getTime(),
  };
}

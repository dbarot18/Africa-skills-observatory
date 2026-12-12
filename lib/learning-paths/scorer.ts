/**
 * Runs onet/scripts/learning_paths_score.py: an uploaded course, or a path faculty want to add,
 * scored by the same method as the generated paths (learning_paths_mix.py), so its relevance is
 * comparable with every other course on the map. One Python process at a time (the "python" job
 * lane): the core-task fit it may ask of the Decisions API has one key and one budget.
 *
 * Needs python3 with the onet/ pipeline's data on this machine, and OPENAI_API_KEY in onet/.env
 * for core-task pairs not answered yet. The child process gets no OPENAI_API_KEY from this
 * server's environment, so the key it uses is always the pipeline's own.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { Content, ScoreTuple } from "./content";
import type { Progress } from "./jobs";
import { VersionError } from "./versions";

const SCRIPT = join(process.cwd(), "onet", "scripts", "learning_paths_score.py");

export type ScorerContext = {
  uploads: Record<string, unknown>[];
  paths: { key: string; area: string; name: string; occ: string[]; title: string | null }[];
  /** generated paths whose jobs faculty changed */
  edited: { key: string; occ: string[]; title: string | null }[];
  retired: string[];
};

/** What the scorer needs to know about a version: its uploaded courses, its added paths, the jobs faculty changed, its retired paths. */
export function scorerContext(content: Content): ScorerContext {
  return {
    uploads: Object.values(content.courses).map((c) => c.spec).filter((s): s is Record<string, unknown> => Boolean(s)),
    paths: content.paths.filter((p) => p.added && p.status === "active" && p.rule)
      .map((p) => ({ key: p.key, area: p.area, name: p.name, occ: p.rule!.occ, title: p.rule!.title })),
    edited: content.paths.filter((p) => !p.added && p.rule).map((p) => ({ key: p.key, occ: p.rule!.occ, title: p.rule!.title })),
    retired: content.paths.filter((p) => p.status === "retired").map((p) => p.key),
  };
}

export type CourseScore = {
  mode: "course";
  course: string;
  scores: Record<string, ScoreTuple>;
  mean: number;
  lift: Record<string, number>;
  suggest: { path: string; name: string; tier: string; role: string; score: number; lift: number; replaces: string | null }[];
  task: { pairs: number; asked: number; failed: number; model: string | null; seconds?: number };
  notes: string[];
};

export type PathScore = {
  mode: "path";
  path: {
    key: string; area: string; name: string; postings: number; occupations: [string, number][]; occupation_codes: string[];
    why: string; gap: string; weak: boolean; scores: Record<string, ScoreTuple>; picks: Record<string, [string, string][]>;
    cov: [string, number][]; jz: { mean: number | null; distribution?: Record<string, number> }; trend: { ai_postings: number; ai_hot_tools: number };
    task_occupations: { code: string; title: string; weight: number }[]; rule: { occ: string[]; title: string | null };
  };
  task: CourseScore["task"];
  notes: string[];
};

export function runScorer(mode: "course", request: object, progress: Progress): Promise<CourseScore>;
export function runScorer(mode: "path", request: object, progress: Progress): Promise<PathScore>;
export function runScorer(mode: "course" | "path", request: object, progress: Progress): Promise<CourseScore | PathScore> {
  // The Decisions API key is read from onet/.env; an OPENAI_API_KEY in the server's own environment is some other key
  // and must not reach decide.py, which would prefer it.
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.LP_PYTHON || "python3", [SCRIPT, mode], { env: { ...env, PYTHONUNBUFFERED: "1" }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", log = "", tail = "";
    p.stdout.on("data", (d: Buffer) => { out += d.toString(); });
    p.stderr.on("data", (d: Buffer) => {
      tail += d.toString();
      for (let i = tail.indexOf("\n"); i >= 0; i = tail.indexOf("\n")) {
        const line = tail.slice(0, i);
        tail = tail.slice(i + 1);
        try {
          const j = JSON.parse(line) as { stage?: string; done?: number; total?: number };
          if (j.stage) { progress(j.stage, j.done ?? 0, j.total ?? 0); continue; }
        } catch { /* a plain log line */ }
        log = (log + line + "\n").slice(-4000);
      }
    });
    p.on("error", (e) => reject(new Error(`The scorer could not start (${(e as NodeJS.ErrnoException).code ?? e.message}): python3 and the onet/ pipeline are needed on this machine.`)));
    p.on("close", (code) => {
      let j: { error?: string } & Record<string, unknown>;
      try {
        j = JSON.parse(out);
      } catch {
        return reject(new Error(`The scorer stopped (exit ${code}) without a result. ${log.trim().split("\n").slice(-3).join(" ")}`));
      }
      if (j.error) return reject(new VersionError(422, String(j.error)));
      if (code !== 0) return reject(new Error(`The scorer exited with ${code}.`));
      resolve(j as unknown as CourseScore | PathScore);
    });
    p.stdin.end(JSON.stringify(request));
  });
}

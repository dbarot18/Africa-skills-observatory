import { body, faculty, json } from "@/lib/learning-paths/api";
import { startJob } from "@/lib/learning-paths/jobs";
import { previewPath, scoreNewPath, type PathDraft } from "@/lib/learning-paths/newpath";
import { getVersion } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

/**
 * A path to add: { area, name, short?, occ: O*NET codes, keywords?, why?, gap?, preview?, request?, evidenceIds?, source? }.
 * preview: true returns the live-count preview only. Otherwise, when the preview has no problems, a job scores
 * every course for the path by the pipeline's method and proposes it (GET faculty/jobs/[id]).
 */
export const POST = faculty(async (req, s) => {
  const b = await body<PathDraft & { preview?: boolean; request?: string; evidenceIds?: string[]; source?: string }>(req);
  const draft = await getVersion("draft");
  const preview = await previewPath(draft.content, {
    area: String(b.area ?? ""), name: String(b.name ?? ""), short: b.short, occ: Array.isArray(b.occ) ? b.occ.map(String) : [],
    keywords: Array.isArray(b.keywords) ? b.keywords.map(String) : [], why: b.why, gap: b.gap,
  });
  if (b.preview || preview.problems.length) return json(preview.problems.length && !b.preview ? 422 : 200, { preview });
  const meta = {
    request: String(b.request ?? "").slice(0, 4000), source: b.source === "assistant" ? "assistant" : "editor",
    evidenceIds: Array.isArray(b.evidenceIds) ? b.evidenceIds.map(String).slice(0, 40) : [],
  };
  const job = await startJob("score-path", { preview, ...meta }, s.name, (p) => scoreNewPath(preview, meta, s.name, p), "python");
  return json(202, { preview, job: { id: job } });
});

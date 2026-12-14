import { body, faculty, json } from "@/lib/learning-paths/api";
import { startJob } from "@/lib/learning-paths/jobs";
import { courseOps, previewEdit, previewPath, proposeEdit, scoreEditedPath, scoreNewPath, type PathDraft, type PathEdit } from "@/lib/learning-paths/newpath";
import { getVersion } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

/**
 * A path to add: { area, name, short?, occ: O*NET codes, keywords?, why?, gap?, preview?, request? };
 * or, with edit: <key>, a change to a path that exists: its name and texts, the jobs it is for, and its courses
 * (courses: the course changes made in the dialog, the same changes the map makes one at a time).
 * preview: true returns the live-count preview only. Otherwise, when the preview has no problems, a job scores
 * every course for the path by the pipeline's method and proposes it (GET faculty/jobs/[id]); a change that
 * leaves the jobs alone is proposed at once.
 */
export const POST = faculty(async (req, s) => {
  const b = await body<PathDraft & Omit<Partial<PathEdit>, "courses"> & { courses?: unknown; preview?: boolean; request?: string }>(req);
  const draft = await getVersion("draft");
  if (b.edit) {
    // a path that exists: { edit: key, name?, short?, why?, gap?, occ? (the jobs ticked), keepFilter?, courses? }
    const d: PathEdit = {
      edit: String(b.edit), name: b.name, short: b.short, why: b.why, gap: b.gap, keepFilter: b.keepFilter !== false,
      occ: Array.isArray(b.occ) ? b.occ.map(String).slice(0, 200) : undefined, courses: courseOps(b.courses, String(b.edit)),
    };
    const preview = await previewEdit(draft.content, d);
    if (b.preview) return json(200, { preview });
    if (preview.problems.length) return json(422, { preview, error: preview.problems.join(" ") });
    if (!preview.changed) return json(422, { preview, error: "Nothing changed yet." });
    const meta = { request: String(b.request ?? "").slice(0, 4000) };
    if (!preview.jobsChanged) return json(201, { preview, proposal: await proposeEdit(preview, meta, s.name, draft.id) });
    const job = await startJob("score-path", { edit: d.edit, ...meta }, s.name, (p) => scoreEditedPath(d, meta, s.name, p), "python");
    return json(202, { preview, job: { id: job } });
  }
  const preview = await previewPath(draft.content, {
    area: String(b.area ?? ""), name: String(b.name ?? ""), short: b.short, occ: Array.isArray(b.occ) ? b.occ.map(String) : [],
    keywords: Array.isArray(b.keywords) ? b.keywords.map(String) : [], why: b.why, gap: b.gap,
  });
  if (b.preview || preview.problems.length) return json(preview.problems.length && !b.preview ? 422 : 200, { preview });
  const meta = { request: String(b.request ?? "").slice(0, 4000) };
  const job = await startJob("score-path", { preview, ...meta }, s.name, (p) => scoreNewPath(preview, meta, s.name, p), "python");
  return json(202, { preview, job: { id: job } });
});

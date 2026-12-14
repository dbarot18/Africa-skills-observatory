import { body, faculty, json } from "@/lib/learning-paths/api";
import { buildCourse, catalogueInfo, previewOf, proposeRecord, readInput, scoreCourse } from "@/lib/learning-paths/catalogue";
import { startJob } from "@/lib/learning-paths/jobs";
import { getVersion, VersionError } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

/** What the course catalogue dialog needs: each course's relevance evidence and use in the draft, and the vocabularies. */
export const GET = faculty(async () => json(200, catalogueInfo((await getVersion("draft")).content)));

/**
 * { mode: "add" | "edit", course, preview? }. With preview, checks the record and says whether the course would be
 * scored again. Otherwise an edit that leaves relevance as it is becomes a proposal at once (200, { proposal }); a new
 * course, or an edit that changes what relevance is computed from, is scored by the pipeline's method in a job (202)
 * that ends in a proposal.
 */
export const POST = faculty(async (req, s) => {
  const b = await body<{ mode?: string; course?: unknown; preview?: boolean }>(req);
  const mode = b.mode === "add" || b.mode === "edit" ? b.mode : null;
  if (!mode) throw new VersionError(400, "mode must be add or edit");
  const input = readInput(b.course);
  const draft = await getVersion("draft");
  const built = buildCourse(draft.content, mode, input, new Date());
  if (b.preview) return json(200, previewOf(built));
  if (built.problems.length) throw new VersionError(422, built.problems[0], { problems: built.problems });
  if (!built.changed) throw new VersionError(422, "Nothing in the course record has changed.");
  if (!built.rescore) return json(200, { proposal: await proposeRecord(built, s.name, draft.id) });
  const job = await startJob("score-course", { catalogue: mode, name: built.name }, s.name, (p) => scoreCourse(mode, input, s.name, p), "python");
  return json(202, { job: { id: job } });
});

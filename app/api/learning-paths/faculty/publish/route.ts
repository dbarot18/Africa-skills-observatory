import { learningPathCounts } from "@/lib/learning-paths";
import { body, faculty, json } from "@/lib/learning-paths/api";
import { rulesFor } from "@/lib/learning-paths/content";
import { getVersion, publish } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/**
 * Approve a version for students: { versionId? (default: the draft), note }. The live counts at
 * this moment are stored with the approval, so later signals can show how demand moved since.
 */
export const POST = faculty(async (req, s) => {
  const b = await body<{ versionId?: string; note?: string }>(req);
  const v = await getVersion(b.versionId || "draft");
  const counts = await learningPathCounts(rulesFor(v.content));
  await publish({ versionId: v.id, approvedBy: s.name, note: String(b.note ?? "").trim(), liveCounts: { at: new Date().toISOString(), totalJobs: counts.totalJobs, paths: counts.paths, inPaths: counts.inPaths } });
  return json(200, { published: { id: v.id, number: v.number } });
});

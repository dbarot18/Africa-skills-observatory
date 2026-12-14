import { body, faculty, json } from "@/lib/learning-paths/api";
import { restore } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/** Restore an earlier version onto the draft as a new commit: { versionId, baseId }. */
export const POST = faculty(async (req, s) => {
  const b = await body<{ versionId: string; baseId: string }>(req);
  return json(200, { version: await restore({ versionId: b.versionId, baseId: b.baseId, author: s.name }) });
});

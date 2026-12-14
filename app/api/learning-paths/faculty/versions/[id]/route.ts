import { faculty, json } from "@/lib/learning-paths/api";
import { describe, diff, validate } from "@/lib/learning-paths/content";
import { deleteLatest, getVersion, resolveRef } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/** One version with its content, what changed from its parent and from what students see, and its rule check. */
export const GET = faculty(async (_req, _s, params) => {
  const v = await resolveRef(params.id);
  const [parent, published] = await Promise.all([v.parentId ? getVersion(v.parentId) : null, getVersion("published")]);
  return json(200, {
    version: { id: v.id, number: v.number, parentId: v.parentId, message: v.message, author: v.author, source: v.source, createdAt: v.createdAt },
    content: v.content,
    fromParent: parent ? diff(parent.content, v.content).map(describe) : [],
    fromPublished: diff(published.content, v.content),
    validation: validate(v.content),
  });
});

/** Delete the latest change on the draft (one students have never been shown): the draft goes back to the version before. */
export const DELETE = faculty(async (_req, s, params) => {
  const out = await deleteLatest({ versionId: String(params.id ?? ""), author: s.name });
  return json(200, out);
});

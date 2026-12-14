import { faculty, json } from "@/lib/learning-paths/api";
import { validate } from "@/lib/learning-paths/content";
import { effectsOf } from "@/lib/learning-paths/proposals";
import { resolveRef } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/** Compare two versions (default: what students see against the draft), with coverage and count effects. */
export const GET = faculty(async (req) => {
  const u = new URL(req.url);
  const [a, b] = await Promise.all([resolveRef(u.searchParams.get("from") ?? "published"), resolveRef(u.searchParams.get("to") ?? "draft")]);
  const effects = await effectsOf(a.content, b.content);
  return json(200, {
    from: { id: a.id, number: a.number }, to: { id: b.id, number: b.number },
    ...effects, validation: validate(b.content),
  });
});

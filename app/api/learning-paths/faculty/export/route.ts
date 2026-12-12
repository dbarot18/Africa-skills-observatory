import { learningPathCounts } from "@/lib/learning-paths";
import { faculty } from "@/lib/learning-paths/api";
import { rulesFor } from "@/lib/learning-paths/content";
import { changesCsv, pathsCsv } from "@/lib/learning-paths/csv";
import { history, resolveRef, VersionError } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/** ?version=published|draft|<id> &what=paths|changes : a CSV download for other departments (faculty only). */
export const GET = faculty(async (req) => {
  const u = new URL(req.url);
  const what = u.searchParams.get("what") ?? "paths";
  const day = new Date().toISOString().slice(0, 10);
  const file = (name: string, body: string) => new Response(body, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
  if (what === "changes") {
    const h = await history(1000);
    return file(`tec-learning-paths-changes-${day}.csv`, changesCsv(h.versions));
  }
  if (what !== "paths") throw new VersionError(400, "what must be paths or changes");
  const v = await resolveRef(u.searchParams.get("version") ?? "published");
  const h = await history(1000);
  const entry = h.versions.find((x) => x.id === v.id);
  const approvedAt = entry?.approvals.length ? entry.approvals[entry.approvals.length - 1].publishedAt : null;
  const counts = await learningPathCounts(rulesFor(v.content));
  const label = v.id === h.publishedId ? "students" : v.id === h.draftId ? "draft" : "version";
  return file(`tec-learning-paths-v${v.number}-${label}-${day}.csv`, pathsCsv(v, v.content, approvedAt, counts.paths));
});

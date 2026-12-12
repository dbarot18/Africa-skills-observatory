import { faculty, json } from "@/lib/learning-paths/api";
import { allSignals, pathSignals } from "@/lib/learning-paths/signals";
import { resolveRef, VersionError } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/** Live signals for one path (?path=key) or headline figures for every path, for a version (default: the draft). */
export const GET = faculty(async (req) => {
  const u = new URL(req.url);
  const v = await resolveRef(u.searchParams.get("version") ?? "draft");
  const key = u.searchParams.get("path");
  if (key) {
    const out = await pathSignals(v.content, key);
    if (!out) throw new VersionError(404, `There is no path "${key}" in version ${v.number}.`);
    return json(200, { version: { id: v.id, number: v.number }, ...out });
  }
  return json(200, { version: { id: v.id, number: v.number }, ...(await allSignals(v.content)) });
});

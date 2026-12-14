import { body, faculty, json } from "@/lib/learning-paths/api";
import { startJob } from "@/lib/learning-paths/jobs";
import { readUpload, scoreUpload, uploadView } from "@/lib/learning-paths/uploads";
import { VersionError } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

export const GET = faculty(async (_req, _s, params) => json(200, await uploadView(params.id)));

/**
 * { action: "read" } reads the structure again.
 * { action: "score", name, tier, kind, level, replace } scores it by the pipeline's method and proposes it;
 * replace: true makes it the new structure of the catalogue course called `name`.
 */
export const POST = faculty(async (req, s, params) => {
  const b = await body<{ action?: string; name?: string; tier?: number; kind?: string; level?: string | null; replace?: boolean }>(req);
  await uploadView(params.id);
  if (b.action === "read") {
    const job = await startJob("read-course", { upload: params.id }, s.name, (p) => readUpload(params.id, p));
    return json(202, { job: { id: job } });
  }
  if (b.action !== "score") throw new VersionError(400, "action must be read or score");
  const name = String(b.name ?? "").trim().slice(0, 120);
  if (!name) throw new VersionError(400, "Give the course a name.");
  const kind = ["course", "certificate", "t3course"].includes(String(b.kind)) ? (String(b.kind) as "course") : null;
  const tier = [1, 2, 3].includes(Number(b.tier)) ? (Number(b.tier) as 1 | 2 | 3) : null;
  if (!b.replace && (!kind || !tier)) throw new VersionError(400, "Choose the course's tier and kind.");
  if (!b.replace && (kind === "course") !== (tier === 1 || tier === 2)) throw new VersionError(400, "A course is Tier 1 or 2; a certificate or university course is Tier 3.");
  const level = ["Beginner", "Intermediate", "Advanced"].includes(String(b.level)) ? String(b.level) : null;
  const opts = { name, tier: tier ?? 2, kind: kind ?? "course", level, replace: Boolean(b.replace) };
  const job = await startJob("score-course", { upload: params.id, ...opts }, s.name, (p) => scoreUpload(params.id, opts, s.name, p), "python");
  return json(202, { job: { id: job } });
});

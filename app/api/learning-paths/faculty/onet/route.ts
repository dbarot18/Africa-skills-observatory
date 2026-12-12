import { faculty, json } from "@/lib/learning-paths/api";
import { ONET, liveData } from "@/lib/learning-paths/signals";

export const dynamic = "force-dynamic";

/** ?q= : O*NET 31.0 occupations by title or code, with their live postings (for adding a path). */
export const GET = faculty(async (req) => {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase();
  if (q.length < 2) return json(200, { occupations: [] });
  const d = await liveData();
  const live = new Map<string, number>();
  for (const j of d.jobs) if (j.code) live.set(j.code, (live.get(j.code) ?? 0) + 1);
  const words = q.split(/\s+/).filter(Boolean);
  const hits = Object.entries(ONET.occupations)
    .filter(([code, o]) => code.startsWith(q) || words.every((w) => o.title.toLowerCase().includes(w)))
    .map(([code, o]) => ({ code, title: o.title, jz: o.jz ?? null, postings: live.get(code) ?? 0, task: o.tasks[0]?.[1] ?? null }))
    .sort((a, b) => b.postings - a.postings || a.title.localeCompare(b.title)).slice(0, 12);
  return json(200, { occupations: hits, source: ONET.source });
});

import { profile, PROFILE_SOURCE, type Profile } from "@/lib/learning-paths/profiles";

/**
 * O*NET 31.0 profiles of up to 12 occupations (?codes=15-2051.01,13-1071.00), for a learning path faculty added
 * or gave new jobs. Public, like the page: it serves O*NET's own published data and nothing else.
 */
export async function GET(req: Request) {
  const codes = (new URL(req.url).searchParams.get("codes") ?? "").split(",").map((c) => c.trim())
    .filter((c) => /^\d{2}-\d{4}\.\d{2}$/.test(c)).slice(0, 12);
  const profiles: Record<string, Profile> = {};
  for (const c of codes) {
    const p = profile(c);
    if (p) profiles[c] = p;
  }
  return Response.json({ source: PROFILE_SOURCE, profiles }, { headers: { "cache-control": "public, max-age=86400" } });
}

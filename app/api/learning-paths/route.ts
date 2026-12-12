import { NextResponse } from "next/server";
import { learningPathCounts } from "@/lib/learning-paths";
import { requireFaculty } from "@/lib/learning-paths/auth";
import { rulesFor } from "@/lib/learning-paths/content";
import { getVersion } from "@/lib/learning-paths/versions";

// Counts change with every sync and every classifier run: never cache or prerender them.
export const dynamic = "force-dynamic";

/**
 * Live job counts for the learning-paths page: the dashboard's total jobs and
 * each learning path's classified postings. See lib/learning-paths.ts.
 * Students get the paths of the version faculty approved; ?version=draft (faculty only)
 * counts the faculty draft, with its added and retired paths.
 */
export async function GET(req: Request) {
  const version = new URL(req.url).searchParams.get("version");
  try {
    if (version === "draft") {
      const s = requireFaculty(req);
      if (s instanceof Response) return s;
      return NextResponse.json(await learningPathCounts(rulesFor((await getVersion("draft")).content)), { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json(await learningPathCounts(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("learning-path counts failed", error);
    // The page falls back to its analysis snapshot on any failure, and says so.
    return NextResponse.json({ error: "Learning-path counts are unavailable" }, { status: 503 });
  }
}

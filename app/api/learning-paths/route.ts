import { NextResponse } from "next/server";
import { learningPathCounts } from "@/lib/learning-paths";

// Counts change with every sync and every classifier run: never cache or prerender them.
export const dynamic = "force-dynamic";

/**
 * Live job counts for the learning-paths page: the dashboard's total jobs and
 * each learning path's classified postings. See lib/learning-paths.ts.
 */
export async function GET() {
  try {
    return NextResponse.json(await learningPathCounts(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("learning-path counts failed", error);
    // The page falls back to its analysis snapshot on any failure, and says so.
    return NextResponse.json({ error: "Learning-path counts are unavailable" }, { status: 503 });
  }
}

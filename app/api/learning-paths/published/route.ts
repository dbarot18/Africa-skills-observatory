import { NextResponse } from "next/server";
import { getVersion, lastPublication } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/**
 * The version faculty approved for students: what the student page shows. Only an approved
 * version is ever served here; drafts and proposals need a faculty session.
 */
export async function GET() {
  try {
    const [v, pub] = await Promise.all([getVersion("published"), lastPublication()]);
    return NextResponse.json(
      { version: { id: v.id, number: v.number, approvedAt: pub?.versionId === v.id ? pub.publishedAt.toISOString() : v.createdAt }, content: v.content },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("published learning paths unavailable", error);
    // The page keeps its generated selection (version 1) and says nothing it cannot back.
    return NextResponse.json({ error: "The approved version is unavailable" }, { status: 503 });
  }
}

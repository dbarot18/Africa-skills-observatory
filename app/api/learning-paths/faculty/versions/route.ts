import { faculty, json } from "@/lib/learning-paths/api";
import { history } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/** Every version, newest first: what changed, who made it, and when it was approved for students. */
export const GET = faculty(async () => json(200, await history()));

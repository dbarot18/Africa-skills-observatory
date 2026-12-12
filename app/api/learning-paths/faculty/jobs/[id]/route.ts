import { faculty, json } from "@/lib/learning-paths/api";
import { getJob } from "@/lib/learning-paths/jobs";

export const dynamic = "force-dynamic";

/** A background job's stage, progress and, when done, its result. */
export const GET = faculty(async (_req, _s, params) => json(200, await getJob(params.id)));

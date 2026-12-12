import { body, faculty, json } from "@/lib/learning-paths/api";
import type { Op } from "@/lib/learning-paths/content";
import { createProposal, listProposals } from "@/lib/learning-paths/proposals";

export const dynamic = "force-dynamic";

export const GET = faculty(async (req) => json(200, { proposals: await listProposals(new URL(req.url).searchParams.get("status") ?? "pending") }));

/** A change made in the editor: { ops, request?, summary? }. It becomes a proposal faculty approve. */
export const POST = faculty(async (req, s) => {
  const b = await body<{ ops: Op[]; request?: string; summary?: string; baseId?: string }>(req);
  const p = await createProposal({ ops: b.ops, source: "editor", request: b.request ?? "Edited in faculty mode", summary: b.summary, author: s.name, baseId: b.baseId });
  return json(201, p);
});

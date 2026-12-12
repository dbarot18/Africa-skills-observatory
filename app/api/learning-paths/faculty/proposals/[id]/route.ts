import { body, faculty, json } from "@/lib/learning-paths/api";
import { decideProposal, getProposal } from "@/lib/learning-paths/proposals";
import { VersionError } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

export const GET = faculty(async (_req, _s, params) => json(200, await getProposal(params.id)));

/** { action: "approve" | "reject" | "rebase" }. Approving commits the change to the draft, not to students. */
export const POST = faculty(async (req, s, params) => {
  const { action } = await body<{ action: string }>(req);
  if (action !== "approve" && action !== "reject" && action !== "rebase") throw new VersionError(400, "action must be approve, reject or rebase");
  return json(200, await decideProposal(params.id, action, s.name));
});

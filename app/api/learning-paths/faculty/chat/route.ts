import { body, faculty, json } from "@/lib/learning-paths/api";
import { askAssistant, type AssistantTurn } from "@/lib/learning-paths/assistant";
import { startJob } from "@/lib/learning-paths/jobs";
import { assistantConfigured } from "@/lib/learning-paths/llm";
import { VersionError } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";
// the reply is computed in a background job (1-5 minutes on ASU's gateway); see jobs.ts
export const maxDuration = 800;

/**
 * Ask the faculty assistant: { message, history?, selected? (the path open on the page) }.
 * Returns a job id at once; GET faculty/jobs/[id] has the stage and, when done, the checked reply.
 * The assistant proposes; a proposal it makes is pending until faculty approve it.
 */
export const POST = faculty(async (req, s) => {
  if (!assistantConfigured()) throw new VersionError(503, "The assistant is not configured on this server.");
  const b = await body<{ message?: string; history?: AssistantTurn[]; selected?: string | null }>(req);
  const message = String(b.message ?? "").trim();
  if (!message) throw new VersionError(400, "Write a message for the assistant.");
  if (message.length > 4000) throw new VersionError(400, "Keep the message under 4,000 characters.");
  const history = Array.isArray(b.history) ? b.history.slice(-6) : [];
  const selected = typeof b.selected === "string" ? b.selected : null;
  const id = await startJob("assistant", { message, selected, history }, s.name,
    (progress) => askAssistant({ message, history, selected, author: s.name, progress }));
  return json(202, { job: { id } });
});

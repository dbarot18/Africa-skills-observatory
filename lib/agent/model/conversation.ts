/**
 * Make a conversation well-formed before any adapter sees it.
 *
 * Two shapes broke every provider, and both came from the agent loop's own
 * recovery path — the one meant to rescue a stuck run:
 *
 *   1. An EMPTY assistant turn. When a model returns no content blocks and no tool
 *      calls (a small local model replying with nothing, an output-token limit hit
 *      immediately, a content filter), the loop pushed `{role:"assistant",
 *      content: []}` and then a nudge. That serialised to
 *      `{role:"assistant", content:null}` with no tool_calls on OpenAI, an empty
 *      `content: []` on Anthropic, and on Bedrock and Gemini the turn vanished and
 *      left two consecutive user turns. All four are rejected with a 400.
 *
 *   2. CONSECUTIVE same-role turns, which Bedrock Converse rejects outright
 *      (roles must alternate) and Gemini dislikes.
 *
 * Doing this once here rather than in five adapters means a provider added later
 * inherits the fix, and the agent loop stays free to express itself naturally.
 *
 * Tool pairing is safe under merging: only ADJACENT same-role turns combine, and a
 * tool_use is always separated from the next assistant turn by the user turn
 * carrying its results — so a merge can never orphan a tool_use from its
 * tool_result or reorder the two.
 */

import type { ContentBlock, Message } from "@/lib/agent/model/types";

function isEmpty(content: Message["content"]): boolean {
  if (typeof content === "string") return content.trim().length === 0;
  if (content.length === 0) return true;
  // Blocks that carry nothing: a text block of whitespace, and `thinking`, which
  // no adapter forwards.
  return content.every(
    (block) =>
      (block.type === "text" && block.text.trim().length === 0) || block.type === "thinking",
  );
}

function asBlocks(content: Message["content"]): ContentBlock[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}

export function normalizeConversation(messages: Message[]): Message[] {
  const out: Message[] = [];

  for (const message of messages) {
    if (isEmpty(message.content)) continue;

    const previous = out[out.length - 1];
    if (!previous || previous.role !== message.role) {
      out.push(message);
      continue;
    }

    // Same role twice in a row: fold the second into the first.
    if (typeof previous.content === "string" && typeof message.content === "string") {
      previous.content = `${previous.content}\n${message.content}`;
    } else {
      previous.content = [...asBlocks(previous.content), ...asBlocks(message.content)];
    }
  }

  return out;
}

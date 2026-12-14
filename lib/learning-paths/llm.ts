/**
 * The model that reads uploaded course structures (uploads.ts): DeepSeek on ASU's OpenAI-compatible gateway,
 * configured by
 *   LP_ASSISTANT_BASE_URL  (https://openai.rc.asu.edu/v1)
 *   LP_ASSISTANT_API_KEY
 *   LP_ASSISTANT_MODEL     (deepseek-v4-1-flash)
 * The same three variables now drive the dashboard and Employer Verification too (lib/asu-gateway.ts).
 * Constraints measured on this gateway (computer use/CLAUDE.md, and our own probes):
 * a forced tool_choice and response_format json_schema both returned HTTP 500 when first
 * measured. On 2026-12-14 deepseek-v4-1-flash answered both with 200, but tool calls still use
 * tool_choice "auto" and the caller tolerates a turn with no tool call, which works either way;
 * reasoning models need a generous max_tokens or they stop mid-thought. One call takes 20-50 s.
 */
import { ASU_GATEWAY_DEFAULT_MODEL, asuGateway } from "@/lib/asu-gateway";

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type Tool = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };

export const llmConfigured = () => asuGateway() !== null;
export const llmModel = () => asuGateway()?.model ?? ASU_GATEWAY_DEFAULT_MODEL;

export class ModelError extends Error {}

export async function chat(messages: ChatMessage[], tools?: Tool[], opts: { maxTokens?: number; temperature?: number; timeoutMs?: number } = {}) {
  // one call takes 20-50 s at best on this gateway (measured 15-35 s for a one-word reply)
  const gateway = asuGateway();
  if (!gateway) throw new ModelError("No language model is configured on this server (LP_ASSISTANT_BASE_URL, LP_ASSISTANT_API_KEY).");
  const url = gateway.baseUrl + "/chat/completions";
  const body = JSON.stringify({
    model: llmModel(), messages, temperature: opts.temperature ?? 0.2, max_tokens: Math.max(2000, opts.maxTokens ?? 4000),
    ...(tools?.length ? { tools, tool_choice: "auto" } : {}),
  });
  const t0 = Date.now();
  // Measured: the gateway answers even a one-word prompt in 15-35 s and a full request in 1-5 minutes, so one
  // attempt gets a long timeout and a timed-out request is NOT retried (it may still be running there). Only a
  // refused connection, 429 or 5xx is retried.
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST", body, signal: AbortSignal.timeout(opts.timeoutMs ?? 360_000),
        headers: { "content-type": "application/json", authorization: `Bearer ${gateway.apiKey}` },
      });
    } catch (e) {
      const err = e as Error;
      if (err.name === "TimeoutError" || err.name === "AbortError")
        throw new ModelError(`The model did not answer within ${Math.round((opts.timeoutMs ?? 360_000) / 60_000)} minutes (ASU's gateway is busy). Try again.`);
      if (attempt < 2) { await new Promise((r) => setTimeout(r, 2000 * 3 ** attempt)); continue; }
      throw new ModelError(`The model could not be reached: ${err.message}`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 2) { await new Promise((r) => setTimeout(r, 2000 * 3 ** attempt)); continue; }
    if (!res.ok) throw new ModelError(`The model answered HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as {
      choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const c = j.choices?.[0];
    if (!c?.message) throw new ModelError("The model returned no message.");
    return {
      content: c.message.content ?? "", toolCalls: c.message.tool_calls ?? [], finish: c.finish_reason ?? "",
      usage: { input: j.usage?.prompt_tokens ?? 0, output: j.usage?.completion_tokens ?? 0 }, ms: Date.now() - t0, model: llmModel(),
    };
  }
}

/** A tool call's arguments, parsed; null when they are not a JSON object. */
export function args(call: ToolCall): Record<string, unknown> | null {
  try {
    const v = JSON.parse(call.function.arguments || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

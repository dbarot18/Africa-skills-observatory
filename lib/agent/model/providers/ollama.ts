/**
 * Ollama's native chat API — `POST {base}/api/chat`.
 *
 * Ollama also serves an OpenAI-compatible surface at `/v1`, and pointing
 * `AI_BASE_URL` there uses the OpenAI adapter. This adapter exists for the case
 * that surface does not cover: a host — commonly a tunnel — that exposes only
 * `/api`, and setups where the native API's tool handling behaves better than the
 * shim's.
 *
 * Differences from the OpenAI shape that matter:
 *   - `arguments` is an OBJECT here, not a JSON string.
 *   - tool calls carry no id, so ids are synthesised and the result is matched
 *     back by name (`tool_name`, which recent Ollama accepts and older builds
 *     ignore harmlessly).
 *   - `stream` defaults to true and MUST be turned off: a streamed body is
 *     newline-delimited JSON and would not parse as one object.
 *   - the token limit lives in `options.num_predict`.
 *
 * Auth is normally absent. A tunnel that needs one is covered by
 * `AI_EXTRA_HEADERS` plus `AI_AUTH_STYLE`.
 */

import type { Config } from "@/lib/agent/model/config";
import type {
  CallParams,
  ContentBlock,
  Message,
  ModelResponse,
  ProviderRequest,
} from "@/lib/agent/model/types";

type OllamaMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[];
  tool_name?: string;
};

export function endpointFor(config: Config): string {
  const base = config.baseUrl.replace(/\/+$/, "");
  if (/\/api\/chat$/.test(base)) return base;
  // Tolerate a base given as …/api or as the bare host.
  return /\/api$/.test(base) ? `${base}/chat` : `${base}/api/chat`;
}

/** id -> function name, so a tool result can be labelled with its call's name. */
function toolNamesById(messages: Message[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type === "tool_use") map.set(block.id, block.name);
    }
  }
  return map;
}

export function toOllamaMessages(system: string, messages: Message[]): OllamaMessage[] {
  const names = toolNamesById(messages);
  const out: OllamaMessage[] = [{ role: "system", content: system }];

  for (const message of messages) {
    if (typeof message.content === "string") {
      out.push({ role: message.role, content: message.content });
      continue;
    }

    if (message.role === "assistant") {
      const text = message.content
        .filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      const toolCalls = message.content
        .filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use")
        .map((b) => ({ function: { name: b.name, arguments: b.input ?? {} } }));

      out.push({
        role: "assistant",
        // This API wants a string, never null.
        content: text,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }

    const trailing: string[] = [];
    for (const block of message.content) {
      if (block.type === "tool_result") {
        out.push({
          role: "tool",
          content: block.content,
          ...(names.has(block.tool_use_id) ? { tool_name: names.get(block.tool_use_id)! } : {}),
        });
      } else if (block.type === "text") {
        trailing.push(block.text);
      }
    }
    if (trailing.length) out.push({ role: "user", content: trailing.join("\n") });
  }

  return out;
}

export function buildRequest(params: CallParams, config: Config): ProviderRequest {
  // Ollama has no tool_choice field, so a forced choice cannot be expressed in the
  // request. Left alone, the agent's guarantee that "a run cannot end with
  // nothing" — which rests on forcing `submit_jobs` late in the budget — silently
  // did not hold here. Stating the requirement in the system prompt is the only
  // lever this API offers, so it is used rather than dropped on the floor.
  const system =
    params.toolChoice?.type === "tool"
      ? `${params.system}\n\nYou MUST respond with a call to the \`${params.toolChoice.name}\` tool and nothing else. Do not reply with prose.`
      : params.system;

  const body: Record<string, unknown> = {
    model: config.model,
    messages: toOllamaMessages(system, params.messages),
    // Non-negotiable: a streamed response is NDJSON and will not parse.
    stream: false,
    options: { num_predict: params.maxTokens ?? config.maxTokens },
  };

  if (params.tools?.length) {
    body.tools = params.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.input_schema,
      },
    }));
  }

  // Ollama has no tool_choice. A forced choice is expressed in the prompt instead;
  // the client also treats a prose reply as recoverable, so nothing depends on it.
  return { url: endpointFor(config), headers: {}, body };
}

export function parseResponse(payload: Record<string, unknown>, config: Config): ModelResponse {
  const message = (payload.message ?? {}) as Record<string, unknown>;

  const content: ContentBlock[] = [];
  if (typeof message.content === "string" && message.content.trim()) {
    content.push({ type: "text", text: message.content });
  }

  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  for (const [index, raw] of toolCalls.entries()) {
    const call = raw as Record<string, unknown>;
    const fn = (call.function ?? {}) as Record<string, unknown>;
    const name = String(fn.name ?? "");
    if (!name) continue;

    // Objects here, but a build that emits a string is handled rather than dropped.
    let input: Record<string, unknown> = {};
    const args = fn.arguments;
    if (args && typeof args === "object" && !Array.isArray(args)) {
      input = args as Record<string, unknown>;
    } else if (typeof args === "string" && args.trim()) {
      try {
        const parsed = JSON.parse(args);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          input = parsed as Record<string, unknown>;
        }
      } catch {
        input = {};
      }
    }

    content.push({ type: "tool_use", id: `${name}_${index}`, name, input });
  }

  const done = String(payload.done_reason ?? "");
  const hasToolUse = content.some((b) => b.type === "tool_use");

  return {
    id: "",
    model: String(payload.model ?? config.model),
    role: "assistant",
    content,
    stop_reason: hasToolUse ? "tool_use" : done === "length" ? "max_tokens" : done ? "end_turn" : null,
    usage:
      typeof payload.prompt_eval_count === "number" || typeof payload.eval_count === "number"
        ? {
            input_tokens: Number(payload.prompt_eval_count ?? 0),
            output_tokens: Number(payload.eval_count ?? 0),
          }
        : undefined,
  };
}

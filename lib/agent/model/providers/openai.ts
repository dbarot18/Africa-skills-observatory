/**
 * OpenAI Chat Completions — `POST {base}/v1/chat/completions`.
 *
 * The widest-reaching adapter by far: OpenAI, Azure OpenAI, OpenRouter, Groq,
 * Together, Fireworks, DeepSeek, Mistral, xAI, Gemini's OpenAI-compatibility
 * endpoint, and local servers (vLLM, LM Studio, llama.cpp, Ollama's /v1 shim).
 *
 * Two shapes do not map one-to-one and are reconciled here:
 *
 *   - the agent loop answers a batch of tool calls with ONE user message holding
 *     several `tool_result` blocks, sometimes followed by a `text` hint. This API
 *     wants one `role: "tool"` message per result, each keyed by `tool_call_id`,
 *     with every call answered before any other role appears.
 *   - `arguments` is a JSON *string* here, not an object, and models do sometimes
 *     emit one that will not parse.
 */

import type { Config } from "@/lib/agent/model/config";
import type {
  CallParams,
  ContentBlock,
  Message,
  ModelResponse,
  ProviderRequest,
} from "@/lib/agent/model/types";

type OpenAiMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
};

/**
 * Reasoning-family models reject `max_tokens` and require `max_completion_tokens`.
 * Guessing from the model name covers the common cases; when a gateway renames
 * models beyond recognition the client's `rename-max-tokens` retry catches it.
 */
function usesMaxCompletionTokens(model: string): boolean {
  return /(^|[-\/])(o[1-4]|gpt-5|gpt-4\.5|gpt-4o-.*reason)/i.test(model);
}

/**
 * Azure rejects a request with no `api-version`, so one is always sent. The
 * fallback is a GA version that supports tools; override with
 * AI_AZURE_API_VERSION. Leaving it off used to build a URL Azure simply refused.
 */
const DEFAULT_AZURE_API_VERSION = "2024-10-21";

export function endpointFor(config: Config): string {
  const base = config.baseUrl;

  // Azure puts the deployment in the path and the version in the query.
  if (base.includes(".openai.azure.com") || config.azureApiVersion) {
    const version = config.azureApiVersion ?? DEFAULT_AZURE_API_VERSION;
    if (/\/chat\/completions/.test(base)) return withVersion(base, version);
    const root = base.replace(/\/openai\/?$/, "");
    return withVersion(
      `${root}/openai/deployments/${encodeURIComponent(config.model)}/chat/completions`,
      version,
    );
  }

  if (/\/chat\/completions$/.test(base)) return base;
  // A base already carrying a version segment (…/v1, …/v1beta/openai) keeps it.
  return /\/v\d+(beta)?(\/openai)?$/.test(base)
    ? `${base}/chat/completions`
    : `${base}/v1/chat/completions`;
}

function withVersion(url: string, version?: string): string {
  if (!version) return url;
  const parsed = new URL(url);
  parsed.searchParams.set("api-version", version);
  return parsed.toString();
}

export function buildRequest(params: CallParams, config: Config): ProviderRequest {
  const tokenLimit = params.maxTokens ?? config.maxTokens;

  const body: Record<string, unknown> = {
    model: config.model,
    messages: toOpenAiMessages(params.system, params.messages),
    ...(usesMaxCompletionTokens(config.model)
      ? { max_completion_tokens: tokenLimit }
      : { max_tokens: tokenLimit }),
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
    body.tool_choice =
      params.toolChoice?.type === "tool"
        ? { type: "function", function: { name: params.toolChoice.name } }
        : "auto";
  }

  return { url: endpointFor(config), headers: {}, body };
}

export function toOpenAiMessages(system: string, messages: Message[]): OpenAiMessage[] {
  const out: OpenAiMessage[] = [{ role: "system", content: system }];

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
        .map((b) => ({
          id: b.id,
          type: "function" as const,
          function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
        }));

      // `thinking` blocks are dropped: they are not part of this wire format, and
      // replaying them as text would present the model's scratchpad as output.
      out.push({
        role: "assistant",
        content: text || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }

    const trailing: string[] = [];
    for (const block of message.content) {
      if (block.type === "tool_result") {
        out.push({ role: "tool", tool_call_id: block.tool_use_id, content: block.content });
      } else if (block.type === "text") {
        trailing.push(block.text);
      }
    }
    if (trailing.length) out.push({ role: "user", content: trailing.join("\n") });
  }

  return out;
}

const STOP_REASONS: Record<string, string> = {
  tool_calls: "tool_use",
  function_call: "tool_use",
  stop: "end_turn",
  length: "max_tokens",
  content_filter: "content_filter",
};

export function parseResponse(payload: Record<string, unknown>, config: Config): ModelResponse {
  const choices = Array.isArray(payload.choices) ? payload.choices : [];
  const choice = (choices[0] ?? {}) as Record<string, unknown>;
  const message = (choice.message ?? {}) as Record<string, unknown>;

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

    content.push({
      type: "tool_use",
      // Local servers sometimes omit the id, and the loop needs one to pair the
      // result back to the call.
      id: String(call.id ?? `call_${index}`),
      name,
      input: parseArguments(fn.arguments),
    });
  }

  const usage = (payload.usage ?? {}) as Record<string, unknown>;
  const finish = String(choice.finish_reason ?? "");
  const toolUse = content.some((b) => b.type === "tool_use");

  return {
    id: String(payload.id ?? ""),
    model: String(payload.model ?? config.model),
    role: "assistant",
    content,
    // A forced tool_choice on ASU's gateway returns the call with finish_reason
    // "stop" (measured with deepseek-v4-1-flash, 2026-12-14), so "stop" plus a tool
    // call means tool_use, as STOP plus a functionCall does in the Google adapter.
    // Otherwise fall back to inspecting the content: a server that omits
    // finish_reason would look like it never requested a tool.
    stop_reason:
      toolUse && finish === "stop"
        ? "tool_use"
        : STOP_REASONS[finish] ?? (toolUse ? "tool_use" : finish || null),
    usage:
      typeof usage.prompt_tokens === "number" || typeof usage.completion_tokens === "number"
        ? {
            input_tokens: Number(usage.prompt_tokens ?? 0),
            output_tokens: Number(usage.completion_tokens ?? 0),
          }
        : undefined,
  };
}

/**
 * An unparseable argument string yields an empty input rather than throwing: the
 * tool then returns a readable error the model can correct, which is the same
 * path a merely wrong argument takes. Throwing would kill the whole run over one
 * malformed call.
 */
export function parseArguments(args: unknown): Record<string, unknown> {
  if (args && typeof args === "object" && !Array.isArray(args)) {
    // Some OpenAI-compatible servers (notably local ones) send an object here.
    return args as Record<string, unknown>;
  }
  if (typeof args === "string" && args.trim()) {
    try {
      const parsed = JSON.parse(args);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

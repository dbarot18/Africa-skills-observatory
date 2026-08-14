/**
 * Google Gemini `generateContent` — the native API and Vertex AI.
 *
 * Kept as its own adapter rather than routed through Gemini's
 * OpenAI-compatibility shim because Vertex only exposes the native surface, and
 * Vertex is the enterprise deployment target. If you are on the public Gemini API
 * and want fewer moving parts, pointing `AI_BASE_URL` at
 * `…/v1beta/openai` uses the OpenAI adapter instead and skips everything below.
 *
 * Three genuine incompatibilities are handled here:
 *
 *  1. Tool calls are paired by NAME, not by id — `functionResponse` carries the
 *     function's name and no call id. So ids are synthesised on the way out and
 *     resolved back to names on the way in, using the assistant turns in the same
 *     conversation as the lookup table.
 *  2. Gemini's Schema type is a strict subset of JSON Schema. Unknown keywords
 *     are rejected outright, and an `object` with no `properties` is invalid — two
 *     of this agent's tools declare exactly that (`http_request.headers`,
 *     `submit_jobs.field_mapping`), so they are rewritten as JSON-encoded strings
 *     and decoded again by the tool layer.
 *  3. `finishReason` is `STOP` even when the model returned a function call, so
 *     the stop reason has to be inferred from the content.
 */

import type { Config } from "@/lib/agent/model/config";
import type {
  CallParams,
  ContentBlock,
  Message,
  ModelResponse,
  ProviderRequest,
} from "@/lib/agent/model/types";

export function endpointFor(config: Config): string {
  const base = config.baseUrl.replace(/\/+$/, "");
  if (/:generateContent$/.test(base)) return base;

  if (base.includes("aiplatform.googleapis.com")) {
    const { project, location } = config.google;
    return (
      `${base}/v1/projects/${project}/locations/${location}` +
      `/publishers/google/models/${config.model}:generateContent`
    );
  }

  // The public API; the base may or may not already carry the version segment.
  const root = /\/v\d+(beta)?$/.test(base) ? base : `${base}/v1beta`;
  return `${root}/models/${config.model}:generateContent`;
}

/**
 * Reduce a JSON Schema to Gemini's Schema subset.
 *
 * Anything not in the allow-list is dropped rather than passed through, because
 * Gemini returns a 400 for unknown fields — silently losing a constraint is
 * recoverable, a rejected request is not.
 */
export function sanitizeSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return { type: "string" };
  }

  const input = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const key of ["type", "description", "enum", "format", "nullable"] as const) {
    if (input[key] !== undefined) out[key] = input[key];
  }

  const type = String(input.type ?? "").toLowerCase();

  if (type === "object") {
    const properties = input.properties as Record<string, unknown> | undefined;
    if (!properties || Object.keys(properties).length === 0) {
      // A free-form object is not expressible. Ask for a JSON string instead;
      // `coerceJsonObject` in the tool layer decodes it, so the tool still
      // receives an object either way.
      return {
        type: "string",
        description:
          `${input.description ? `${input.description} ` : ""}` +
          "Supply this as a JSON object encoded in a string.",
      };
    }
    out.properties = Object.fromEntries(
      Object.entries(properties).map(([name, value]) => [name, sanitizeSchema(value)]),
    );
    if (Array.isArray(input.required)) out.required = input.required;
    return out;
  }

  if (type === "array") {
    out.items = sanitizeSchema(input.items ?? { type: "string" });
    return out;
  }

  if (!out.type) out.type = "string";
  return out;
}

/** Which tool arguments were rewritten to strings, so the loop can decode them. */
export function stringifiedObjectPaths(tools: CallParams["tools"]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const tool of tools ?? []) {
    const properties = (tool.input_schema?.properties ?? {}) as Record<string, unknown>;
    const rewritten = Object.entries(properties)
      .filter(([, value]) => {
        const schema = value as Record<string, unknown>;
        if (String(schema?.type ?? "").toLowerCase() !== "object") return false;
        const nested = schema.properties as Record<string, unknown> | undefined;
        return !nested || Object.keys(nested).length === 0;
      })
      .map(([name]) => name);
    if (rewritten.length) out[tool.name] = rewritten;
  }
  return out;
}

/** id -> function name, built from every `tool_use` the assistant has emitted. */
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

export function toContents(messages: Message[]): Record<string, unknown>[] {
  const names = toolNamesById(messages);
  const out: Record<string, unknown>[] = [];

  for (const message of messages) {
    const role = message.role === "assistant" ? "model" : "user";

    // String and block content both flow through the merge below. Returning early
    // for strings skipped it, so a string turn adjacent to a same-role block turn
    // stayed unmerged and Gemini saw two consecutive `user` contents.
    const parts: Record<string, unknown>[] =
      typeof message.content === "string" ? [{ text: message.content }] : [];

    for (const block of typeof message.content === "string" ? [] : message.content) {
      switch (block.type) {
        case "text":
          if (block.text.trim()) parts.push({ text: block.text });
          break;
        case "tool_use":
          parts.push({ functionCall: { name: block.name, args: block.input ?? {} } });
          break;
        case "tool_result": {
          let response: Record<string, unknown>;
          try {
            const parsed = JSON.parse(block.content);
            response =
              parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : { result: parsed };
          } catch {
            response = { result: block.content };
          }
          if (block.is_error) response = { error: response };
          parts.push({
            functionResponse: {
              // Falling back to the id keeps the request well-formed if the
              // pairing ever breaks; Gemini will complain about an unknown
              // function, which is a legible error.
              name: names.get(block.tool_use_id) ?? block.tool_use_id,
              response,
            },
          });
          break;
        }
        case "thinking":
          break;
      }
    }

    if (parts.length === 0) continue;

    // Gemini expects alternating roles; the loop can emit two same-role turns in
    // a row when a nudge follows a tool batch, so merge rather than send both.
    const previous = out[out.length - 1];
    if (previous && previous.role === role) {
      (previous.parts as Record<string, unknown>[]).push(...parts);
    } else {
      out.push({ role, parts });
    }
  }

  return out;
}

export function buildRequest(params: CallParams, config: Config): ProviderRequest {
  const body: Record<string, unknown> = {
    contents: toContents(params.messages),
    generationConfig: { maxOutputTokens: params.maxTokens ?? config.maxTokens },
  };

  if (params.system) body.systemInstruction = { parts: [{ text: params.system }] };

  if (params.tools?.length) {
    body.tools = [
      {
        functionDeclarations: params.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: sanitizeSchema(tool.input_schema),
        })),
      },
    ];
    body.toolConfig = {
      functionCallingConfig:
        params.toolChoice?.type === "tool"
          ? { mode: "ANY", allowedFunctionNames: [params.toolChoice.name] }
          : { mode: "AUTO" },
    };
  }

  return { url: endpointFor(config), headers: {}, body };
}

const STOP_REASONS: Record<string, string> = {
  STOP: "end_turn",
  MAX_TOKENS: "max_tokens",
  SAFETY: "content_filter",
  RECITATION: "content_filter",
  PROHIBITED_CONTENT: "content_filter",
  BLOCKLIST: "content_filter",
  MALFORMED_FUNCTION_CALL: "end_turn",
};

export function parseResponse(payload: Record<string, unknown>, config: Config): ModelResponse {
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const candidate = (candidates[0] ?? {}) as Record<string, unknown>;
  const message = (candidate.content ?? {}) as Record<string, unknown>;
  const parts = Array.isArray(message.parts) ? message.parts : [];

  const content: ContentBlock[] = [];
  for (const [index, raw] of parts.entries()) {
    const part = raw as Record<string, unknown>;

    // `thought: true` marks a reasoning part, which is not model output.
    if (part.thought === true) continue;

    if (typeof part.text === "string" && part.text.trim()) {
      content.push({ type: "text", text: part.text });
      continue;
    }

    const call = part.functionCall as Record<string, unknown> | undefined;
    if (call && typeof call.name === "string") {
      const args = call.args;
      content.push({
        type: "tool_use",
        // Synthesised: this API has no call ids. Deterministic per response so
        // the loop can pair the result back.
        id: `${call.name}_${index}`,
        name: call.name,
        input:
          args && typeof args === "object" && !Array.isArray(args)
            ? (args as Record<string, unknown>)
            : {},
      });
    }
  }

  const usage = (payload.usageMetadata ?? {}) as Record<string, unknown>;
  const finish = String(candidate.finishReason ?? "");
  const hasToolUse = content.some((b) => b.type === "tool_use");

  return {
    id: String(payload.responseId ?? ""),
    model: String(payload.modelVersion ?? config.model),
    role: "assistant",
    content,
    // Gemini reports STOP even when it returned a function call, so content wins.
    stop_reason: hasToolUse ? "tool_use" : (STOP_REASONS[finish] ?? (finish || null)),
    usage:
      typeof usage.promptTokenCount === "number" || typeof usage.candidatesTokenCount === "number"
        ? {
            input_tokens: Number(usage.promptTokenCount ?? 0),
            output_tokens: Number(usage.candidatesTokenCount ?? 0),
          }
        : undefined,
  };
}

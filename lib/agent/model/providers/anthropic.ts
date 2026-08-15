/**
 * Anthropic Messages API — `POST {base}/v1/messages`.
 *
 * The internal message shape already IS this format, so both directions are
 * close to a passthrough. Covers Thinking Machines' Tinker (the default, serving
 * Inkling Small), Anthropic itself, and any Anthropic-compatible gateway.
 */

import type { Config } from "@/lib/agent/model/config";
import type {
  CallParams,
  ContentBlock,
  ModelResponse,
  ProviderRequest,
} from "@/lib/agent/model/types";

export function buildRequest(params: CallParams, config: Config): ProviderRequest {
  const base = config.baseUrl;
  const url = /\/v\d+\/messages$/.test(base) ? base : `${base}/v1/messages`;

  return {
    url,
    headers: { "anthropic-version": "2023-06-01" },
    body: {
      // Mandatory on this API.
      max_tokens: params.maxTokens ?? config.maxTokens,
      model: config.model,
      system: params.system,
      messages: params.messages,
      ...(params.tools?.length ? { tools: params.tools } : {}),
      ...(params.toolChoice ? { tool_choice: params.toolChoice } : {}),
    },
  };
}

export function parseResponse(payload: Record<string, unknown>, config: Config): ModelResponse {
  const content = Array.isArray(payload.content) ? (payload.content as ContentBlock[]) : [];
  const usage = (payload.usage ?? {}) as Record<string, unknown>;

  return {
    id: String(payload.id ?? ""),
    model: String(payload.model ?? config.model),
    role: "assistant",
    stop_reason: (payload.stop_reason as string | null) ?? null,
    content,
    usage:
      typeof usage.input_tokens === "number" || typeof usage.output_tokens === "number"
        ? {
            input_tokens: Number(usage.input_tokens ?? 0),
            output_tokens: Number(usage.output_tokens ?? 0),
          }
        : undefined,
  };
}

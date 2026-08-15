/**
 * AWS Bedrock Converse API —
 * `POST {base}/model/{modelId}/converse`.
 *
 * Converse rather than `invoke`: it is Bedrock's single unified schema, so one
 * adapter reaches Anthropic, Nova, Llama, Mistral and Cohere models on Bedrock
 * instead of one adapter per model family. Tool use is part of that schema, which
 * is what this agent needs.
 *
 * Signed with SigV4 by the client — Bedrock has no bearer-token or API-key mode,
 * which is the reason this could not simply reuse the OpenAI adapter.
 *
 * Cross-region inference profiles (`us.anthropic.claude-…`) and provisioned
 * throughput ARNs both work: the model id is passed through, URL-encoded so its
 * colons survive the canonical request.
 */

import type { Config } from "@/lib/agent/model/config";
import type {
  CallParams,
  ContentBlock,
  Message,
  ModelResponse,
  ProviderRequest,
} from "@/lib/agent/model/types";

type ConverseBlock = Record<string, unknown>;

export function endpointFor(config: Config): string {
  const base = config.baseUrl.replace(/\/+$/, "");
  if (/\/converse$/.test(base)) return base;
  // An ARN contains slashes, so the whole id is encoded as one path segment.
  return `${base}/model/${encodeURIComponent(config.model)}/converse`;
}

export function buildRequest(params: CallParams, config: Config): ProviderRequest {
  const body: Record<string, unknown> = {
    messages: toConverseMessages(params.messages),
    inferenceConfig: { maxTokens: params.maxTokens ?? config.maxTokens },
  };

  // Converse takes the system prompt as its own array, not a message.
  if (params.system) body.system = [{ text: params.system }];

  if (params.tools?.length) {
    body.toolConfig = {
      tools: params.tools.map((tool) => ({
        toolSpec: {
          name: tool.name,
          description: tool.description,
          inputSchema: { json: tool.input_schema },
        },
      })),
      toolChoice:
        params.toolChoice?.type === "tool"
          ? { tool: { name: params.toolChoice.name } }
          : { auto: {} },
    };
  }

  return { url: endpointFor(config), headers: {}, body };
}

export function toConverseMessages(messages: Message[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];

  for (const message of messages) {
    if (typeof message.content === "string") {
      out.push({ role: message.role, content: [{ text: message.content }] });
      continue;
    }

    const blocks: ConverseBlock[] = [];
    for (const block of message.content) {
      switch (block.type) {
        case "text":
          if (block.text.trim()) blocks.push({ text: block.text });
          break;
        case "tool_use":
          blocks.push({
            toolUse: { toolUseId: block.id, name: block.name, input: block.input ?? {} },
          });
          break;
        case "tool_result":
          blocks.push({
            toolResult: {
              toolUseId: block.tool_use_id,
              // Converse accepts a {json} block, but our tool results are already
              // serialised strings and re-parsing them just to re-serialise risks
              // changing them. Text is the faithful option.
              content: [{ text: block.content }],
              status: block.is_error ? "error" : "success",
            },
          });
          break;
        case "thinking":
          // Not part of this schema; replaying it as text would present the
          // model's scratchpad as output.
          break;
      }
    }

    // Converse rejects a message with an empty content array.
    if (blocks.length === 0) continue;
    out.push({ role: message.role, content: blocks });
  }

  return out;
}

const STOP_REASONS: Record<string, string> = {
  tool_use: "tool_use",
  end_turn: "end_turn",
  max_tokens: "max_tokens",
  stop_sequence: "end_turn",
  content_filtered: "content_filter",
  guardrail_intervened: "content_filter",
};

export function parseResponse(payload: Record<string, unknown>, config: Config): ModelResponse {
  const output = (payload.output ?? {}) as Record<string, unknown>;
  const message = (output.message ?? {}) as Record<string, unknown>;
  const blocks = Array.isArray(message.content) ? message.content : [];

  const content: ContentBlock[] = [];
  for (const [index, raw] of blocks.entries()) {
    const block = raw as Record<string, unknown>;

    if (typeof block.text === "string" && block.text.trim()) {
      content.push({ type: "text", text: block.text });
      continue;
    }

    const toolUse = block.toolUse as Record<string, unknown> | undefined;
    if (toolUse && typeof toolUse.name === "string") {
      const input = toolUse.input;
      content.push({
        type: "tool_use",
        id: String(toolUse.toolUseId ?? `call_${index}`),
        name: toolUse.name,
        input:
          input && typeof input === "object" && !Array.isArray(input)
            ? (input as Record<string, unknown>)
            : {},
      });
      continue;
    }

    // `reasoningContent` blocks are dropped for the same reason as `thinking`.
  }

  const usage = (payload.usage ?? {}) as Record<string, unknown>;
  const stop = String(payload.stopReason ?? "");

  return {
    id: String(payload.requestId ?? ""),
    model: config.model,
    role: "assistant",
    content,
    stop_reason:
      STOP_REASONS[stop] ??
      (content.some((b) => b.type === "tool_use") ? "tool_use" : stop || null),
    usage:
      typeof usage.inputTokens === "number" || typeof usage.outputTokens === "number"
        ? {
            input_tokens: Number(usage.inputTokens ?? 0),
            output_tokens: Number(usage.outputTokens ?? 0),
          }
        : undefined,
  };
}

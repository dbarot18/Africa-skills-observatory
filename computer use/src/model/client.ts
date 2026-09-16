/**
 * Chat client for the ASU Research Computing LLM gateway (OpenAI-compatible).
 *
 * Every constraint encoded here was measured against the live gateway, not
 * assumed. Re-measure before relaxing any of them:
 *
 *  - Forced `tool_choice: {type:'function'}` returns HTTP 500. Only "auto" works,
 *    so the loop must tolerate a turn that produces no tool call.
 *  - `response_format: {type:'json_schema'}` returns HTTP 500. All structured
 *    output comes out of tool-call arguments instead.
 *  - The served models are reasoning models: they emit `reasoning_content` and
 *    will spend the entire budget thinking. Below MIN_MAX_TOKENS a call reliably
 *    returns finish_reason 'length' with no tool call, which reads as "the model
 *    refused" when it actually never got to answer.
 *  - `inkling-small` rejects images outright ("is not a multimodal model");
 *    qwen38-27b accepts several in one prompt.
 */
export const DEFAULT_BASE_URL = 'https://openai.rc.asu.edu/v1';
export const DEFAULT_MODEL = 'qwen38-27b';
export const MIN_MAX_TOKENS = 2000;

export type TextPart = { type: 'text'; text: string };
export type ImagePart = { type: 'image_url'; image_url: { url: string } };
export type Content = string | (TextPart | ImagePart)[];
export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Message =
  | { role: 'system' | 'user'; content: Content }
  | { role: 'assistant'; content?: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export type ToolSchema = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};
export type Completion = { content: string | null; toolCalls: ToolCall[]; finishReason: string };

export type ModelConfig = { baseUrl: string; model: string; apiKey: string; maxTokens: number; timeoutMs: number; maxAttempts: number };

/** Keys appear in provider error bodies; never let one reach a log or the UI. */
export function redact(text: string): string {
  return text.replace(/(?:sk-|tml-)[A-Za-z0-9_-]{8,}/g, '[redacted]');
}

export function resolveModelConfig(overrides: Partial<ModelConfig> = {}): ModelConfig {
  const apiKey = overrides.apiKey ?? process.env.RESEARCH_API_KEY ?? process.env.OPENAI_API_KEY ?? '';
  if (!apiKey) throw new Error('RESEARCH_API_KEY (or OPENAI_API_KEY) is required for the ASU gateway');
  const maxTokens = overrides.maxTokens ?? Number(process.env.RESEARCH_MAX_TOKENS ?? 4000);
  if (!Number.isInteger(maxTokens) || maxTokens < MIN_MAX_TOKENS) {
    throw new Error(`max_tokens must be at least ${MIN_MAX_TOKENS}: a reasoning model spends its budget thinking and returns no tool call below that`);
  }
  return {
    baseUrl: overrides.baseUrl ?? process.env.RESEARCH_BASE_URL ?? process.env.OPENAI_BASE_URL ?? DEFAULT_BASE_URL,
    model: overrides.model ?? process.env.RESEARCH_MODEL ?? DEFAULT_MODEL,
    apiKey, maxTokens,
    timeoutMs: overrides.timeoutMs ?? Number(process.env.RESEARCH_TIMEOUT_MS ?? 180_000),
    maxAttempts: overrides.maxAttempts ?? Number(process.env.RESEARCH_MAX_ATTEMPTS ?? 3),
  };
}

export type Complete = (messages: Message[], tools: ToolSchema[], signal?: AbortSignal) => Promise<Completion>;

const retriable = (status: number) => status === 408 || status === 409 || status === 429 || status >= 500;

export function createModelClient(overrides: Partial<ModelConfig> = {}): Complete & { config: ModelConfig } {
  const config = resolveModelConfig(overrides);
  const complete: Complete = async (messages, tools, signal) => {
    let lastError = '';
    for (let attempt = 0; attempt < config.maxAttempts; attempt++) {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(config.timeoutMs);
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let response: Response;
      try {
        response = await fetch(`${config.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' },
          // tool_choice is deliberately 'auto': the gateway 500s on a forced tool.
          body: JSON.stringify({
            model: config.model, messages, max_tokens: config.maxTokens,
            ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
          }),
          signal: combined,
        });
      } catch (error) {
        lastError = error instanceof Error ? redact(error.message) : 'transport failure';
        if (signal?.aborted) throw new Error(`Model request aborted: ${lastError}`);
        if (attempt < config.maxAttempts - 1) { await pause(attempt); continue; }
        throw new Error(`Model request failed after ${config.maxAttempts} attempts: ${lastError}`);
      }
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        lastError = `HTTP ${response.status}: ${redact(body).slice(0, 300)}`;
        if (retriable(response.status) && attempt < config.maxAttempts - 1) { await pause(attempt); continue; }
        throw new Error(`Model gateway returned ${lastError}`);
      }
      const payload = await response.json() as {
        choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
      };
      const choice = payload.choices?.[0];
      if (!choice?.message) throw new Error('Model gateway returned no choices');
      return {
        content: choice.message.content ?? null,
        toolCalls: Array.isArray(choice.message.tool_calls) ? choice.message.tool_calls : [],
        finishReason: choice.finish_reason ?? 'unknown',
      };
    }
    throw new Error(`Model request exhausted its retries: ${lastError}`);
  };
  return Object.assign(complete, { config });
}

const pause = (attempt: number) => new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));

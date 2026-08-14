/**
 * The internal message shape every provider adapter translates to and from.
 *
 * It is Anthropic-shaped because that is what the agent loop in
 * `lib/agent/job-parser.ts` is built around: a `tool_use` block carries an id, and
 * the matching `tool_result` quotes that id back. Formats that pair tool calls
 * differently (Gemini pairs by name, Ollama by position) are reconciled inside
 * their adapter, never here and never in the loop.
 */

export type ToolSchema = {
  name: string;
  description: string;
  /** JSON Schema for the tool's arguments. */
  input_schema: Record<string, unknown>;
};

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean }
  | { type: "thinking"; thinking: string };

export type Message = { role: "user" | "assistant"; content: string | ContentBlock[] };

export type Usage = { input_tokens: number; output_tokens: number };

export type ModelResponse = {
  id: string;
  model: string;
  role: "assistant";
  content: ContentBlock[];
  /** Normalised: "tool_use" | "end_turn" | "max_tokens" | "content_filter" | null. */
  stop_reason: string | null;
  usage?: Usage;
};

export type ToolChoice = { type: "auto" } | { type: "tool"; name: string };

export type CallParams = {
  system: string;
  messages: Message[];
  tools?: ToolSchema[];
  /** Forcing a tool by name is how `submit_jobs` is guaranteed. */
  toolChoice?: ToolChoice;
  maxTokens?: number;
};

/** Everything an adapter needs to turn `CallParams` into one HTTP request. */
export type ProviderRequest = {
  url: string;
  /** Auth headers are added by the client; these are format headers only. */
  headers: Record<string, string>;
  body: Record<string, unknown>;
};

export class ModelError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** Set when the failure is worth another attempt with a changed request. */
    readonly retryHint?: "drop-forced-tool-choice" | "rename-max-tokens",
  ) {
    super(message);
    this.name = "ModelError";
  }
}

/**
 * Public surface of the AI Job Parser's model client.
 *
 * Everything above this file — the agent loop, the ingest source, the API route,
 * the page — imports only from here and knows nothing about which provider is
 * configured. The implementation lives in `lib/agent/model/`:
 *
 *   config.ts            env resolution, provider inference, per-provider defaults
 *   client.ts            auth, retries, deadline, secret redaction
 *   providers/*.ts       one file per wire format
 *   auth/sigv4.ts        AWS request signing (Bedrock)
 *   auth/google-oauth.ts service-account token minting (Vertex)
 *
 * Supported out of the box: Anthropic Messages (incl. Thinking Machines' Tinker,
 * the default), OpenAI Chat Completions (incl. Azure and every OpenAI-compatible
 * gateway and local server), AWS Bedrock Converse, Google Gemini / Vertex AI, and
 * Ollama's native API. See `.env.example` for the variables.
 *
 * The one thing no adapter can supply: the model must support tool use, because
 * structured output comes from forcing a `submit_jobs` call.
 */

export {
  callModel,
  configurationProblem,
  endpointUrl,
  isModelConfigured,
  modelName,
  providerName,
  redact,
  resolveConfig,
} from "@/lib/agent/model/client";

export { coerceJsonObject } from "@/lib/agent/model/coerce";

export { ModelError } from "@/lib/agent/model/types";

export type {
  CallParams,
  ContentBlock,
  Message,
  ModelResponse,
  ToolChoice,
  ToolSchema,
  Usage,
} from "@/lib/agent/model/types";

export type { AuthStyle, Config, Provider } from "@/lib/agent/model/config";

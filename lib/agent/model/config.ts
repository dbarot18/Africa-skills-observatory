/**
 * Configuration for the AI Job Parser's model client.
 *
 * Resolved fresh on every call rather than captured at module load, because a
 * long-lived server process must pick up a rotated key or a changed endpoint
 * without a restart — and because it makes the whole surface testable by setting
 * `process.env`.
 *
 * Four layers, in order of precedence:
 *   1. explicit `AI_*` variables
 *   2. the model API all three apps share, DeepSeek on ASU's gateway
 *      (`LP_ASSISTANT_*`, lib/asu-gateway.ts), taken as one group and only when no
 *      `AI_*` variable is set, so a half-configured AI_* can never mix one vendor's
 *      host with another's model
 *   3. `TINKER_*` aliases, kept because existing .env files and the deploy config
 *      set them; silently ignoring a configured key looks exactly like an outage
 *   4. inference from the base URL and model name, then per-provider defaults
 *
 * `AI_EXTRA_HEADERS` and `AI_EXTRA_BODY` are the escape hatches that make "any
 * vendor" true in practice: a gateway needing an attribution header, a Cloudflare
 * Access tunnel, an ngrok warning bypass, or a provider-specific body knob all
 * work without a code change.
 */

import { ModelError } from "@/lib/agent/model/types";
import { asuGateway, type AsuGateway } from "@/lib/asu-gateway";

export type Provider = "anthropic" | "openai" | "bedrock" | "google" | "ollama";

export type AuthStyle =
  | "bearer"
  | "x-api-key"
  | "api-key"
  | "x-goog-api-key"
  /** Key as a `?key=` query parameter. Last resort — it lands in access logs. */
  | "query"
  | "sigv4"
  | "google-oauth"
  | "none";

export type AwsConfig = {
  region: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
};

export type GoogleConfig = {
  /** A ready-made OAuth token, e.g. from `gcloud auth print-access-token`. */
  accessToken?: string;
  /** Service-account JSON, inline or as a file path. Exchanged for a token. */
  serviceAccount?: string;
  project?: string;
  location: string;
};

export type Config = {
  provider: Provider;
  model: string;
  baseUrl: string;
  authStyle: AuthStyle;
  apiKey?: string;
  extraHeaders: Record<string, string>;
  extraBody: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
  maxAttempts: number;
  /** Ceiling across all attempts, so retries cannot outlive the caller. */
  deadlineMs: number;
  azureApiVersion?: string;
  aws: AwsConfig;
  google: GoogleConfig;
  debug: boolean;
};

const DEFAULT_TINKER_BASE_URL =
  "https://tinker.thinkingmachines.dev/services/tinker-prod/anthropic/api";
const DEFAULT_MODEL = "thinkingmachines/Inkling-Small";

export function env(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value && value.trim()) return value.trim();
  }
  return undefined;
}

function num(name: string, fallback: number, min: number, max: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

function json(name: string): Record<string, unknown> {
  const raw = env(name);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    throw new Error("not a JSON object");
  } catch (error) {
    throw new ModelError(
      `${name} must be a JSON object: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function stringMap(name: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(json(name))) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

/**
 * The shared ASU gateway, when it is configured and nothing explicit overrides it.
 * Any one `AI_*` connection variable means the operator chose a model for this app
 * alone, so the whole group steps aside rather than lending a host or a key to it.
 */
export function sharedGateway(): AsuGateway | null {
  if (env("AI_PROVIDER", "AI_BASE_URL", "AI_MODEL", "AI_API_KEY")) return null;
  return asuGateway();
}

export function modelName(): string {
  return env("AI_MODEL") ?? sharedGateway()?.model ?? env("TINKER_MODEL") ?? DEFAULT_MODEL;
}

function configuredBaseUrl(): string | undefined {
  const raw = env("AI_BASE_URL") ?? sharedGateway()?.baseUrl ?? env("TINKER_BASE_URL");
  return raw ? raw.replace(/\/+$/, "") : undefined;
}

/**
 * Which wire format the endpoint speaks.
 *
 * The order matters. Host-based checks come first because they are unambiguous;
 * the model-name check is next; an unrecognised but explicitly configured
 * endpoint falls to `openai`, since that is the format every local server and
 * aggregator implements. Only a completely unconfigured install reaches the
 * built-in Tinker default, so adding providers never changes that behaviour.
 */
export function providerName(): Provider {
  const explicit = env("AI_PROVIDER")?.toLowerCase();
  if (explicit) {
    if (
      explicit === "anthropic" ||
      explicit === "openai" ||
      explicit === "bedrock" ||
      explicit === "google" ||
      explicit === "ollama"
    ) {
      return explicit;
    }
    const aliases: Record<string, Provider> = {
      claude: "anthropic",
      tinker: "anthropic",
      azure: "openai",
      "azure-openai": "openai",
      openrouter: "openai",
      groq: "openai",
      together: "openai",
      fireworks: "openai",
      deepseek: "openai",
      mistral: "openai",
      xai: "openai",
      vllm: "openai",
      lmstudio: "openai",
      "llama-cpp": "openai",
      aws: "bedrock",
      "aws-bedrock": "bedrock",
      gemini: "google",
      vertex: "google",
      "vertex-ai": "google",
      "google-vertex": "google",
    };
    const mapped = aliases[explicit];
    if (mapped) return mapped;
    throw new ModelError(
      `AI_PROVIDER="${explicit}" is not recognised. Use one of: anthropic, openai, ` +
        `bedrock, google, ollama (or an alias such as azure, openrouter, gemini, vertex).`,
    );
  }

  const url = (configuredBaseUrl() ?? DEFAULT_TINKER_BASE_URL).toLowerCase();
  const model = modelName().toLowerCase();

  if (url.includes("bedrock")) return "bedrock";
  // Vertex, and Gemini's own API — but NOT its OpenAI-compatibility shim, which
  // lives under /openai on the same host and must stay on the openai adapter.
  if (
    (url.includes("generativelanguage.googleapis.com") || url.includes("aiplatform.googleapis.com")) &&
    !url.includes("/openai")
  ) {
    return "google";
  }
  if (/\/anthropic(\/|$)/.test(url) || url.includes("api.anthropic.com")) return "anthropic";
  // Ollama's OpenAI shim is at /v1; anything else on its port is the native API.
  if ((url.includes("11434") || url.includes("ollama")) && !/\/v\d+$/.test(url)) return "ollama";
  if (/^(anthropic\/)?claude[-.\/]/.test(model)) return "anthropic";
  if (configuredBaseUrl()) return "openai";
  return "anthropic";
}

function defaultBaseUrl(provider: Provider, region: string): string {
  switch (provider) {
    case "bedrock":
      return `https://bedrock-runtime.${region}.amazonaws.com`;
    case "google":
      return "https://generativelanguage.googleapis.com";
    case "ollama":
      return "http://127.0.0.1:11434";
    case "openai":
      return "https://api.openai.com/v1";
    case "anthropic":
      // A claude-* model with no endpoint set means Anthropic proper; with no
      // model set either, it is the built-in Tinker default.
      return /^(anthropic\/)?claude[-.\/]/.test(modelName().toLowerCase())
        ? "https://api.anthropic.com"
        : DEFAULT_TINKER_BASE_URL;
  }
}

function defaultAuthStyle(provider: Provider, baseUrl: string): AuthStyle {
  switch (provider) {
    case "bedrock":
      return "sigv4";
    case "google":
      // Vertex is OAuth-only; the Gemini API takes a key, and accepts it as a
      // header, which keeps it out of the URL and therefore out of logs.
      return baseUrl.includes("aiplatform.googleapis.com") ||
        env("AI_GOOGLE_ACCESS_TOKEN", "GOOGLE_ACCESS_TOKEN", "AI_GOOGLE_SERVICE_ACCOUNT")
        ? "google-oauth"
        : "x-goog-api-key";
    case "anthropic":
      return "x-api-key";
    case "ollama":
      return "none";
    case "openai":
      return baseUrl.includes(".openai.azure.com") ? "api-key" : "bearer";
  }
}

export function resolveConfig(): Config {
  const provider = providerName();
  const region = env("AI_AWS_REGION", "AWS_REGION", "AWS_DEFAULT_REGION") ?? "us-east-1";
  const baseUrl = configuredBaseUrl() ?? defaultBaseUrl(provider, region);

  const explicitAuth = env("AI_AUTH_STYLE")?.toLowerCase() as AuthStyle | undefined;
  const authStyle = explicitAuth ?? defaultAuthStyle(provider, baseUrl.toLowerCase());

  const shared = sharedGateway();
  // One DeepSeek call on ASU's gateway took 8-63 s on 2026-12-14 for a tiny prompt,
  // and a page-sized one takes longer. 90 s would abandon slow answers mid-flight and
  // pay for them again on retry; 180 s is what Employer Verification uses per call
  // on the same gateway.
  const timeoutMs = num("AI_TIMEOUT_MS", shared ? 180_000 : 90_000, 5_000, 600_000);
  const maxAttempts = num("AI_MAX_ATTEMPTS", 3, 1, 10);

  return {
    provider,
    model: modelName(),
    baseUrl,
    authStyle,
    apiKey: env("AI_API_KEY") ?? shared?.apiKey ?? env("TINKER_API_KEY"),
    extraHeaders: stringMap("AI_EXTRA_HEADERS"),
    extraBody: json("AI_EXTRA_BODY"),
    maxTokens: num("AI_MAX_TOKENS", 8192, 256, 200_000),
    timeoutMs,
    maxAttempts,
    // Default gives every attempt its full timeout plus backoff, so the deadline
    // only bites when a provider is pathologically slow rather than merely slow.
    deadlineMs: num("AI_DEADLINE_MS", timeoutMs * maxAttempts + 15_000, 5_000, 1_800_000),
    azureApiVersion: env("AI_AZURE_API_VERSION", "AZURE_OPENAI_API_VERSION"),
    aws: {
      region,
      accessKeyId: env("AI_AWS_ACCESS_KEY_ID", "AWS_ACCESS_KEY_ID"),
      secretAccessKey: env("AI_AWS_SECRET_ACCESS_KEY", "AWS_SECRET_ACCESS_KEY"),
      sessionToken: env("AI_AWS_SESSION_TOKEN", "AWS_SESSION_TOKEN"),
    },
    google: {
      accessToken: env("AI_GOOGLE_ACCESS_TOKEN", "GOOGLE_ACCESS_TOKEN"),
      serviceAccount: env("AI_GOOGLE_SERVICE_ACCOUNT", "GOOGLE_APPLICATION_CREDENTIALS"),
      project: env("AI_GOOGLE_PROJECT", "GOOGLE_CLOUD_PROJECT"),
      location: env("AI_GOOGLE_LOCATION", "GOOGLE_CLOUD_LOCATION") ?? "us-central1",
    },
    debug: env("AI_DEBUG") === "1",
  };
}

/**
 * Whether the install has enough configuration to make a call. Per-provider,
 * because "has an API key" is the wrong question for three of the five: Bedrock
 * needs AWS credentials, Vertex needs OAuth, and a local Ollama needs nothing.
 *
 * The UI calls this so an unconfigured install renders an explicit "not
 * configured" state instead of failing mid-request — the same distinction the
 * job sources draw between "not configured" and "broke".
 */
export function isModelConfigured(): boolean {
  return configurationProblem() === null;
}

/** The specific reason `isModelConfigured()` is false, for an actionable message. */
export function configurationProblem(): string | null {
  let config: Config;
  try {
    config = resolveConfig();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }

  switch (config.authStyle) {
    case "none":
      return null;
    case "sigv4":
      if (!config.aws.accessKeyId || !config.aws.secretAccessKey) {
        return (
          "AWS credentials are not set. Bedrock needs AWS_ACCESS_KEY_ID and " +
          "AWS_SECRET_ACCESS_KEY (plus AWS_SESSION_TOKEN for temporary credentials) " +
          "and a region in AWS_REGION."
        );
      }
      return null;
    case "google-oauth":
      if (!config.google.accessToken && !config.google.serviceAccount) {
        return (
          "Google OAuth is not configured. Set AI_GOOGLE_ACCESS_TOKEN (from " +
          "`gcloud auth print-access-token`) or AI_GOOGLE_SERVICE_ACCOUNT (service-account " +
          "JSON, inline or a file path)."
        );
      }
      if (config.baseUrl.includes("aiplatform.googleapis.com") && !config.google.project) {
        return "Vertex AI needs AI_GOOGLE_PROJECT (the GCP project id).";
      }
      return null;
    default:
      if (!config.apiKey) {
        return (
          `No API key. Set LP_ASSISTANT_BASE_URL and LP_ASSISTANT_API_KEY (the model API all three apps ` +
          `share), or AI_API_KEY (or TINKER_API_KEY), to reach ${config.model}.`
        );
      }
      return null;
  }
}

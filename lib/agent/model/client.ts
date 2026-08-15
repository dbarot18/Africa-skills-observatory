/**
 * The one request path. Picks an adapter, applies auth, and handles everything
 * that goes wrong.
 *
 * Hardening here rather than in the adapters, so every provider gets it:
 *
 *   - Secrets are redacted from every error string. Errors reach the browser via
 *     /api/parser and the sync log, and a provider that echoes the request back in
 *     its error body would otherwise leak a key into both.
 *   - Retries use exponential backoff with jitter and honour `Retry-After`.
 *     Jitter matters because a sync runs several endpoints in sequence and
 *     synchronised retries against one rate-limited provider just re-collide.
 *   - A wall-clock deadline caps all attempts together, so a slow provider cannot
 *     outlive the caller's own timeout (the parser route allows 120s).
 *   - Two 4xx failures are self-healing rather than fatal: a rejected forced
 *     tool_choice retries with "auto", and a rejected `max_tokens` retries as
 *     `max_completion_tokens`. Both are real differences between servers that
 *     claim the same wire format, and neither is worth failing a run over.
 */

import {
  configurationProblem,
  isModelConfigured,
  modelName,
  providerName,
  resolveConfig,
  type Config,
} from "@/lib/agent/model/config";
import { normalizeConversation } from "@/lib/agent/model/conversation";
import { googleAccessToken } from "@/lib/agent/model/auth/google-oauth";
import { signRequest } from "@/lib/agent/model/auth/sigv4";
import * as anthropic from "@/lib/agent/model/providers/anthropic";
import * as bedrock from "@/lib/agent/model/providers/bedrock";
import * as google from "@/lib/agent/model/providers/google";
import * as ollama from "@/lib/agent/model/providers/ollama";
import * as openai from "@/lib/agent/model/providers/openai";
import {
  ModelError,
  type CallParams,
  type ModelResponse,
  type ProviderRequest,
} from "@/lib/agent/model/types";

const ADAPTERS = {
  anthropic,
  openai,
  bedrock,
  google,
  ollama,
} satisfies Record<
  Config["provider"],
  {
    buildRequest: (params: CallParams, config: Config) => ProviderRequest;
    parseResponse: (payload: Record<string, unknown>, config: Config) => ModelResponse;
  }
>;

export function endpointUrl(): string {
  const config = resolveConfig();
  return ADAPTERS[config.provider].buildRequest(
    { system: "", messages: [] },
    config,
  ).url;
}

/**
 * Strip anything secret from a string bound for a log or an HTTP response.
 *
 * Order matters: the longest, most specific patterns first, so a key that also
 * appears inside a bearer header is not half-redacted.
 */
export function redact(text: string, config: Config): string {
  let out = text;

  const secrets = [
    config.apiKey,
    config.aws.secretAccessKey,
    config.aws.accessKeyId,
    config.aws.sessionToken,
    config.google.accessToken,
    ...Object.values(config.extraHeaders),
  ].filter((value): value is string => Boolean(value) && String(value).length >= 8);

  // Longest first, so a prefix of another secret cannot mask it.
  for (const secret of secrets.sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join("[redacted]");
  }

  return out
    .replace(/([?&](?:key|api_?key|access_token)=)[^&\s"']+/gi, "$1[redacted]")
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[redacted]")
    .replace(/(Credential=)[^,\s]+/g, "$1[redacted]")
    .replace(/(Signature=)[0-9a-f]{16,}/gi, "$1[redacted]");
}

async function authenticate(
  request: ProviderRequest,
  config: Config,
): Promise<{ url: string; headers: Record<string, string> }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...request.headers,
  };
  let url = request.url;
  const body = JSON.stringify(request.body);

  switch (config.authStyle) {
    case "none":
      break;
    case "bearer":
      if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;
      break;
    case "x-api-key":
      if (config.apiKey) headers["x-api-key"] = config.apiKey;
      break;
    case "api-key":
      if (config.apiKey) headers["api-key"] = config.apiKey;
      break;
    case "x-goog-api-key":
      if (config.apiKey) headers["x-goog-api-key"] = config.apiKey;
      break;
    case "query": {
      if (config.apiKey) {
        const parsed = new URL(url);
        parsed.searchParams.set("key", config.apiKey);
        url = parsed.toString();
      }
      break;
    }
    case "google-oauth": {
      const token = await googleAccessToken(config.google);
      headers.authorization = `Bearer ${token}`;
      break;
    }
    case "sigv4": {
      if (!config.aws.accessKeyId || !config.aws.secretAccessKey) {
        throw new ModelError(
          "Bedrock needs AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY to sign the request.",
        );
      }
      const signed = signRequest({
        method: "POST",
        url,
        // Only content-type is signed alongside the mandatory headers; extras are
        // added after signing so a gateway header cannot invalidate the signature.
        headers: { "content-type": "application/json" },
        body,
        region: config.aws.region,
        service: "bedrock",
        accessKeyId: config.aws.accessKeyId,
        secretAccessKey: config.aws.secretAccessKey,
        sessionToken: config.aws.sessionToken,
      });
      Object.assign(headers, signed.headers);
      break;
    }
  }

  // Last, so an explicitly configured header always wins — that is the point of
  // the escape hatch.
  Object.assign(headers, config.extraHeaders);
  return { url, headers };
}

/** Network-level failures worth another attempt. */
function isTransientNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "AbortError" || error.name === "TimeoutError") return true;
  const code = (error as { code?: string; cause?: { code?: string } }).code ??
    (error as { cause?: { code?: string } }).cause?.code;
  return (
    typeof code === "string" &&
    ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "EAI_AGAIN", "ENOTFOUND", "UND_ERR_SOCKET"].includes(
      code,
    )
  );
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * A 4xx that is about `tool_choice` or the token-limit field name rather than
 * about the request being genuinely wrong. Matched on the message because the
 * status cannot say — every server returns 400 for all of them.
 */
function retryHintFor(status: number, detail: string): ModelError["retryHint"] | undefined {
  if (status !== 400 && status !== 404 && status !== 422 && status !== 501) return undefined;
  // Narrow on purpose. `invalid` alone also matched "max_tokens must be >= 1",
  // which is a genuinely bad request, and retrying it just burned an attempt.
  if (
    /max_tokens|max_completion_tokens/i.test(detail) &&
    /unsupported|not supported|unrecognized|unknown|not permitted|use ['"`]?max_completion_tokens/i.test(detail)
  ) {
    return "rename-max-tokens";
  }
  if (/tool[_ ]?choice|function_call|required.*tool|tool.*not supported/i.test(detail)) {
    return "drop-forced-tool-choice";
  }
  return undefined;
}

function backoffMs(attempt: number, retryAfter: string | null): number {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000);
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.min(Math.max(date - Date.now(), 0), 60_000);
  }
  const base = Math.min(1500 * 2 ** (attempt - 1), 20_000);
  // Full jitter: concurrent callers hitting one rate-limited provider must not
  // retry in lockstep.
  return Math.round(base * (0.5 + Math.random() / 2));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callModel(params: CallParams): Promise<ModelResponse> {
  const config = resolveConfig();

  const problem = configurationProblem();
  if (problem) throw new ModelError(problem);

  const adapter = ADAPTERS[config.provider];
  const startedAt = Date.now();
  const deadline = startedAt + config.deadlineMs;

  // Drop empty turns and merge consecutive same-role turns before any adapter
  // sees them — otherwise all five wire formats emit a request the provider 400s.
  let effective: CallParams = {
    ...params,
    messages: normalizeConversation(params.messages),
  };
  const base = effective;
  let dropForcedToolChoice = false;
  let renameMaxTokens = false;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= config.maxAttempts; attempt += 1) {
    if (Date.now() >= deadline) break;

    const request = adapter.buildRequest(effective, config);
    if (renameMaxTokens && config.provider === "openai") {
      const limit = request.body.max_tokens;
      delete request.body.max_tokens;
      request.body.max_completion_tokens = limit;
    }
    Object.assign(request.body, config.extraBody);

    const abort = new AbortController();
    // Never let one attempt run past the overall deadline.
    const budget = Math.max(1_000, Math.min(config.timeoutMs, deadline - Date.now()));
    const timer = setTimeout(() => abort.abort(), budget);

    try {
      const { url, headers } = await authenticate(request, config);

      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(request.body),
        signal: abort.signal,
      });

      if (!response.ok) {
        const detail = redact((await response.text()).slice(0, 600), config);
        const message = `${config.provider} ${response.status} at ${redact(url, config)}: ${detail}`;

        const hint = retryHintFor(response.status, detail);
        if (hint === "drop-forced-tool-choice" && !dropForcedToolChoice && params.toolChoice?.type === "tool") {
          dropForcedToolChoice = true;
          effective = { ...base, toolChoice: { type: "auto" } };
          lastError = new ModelError(message, response.status, hint);
          if (config.debug) console.warn(`[ai] forced tool_choice rejected, retrying with auto`);
          continue;
        }
        if (hint === "rename-max-tokens" && !renameMaxTokens) {
          renameMaxTokens = true;
          lastError = new ModelError(message, response.status, hint);
          if (config.debug) console.warn(`[ai] max_tokens rejected, retrying as max_completion_tokens`);
          continue;
        }

        if (isRetryableStatus(response.status) && attempt < config.maxAttempts) {
          lastError = new ModelError(message, response.status);
          const wait = backoffMs(attempt, response.headers.get("retry-after"));
          if (Date.now() + wait >= deadline) break;
          await sleep(wait);
          continue;
        }

        throw new ModelError(message, response.status);
      }

      const text = await response.text();
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // A proxy or tunnel returning an HTML error page with status 200 is the
        // usual cause, and "Unexpected token <" would not say so.
        throw new ModelError(
          `${config.provider} returned a non-JSON body (${text.length} bytes): ` +
            `${redact(text.slice(0, 200), config)}`,
        );
      }

      const parsed = adapter.parseResponse(payload, config);

      if (config.debug) {
        console.log(
          `[ai] ${config.provider}/${parsed.model} ${Date.now() - startedAt}ms ` +
            `stop=${parsed.stop_reason} blocks=${parsed.content.length} ` +
            `tokens=${parsed.usage?.input_tokens ?? "?"}/${parsed.usage?.output_tokens ?? "?"} ` +
            `attempt=${attempt}`,
        );
      }

      return parsed;
    } catch (error) {
      // A non-retryable status must propagate rather than burn the budget.
      if (error instanceof ModelError && error.status && !isRetryableStatus(error.status)) {
        throw new ModelError(redact(error.message, config), error.status);
      }
      if (error instanceof ModelError && !error.status && !isTransientNetworkError(error)) {
        // Config or auth failure — retrying cannot fix it.
        throw new ModelError(redact(error.message, config));
      }

      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt >= config.maxAttempts) break;
      const wait = backoffMs(attempt, null);
      if (Date.now() + wait >= deadline) break;
      await sleep(wait);
    } finally {
      clearTimeout(timer);
    }
  }

  const elapsed = Date.now() - startedAt;
  throw new ModelError(
    redact(
      `${config.model} on ${config.provider} did not respond after ${config.maxAttempts} ` +
        `attempt(s) in ${elapsed}ms: ${lastError?.message ?? "unknown error"}`,
      config,
    ),
  );
}

export { isModelConfigured, modelName, providerName, configurationProblem, resolveConfig };

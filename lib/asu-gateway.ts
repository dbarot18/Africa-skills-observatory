/**
 * The one model API the three apps share: DeepSeek on ASU's OpenAI-compatible gateway.
 *
 *   LP_ASSISTANT_BASE_URL  https://openai.rc.asu.edu/v1
 *   LP_ASSISTANT_API_KEY
 *   LP_ASSISTANT_MODEL     deepseek-v4-1-flash when unset
 *
 * The names are the learning-paths assistant's, which used this API first. The dashboard's AI
 * parser and copilot (lib/agent/model/config.ts) fall back to them when no AI_* variable is set,
 * and Employer Verification (computer use/src/model/client.ts) falls back to them when no
 * RESEARCH_* variable is set. That package is built on its own and cannot import this file, so
 * it repeats the same three names; keep the two in step. One key and one model serve all three.
 *
 * Measured on the live gateway with deepseek-v4-1-flash, 2026-12-14: plain text, tool calls
 * (tool_choice "auto", "required" and a forced function each answered 200, the forced one with
 * finish_reason "stop"), and images: it named both halves of a two-colour test image and read
 * two screenshots sent in different turns. One call took 8-63 s.
 */

export const ASU_GATEWAY_DEFAULT_MODEL = "deepseek-v4-1-flash";

export type AsuGateway = { baseUrl: string; apiKey: string; model: string };

function read(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

/** The shared gateway, or null when its base URL or key is not set. */
export function asuGateway(): AsuGateway | null {
  const baseUrl = read("LP_ASSISTANT_BASE_URL");
  const apiKey = read("LP_ASSISTANT_API_KEY");
  if (!baseUrl || !apiKey) return null;
  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    apiKey,
    model: read("LP_ASSISTANT_MODEL") ?? ASU_GATEWAY_DEFAULT_MODEL,
  };
}

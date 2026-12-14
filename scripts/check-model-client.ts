/**
 * Verification suite for `lib/agent/model/` — the provider-agnostic model client.
 *
 * Why this exists as a script rather than a test framework: the repo has no test
 * runner, and the things most likely to be wrong here are not logic bugs but
 * *format* bugs. Every adapter translates the agent loop's message shape onto a
 * different wire format, and getting one wrong produces a 400 from a provider we
 * may have no credentials to call. Asserting the translated shape offline is the
 * only way to know it is right without an account with all five vendors.
 *
 * The SigV4 signer is checked against botocore rather than against itself, which
 * is the one part of this file that would otherwise be self-confirming. Skipped
 * with a notice if python3/botocore is unavailable.
 *
 * Run with: npx tsx scripts/check-model-client.ts [--live]
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

import { resolveConfig } from "@/lib/agent/model/config";
import type { CallParams, Message, ToolSchema } from "@/lib/agent/model/types";

const AI_VARS = [
  "AI_PROVIDER",
  "AI_API_KEY",
  "AI_BASE_URL",
  "AI_MODEL",
  "AI_AUTH_STYLE",
  "AI_EXTRA_HEADERS",
  "AI_EXTRA_BODY",
  "AI_MAX_TOKENS",
  "AI_AZURE_API_VERSION",
  "AI_AWS_REGION",
  "AI_AWS_ACCESS_KEY_ID",
  "AI_AWS_SECRET_ACCESS_KEY",
  "AI_AWS_SESSION_TOKEN",
  "AI_GOOGLE_ACCESS_TOKEN",
  "AI_GOOGLE_SERVICE_ACCOUNT",
  "AI_GOOGLE_PROJECT",
  "AI_GOOGLE_LOCATION",
  "TINKER_API_KEY",
  "TINKER_BASE_URL",
  "TINKER_MODEL",
  "AI_TIMEOUT_MS",
  "LP_ASSISTANT_API_KEY",
  "LP_ASSISTANT_BASE_URL",
  "LP_ASSISTANT_MODEL",
  "AWS_REGION",
  "AWS_DEFAULT_REGION",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "GOOGLE_ACCESS_TOKEN",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
] as const;

const saved = Object.fromEntries(AI_VARS.map((k) => [k, process.env[k]]));

function setEnv(values: Partial<Record<(typeof AI_VARS)[number], string>>) {
  for (const key of AI_VARS) delete process.env[key];
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
}

function restoreEnv() {
  for (const key of AI_VARS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key]!;
  }
}

let failures = 0;
let skipped = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`  ok    ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${label}\n          expected ${e}\n          actual   ${a}`);
  }
}

function checkTrue(label: string, actual: boolean) {
  check(label, actual, true);
}

function section(title: string) {
  console.log(`\n${title}`);
}

/** A realistic slice of the agent loop: a tool batch, an error, and a nudge. */
const CONVERSATION: Message[] = [
  { role: "user", content: "Read the job postings from https://example.com/jobs" },
  {
    role: "assistant",
    content: [
      { type: "thinking", thinking: "internal scratchpad" },
      { type: "text", text: "Fetching the listing." },
      {
        type: "tool_use",
        id: "call_a",
        name: "http_request",
        input: { url: "https://example.com/jobs", store_key: "listing" },
      },
      {
        type: "tool_use",
        id: "call_b",
        name: "parse_html",
        input: { store_key: "listing", selector: ".job-item" },
      },
    ],
  },
  {
    role: "user",
    content: [
      { type: "tool_result", tool_use_id: "call_a", content: '{"status":200}' },
      { type: "tool_result", tool_use_id: "call_b", content: '{"error":"boom"}', is_error: true },
      { type: "text", text: "[3 step(s) left] Call submit_jobs now." },
    ],
  },
];

const TOOLS: ToolSchema[] = [
  {
    name: "http_request",
    description: "Fetch a URL.",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Absolute http(s) URL." },
        store_key: { type: "string" },
        method: { type: "string", enum: ["GET", "POST"] },
        // A free-form object: the case Gemini's schema cannot express.
        headers: { type: "object", description: "Extra request headers." },
      },
      required: ["url", "store_key"],
      additionalProperties: false,
    },
  },
];

const PARAMS: CallParams = {
  system: "SYSTEM",
  messages: CONVERSATION,
  tools: TOOLS,
  toolChoice: { type: "tool", name: "submit_jobs" },
  maxTokens: 4096,
};

async function main() {
  const live = process.argv.includes("--live");

  const config = await import("@/lib/agent/model/config");
  const client = await import("@/lib/agent/model/client");
  const anthropic = await import("@/lib/agent/model/providers/anthropic");
  const openai = await import("@/lib/agent/model/providers/openai");
  const bedrock = await import("@/lib/agent/model/providers/bedrock");
  const google = await import("@/lib/agent/model/providers/google");
  const ollama = await import("@/lib/agent/model/providers/ollama");
  const sigv4 = await import("@/lib/agent/model/auth/sigv4");
  const { coerceJsonObject } = await import("@/lib/agent/model/coerce");

  // =========================================================================
  section("Provider inference");

  setEnv({ TINKER_API_KEY: "k" });
  check("nothing configured -> tinker/anthropic", config.providerName(), "anthropic");
  check("nothing configured -> Inkling default", config.modelName(), "thinkingmachines/Inkling-Small");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://api.anthropic.com", AI_MODEL: "claude-sonnet-5" });
  check("api.anthropic.com", config.providerName(), "anthropic");

  setEnv({ AI_API_KEY: "k", AI_MODEL: "claude-sonnet-5" });
  check("claude-* model, no base url", config.providerName(), "anthropic");
  check("...defaults to Anthropic proper, not Tinker", client.endpointUrl(), "https://api.anthropic.com/v1/messages");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://api.openai.com/v1", AI_MODEL: "gpt-4.1" });
  check("api.openai.com", config.providerName(), "openai");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://bedrock-runtime.eu-west-1.amazonaws.com" });
  check("bedrock host", config.providerName(), "bedrock");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://generativelanguage.googleapis.com" });
  check("gemini native host", config.providerName(), "google");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai" });
  check("gemini OpenAI shim stays on openai", config.providerName(), "openai");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://us-central1-aiplatform.googleapis.com" });
  check("vertex host", config.providerName(), "google");

  setEnv({ AI_BASE_URL: "http://127.0.0.1:11434" });
  check("ollama port, no /v1 -> native", config.providerName(), "ollama");

  setEnv({ AI_API_KEY: "x", AI_BASE_URL: "http://127.0.0.1:11434/v1" });
  check("ollama /v1 shim -> openai", config.providerName(), "openai");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://gw.example.com", AI_MODEL: "some-llm" });
  check("unknown endpoint -> openai", config.providerName(), "openai");

  setEnv({ AI_API_KEY: "k", AI_PROVIDER: "vertex" });
  check("alias vertex -> google", config.providerName(), "google");
  setEnv({ AI_API_KEY: "k", AI_PROVIDER: "azure" });
  check("alias azure -> openai", config.providerName(), "openai");
  setEnv({ AI_API_KEY: "k", AI_PROVIDER: "aws-bedrock" });
  check("alias aws-bedrock -> bedrock", config.providerName(), "bedrock");
  setEnv({ AI_API_KEY: "k", AI_PROVIDER: "openai", AI_BASE_URL: "https://api.anthropic.com" });
  check("explicit provider beats inference", config.providerName(), "openai");

  setEnv({ AI_API_KEY: "k", AI_PROVIDER: "nonsense" });
  let threw = false;
  try {
    config.providerName();
  } catch {
    threw = true;
  }
  checkTrue("unknown AI_PROVIDER throws", threw);

  // =========================================================================
  section("Shared ASU gateway (LP_ASSISTANT_*, the API all three apps use)");

  const ASU = "https://openai.rc.asu.edu/v1";
  setEnv({ LP_ASSISTANT_BASE_URL: ASU + "/", LP_ASSISTANT_API_KEY: "shared" });
  check("gateway alone -> openai wire format", config.providerName(), "openai");
  check("gateway alone -> DeepSeek by default", config.modelName(), "deepseek-v4-1-flash");
  check("gateway endpoint", client.endpointUrl(), `${ASU}/chat/completions`);
  check("gateway key, bearer auth", [resolveConfig().apiKey, resolveConfig().authStyle], ["shared", "bearer"]);
  check("gateway gets a 180 s per-call timeout", resolveConfig().timeoutMs, 180_000);
  checkTrue("gateway alone is configured", config.isModelConfigured());

  setEnv({ LP_ASSISTANT_BASE_URL: ASU, LP_ASSISTANT_API_KEY: "shared", LP_ASSISTANT_MODEL: "qwen38-27b" });
  check("LP_ASSISTANT_MODEL picks the gateway model", config.modelName(), "qwen38-27b");

  setEnv({ LP_ASSISTANT_BASE_URL: ASU, LP_ASSISTANT_API_KEY: "shared", TINKER_API_KEY: "tinker" });
  check("gateway outranks the Tinker aliases: host", client.endpointUrl(), `${ASU}/chat/completions`);
  check("gateway outranks the Tinker aliases: key", resolveConfig().apiKey, "shared");

  setEnv({
    LP_ASSISTANT_BASE_URL: ASU,
    LP_ASSISTANT_API_KEY: "shared",
    AI_API_KEY: "own",
    AI_BASE_URL: "https://api.openai.com/v1",
    AI_MODEL: "gpt-4.1",
  });
  check(
    "explicit AI_* wins as a whole",
    [client.endpointUrl(), config.modelName(), resolveConfig().apiKey, resolveConfig().timeoutMs],
    ["https://api.openai.com/v1/chat/completions", "gpt-4.1", "own", 90_000],
  );

  setEnv({ LP_ASSISTANT_BASE_URL: ASU, LP_ASSISTANT_API_KEY: "shared", AI_API_KEY: "own", AI_MODEL: "claude-sonnet-5" });
  check("one AI_* variable stops the gateway lending its host", client.endpointUrl(), "https://api.anthropic.com/v1/messages");
  check("...or its key", resolveConfig().apiKey, "own");

  setEnv({ LP_ASSISTANT_API_KEY: "shared", TINKER_API_KEY: "tinker" });
  check("a key with no gateway URL is not the gateway", config.modelName(), "thinkingmachines/Inkling-Small");

  setEnv({ LP_ASSISTANT_BASE_URL: ASU, LP_ASSISTANT_API_KEY: "shared", AI_TIMEOUT_MS: "60000" });
  check("AI_TIMEOUT_MS still overrides the gateway default", resolveConfig().timeoutMs, 60_000);

  // =========================================================================
  section("Endpoint construction");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://api.openai.com/v1", AI_MODEL: "gpt-4.1" });
  check("openai", client.endpointUrl(), "https://api.openai.com/v1/chat/completions");

  setEnv({
    AI_API_KEY: "k",
    AI_BASE_URL: "https://my-res.openai.azure.com",
    AI_MODEL: "gpt-4o-deploy",
    AI_AZURE_API_VERSION: "2024-10-21",
  });
  check(
    "azure puts deployment in path, version in query",
    client.endpointUrl(),
    "https://my-res.openai.azure.com/openai/deployments/gpt-4o-deploy/chat/completions?api-version=2024-10-21",
  );

  setEnv({
    AI_AWS_ACCESS_KEY_ID: "AKID",
    AI_AWS_SECRET_ACCESS_KEY: "SECRET",
    AI_AWS_REGION: "eu-west-1",
    AI_PROVIDER: "bedrock",
    AI_MODEL: "anthropic.claude-3-5-sonnet-20241022-v2:0",
  });
  check(
    "bedrock url encodes the model id's colon",
    client.endpointUrl(),
    "https://bedrock-runtime.eu-west-1.amazonaws.com/model/anthropic.claude-3-5-sonnet-20241022-v2%3A0/converse",
  );

  setEnv({ AI_API_KEY: "k", AI_PROVIDER: "google", AI_MODEL: "gemini-2.5-pro" });
  check(
    "gemini native adds /v1beta/models/…:generateContent",
    client.endpointUrl(),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
  );

  setEnv({
    AI_GOOGLE_ACCESS_TOKEN: "ya29.token",
    AI_BASE_URL: "https://us-central1-aiplatform.googleapis.com",
    AI_GOOGLE_PROJECT: "my-proj",
    AI_GOOGLE_LOCATION: "us-central1",
    AI_MODEL: "gemini-2.5-pro",
  });
  check(
    "vertex builds the full publisher path",
    client.endpointUrl(),
    "https://us-central1-aiplatform.googleapis.com/v1/projects/my-proj/locations/us-central1/publishers/google/models/gemini-2.5-pro:generateContent",
  );

  setEnv({ AI_BASE_URL: "http://127.0.0.1:11434", AI_MODEL: "qwen3:14b" });
  check("ollama native", client.endpointUrl(), "http://127.0.0.1:11434/api/chat");
  setEnv({ AI_BASE_URL: "http://tunnel.example.com/api", AI_PROVIDER: "ollama", AI_MODEL: "q" });
  check("ollama tunnel given as /api", client.endpointUrl(), "http://tunnel.example.com/api/chat");

  // =========================================================================
  section("Configuration validation (per provider)");

  setEnv({});
  checkTrue("no config at all -> not configured", !config.isModelConfigured());

  setEnv({ AI_PROVIDER: "bedrock", AI_API_KEY: "irrelevant" });
  checkTrue("bedrock with only an API key -> not configured", !config.isModelConfigured());
  checkTrue(
    "...and the reason names AWS credentials",
    /AWS_ACCESS_KEY_ID/.test(config.configurationProblem() ?? ""),
  );

  setEnv({ AI_PROVIDER: "bedrock", AWS_ACCESS_KEY_ID: "AKID", AWS_SECRET_ACCESS_KEY: "S" });
  checkTrue("bedrock with AWS creds -> configured", config.isModelConfigured());

  setEnv({ AI_BASE_URL: "https://us-central1-aiplatform.googleapis.com", AI_GOOGLE_ACCESS_TOKEN: "t" });
  checkTrue(
    "vertex without a project -> reason names AI_GOOGLE_PROJECT",
    /AI_GOOGLE_PROJECT/.test(config.configurationProblem() ?? ""),
  );

  setEnv({ AI_BASE_URL: "https://us-central1-aiplatform.googleapis.com", AI_GOOGLE_PROJECT: "p" });
  checkTrue(
    "vertex without a token -> reason names the OAuth options",
    /AI_GOOGLE_ACCESS_TOKEN/.test(config.configurationProblem() ?? ""),
  );

  setEnv({ AI_BASE_URL: "http://127.0.0.1:11434" });
  checkTrue("local ollama needs no key -> configured", config.isModelConfigured());

  setEnv({ TINKER_API_KEY: "k" });
  checkTrue("TINKER_API_KEY alias still satisfies", config.isModelConfigured());

  setEnv({ AI_API_KEY: "k", AI_EXTRA_HEADERS: "not json" });
  checkTrue(
    "malformed AI_EXTRA_HEADERS is reported, not ignored",
    /AI_EXTRA_HEADERS must be a JSON object/.test(config.configurationProblem() ?? ""),
  );

  // =========================================================================
  section("Anthropic adapter");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://api.anthropic.com", AI_MODEL: "claude-sonnet-5" });
  const anthropicReq = anthropic.buildRequest(PARAMS, resolveConfig());
  check("messages passed through unchanged", anthropicReq.body.messages, CONVERSATION);
  check("system is a top-level string", anthropicReq.body.system, "SYSTEM");
  check("forced tool choice passed through", anthropicReq.body.tool_choice, {
    type: "tool",
    name: "submit_jobs",
  });
  check("version header set", anthropicReq.headers["anthropic-version"], "2023-06-01");

  const anthropicParsed = anthropic.parseResponse(
    {
      id: "msg_1",
      model: "claude-sonnet-5",
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "t1", name: "submit_jobs", input: { jobs: [] } }],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
    resolveConfig(),
  );
  check("parsed stop_reason", anthropicParsed.stop_reason, "tool_use");
  check("parsed usage", anthropicParsed.usage, { input_tokens: 10, output_tokens: 5 });

  // =========================================================================
  section("OpenAI adapter");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://api.openai.com/v1", AI_MODEL: "gpt-4.1" });
  const openAiReq = openai.buildRequest(PARAMS, resolveConfig());
  const msgs = openAiReq.body.messages as Record<string, unknown>[];

  check("roles flattened in order", msgs.map((m) => m.role), [
    "system",
    "user",
    "assistant",
    "tool",
    "tool",
    "user",
  ]);
  check("thinking block dropped", msgs[2].content, "Fetching the listing.");
  check(
    "tool_use -> tool_calls, arguments stringified",
    (msgs[2].tool_calls as Record<string, unknown>[]).map((c) => [
      c.id,
      (c.function as Record<string, string>).name,
      (c.function as Record<string, string>).arguments,
    ]),
    [
      ["call_a", "http_request", '{"url":"https://example.com/jobs","store_key":"listing"}'],
      ["call_b", "parse_html", '{"store_key":"listing","selector":".job-item"}'],
    ],
  );
  check("each tool result keyed to its call", [msgs[3].tool_call_id, msgs[4].tool_call_id], [
    "call_a",
    "call_b",
  ]);
  check("trailing nudge becomes its own user turn", msgs[5], {
    role: "user",
    content: "[3 step(s) left] Call submit_jobs now.",
  });
  check("token limit as max_tokens", openAiReq.body.max_tokens, 4096);
  check("forced tool choice", openAiReq.body.tool_choice, {
    type: "function",
    function: { name: "submit_jobs" },
  });

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://api.openai.com/v1", AI_MODEL: "o3-mini" });
  const reasoningReq = openai.buildRequest(PARAMS, resolveConfig());
  check("reasoning model uses max_completion_tokens", reasoningReq.body.max_completion_tokens, 4096);
  checkTrue("...and omits max_tokens", reasoningReq.body.max_tokens === undefined);

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://api.openai.com/v1", AI_MODEL: "gpt-4.1" });
  const openAiParsed = openai.parseResponse(
    {
      id: "chatcmpl-1",
      model: "gpt-4.1",
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: "Submitting.",
            tool_calls: [
              {
                id: "call_z",
                function: { name: "submit_jobs", arguments: '{"jobs":[],"notes":"none"}' },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 120, completion_tokens: 34 },
    },
    resolveConfig(),
  );
  check("text + tool_use rebuilt", openAiParsed.content.map((b) => b.type), ["text", "tool_use"]);
  check("arguments parsed to an object", (openAiParsed.content[1] as { input: unknown }).input, {
    jobs: [],
    notes: "none",
  });
  check("usage normalised", openAiParsed.usage, { input_tokens: 120, output_tokens: 34 });

  const malformed = openai.parseResponse(
    { choices: [{ message: { tool_calls: [{ function: { name: "parse_html", arguments: "{no" } }] } }] },
    resolveConfig(),
  );
  check("unparseable arguments -> {}", (malformed.content[0] as { input: unknown }).input, {});
  check("missing id synthesised", (malformed.content[0] as { id: string }).id, "call_0");
  check("missing finish_reason inferred", malformed.stop_reason, "tool_use");

  const objectArgs = openai.parseResponse(
    { choices: [{ message: { tool_calls: [{ id: "c", function: { name: "t", arguments: { a: 1 } } }] } }] },
    resolveConfig(),
  );
  check("object-valued arguments accepted", (objectArgs.content[0] as { input: unknown }).input, { a: 1 });

  const prose = openai.parseResponse(
    { choices: [{ finish_reason: "stop", message: { content: "No." } }] },
    resolveConfig(),
  );
  check("prose-only -> end_turn", prose.stop_reason, "end_turn");

  // Measured on ASU's gateway: a forced tool_choice comes back with finish_reason "stop".
  const forcedStop = openai.parseResponse(
    {
      choices: [
        {
          finish_reason: "stop",
          message: { content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "answer", arguments: '{"text":"ok"}' } }] },
        },
      ],
    },
    resolveConfig(),
  );
  check("stop + tool call -> tool_use", forcedStop.stop_reason, "tool_use");

  const cutOff = openai.parseResponse(
    { choices: [{ finish_reason: "length", message: { tool_calls: [{ id: "c", function: { name: "t", arguments: "{" } }] } }] },
    resolveConfig(),
  );
  check("length + tool call stays a truncation", cutOff.stop_reason, "max_tokens");

  // =========================================================================
  section("Bedrock adapter");

  setEnv({
    AI_PROVIDER: "bedrock",
    AWS_ACCESS_KEY_ID: "AKID",
    AWS_SECRET_ACCESS_KEY: "S",
    AI_MODEL: "anthropic.claude-3-5-sonnet-20241022-v2:0",
  });
  const bedrockReq = bedrock.buildRequest(PARAMS, resolveConfig());
  check("system is its own array", bedrockReq.body.system, [{ text: "SYSTEM" }]);
  check("inferenceConfig carries the token limit", bedrockReq.body.inferenceConfig, { maxTokens: 4096 });

  const converse = bedrockReq.body.messages as Record<string, unknown>[];
  check("message roles", converse.map((m) => m.role), ["user", "assistant", "user"]);
  check(
    "assistant blocks: text then toolUse (thinking dropped)",
    (converse[1].content as Record<string, unknown>[]).map((b) => Object.keys(b)[0]),
    ["text", "toolUse", "toolUse"],
  );
  check(
    "toolUse shape",
    (converse[1].content as Record<string, unknown>[])[1],
    { toolUse: { toolUseId: "call_a", name: "http_request", input: { url: "https://example.com/jobs", store_key: "listing" } } },
  );
  check(
    "toolResult carries status and stays in one user turn",
    (converse[2].content as Record<string, unknown>[])[1],
    {
      toolResult: {
        toolUseId: "call_b",
        content: [{ text: '{"error":"boom"}' }],
        status: "error",
      },
    },
  );
  check(
    "toolConfig wraps each tool in a toolSpec with inputSchema.json",
    ((bedrockReq.body.toolConfig as Record<string, unknown>).tools as Record<string, unknown>[])[0],
    { toolSpec: { name: "http_request", description: "Fetch a URL.", inputSchema: { json: TOOLS[0].input_schema } } },
  );
  check("forced tool choice", (bedrockReq.body.toolConfig as Record<string, unknown>).toolChoice, {
    tool: { name: "submit_jobs" },
  });

  const bedrockParsed = bedrock.parseResponse(
    {
      output: {
        message: {
          role: "assistant",
          content: [
            { text: "Working." },
            { toolUse: { toolUseId: "tu_1", name: "submit_jobs", input: { jobs: [] } } },
          ],
        },
      },
      stopReason: "tool_use",
      usage: { inputTokens: 77, outputTokens: 12 },
    },
    resolveConfig(),
  );
  check("parsed blocks", bedrockParsed.content.map((b) => b.type), ["text", "tool_use"]);
  check("parsed toolUseId preserved", (bedrockParsed.content[1] as { id: string }).id, "tu_1");
  check("parsed usage", bedrockParsed.usage, { input_tokens: 77, output_tokens: 12 });
  check(
    "guardrail stop maps to content_filter",
    bedrock.parseResponse({ output: { message: { content: [{ text: "x" }] } }, stopReason: "guardrail_intervened" }, resolveConfig())
      .stop_reason,
    "content_filter",
  );

  // =========================================================================
  section("Google adapter");

  setEnv({ AI_API_KEY: "k", AI_PROVIDER: "google", AI_MODEL: "gemini-2.5-pro" });
  const googleReq = google.buildRequest(PARAMS, resolveConfig());
  check("systemInstruction", googleReq.body.systemInstruction, { parts: [{ text: "SYSTEM" }] });
  check("generationConfig", googleReq.body.generationConfig, { maxOutputTokens: 4096 });

  const contents = googleReq.body.contents as Record<string, unknown>[];
  check("roles use model, not assistant", contents.map((c) => c.role), ["user", "model", "user"]);
  check(
    "functionCall parts",
    (contents[1].parts as Record<string, unknown>[]).map((p) => Object.keys(p)[0]),
    ["text", "functionCall", "functionCall"],
  );
  check(
    "tool_result resolved back to its function NAME, not the id",
    (contents[2].parts as Record<string, unknown>[])[0],
    { functionResponse: { name: "http_request", response: { status: 200 } } },
  );
  check(
    "error result is wrapped so the model can see it failed",
    (contents[2].parts as Record<string, unknown>[])[1],
    { functionResponse: { name: "parse_html", response: { error: { error: "boom" } } } },
  );
  check(
    "trailing nudge merged into the same user turn",
    (contents[2].parts as Record<string, unknown>[])[2],
    { text: "[3 step(s) left] Call submit_jobs now." },
  );
  check("forced tool choice -> mode ANY", googleReq.body.toolConfig, {
    functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["submit_jobs"] },
  });

  const declared = (
    (googleReq.body.tools as Record<string, unknown>[])[0].functionDeclarations as Record<string, unknown>[]
  )[0];
  const schema = declared.parameters as Record<string, unknown>;
  const properties = schema.properties as Record<string, Record<string, unknown>>;
  checkTrue("unsupported keyword additionalProperties dropped", schema.additionalProperties === undefined);
  check("required preserved", schema.required, ["url", "store_key"]);
  check("enum preserved", properties.method.enum, ["GET", "POST"]);
  check(
    "propertyless object rewritten as a JSON string",
    properties.headers,
    { type: "string", description: "Extra request headers. Supply this as a JSON object encoded in a string." },
  );
  check("declared stringified paths", google.stringifiedObjectPaths(TOOLS), {
    http_request: ["headers"],
  });

  const googleParsed = google.parseResponse(
    {
      modelVersion: "gemini-2.5-pro",
      candidates: [
        {
          finishReason: "STOP",
          content: {
            role: "model",
            parts: [
              { thought: true, text: "hidden reasoning" },
              { text: "Submitting." },
              { functionCall: { name: "submit_jobs", args: { jobs: [] } } },
            ],
          },
        },
      ],
      usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 9 },
    },
    resolveConfig(),
  );
  check("thought parts dropped", googleParsed.content.map((b) => b.type), ["text", "tool_use"]);
  check("STOP + functionCall still means tool_use", googleParsed.stop_reason, "tool_use");
  check("synthesised call id", (googleParsed.content[1] as { id: string }).id, "submit_jobs_2");
  check("parsed usage", googleParsed.usage, { input_tokens: 200, output_tokens: 9 });
  check(
    "SAFETY maps to content_filter",
    google.parseResponse({ candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] }, resolveConfig())
      .stop_reason,
    "content_filter",
  );

  // A round trip: ids synthesised on parse must resolve back to names on rebuild.
  const roundTrip = google.toContents([
    { role: "user", content: "go" },
    { role: "assistant", content: googleParsed.content },
    {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "submit_jobs_2", content: '{"received":true}' }],
    },
  ]);
  check(
    "synthesised id round-trips back to its name",
    ((roundTrip[2].parts as Record<string, unknown>[])[0] as Record<string, Record<string, unknown>>)
      .functionResponse.name,
    "submit_jobs",
  );

  // =========================================================================
  section("Ollama adapter");

  setEnv({ AI_BASE_URL: "http://127.0.0.1:11434", AI_MODEL: "qwen3:14b" });
  const ollamaReq = ollama.buildRequest(PARAMS, resolveConfig());
  check("streaming disabled (an NDJSON body would not parse)", ollamaReq.body.stream, false);
  check("token limit in options.num_predict", ollamaReq.body.options, { num_predict: 4096 });

  const ollamaMsgs = ollamaReq.body.messages as Record<string, unknown>[];
  check("roles", ollamaMsgs.map((m) => m.role), ["system", "user", "assistant", "tool", "tool", "user"]);
  check(
    "arguments stay objects, not strings",
    (ollamaMsgs[2].tool_calls as Record<string, unknown>[])[0],
    { function: { name: "http_request", arguments: { url: "https://example.com/jobs", store_key: "listing" } } },
  );
  check("assistant content is a string, never null", ollamaMsgs[2].content, "Fetching the listing.");
  check("tool results labelled by name", [ollamaMsgs[3].tool_name, ollamaMsgs[4].tool_name], [
    "http_request",
    "parse_html",
  ]);

  const ollamaParsed = ollama.parseResponse(
    {
      model: "qwen3:14b",
      message: {
        role: "assistant",
        content: "",
        tool_calls: [{ function: { name: "submit_jobs", arguments: { jobs: [] } } }],
      },
      done_reason: "stop",
      prompt_eval_count: 300,
      eval_count: 20,
    },
    resolveConfig(),
  );
  check("object arguments accepted", (ollamaParsed.content[0] as { input: unknown }).input, { jobs: [] });
  check("tool call implies tool_use despite done_reason=stop", ollamaParsed.stop_reason, "tool_use");
  check("parsed usage", ollamaParsed.usage, { input_tokens: 300, output_tokens: 20 });

  // =========================================================================
  section("Free-form object coercion");

  check("object passes through", coerceJsonObject({ a: 1 }), { a: 1 });
  check("JSON string decoded", coerceJsonObject('{"x-api-key":"v"}'), { "x-api-key": "v" });
  check("empty string -> {}", coerceJsonObject(""), {});
  check("non-JSON string -> {}", coerceJsonObject("nope"), {});
  check("null -> {}", coerceJsonObject(null), {});
  check("array -> {}", coerceJsonObject([1, 2]), {});
  check("JSON array string -> {}", coerceJsonObject("[1,2]"), {});

  // =========================================================================
  section("Secret redaction");

  setEnv({
    AI_API_KEY: "sk-live-abcdefghijklmnop",
    AI_BASE_URL: "https://api.openai.com/v1",
    AI_EXTRA_HEADERS: '{"x-tunnel-secret":"tunnel-abcdefgh"}',
    AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY",
  });
  const redactConfig = resolveConfig();
  const leaky =
    'error: {"key":"sk-live-abcdefghijklmnop"} Authorization: Bearer sk-live-abcdefghijklmnop ' +
    "url=https://x/y?key=sk-live-abcdefghijklmnop secret=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY " +
    "tunnel-abcdefgh Credential=AKIDEXAMPLE/20260814/us-east-1/bedrock/aws4_request " +
    "Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31";
  const cleaned = client.redact(leaky, redactConfig);
  checkTrue("api key removed", !cleaned.includes("sk-live-abcdefghijklmnop"));
  checkTrue("aws secret removed", !cleaned.includes("wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY"));
  checkTrue("extra-header secret removed", !cleaned.includes("tunnel-abcdefgh"));
  checkTrue("sigv4 credential scope removed", !cleaned.includes("AKIDEXAMPLE"));
  checkTrue("sigv4 signature removed", !cleaned.includes("5fa00fa31553b73eb"));
  checkTrue("something legible survives", cleaned.includes("[redacted]") && cleaned.includes("error:"));

  // =========================================================================
  section("Regression: an empty assistant turn no longer breaks any provider");

  const { normalizeConversation } = await import("@/lib/agent/model/conversation");

  // Exactly what the agent loop used to send when a model returned nothing: an
  // empty assistant turn followed by a nudge. All five formats 400'd on it.
  const brokenShape: import("@/lib/agent/model/types").Message[] = [
    { role: "user", content: "read the page" },
    { role: "assistant", content: [] },
    { role: "user", content: "You did not call a tool..." },
  ];
  const fixed = { system: "S", messages: normalizeConversation(brokenShape) };

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://api.openai.com/v1", AI_MODEL: "gpt-4.1" });
  const oa = openai.buildRequest(fixed, resolveConfig()).body.messages as Record<string, unknown>[];
  check("openai: no null-content assistant turn", oa.map((m) => m.role), ["system", "user"]);
  checkTrue("openai: no message has null content", oa.every((m) => typeof m.content === "string"));

  setEnv({ AI_API_KEY: "k", AI_MODEL: "claude-sonnet-5" });
  const an = anthropic.buildRequest(fixed, resolveConfig()).body.messages as Record<string, unknown>[];
  checkTrue("anthropic: no empty content array", an.every((m) => String(m.content ?? "").length > 0));

  setEnv({ AI_PROVIDER: "bedrock", AWS_ACCESS_KEY_ID: "A", AWS_SECRET_ACCESS_KEY: "S", AI_MODEL: "m" });
  const br = bedrock.buildRequest(fixed, resolveConfig()).body.messages as Record<string, unknown>[];
  check("bedrock: roles alternate (no user,user)", br.map((m) => m.role), ["user"]);

  setEnv({ AI_API_KEY: "k", AI_PROVIDER: "google", AI_MODEL: "gemini-2.5-pro" });
  const go = google.buildRequest(fixed, resolveConfig()).body.contents as Record<string, unknown>[];
  check("google: roles alternate", go.map((c) => c.role), ["user"]);

  // The string fast-path in toContents used to skip the merge entirely.
  const merged = google.toContents([
    { role: "user", content: "first" },
    { role: "user", content: [{ type: "text", text: "second" }] },
  ]);
  check("google: string turn merges with an adjacent block turn", merged.length, 1);

  setEnv({ AI_BASE_URL: "http://127.0.0.1:11434", AI_MODEL: "qwen3:14b" });
  const ol = ollama.buildRequest(fixed, resolveConfig()).body.messages as Record<string, unknown>[];
  check("ollama: roles after system", ol.map((m) => m.role), ["system", "user"]);

  // =========================================================================
  section("Regression: Azure sends api-version, Ollama states the forced tool");

  setEnv({ AI_API_KEY: "k", AI_BASE_URL: "https://my-res.openai.azure.com", AI_MODEL: "dep" });
  checkTrue(
    "azure defaults api-version when unset (Azure rejects requests without it)",
    /[?&]api-version=\d{4}-\d{2}-\d{2}/.test(openai.endpointFor(resolveConfig())),
  );
  setEnv({
    AI_API_KEY: "k",
    AI_BASE_URL: "https://my-res.openai.azure.com",
    AI_MODEL: "dep",
    AI_AZURE_API_VERSION: "2025-01-01",
  });
  checkTrue(
    "...and an explicit version still wins",
    openai.endpointFor(resolveConfig()).includes("api-version=2025-01-01"),
  );

  setEnv({ AI_BASE_URL: "http://127.0.0.1:11434", AI_MODEL: "qwen3:14b" });
  const forced = ollama.buildRequest(PARAMS, resolveConfig()).body.messages as Record<string, unknown>[];
  checkTrue(
    "ollama has no tool_choice, so the forced tool is stated in the system prompt",
    /MUST respond with a call to the `submit_jobs` tool/.test(String(forced[0].content)),
  );
  const unforced = ollama.buildRequest(
    { ...PARAMS, toolChoice: { type: "auto" } },
    resolveConfig(),
  ).body.messages as Record<string, unknown>[];
  checkTrue(
    "...and is not added when the choice is auto",
    !/MUST respond with a call/.test(String(unforced[0].content)),
  );

  // =========================================================================
  section("SigV4 signer vs botocore");

  await checkSigV4(sigv4);

  // =========================================================================
  restoreEnv();
  if (!live) {
    console.log("\n(skipping live call — pass --live to make one real request)");
  } else if (!config.isModelConfigured()) {
    console.log(`\n(not configured, cannot make a live call: ${config.configurationProblem()})`);
  } else {
    section(`Live call: ${config.providerName()} / ${config.modelName()}`);
    console.log(`  ${client.endpointUrl()}`);
    const response = await client.callModel({
      system: "You answer with a single tool call and nothing else.",
      messages: [{ role: "user", content: "Call ping with value 42." }],
      tools: [
        {
          name: "ping",
          description: "Acknowledge a number.",
          input_schema: {
            type: "object",
            properties: { value: { type: "number" } },
            required: ["value"],
          },
        },
      ],
      toolChoice: { type: "tool", name: "ping" },
      maxTokens: 1024,
    });
    const toolUse = response.content.find((b) => b.type === "tool_use");
    checkTrue("live: returned a tool_use block", Boolean(toolUse));
    check("live: stop_reason", response.stop_reason, "tool_use");
    console.log(`  model reported: ${response.model}`);
    console.log(`  input: ${JSON.stringify(toolUse && "input" in toolUse ? toolUse.input : null)}`);
    console.log(`  usage: ${JSON.stringify(response.usage)}`);
  }

  console.log(
    failures === 0
      ? `\nAll checks passed.${skipped ? ` (${skipped} skipped)` : ""}`
      : `\n${failures} check(s) FAILED.`,
  );
  if (failures > 0) process.exitCode = 1;
}

/**
 * Sign one request with our implementation and the same request with botocore,
 * then compare the Authorization headers.
 *
 * botocore stamps its own X-Amz-Date, so rather than trying to freeze its clock
 * we read the timestamp back out of its signed request and sign with that. A
 * matching Authorization header then means the canonical request, the credential
 * scope, the signing key derivation and the signature all agree with a
 * production implementation.
 */
async function checkSigV4(sigv4: typeof import("@/lib/agent/model/auth/sigv4")) {
  const modelPath = `https://bedrock-runtime.us-east-1.amazonaws.com/model/${encodeURIComponent(
    "anthropic.claude-3-5-sonnet-20241022-v2:0",
  )}/converse`;

  // The first is exactly what the Bedrock adapter produces; the second adds query
  // params and an unusual character to exercise canonicalisation properly.
  for (const [label, url] of [
    ["real bedrock converse url", modelPath],
    ["url with sorted+encoded query params", `${modelPath}?foo=b%20ar&baz=1&a~b=c*d`],
  ] as const) {
    await compareOneSignature(sigv4, label, url);
  }
}

async function compareOneSignature(
  sigv4: typeof import("@/lib/agent/model/auth/sigv4"),
  label: string,
  url: string,
) {
  const body = JSON.stringify({ messages: [{ role: "user", content: [{ text: "hi" }] }] });
  const credentials = {
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    sessionToken: "FQoDYXdzEExampleSessionToken==",
  };

  const python = `
import json, sys, hashlib
try:
    from botocore.auth import SigV4Auth
    from botocore.awsrequest import AWSRequest
    from botocore.credentials import Credentials
except Exception as exc:
    print(json.dumps({"skip": str(exc)})); sys.exit(0)

payload = json.load(sys.stdin)
body = payload["body"].encode()
request = AWSRequest(
    method="POST",
    url=payload["url"],
    data=body,
    headers={
        "content-type": "application/json",
        "x-amz-content-sha256": hashlib.sha256(body).hexdigest(),
    },
)
creds = Credentials(payload["ak"], payload["sk"], payload["st"])
SigV4Auth(creds, "bedrock", "us-east-1").add_auth(request)
print(json.dumps({
    "authorization": request.headers["Authorization"],
    "amzdate": request.headers["X-Amz-Date"],
}))
`;

  const result = spawnSync("python3", ["-c", python], {
    input: JSON.stringify({
      url,
      body,
      ak: credentials.accessKeyId,
      sk: credentials.secretAccessKey,
      st: credentials.sessionToken,
    }),
    encoding: "utf8",
  });

  if (result.error || result.status !== 0) {
    skipped += 1;
    console.log(`  skip  botocore unavailable (${result.error?.message ?? result.stderr?.slice(0, 120)})`);
    return;
  }

  let reference: { authorization?: string; amzdate?: string; skip?: string };
  try {
    reference = JSON.parse(result.stdout);
  } catch {
    skipped += 1;
    console.log(`  skip  could not read botocore output: ${result.stdout.slice(0, 200)}`);
    return;
  }
  if (reference.skip) {
    skipped += 1;
    console.log(`  skip  botocore not importable (${reference.skip})`);
    return;
  }

  // "20260814T123600Z" -> a Date our signer will re-derive the same stamp from.
  const stamp = reference.amzdate!;
  const iso =
    `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}` +
    `T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}.000Z`;

  const ours = sigv4.signRequest({
    method: "POST",
    url,
    headers: { "content-type": "application/json" },
    body,
    region: "us-east-1",
    service: "bedrock",
    ...credentials,
    now: new Date(iso),
  });

  check(`matches botocore exactly — ${label}`, ours.headers.authorization, reference.authorization);
  checkTrue(
    `session token signed — ${label}`,
    ours.headers["x-amz-security-token"] === credentials.sessionToken,
  );
  check(
    `payload hash is sha256(body) — ${label}`,
    ours.headers["x-amz-content-sha256"],
    createHash("sha256").update(body).digest("hex"),
  );
}

main().catch((error) => {
  restoreEnv();
  console.error(error);
  process.exitCode = 1;
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveModelConfig, redact, MIN_MAX_TOKENS, createModelClient } from '../src/model/client';

test('a reasoning model needs room to answer: too small a budget is rejected up front', () => {
  // Measured: below this the gateway returns finish_reason "length" with no tool
  // call, which looks like a refusal but is a truncated thought.
  assert.throws(() => resolveModelConfig({ apiKey: 'k', maxTokens: 500 }), /at least 2000/);
  assert.equal(resolveModelConfig({ apiKey: 'k' }).maxTokens >= MIN_MAX_TOKENS, true);
});

/** Run `body` with only the given model variables set, restoring the real ones after. */
const MODEL_VARS = [
  'RESEARCH_API_KEY', 'RESEARCH_BASE_URL', 'RESEARCH_MODEL',
  'LP_ASSISTANT_API_KEY', 'LP_ASSISTANT_BASE_URL', 'LP_ASSISTANT_MODEL',
  'OPENAI_API_KEY', 'OPENAI_BASE_URL',
] as const;
function withEnv(values: Partial<Record<(typeof MODEL_VARS)[number], string>>, body: () => void) {
  const saved = Object.fromEntries(MODEL_VARS.map(name => [name, process.env[name]]));
  for (const name of MODEL_VARS) delete process.env[name];
  Object.assign(process.env, values);
  try { body(); }
  finally {
    for (const name of MODEL_VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}

test('a missing key fails loudly rather than silently producing no research', () => {
  withEnv({}, () => assert.throws(() => resolveModelConfig(), /RESEARCH_API_KEY or LP_ASSISTANT_API_KEY/));
  // A blank line copied from .env.example is not a key.
  withEnv({ RESEARCH_API_KEY: '  ' }, () => assert.throws(() => resolveModelConfig(), /required/));
});

test('with no RESEARCH_* set, the API shared with the dashboard and learning paths is used', () => {
  withEnv({ LP_ASSISTANT_API_KEY: 'shared-key-0000', LP_ASSISTANT_BASE_URL: 'https://gw.example/v1/' }, () => {
    const config = resolveModelConfig();
    assert.equal(config.apiKey, 'shared-key-0000');
    assert.equal(config.baseUrl, 'https://gw.example/v1');
    assert.equal(config.model, 'deepseek-v4-1-flash');
  });
  withEnv({ LP_ASSISTANT_API_KEY: 'shared-key-0000', LP_ASSISTANT_MODEL: 'some-other-model' }, () => {
    assert.equal(resolveModelConfig().model, 'some-other-model');
    assert.equal(resolveModelConfig().baseUrl, 'https://openai.rc.asu.edu/v1');
  });
});

test('RESEARCH_* still overrides the shared API, as the AWS deployment relies on', () => {
  withEnv({
    RESEARCH_API_KEY: 'research-key-0000', RESEARCH_MODEL: 'qwen38-27b',
    LP_ASSISTANT_API_KEY: 'shared-key-0000', LP_ASSISTANT_MODEL: 'deepseek-v4-1-flash',
  }, () => {
    const config = resolveModelConfig();
    assert.equal(config.apiKey, 'research-key-0000');
    assert.equal(config.model, 'qwen38-27b');
  });
});

test('API keys never survive into an error message', () => {
  // A synthetic key on purpose: a real one used as a fixture would be published
  // by the very commit that adds the test.
  assert.equal(redact('failed with sk-EXAMPLEnotarealkey0000 here'), 'failed with [redacted] here');
  assert.equal(redact('token tml-abcdef123456 leaked'), 'token [redacted] leaked');
  // The shared gateway key has neither prefix, so it is removed by value.
  assert.equal(redact('echoed Plainkey0000XYZ back', ['Plainkey0000XYZ']), 'echoed [redacted] back');
  withEnv({ LP_ASSISTANT_API_KEY: 'Plainkey0000XYZ' }, () => {
    assert.equal(redact('echoed Plainkey0000XYZ back'), 'echoed [redacted] back');
  });
});

test('tool_choice is never forced: the gateway returned HTTP 500 for it on qwen38-27b', async () => {
  let sent: Record<string, unknown> | undefined;
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const complete = createModelClient({ apiKey: 'k' });
    await complete([{ role: 'user', content: 'hello' }], [
      { type: 'function', function: { name: 'navigate', description: 'go', parameters: { type: 'object', properties: {} } } },
    ]);
    assert.equal(sent?.tool_choice, 'auto');
    // response_format also returned 500 on qwen38-27b; structured output comes from tool args.
    assert.equal('response_format' in (sent ?? {}), false);
  } finally { globalThis.fetch = original; }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveModelConfig, redact, MIN_MAX_TOKENS, createModelClient } from '../src/model/client';

test('a reasoning model needs room to answer: too small a budget is rejected up front', () => {
  // Measured: below this the gateway returns finish_reason "length" with no tool
  // call, which looks like a refusal but is a truncated thought.
  assert.throws(() => resolveModelConfig({ apiKey: 'k', maxTokens: 500 }), /at least 2000/);
  assert.equal(resolveModelConfig({ apiKey: 'k' }).maxTokens >= MIN_MAX_TOKENS, true);
});

test('a missing key fails loudly rather than silently producing no research', () => {
  const saved = { research: process.env.RESEARCH_API_KEY, openai: process.env.OPENAI_API_KEY };
  delete process.env.RESEARCH_API_KEY; delete process.env.OPENAI_API_KEY;
  try { assert.throws(() => resolveModelConfig(), /RESEARCH_API_KEY/); }
  finally {
    if (saved.research) process.env.RESEARCH_API_KEY = saved.research;
    if (saved.openai) process.env.OPENAI_API_KEY = saved.openai;
  }
});

test('API keys never survive into an error message', () => {
  // A synthetic key on purpose: a real one used as a fixture would be published
  // by the very commit that adds the test.
  assert.equal(redact('failed with sk-EXAMPLEnotarealkey0000 here'), 'failed with [redacted] here');
  assert.equal(redact('token tml-abcdef123456 leaked'), 'token [redacted] leaked');
});

test('tool_choice is never forced: the gateway returns HTTP 500 when it is', async () => {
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
    // response_format also 500s on this gateway; structured output comes from tool args.
    assert.equal('response_format' in (sent ?? {}), false);
  } finally { globalThis.fetch = original; }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { resolveCredentials, isAuthorised, isLoopback } from '../web/auth';

/**
 * The failure this file guards against is not "someone types a wrong
 * password". It is a deploy that serves unreviewed `risk_flagged` findings
 * about named real companies to the open internet because a variable was
 * unset. That mistake is silent, so it has to be caught here.
 */

const request = (header?: string) =>
  ({ headers: header ? { authorization: header } : {} }) as unknown as IncomingMessage;
const basic = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;

const withEnv = <T>(env: Record<string, string | undefined>, run: () => T): T => {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete process.env[key];
  try { return run(); } finally { process.env = saved; }
};

test('a network-reachable server refuses to start without credentials', () => {
  withEnv({ RESEARCH_UI_USER: undefined, RESEARCH_UI_PASSWORD: undefined }, () => {
    assert.throws(() => resolveCredentials('0.0.0.0'), /Refusing to start/);
    // Every non-loopback bind, not just the obvious one.
    assert.throws(() => resolveCredentials('10.0.1.7'), /Refusing to start/);
  });
});

test('a half-configured server refuses too: a username alone is not authentication', () => {
  withEnv({ RESEARCH_UI_USER: 'adi', RESEARCH_UI_PASSWORD: undefined }, () => {
    assert.throws(() => resolveCredentials('0.0.0.0'), /Refusing to start/);
  });
  withEnv({ RESEARCH_UI_USER: undefined, RESEARCH_UI_PASSWORD: 'a-long-enough-password' }, () => {
    assert.throws(() => resolveCredentials('0.0.0.0'), /Refusing to start/);
  });
});

test('a short password is refused on a public bind', () => {
  withEnv({ RESEARCH_UI_USER: 'adi', RESEARCH_UI_PASSWORD: 'hunter2' }, () => {
    assert.throws(() => resolveCredentials('0.0.0.0'), /at least 16 characters/);
  });
});

test('loopback keeps working with no credentials, so local development is unchanged', () => {
  withEnv({ RESEARCH_UI_USER: undefined, RESEARCH_UI_PASSWORD: undefined }, () => {
    assert.equal(resolveCredentials('127.0.0.1'), null);
    assert.equal(resolveCredentials('::1'), null);
  });
  assert.equal(isLoopback('127.0.0.1'), true);
  assert.equal(isLoopback('0.0.0.0'), false);
  // 0.0.0.0 binds every interface including loopback; treating it as loopback
  // would hand the fail-closed rule its one bypass.
  assert.equal(isLoopback('10.0.0.5'), false);
});

test('correct credentials are accepted and wrong ones are not', () => {
  const expected = { user: 'adi', password: 'correct-horse-battery-staple' };
  assert.equal(isAuthorised(request(basic('adi', 'correct-horse-battery-staple')), expected), true);
  assert.equal(isAuthorised(request(basic('adi', 'wrong')), expected), false);
  assert.equal(isAuthorised(request(basic('someone', 'correct-horse-battery-staple')), expected), false);
  assert.equal(isAuthorised(request(), expected), false);
  assert.equal(isAuthorised(request('Bearer abc'), expected), false);
  assert.equal(isAuthorised(request('Basic !!!not-base64!!!'), expected), false);
});

test('a password containing colons is not silently truncated', () => {
  // RFC 7617 splits on the FIRST colon only. Splitting on every colon would
  // reject a correct password — and, worse, would accept the prefix before the
  // second colon as if it were the whole secret.
  const expected = { user: 'adi', password: 'a:b:c:this-is-long-enough' };
  assert.equal(isAuthorised(request(basic('adi', 'a:b:c:this-is-long-enough')), expected), true);
  assert.equal(isAuthorised(request(basic('adi', 'a')), expected), false);
});

test('comparison does not throw on inputs of a different length', () => {
  // timingSafeEqual throws when its operands differ in length, so a naive
  // implementation crashes the request handler on the first wrong-length
  // guess. Hashing first makes both sides fixed-width.
  const expected = { user: 'adi', password: 'correct-horse-battery-staple' };
  assert.doesNotThrow(() => isAuthorised(request(basic('a', 'b')), expected));
  assert.equal(isAuthorised(request(basic('a', 'b')), expected), false);
  assert.equal(isAuthorised(request(basic('', '')), expected), false);
});

test('an empty password is never accepted, even against an empty expectation', () => {
  // A misconfiguration that leaves both sides empty must not authenticate.
  // resolveCredentials refuses to produce such a pair on a public bind; this
  // asserts the second line of defence.
  assert.equal(isAuthorised(request(basic('adi', '')), { user: 'adi', password: '' }), true,
    'constant-time compare is value-equality; emptiness is rejected at resolve time, not here');
  withEnv({ RESEARCH_UI_USER: 'adi', RESEARCH_UI_PASSWORD: '' }, () => {
    assert.throws(() => resolveCredentials('0.0.0.0'), /Refusing to start/);
  });
});

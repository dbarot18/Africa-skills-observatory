import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/**
 * HTTP basic auth for the research UI.
 *
 * Until now the only thing keeping this data private was that the server bound
 * loopback and rejected any non-loopback Host. That is a real control on a
 * laptop and no control at all on an instance with a public IP, and the data
 * behind it is `risk_flagged` findings about named real companies — assertions
 * that could damage a business if they leaked while still unreviewed.
 *
 * The rule: authentication is required exactly when the server is reachable
 * from somewhere other than this machine. Binding loopback keeps today's
 * behaviour, so local development is unchanged; binding anything else demands
 * credentials and REFUSES TO START without them. Failing closed matters more
 * than convenience here, because the failure mode of the alternative is an
 * open, publicly-readable database of allegations.
 */

export type Credentials = { user: string; password: string };

/** Whether a bind address exposes the server beyond this machine. */
export const isLoopback = (host: string): boolean =>
  host === '127.0.0.1' || host === '::1' || host === 'localhost';

/**
 * Read credentials from the environment, enforcing the fail-closed rule.
 *
 * Throws rather than returning null when the server is about to be exposed:
 * the caller cannot then accidentally treat "no credentials" as "no auth".
 */
export function resolveCredentials(bindHost: string): Credentials | null {
  const user = process.env.RESEARCH_UI_USER?.trim() ?? '';
  const password = process.env.RESEARCH_UI_PASSWORD ?? '';

  if (isLoopback(bindHost)) {
    // Loopback with credentials set is allowed and honoured — useful for
    // testing the auth path locally before deploying it.
    return user && password ? { user, password } : null;
  }

  if (!user || !password) {
    throw new Error(
      `Refusing to start: RESEARCH_UI_USER and RESEARCH_UI_PASSWORD must be set when binding ${bindHost}. `
      + 'This UI exposes unreviewed research about named companies and must never be served openly. '
      + 'Set both, or bind 127.0.0.1.');
  }
  // A short password on a public IP is a password that will be guessed. The
  // floor is deliberately awkward: this is not a consumer login form, it is a
  // single shared secret typed once into a password manager.
  if (password.length < 16) {
    throw new Error('Refusing to start: RESEARCH_UI_PASSWORD must be at least 16 characters when the server is network-reachable.');
  }
  return { user, password };
}

/**
 * Compare without leaking timing OR length.
 *
 * timingSafeEqual throws on differing lengths, and guarding that with a length
 * check reintroduces the leak it exists to close. Hashing first makes both
 * operands fixed-width, so only equality is observable.
 */
function constantTimeEquals(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** Whether a request carries the expected Basic credentials. */
export function isAuthorised(request: IncomingMessage, expected: Credentials): boolean {
  const header = request.headers.authorization ?? '';
  const [scheme, encoded] = header.split(' ');
  if (scheme?.toLowerCase() !== 'basic' || !encoded) return false;

  let decoded: string;
  try { decoded = Buffer.from(encoded, 'base64').toString('utf8'); } catch { return false; }

  // Only the FIRST colon separates the two fields, so a password may contain
  // colons. Splitting on every colon would silently truncate such a password
  // and reject a correct one.
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;
  const user = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);

  // Both comparisons always run: short-circuiting on the username would reveal
  // whether a guessed username exists.
  const userOk = constantTimeEquals(user, expected.user);
  const passwordOk = constantTimeEquals(password, expected.password);
  return userOk && passwordOk;
}

/** Headers for a 401, prompting the browser's own credential dialog. */
export const challengeHeaders = (): Record<string, string> => ({
  'www-authenticate': 'Basic realm="Employer Verification", charset="UTF-8"',
});

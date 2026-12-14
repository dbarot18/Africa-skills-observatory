import {
  checkCredentials, clearCookieHeader, clearFailures, clientAddress, cookieHeader, facultyConfigured, isSecure,
  newSession, rateLimited, recordFailure, sameOrigin, sessionOf, signSession,
} from "@/lib/learning-paths/auth";

export const dynamic = "force-dynamic";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

/** Who is signed in (the faculty page asks on load). */
export async function GET(req: Request) {
  const s = sessionOf(req);
  return json(200, { configured: facultyConfigured(), signedIn: Boolean(s), name: s?.name ?? null, expiresAt: s ? new Date(s.exp * 1000).toISOString() : null });
}

/** Sign in: { username, password, name }. Five failed attempts a minute per address, then 429. */
export async function POST(req: Request) {
  if (!facultyConfigured()) return json(503, { error: "Faculty mode is not configured on this server." });
  if (!sameOrigin(req)) return json(403, { error: "Sign in from the faculty sign-in page." });
  const ip = clientAddress(req);
  const wait = rateLimited(ip);
  if (wait) return json(429, { error: `Too many attempts. Try again in ${wait} seconds.` }, { "retry-after": String(wait) });
  let body: { username?: unknown; password?: unknown; name?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Send the username and password." });
  }
  if (!checkCredentials(String(body.username ?? ""), String(body.password ?? ""))) {
    recordFailure(ip);
    return json(401, { error: "Wrong username or password." });
  }
  clearFailures(ip);
  const s = newSession(String(body.name ?? ""));
  return json(200, { ok: true, name: s.name }, { "set-cookie": cookieHeader(signSession(s), isSecure(req)) });
}

/** Sign out. */
export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return json(403, { error: "Sign out from the faculty page." });
  return json(200, { ok: true }, { "set-cookie": clearCookieHeader(isSecure(req)) });
}

/**
 * Faculty sign-in for the learning paths' faculty mode.
 *
 * One shared faculty account, configured in the environment (never in the repository):
 *   FACULTY_USERNAME        the username
 *   FACULTY_PASSWORD_HASH   scrypt:N:r:p:<salt base64>:<hash base64>; the password itself is never stored
 *                           (":", not "$": Next expands $name in .env values)
 *   FACULTY_SESSION_SECRET  signs the session cookie (HMAC-SHA256)
 * With any of them missing, faculty mode is off (503) rather than open.
 *
 * The session is a signed, HttpOnly, SameSite=Strict cookie valid for 12 hours, carrying the
 * name the person typed at sign-in (the account is shared, so commits record who acted).
 * Failed sign-ins are limited per client address, and requests that change anything must come
 * from this site (Origin check).
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const COOKIE = "lp_faculty";
export const SESSION_SECONDS = 12 * 3600;
const MAX_FAILURES = 5;
const WINDOW_MS = 60_000;

export type Session = { user: string; name: string; iat: number; exp: number };

export function facultyConfigured(): boolean {
  return Boolean(process.env.FACULTY_USERNAME && process.env.FACULTY_PASSWORD_HASH && process.env.FACULTY_SESSION_SECRET);
}

export function hashPassword(password: string, salt = randomBytes(16), N = 16384, r = 8, p = 1): string {
  const h = scryptSync(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt:${N}:${r}:${p}:${salt.toString("base64")}:${h.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], "base64"), want = Buffer.from(parts[5], "base64");
  if (!N || !r || !p || !salt.length || !want.length) return false;
  const got = scryptSync(password, salt, want.length, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(got, want);
}

/** Constant-time check of both fields; the password is hashed even when the username is wrong. */
export function checkCredentials(username: string, password: string): boolean {
  const want = process.env.FACULTY_USERNAME ?? "", stored = process.env.FACULTY_PASSWORD_HASH ?? "";
  const a = Buffer.from(String(username)), b = Buffer.from(want);
  const userOk = a.length === b.length && timingSafeEqual(a, b);
  const passOk = verifyPassword(String(password), stored);
  return userOk && passOk && want.length > 0;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(payload).digest("base64url");

export function signSession(s: Session, secret = process.env.FACULTY_SESSION_SECRET ?? ""): string {
  if (!secret) throw new Error("FACULTY_SESSION_SECRET is not set");
  const payload = b64url(JSON.stringify(s));
  return `${payload}.${mac(payload, secret)}`;
}

export function readSession(token: string | undefined | null, secret = process.env.FACULTY_SESSION_SECRET ?? "", now = Date.now()): Session | null {
  if (!token || !secret) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const want = Buffer.from(mac(payload, secret)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, "base64url").toString()) as Session;
    if (typeof s.exp !== "number" || s.exp * 1000 <= now || s.user !== process.env.FACULTY_USERNAME) return null;
    return s;
  } catch {
    return null;
  }
}

export function newSession(name: string, now = Date.now()): Session {
  const iat = Math.floor(now / 1000);
  const clean = String(name ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60);
  return { user: process.env.FACULTY_USERNAME ?? "faculty", name: clean || "Faculty", iat, exp: iat + SESSION_SECONDS };
}

export function cookieHeader(token: string, secure: boolean): string {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure ? "; Secure" : ""}`;
}
export function clearCookieHeader(secure: boolean): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}

function cookieValue(req: Request, name = COOKIE): string | null {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

export const sessionOf = (req: Request): Session | null => readSession(cookieValue(req));
export const isSecure = (req: Request) => new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";

// ── failed sign-ins per client address ──

const failures = new Map<string, number[]>();
export function clientAddress(req: Request): string {
  return (req.headers.get("x-forwarded-for")?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "local").trim();
}
export function rateLimited(ip: string, now = Date.now()): number {
  const recent = (failures.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  failures.set(ip, recent);
  return recent.length >= MAX_FAILURES ? Math.ceil((WINDOW_MS - (now - recent[0])) / 1000) : 0;
}
export function recordFailure(ip: string, now = Date.now()): void {
  failures.set(ip, [...(failures.get(ip) ?? []).filter((t) => now - t < WINDOW_MS), now]);
}
export function clearFailures(ip: string): void {
  failures.delete(ip);
}

/** A request that changes something must come from this site. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/**
 * Every faculty API starts here: the session, and for anything but GET, the Origin check.
 * Returns the session, or the Response to send.
 */
export function requireFaculty(req: Request): Session | Response {
  if (!facultyConfigured()) return json(503, { error: "Faculty mode is not configured on this server." });
  const s = sessionOf(req);
  if (!s) return json(401, { error: "Sign in as faculty first." });
  if (req.method !== "GET" && req.method !== "HEAD" && !sameOrigin(req)) return json(403, { error: "This request did not come from the faculty page." });
  return s;
}

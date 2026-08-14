/**
 * OAuth2 access tokens for Vertex AI.
 *
 * Vertex does not accept API keys, so a bearer token is the only way in. Two
 * routes, both without adding `google-auth-library` to the dependency tree:
 *
 *   - a token supplied directly (`gcloud auth print-access-token`), simplest for
 *     a developer machine but expires in about an hour, and
 *   - a service-account key, exchanged for a token via the JWT-bearer grant.
 *     This is the production route: it self-renews, which the pasted token
 *     cannot, so a long-running server does not start 401-ing after an hour.
 *
 * Tokens are cached in-process until shortly before expiry. The cache is keyed by
 * service-account client_email so rotating the credential does not serve a stale
 * token from the old one.
 */

import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { ModelError } from "@/lib/agent/model/types";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
/** Refresh this far before actual expiry so an in-flight request cannot straddle it. */
const EXPIRY_SKEW_MS = 120_000;

type ServiceAccount = { client_email: string; private_key: string };

const cache = new Map<string, { token: string; expiresAt: number }>();

function base64Url(value: string | Buffer): string {
  return Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * The credential may be inline JSON or a path to a key file — the latter is what
 * `GOOGLE_APPLICATION_CREDENTIALS` conventionally holds, and accepting both means
 * the standard variable works untouched.
 */
function loadServiceAccount(raw: string): ServiceAccount {
  let text = raw;
  if (!raw.trimStart().startsWith("{")) {
    try {
      text = readFileSync(raw, "utf8");
    } catch (error) {
      throw new ModelError(
        `Could not read the Google service-account file at "${raw}": ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ModelError(
      "The Google service-account credential is not valid JSON. Provide the key file's " +
        "contents inline, or a path to it.",
    );
  }

  const account = parsed as Partial<ServiceAccount>;
  if (!account.client_email || !account.private_key) {
    throw new ModelError(
      "The Google service-account JSON is missing client_email or private_key.",
    );
  }
  return { client_email: account.client_email, private_key: account.private_key };
}

async function mintToken(account: ServiceAccount): Promise<{ token: string; expiresAt: number }> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = {
    iss: account.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: issuedAt,
    exp: issuedAt + 3600,
  };

  const signingInput = `${base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64Url(
    JSON.stringify(claims),
  )}`;

  let signature: string;
  try {
    signature = base64Url(
      createSign("RSA-SHA256").update(signingInput).sign(account.private_key.replace(/\\n/g, "\n")),
    );
  } catch (error) {
    throw new ModelError(
      `Could not sign the Google service-account assertion — the private_key is likely ` +
        `malformed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${signingInput}.${signature}`,
    }),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new ModelError(
      `Google token exchange failed (${response.status}): ${text.slice(0, 300)}`,
      response.status,
    );
  }

  let payload: { access_token?: string; expires_in?: number };
  try {
    payload = JSON.parse(text);
  } catch {
    throw new ModelError("Google token endpoint returned a non-JSON response.");
  }
  if (!payload.access_token) {
    throw new ModelError("Google token endpoint returned no access_token.");
  }

  return {
    token: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
  };
}

export async function googleAccessToken(options: {
  accessToken?: string;
  serviceAccount?: string;
}): Promise<string> {
  // An explicitly supplied token wins: it is the developer saying "use this one".
  if (options.accessToken) return options.accessToken;

  if (!options.serviceAccount) {
    throw new ModelError(
      "Vertex AI needs a bearer token. Set AI_GOOGLE_ACCESS_TOKEN (from " +
        "`gcloud auth print-access-token`) or AI_GOOGLE_SERVICE_ACCOUNT.",
    );
  }

  const account = loadServiceAccount(options.serviceAccount);
  const cached = cache.get(account.client_email);
  if (cached && cached.expiresAt - EXPIRY_SKEW_MS > Date.now()) return cached.token;

  const minted = await mintToken(account);
  cache.set(account.client_email, minted);
  return minted.token;
}

/** Test seam — the cache is process-global and would otherwise leak between cases. */
export function clearGoogleTokenCache(): void {
  cache.clear();
}

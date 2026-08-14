/**
 * AWS Signature Version 4 for Bedrock requests.
 *
 * Hand-rolled rather than pulling in `@aws-sdk/signature-v4`: that package drags
 * in a large dependency tree for what is ~60 lines of HMAC, and this app is not
 * otherwise an AWS client. Verified against botocore's `SigV4Auth` in
 * `scripts/check-model-client.ts`, so it is checked against a real implementation
 * rather than only against itself.
 *
 * Reference: docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html
 *
 * Scope is deliberately narrow — a single POST with a JSON body to a known host.
 * It does not implement chunked payloads, presigned URLs, or STS credential
 * resolution from instance metadata.
 */

import { createHash, createHmac } from "node:crypto";

export type SigV4Input = {
  method: string;
  url: string;
  /** Headers to sign. `host` is derived from the URL and must not be passed. */
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** Injected so the signature is reproducible in tests. */
  now?: Date;
};

function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

/**
 * AWS requires each path segment to be RFC 3986 encoded, and `encodeURIComponent`
 * leaves `!'()*` alone. Bedrock model ids contain dots and colons
 * (`anthropic.claude-3-5-sonnet-20241022-v2:0`), and the colon MUST be encoded in
 * the canonical request or the signature will not match.
 */
function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * The canonical URI is the request path encoded a SECOND time — for every AWS
 * service except S3. So `…/model/anthropic.claude-3-5-sonnet-v2%3A0/converse`,
 * whose colon is already percent-encoded in the URL that goes on the wire, is
 * signed as `…%253A0`.
 *
 * This is the single easiest thing to get wrong here: decoding the path instead
 * produces a signature that is self-consistent and rejected by AWS. Verified
 * against botocore, which applies `quote(path, safe='/~')` to the same input.
 */
export function canonicalUri(pathname: string): string {
  return (pathname || "/")
    .split("/")
    .map((segment) => encodeRfc3986(segment))
    .join("/");
}

/**
 * Query parameters, sorted, taken as the literal bytes already in the URL.
 *
 * Deliberately not routed through `URLSearchParams`: that decodes values, and
 * re-encoding them is not always the identity — a literal `+` would come back as
 * `%20` and break the signature. AWS and botocore both sort the raw pairs.
 */
export function canonicalQuery(query: string): string {
  if (!query) return "";
  return query
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const index = pair.indexOf("=");
      return index === -1
        ? ([pair, ""] as [string, string])
        : ([pair.slice(0, index), pair.slice(index + 1)] as [string, string]);
    })
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
}

export type SignedRequest = { headers: Record<string, string> };

export function signRequest(input: SigV4Input): SignedRequest {
  const url = new URL(input.url);
  const now = input.now ?? new Date();
  const amzDate = `${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  const dateStamp = amzDate.slice(0, 8);

  const payloadHash = sha256Hex(input.body);

  // Every header signed must appear in the request, and vice versa for the ones
  // listed in SignedHeaders. `host` is mandatory.
  const headers: Record<string, string> = {
    ...input.headers,
    host: url.host,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
  };
  if (input.sessionToken) headers["x-amz-security-token"] = input.sessionToken;

  const normalised = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase().trim(), v.replace(/\s+/g, " ").trim()] as [string, string])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const canonicalHeaders = normalised.map(([k, v]) => `${k}:${v}\n`).join("");
  const signedHeaders = normalised.map(([k]) => k).join(";");

  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri(url.pathname),
    canonicalQuery(url.search.replace(/^\?/, "")),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, dateStamp), input.region), input.service),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");

  return {
    headers: {
      ...headers,
      authorization:
        `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

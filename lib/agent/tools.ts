/**
 * The agent's tool surface: fetch, then parse what was fetched.
 *
 * Deliberately generic. The agent is not handed per-board scrapers — it is given
 * primitives and drives every request and parse itself, which is what lets it
 * handle a site nobody wrote selectors for. The reference implementation this is
 * modelled on proved that out: most of its output came from sites absent from its
 * spec, three of which nobody had listed at all.
 *
 * Two departures from that implementation, both deliberate:
 *
 *   - It had a `run_python` tool that `exec`'d model-authored code. There is no
 *     safe equivalent in a Next.js server process, so parsing is exposed as two
 *     typed tools (`parse_html`, `parse_json`) over cheerio instead of an eval.
 *   - Its request tool had no SSRF protection. Here the URL is model output
 *     derived from a public page, so it is validated before any socket opens.
 */

import { lookup } from "node:dns/promises";
import * as cheerio from "cheerio";
import {
  PREVIEW_CHARS,
  type ResponseStore,
  type StoredResponse,
} from "@/lib/agent/response-store";
import { coerceJsonObject, type ToolSchema } from "@/lib/agent/model-client";

const FETCH_TIMEOUT_MS = 25_000;

/** Same browser-ish UA the existing HTML scrapers send. */
const FETCH_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (compatible; SkillsObservatory/1.0; +https://skills-observatory.local)",
  Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

export const TOOL_SCHEMAS: ToolSchema[] = [
  {
    name: "http_request",
    description:
      "Fetch a URL. Returns only status, length and the first ~2000 characters; " +
      "the full body is kept server-side under store_key. Always pass a store_key " +
      "and then read the body with parse_html or parse_json — the full body is " +
      "never returned to you, so there is no way to read a page without a key.",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Absolute http(s) URL." },
        store_key: {
          type: "string",
          description: "Short label to store this body under, e.g. 'listing_p1'.",
        },
        method: { type: "string", enum: ["GET", "POST"] },
        headers: { type: "object", description: "Extra request headers." },
        body: { type: "string", description: "Request body for POST." },
      },
      required: ["url", "store_key"],
    },
  },
  {
    name: "parse_html",
    description:
      "Run CSS selectors over a stored HTML body. Call with only `selector` and no " +
      "`fields` to sample the matching elements' text and structure — use that to " +
      "work out the right per-field selectors before extracting. Prefer JSON-LD: if " +
      "the page has a script[type='application/ld+json'] block, read it with " +
      "parse_json instead, since it carries datePosted and hiringOrganization " +
      "directly and does not break when the markup changes.",
    input_schema: {
      type: "object",
      properties: {
        store_key: { type: "string" },
        selector: {
          type: "string",
          description: "CSS selector for the repeating job-card container.",
        },
        fields: {
          type: "object",
          description:
            "Optional map of field name to a selector relative to the container. " +
            "Suffix with '@attr' to read an attribute, e.g. \"a@href\".",
        },
        limit: { type: "number", description: "Max elements to return (default 25)." },
      },
      required: ["store_key", "selector"],
    },
  },
  {
    name: "fetch_many",
    description:
      "Fetch up to 20 URLs in one call, storing each body under " +
      "'<store_key_prefix>_<n>'. Use this for job detail pages: fetching them one " +
      "at a time wastes your step budget. Follow it with extract_job_postings.",
    input_schema: {
      type: "object",
      properties: {
        urls: { type: "array", items: { type: "string" }, description: "Absolute URLs." },
        store_key_prefix: { type: "string", description: "Prefix for the stored keys." },
        headers: { type: "object", description: "Extra request headers." },
      },
      required: ["urls", "store_key_prefix"],
    },
  },
  {
    name: "extract_job_postings",
    description:
      "Pull schema.org JobPosting records out of every stored body whose key starts " +
      "with the given prefix, reading title, company, location, datePosted, salary " +
      "and description straight from the page's JSON-LD. This is the most reliable " +
      "and cheapest way to read job pages — always try it before writing selectors. " +
      "Returns records ready to pass to submit_jobs.",
    input_schema: {
      type: "object",
      properties: {
        store_key_prefix: {
          type: "string",
          description: "Prefix of the stored keys to scan, e.g. 'detail'.",
        },
      },
      required: ["store_key_prefix"],
    },
  },
  {
    name: "parse_json",
    description:
      "Read a stored JSON body, or the JSON-LD blocks embedded in a stored HTML " +
      "body. Omit `path` to see the top-level shape (keys, or array length and " +
      "first element), then drill in. Use dotted paths with numeric array indices, " +
      "e.g. 'results.0.title'.",
    input_schema: {
      type: "object",
      properties: {
        store_key: { type: "string" },
        path: { type: "string", description: "Dotted path. Omit for the top level." },
        limit: { type: "number", description: "Max array items to return (default 25)." },
      },
      required: ["store_key"],
    },
  },
];

/**
 * Block anything that is not a public http(s) host.
 *
 * The agent chooses these URLs from links it found on a page, so a redirect or a
 * crafted listing could otherwise point at cloud metadata (169.254.169.254) or
 * something on the Docker network. Resolved and checked before connecting.
 */
async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Not a valid URL: ${raw}`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Only http and https are allowed, got ${url.protocol}`);
  }

  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new Error(`Refusing to fetch internal host ${host}`);
  }

  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve ${host}`);
  }

  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new Error(`Refusing to fetch ${host} — it resolves to private address ${address}`);
    }
  }

  return url;
}

function isPrivateAddress(address: string): boolean {
  if (address.includes(":")) {
    const v6 = address.toLowerCase();
    // Loopback, unique-local (fc00::/7), link-local (fe80::/10), unspecified.
    if (v6 === "::1" || v6 === "::") return true;
    if (v6.startsWith("fc") || v6.startsWith("fd")) return true;
    if (v6.startsWith("fe8") || v6.startsWith("fe9") || v6.startsWith("fea") || v6.startsWith("feb"))
      return true;
    // IPv4-mapped, e.g. ::ffff:127.0.0.1
    const mapped = v6.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return false;
  }

  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true; // cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier NAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/** Redirect hops to follow. Enough for the usual http->https->canonical chain. */
const MAX_REDIRECTS = 5;

/**
 * Fetch with EVERY hop validated, not just the first.
 *
 * `redirect: "follow"` was the hole. `assertPublicUrl` checked the URL the agent
 * asked for, then fetch followed the chain wherever it led, so a public job page
 * that 302s to `http://169.254.169.254/latest/meta-data/` — or to anything on the
 * deploy network — was fetched, stored, and readable by the model through
 * parse_html/parse_json, from where it could reach the browser in the
 * `submit_jobs` notes. The agent picks these URLs out of untrusted pages, which is
 * exactly the threat this file claims to defend against.
 *
 * So redirects are handled here instead: `manual`, one hop at a time, with the
 * same public-address check applied to each `Location` before it is opened.
 *
 * Returns the response together with the URL it actually ended on, because the
 * requested URL is no longer necessarily where the bytes came from.
 */
export async function safeFetch(
  startUrl: URL,
  init: { method: string; headers: Record<string, string>; body?: string },
  ctx: ToolContext,
  signal: AbortSignal,
): Promise<{ response: Response; finalUrl: URL; redirects: string[] }> {
  let url = startUrl;
  const redirects: string[] = [];

  for (let hop = 0; ; hop += 1) {
    ctx.onFetch?.(url.toString());

    const response = await fetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      redirect: "manual",
      signal,
    });

    const location = response.headers.get("location");
    const isRedirect = response.status >= 300 && response.status < 400 && location;
    if (!isRedirect) return { response, finalUrl: url, redirects };

    if (hop >= MAX_REDIRECTS) {
      throw new Error(`Too many redirects (>${MAX_REDIRECTS}) starting at ${startUrl.toString()}`);
    }

    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      throw new Error(`Redirect to an unreadable location "${location}" from ${url.toString()}`);
    }

    // The whole point: re-validate before opening the next hop.
    url = await assertPublicUrl(next.toString());
    redirects.push(url.toString());

    // A 303, or a 301/302 after POST, continues as GET without the body.
    if (response.status === 303 || (init.method === "POST" && response.status !== 307 && response.status !== 308)) {
      init = { method: "GET", headers: init.headers };
    }
  }
}

export type ToolContext = { store: ResponseStore; onFetch?: (url: string) => void };

/** Dispatch a tool call. Errors are returned, never thrown, so the agent can retry. */
export async function executeTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ result: unknown; isError: boolean }> {
  try {
    switch (name) {
      case "http_request":
        return { result: await httpRequest(input, ctx), isError: false };
      case "fetch_many":
        return { result: await fetchMany(input, ctx), isError: false };
      case "extract_job_postings":
        return { result: extractJobPostings(input, ctx), isError: false };
      case "parse_html":
        return { result: parseHtml(input, ctx), isError: false };
      case "parse_json":
        return { result: parseJson(input, ctx), isError: false };
      default:
        return { result: { error: `Unknown tool: ${name}` }, isError: true };
    }
  } catch (error) {
    return {
      result: { error: error instanceof Error ? error.message : String(error) },
      isError: true,
    };
  }
}

async function httpRequest(input: Record<string, unknown>, ctx: ToolContext) {
  const rawUrl = String(input.url ?? "");
  const storeKey = String(input.store_key ?? "");
  if (!storeKey) throw new Error("store_key is required — bodies are never returned inline.");

  const url = await assertPublicUrl(rawUrl);

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
  try {
    const method = input.method === "POST" ? "POST" : "GET";
    // Providers whose schema cannot express a free-form object send this as a
    // JSON string; small models stringify it unprompted. Both are accepted.
    const extra = coerceJsonObject(input.headers) as Record<string, string>;
    const { response, finalUrl, redirects } = await safeFetch(
      url,
      {
        method,
        headers: { ...FETCH_HEADERS, ...extra },
        body: method === "POST" ? ((input.body as string) ?? undefined) : undefined,
      },
      ctx,
      abort.signal,
    );

    const text = await response.text();
    const contentType = response.headers.get("content-type");
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    const stored: StoredResponse = {
      // Where the bytes actually came from, not where we asked. `detailLinks` and
      // `extract_job_postings` resolve relative URLs against this, so recording
      // the pre-redirect URL attributed records to the wrong page.
      url: finalUrl.toString(),
      status: response.status,
      text,
      json,
      contentType,
    };
    const { truncated } = ctx.store.put(storeKey, stored);

    return {
      status: response.status,
      ok: response.ok,
      url: finalUrl.toString(),
      ...(redirects.length ? { redirected_via: redirects } : {}),
      content_type: contentType,
      stored_as: storeKey,
      text_len: text.length,
      truncated,
      json_is_present: json !== null,
      has_json_ld: /application\/ld\+json/i.test(text),
      // Whether the JSON-LD actually contains postings. A listing page can carry
      // JSON-LD that is only Organization/WebSite boilerplate (BrighterMonday's
      // does), so "has_json_ld" alone would send the agent down a dead end.
      json_ld_has_job_postings: /"@type"\s*:\s*"?JobPosting/i.test(text),
      // Candidate detail-page links, including <link rel=prerender> hints in
      // <head>. On a JS-rendered board these are often the only job URLs present
      // in the server HTML at all — no <a> tag for them exists to be selected.
      detail_links: detailLinks(text, finalUrl),
      text_preview: text.slice(0, PREVIEW_CHARS),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Job-detail URLs found in the raw HTML.
 *
 * Deliberately not restricted to `<a href>`: a JS-rendered board may ship no
 * anchor tags for its jobs at all. BrighterMonday's listing page has 450 divs,
 * zero `/listings/` anchors, and 16 `<link rel="prerender">` hints in <head> that
 * are the only job URLs in the server response.
 */
function detailLinks(html: string, pageUrl: URL): string[] {
  const found = new Set<string>();
  const patterns = [
    /<link[^>]+rel=["']prerender["'][^>]+href=["']([^"']+)["']/gi,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']prerender["']/gi,
    /href=["']([^"']*\/(?:listings?|jobs?|job|vacancy|vacancies|career|position)\/[^"'#?]+)["']/gi,
  ];

  for (const re of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) !== null && found.size < 40) {
      try {
        const resolved = new URL(match[1], pageUrl);
        if (resolved.hostname !== pageUrl.hostname) continue;
        // Skip the listing index itself and obvious non-postings.
        if (/\/(jobs?|listings?|vacancies|careers)\/?$/i.test(resolved.pathname)) continue;
        resolved.hash = "";
        found.add(resolved.toString());
      } catch {
        // Unresolvable href — skip.
      }
    }
  }
  return [...found];
}

async function fetchMany(input: Record<string, unknown>, ctx: ToolContext) {
  const urls = Array.isArray(input.urls) ? (input.urls as unknown[]).map(String) : [];
  const prefix = String(input.store_key_prefix ?? "");
  if (!prefix) throw new Error("store_key_prefix is required");
  if (urls.length === 0) throw new Error("urls is empty");

  const headers = coerceJsonObject(input.headers) as Record<string, string>;
  const capped = urls.slice(0, 20);

  // Small concurrency: fast enough to stay inside the step budget, gentle enough
  // not to hammer one host (the boards rate-limit, and the spec this design
  // follows is explicit about respecting that).
  const CONCURRENCY = 5;
  const fetched: { url: string; store_key: string; status: number; has_job_posting: boolean }[] = [];
  const failed: { url: string; error: string }[] = [];

  let cursor = 0;
  async function worker() {
    while (cursor < capped.length) {
      const index = cursor++;
      const raw = capped[index];
      const key = `${prefix}_${index}`;
      try {
        const url = await assertPublicUrl(raw);
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
        try {
          // Same per-hop validation as http_request: detail links come straight
          // off an untrusted listing page, so following their redirects blindly
          // would reopen the SSRF hole one level down.
          const { response, finalUrl } = await safeFetch(
            url,
            { method: "GET", headers: { ...FETCH_HEADERS, ...headers } },
            ctx,
            abort.signal,
          );
          const text = await response.text();
          let json: unknown = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          ctx.store.put(key, {
            url: finalUrl.toString(),
            status: response.status,
            text,
            json,
            contentType: response.headers.get("content-type"),
          });
          fetched.push({
            url: finalUrl.toString(),
            store_key: key,
            status: response.status,
            has_job_posting: /"@type"\s*:\s*"?JobPosting/i.test(text),
          });
        } finally {
          clearTimeout(timer);
        }
      } catch (error) {
        failed.push({ url: raw, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, capped.length) }, worker));
  fetched.sort((a, b) => a.store_key.localeCompare(b.store_key));

  return {
    requested: urls.length,
    fetched_count: fetched.length,
    with_job_posting: fetched.filter((f) => f.has_job_posting).length,
    store_key_prefix: prefix,
    fetched,
    failed,
  };
}

/**
 * Read schema.org JobPosting records straight out of stored bodies.
 *
 * This exists because it is both the most reliable and the cheapest path: the
 * board publishes title, company, location and a real ISO `datePosted` in its own
 * structured data, so nothing has to be inferred from markup that drifts. The
 * `datePosted` in particular is what makes the recency window trustworthy.
 */
function extractJobPostings(input: Record<string, unknown>, ctx: ToolContext) {
  const prefix = String(input.store_key_prefix ?? "");
  if (!prefix) throw new Error("store_key_prefix is required");

  // Exact key, or the `<prefix>_<n>` keys fetch_many writes. A bare startsWith
  // also swept in unrelated keys that merely began with the same letters —
  // "listing" would have matched "listing_p2" and "listing_archive" alike.
  const keys = ctx.store
    .keys()
    .filter((k) => k === prefix || new RegExp(`^${escapeRegExp(prefix)}_\\d+$`).test(k));
  if (keys.length === 0) {
    throw new Error(
      `No stored bodies start with "${prefix}". Available: ${ctx.store.keys().join(", ") || "(none)"}`,
    );
  }

  const records: Record<string, unknown>[] = [];
  const noPosting: string[] = [];

  for (const key of keys) {
    const stored = ctx.store.get(key);
    if (!stored) continue;

    const candidates: unknown[] =
      stored.json !== null ? [stored.json] : extractJsonLd(stored.text);

    const postings = candidates.flatMap((c) => collectJobPostings(c));
    if (postings.length === 0) {
      noPosting.push(key);
      continue;
    }

    for (const posting of postings) {
      records.push({
        title: str(posting.title),
        url: str(posting.url) ?? stored.url,
        company: readCompany(posting, stored.text),
        location: readLocation(posting),
        posted_text: str(posting.datePosted),
        salary_text: readSalary(posting),
        description: stripTags(str(posting.description))?.slice(0, 1200) ?? null,
        source_store_key: key,
      });
    }
  }

  return {
    scanned: keys.length,
    found: records.length,
    without_job_posting: noPosting,
    records,
  };
}

/** Walk arbitrary JSON-LD (bare object, array, or @graph) for JobPosting nodes. */
function collectJobPostings(node: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 6 || node === null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((n) => collectJobPostings(n, depth + 1));

  const obj = node as Record<string, unknown>;
  const out: Record<string, unknown>[] = [];
  const type = obj["@type"];
  if (typeof type === "string" ? /JobPosting/i.test(type) : Array.isArray(type) && type.some((t) => /JobPosting/i.test(String(t)))) {
    out.push(obj);
  }
  for (const key of ["@graph", "itemListElement", "item", "mainEntity", "hasPart"]) {
    if (key in obj) out.push(...collectJobPostings(obj[key], depth + 1));
  }
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function str(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number") return String(value);
  return null;
}

/**
 * `hiringOrganization` is often a `{"@id": "...#/schema/Organization/agency-123"}`
 * reference rather than an inline object, so fall back to resolving that node out
 * of the same document.
 */
function readCompany(posting: Record<string, unknown>, rawHtml: string): string | null {
  const org = posting.hiringOrganization;
  if (typeof org === "string") return org.trim() || null;
  if (org && typeof org === "object") {
    const direct = str((org as Record<string, unknown>).name);
    if (direct) return direct;
    const id = str((org as Record<string, unknown>)["@id"]);
    if (id) {
      for (const block of extractJsonLd(rawHtml)) {
        const resolved = findById(block, id);
        if (resolved) {
          const name = str(resolved.name);
          if (name) return name;
        }
      }
    }
  }
  return null;
}

function findById(node: unknown, id: string, depth = 0): Record<string, unknown> | null {
  if (depth > 6 || node === null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findById(n, id, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  if (obj["@id"] === id && typeof obj.name === "string") return obj;
  for (const value of Object.values(obj)) {
    const hit = findById(value, id, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function readLocation(posting: Record<string, unknown>): string | null {
  const loc = posting.jobLocation;
  const first = Array.isArray(loc) ? loc[0] : loc;
  if (!first || typeof first !== "object") return str(loc);

  const address = (first as Record<string, unknown>).address;
  if (!address || typeof address !== "object") return str((first as Record<string, unknown>).name);

  const a = address as Record<string, unknown>;
  // Case-insensitive dedupe: boards routinely set addressLocality, addressRegion
  // and addressCountry to the same value, which would otherwise read "Kenya, Kenya".
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const raw of [a.addressLocality, a.addressRegion, a.addressCountry]) {
    const value = str(raw);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(value);
  }
  return parts.length ? parts.join(", ") : null;
}

function readSalary(posting: Record<string, unknown>): string | null {
  const salary = posting.baseSalary;
  if (!salary || typeof salary !== "object") return str(salary);
  const s = salary as Record<string, unknown>;
  const currency = str(s.currency) ?? "";
  const value = s.value;
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    const min = str(v.minValue);
    const max = str(v.maxValue);
    const single = str(v.value);
    const unit = str(v.unitText) ?? "";
    const amount = min && max ? `${min} - ${max}` : (single ?? min ?? max);
    if (!amount) return null;
    return `${currency} ${amount} ${unit}`.replace(/\s+/g, " ").trim();
  }
  const flat = str(value);
  return flat ? `${currency} ${flat}`.trim() : null;
}

function stripTags(value: string | null): string | null {
  if (!value) return null;
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function requireStored(input: Record<string, unknown>, ctx: ToolContext): StoredResponse {
  const key = String(input.store_key ?? "");
  const stored = ctx.store.get(key);
  if (!stored) {
    throw new Error(
      `No stored response under "${key}". Available keys: ${ctx.store.keys().join(", ") || "(none)"}`,
    );
  }
  return stored;
}

function parseHtml(input: Record<string, unknown>, ctx: ToolContext) {
  const stored = requireStored(input, ctx);
  const selector = String(input.selector ?? "");
  if (!selector) throw new Error("selector is required");
  const limit = clampLimit(input.limit);

  const $ = cheerio.load(stored.text);
  const matches = $(selector);

  // No fields yet: the agent is still working out the structure. Return a sample
  // of text plus the child tags/classes available, which is what it needs to
  // choose per-field selectors.
  const fields = input.fields as Record<string, string> | undefined;
  if (!fields || Object.keys(fields).length === 0) {
    const sample: {
      text: string;
      links: string[];
      child_tags: string[];
    }[] = [];
    matches.slice(0, Math.min(limit, 5)).each((_, el) => {
      const $el = $(el);
      const childTags: string[] = [];
      $el.children().each((__, c) => {
        if (childTags.length >= 12) return;
        const tag = (c as unknown as { tagName?: string }).tagName ?? "?";
        const cls = $(c).attr("class");
        childTags.push(cls ? `${tag}.${cls.split(/\s+/).slice(0, 2).join(".")}` : tag);
      });
      const links: string[] = [];
      $el.find("a[href]").each((__, a) => {
        const href = $(a).attr("href");
        if (href && links.length < 3) links.push(href);
      });
      sample.push({
        text: $el.text().replace(/\s+/g, " ").trim().slice(0, 300),
        links,
        child_tags: childTags,
      });
    });

    return { match_count: matches.length, selector, sample };
  }

  const records: Record<string, string | null>[] = [];
  matches.slice(0, limit).each((_, el) => {
    const $el = $(el);
    const record: Record<string, string | null> = {};
    for (const [field, spec] of Object.entries(fields)) {
      record[field] = readField($el, spec);
    }
    records.push(record);
  });

  return { match_count: matches.length, returned: records.length, records };
}

/** `"a@href"` reads an attribute; `"h3"` reads text; `"@href"` reads off the container. */
function readField(
  $container: ReturnType<cheerio.CheerioAPI>,
  spec: string,
): string | null {
  const [rawSelector, attr] = spec.split("@");
  const sel = rawSelector.trim();
  const target = sel ? $container.find(sel).first() : $container;
  if (target.length === 0) return null;

  const value = attr ? target.attr(attr.trim()) : target.text();
  if (value === undefined || value === null) return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned || null;
}

function parseJson(input: Record<string, unknown>, ctx: ToolContext) {
  const stored = requireStored(input, ctx);
  const limit = clampLimit(input.limit);

  // A JSON body is used directly; an HTML body falls back to its JSON-LD blocks,
  // which is where job boards keep clean datePosted / hiringOrganization values.
  let root: unknown = stored.json;
  let origin = "response_body";
  if (root === null) {
    const blocks = extractJsonLd(stored.text);
    if (blocks.length === 0) {
      throw new Error(
        "Body is not JSON and contains no readable JSON-LD. Use parse_html for this page.",
      );
    }
    root = blocks.length === 1 ? blocks[0] : blocks;
    origin = "json_ld";
  }

  const path = typeof input.path === "string" ? input.path.trim() : "";
  const value = path ? walkPath(root, path) : root;
  return { origin, path: path || "(root)", ...describe(value, limit) };
}

function extractJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    try {
      out.push(JSON.parse(match[1].trim()));
    } catch {
      // A malformed block is skipped rather than failing the whole read.
    }
  }
  return out;
}

function walkPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split(".")) {
    if (current === null || current === undefined) {
      throw new Error(`Path "${path}" stops early at "${segment}" — value is null.`);
    }
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (Number.isNaN(index)) {
        throw new Error(`"${segment}" is not a valid array index in "${path}".`);
      }
      current = current[index];
    } else if (typeof current === "object") {
      current = (current as Record<string, unknown>)[segment];
    } else {
      throw new Error(`Cannot read "${segment}" from a ${typeof current} in "${path}".`);
    }
  }
  return current;
}

/** Summarise a value rather than dumping it — same reason as the body preview. */
function describe(value: unknown, limit: number) {
  if (Array.isArray(value)) {
    return {
      type: "array",
      length: value.length,
      items: value.slice(0, limit).map((item) => truncateDeep(item)),
    };
  }
  if (value !== null && typeof value === "object") {
    return {
      type: "object",
      keys: Object.keys(value as Record<string, unknown>),
      value: truncateDeep(value),
    };
  }
  return { type: typeof value, value: truncateDeep(value) };
}

function truncateDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return value.length > 600 ? `${value.slice(0, 600)}…` : value;
  }
  if (value === null || typeof value !== "object") return value;
  if (depth >= 4) return "[nested]";
  if (Array.isArray(value)) {
    return value.slice(0, 10).map((item) => truncateDeep(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
    out[key] = truncateDeep(inner, depth + 1);
  }
  return out;
}

function clampLimit(raw: unknown): number {
  const n = Number(raw);
  if (Number.isNaN(n) || n <= 0) return 25;
  return Math.min(n, 100);
}

/**
 * Verification for the agent's tool layer, response store and date parser —
 * everything in `lib/agent/` that is not the model client.
 *
 * These cover bugs that were each found by measurement rather than by reading, and
 * that a passing app would not reveal: an SSRF hole that only opens on a redirect,
 * a date parser whose answer depended on the server's timezone, and a regex whose
 * alternation bound one word tighter than the other.
 *
 * Network is faked where it needs to be (`globalThis.fetch`) so redirect chains are
 * exercised without depending on an external site. DNS is real, because resolving
 * the hop is the security check being tested.
 *
 * Run with: npx tsx scripts/check-agent-tools.ts
 */
import { safeFetch } from "@/lib/agent/tools";
import { ResponseStore } from "@/lib/agent/response-store";
import { parsePostedDate } from "@/lib/agent/parse-posted-date";
import { normalizeConversation } from "@/lib/agent/model/conversation";
import type { Message } from "@/lib/agent/model/types";

let failures = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) console.log(`  ok    ${label}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${label}\n          expected ${e}\n          actual   ${a}`);
  }
}

function checkTrue(label: string, actual: boolean, detail = "") {
  if (actual) console.log(`  ok    ${label}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${label}${detail ? `\n          ${detail}` : ""}`);
  }
}

const realFetch = globalThis.fetch;

/** Serve a scripted map of url -> response without touching the network. */
function fakeFetch(routes: Record<string, { status: number; location?: string; body?: string }>) {
  globalThis.fetch = (async (input: URL | string) => {
    const url = String(input);
    const route = routes[url];
    if (!route) throw new Error(`unexpected fetch: ${url}`);
    return new Response(route.body ?? "", {
      status: route.status,
      headers: route.location ? { location: route.location } : {},
    });
  }) as typeof fetch;
}

async function main() {
  const ctx = { store: new ResponseStore(), onFetch: () => {} };
  const init = { method: "GET", headers: {} };

  // =====================================================================
  console.log("\nSSRF: every redirect hop is re-validated");

  // A public page redirecting at cloud metadata — the case `redirect: "follow"`
  // used to sail straight through.
  fakeFetch({
    "https://example.com/jobs": {
      status: 302,
      location: "http://169.254.169.254/latest/meta-data/",
    },
    "http://169.254.169.254/latest/meta-data/": { status: 200, body: "CREDENTIALS" },
  });
  let error = "";
  try {
    await safeFetch(new URL("https://example.com/jobs"), init, ctx, new AbortController().signal);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  checkTrue("redirect to cloud metadata is refused", /private address 169\.254\.169\.254/.test(error), error);

  fakeFetch({
    "https://example.com/a": { status: 301, location: "http://10.0.0.5/internal" },
    "http://10.0.0.5/internal": { status: 200, body: "INTERNAL" },
  });
  error = "";
  try {
    await safeFetch(new URL("https://example.com/a"), init, ctx, new AbortController().signal);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  checkTrue("redirect to RFC1918 is refused", /private address 10\.0\.0\.5/.test(error), error);

  fakeFetch({
    "https://example.com/x": { status: 302, location: "http://localhost:8080/admin" },
    "http://localhost:8080/admin": { status: 200, body: "ADMIN" },
  });
  error = "";
  try {
    await safeFetch(new URL("https://example.com/x"), init, ctx, new AbortController().signal);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  checkTrue("redirect to localhost is refused", /internal host localhost/.test(error), error);

  // A legitimate chain still works, and the URL it ended on is reported.
  fakeFetch({
    "https://example.com/jobs": { status: 301, location: "https://example.com/jobs/" },
    "https://example.com/jobs/": { status: 302, location: "https://example.com/careers" },
    "https://example.com/careers": { status: 200, body: "LISTING" },
  });
  const ok = await safeFetch(
    new URL("https://example.com/jobs"),
    init,
    ctx,
    new AbortController().signal,
  );
  check("public chain followed to the end", await ok.response.text(), "LISTING");
  check("final URL reported, not the requested one", ok.finalUrl.toString(), "https://example.com/careers");
  check("hops recorded", ok.redirects, [
    "https://example.com/jobs/",
    "https://example.com/careers",
  ]);

  // An endless chain must terminate.
  fakeFetch({
    "https://example.com/loop": { status: 302, location: "https://example.com/loop" },
  });
  error = "";
  try {
    await safeFetch(new URL("https://example.com/loop"), init, ctx, new AbortController().signal);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  checkTrue("redirect loop is capped", /Too many redirects/.test(error), error);

  globalThis.fetch = realFetch;

  // =====================================================================
  console.log("\nResponseStore stays inside its byte budget");

  const store = new ResponseStore();
  const mb = (n: number) => "x".repeat(n * 1_000_000);
  for (let i = 0; i < 12; i += 1) {
    store.put(`page_${i}`, {
      url: `https://example.com/${i}`,
      status: 200,
      text: mb(4),
      json: null,
      contentType: "text/html",
    });
  }
  checkTrue(
    `total bytes capped (${(store.bytes() / 1_000_000).toFixed(0)}MB of 48MB written)`,
    store.bytes() <= 24_000_000,
  );
  checkTrue("the most recent write survives eviction", store.get("page_11") !== undefined);
  checkTrue("the oldest write was evicted", store.get("page_0") === undefined);

  const single = new ResponseStore();
  const { truncated } = single.put("big", {
    url: "https://example.com/big",
    status: 200,
    text: mb(9),
    json: null,
    contentType: "text/html",
  });
  checkTrue("an oversized single body is truncated, not dropped", truncated && single.get("big") !== undefined);

  // =====================================================================
  console.log("\nDate parsing is deterministic and refuses non-dates");

  const now = new Date("2026-08-14T21:30:00Z");
  const at = (raw: string) => parsePostedDate(raw, { now, sourceUrl: "https://x.co.ke/j" });

  // The exact string jobwebkenya.com publishes: ISO datetime, no offset.
  const noOffset = at("2026-08-14T13:52:00");
  check("offset-less datetime read as UTC", noOffset?.postedAt.toISOString(), "2026-08-14T13:52:00.000Z");
  check("...and flagged approximate", noOffset?.precision, "approximate");
  check("...with the basis recorded", noOffset?.basis, "iso:no-offset-assumed-utc");
  check("offset-bearing datetime is exact", at("2026-08-13T10:30:00Z")?.precision, "exact");
  check("date-only stays UTC midnight", at("2026-08-13")?.postedAt.toISOString(), "2026-08-13T00:00:00.000Z");

  // A future instant cannot be a publication date.
  const future = parsePostedDate("2026-08-14T23:59:00", {
    now,
    sourceUrl: "https://x.co.ke/j",
  });
  check("a future offset-less time is capped to now", future?.postedAt.toISOString(), now.toISOString());
  check("...and says so", future?.basis, "iso:no-offset-capped-to-now");

  // The mis-grouped alternation: any word ENDING in "hier" used to become yesterday.
  check("French 'fichier' is not a date", at("fichier"), null);
  check("'Voir le fichier joint' is not a date", at("Voir le fichier joint"), null);
  check("'cahier' is not a date", at("cahier"), null);
  checkTrue("real 'hier' still parses", at("hier")?.basis === "relative:yesterday");
  checkTrue("real 'yesterday' still parses", at("yesterday")?.basis === "relative:yesterday");
  checkTrue("relative days still parse", at("3 days ago")?.basis === "relative:3 days");
  check("an empty string is not a date", at(""), null);
  check("a deadline alone is not a posting date", at("Deadline: 24 August 2026"), null);

  // =====================================================================
  console.log("\nConversation normalisation (what every provider 400s on)");

  const withEmptyAssistant: Message[] = [
    { role: "user", content: "read the page" },
    { role: "assistant", content: [] },
    { role: "user", content: "You did not call a tool..." },
  ];
  check(
    "empty assistant turn dropped and the two user turns merged",
    normalizeConversation(withEmptyAssistant),
    [{ role: "user", content: "read the page\nYou did not call a tool..." }],
  );

  check(
    "a thinking-only turn counts as empty",
    normalizeConversation([
      { role: "user", content: "go" },
      { role: "assistant", content: [{ type: "thinking", thinking: "hmm" }] },
      { role: "user", content: "again" },
    ]),
    [{ role: "user", content: "go\nagain" }],
  );

  check(
    "whitespace-only text turn counts as empty",
    normalizeConversation([
      { role: "user", content: "go" },
      { role: "assistant", content: [{ type: "text", text: "   " }] },
    ]),
    [{ role: "user", content: "go" }],
  );

  const toolPairing: Message[] = [
    { role: "user", content: "go" },
    {
      role: "assistant",
      content: [{ type: "tool_use", id: "c1", name: "http_request", input: { url: "u" } }],
    },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "{}" }] },
    { role: "user", content: [{ type: "text", text: "[2 steps left]" }] },
  ];
  const paired = normalizeConversation(toolPairing);
  check("tool turns preserved, trailing user turns merged", paired.length, 3);
  check(
    "the tool_result stays with its call and keeps its id",
    (paired[2].content as { type: string; tool_use_id?: string }[]).map((b) => [b.type, b.tool_use_id ?? null]),
    [["tool_result", "c1"], ["text", null]],
  );
  check(
    "assistant tool_use untouched",
    (paired[1].content as { type: string }[]).map((b) => b.type),
    ["tool_use"],
  );

  check("a genuinely alternating conversation is unchanged", normalizeConversation([
    { role: "user", content: "a" },
    { role: "assistant", content: "b" },
    { role: "user", content: "c" },
  ]).length, 3);

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  globalThis.fetch = realFetch;
  console.error(error);
  process.exitCode = 1;
});

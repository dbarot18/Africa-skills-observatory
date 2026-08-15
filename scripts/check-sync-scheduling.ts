/**
 * Verifies the tier-1 -> tier-2 -> tier-3 scheduling in `lib/sync-jobs.ts`.
 *
 * The bug this guards against was purely one of ORDERING, not of logic: the old
 * code awaited every tier-1 source before starting any AI fallback, so the
 * fallback for a source whose API key failed in the first second did not start
 * until Freehire finished paging ~11,500 records fifteen minutes later. In
 * production that could push the whole AI tier past the GitHub Actions budget,
 * and the symptom was indistinguishable from a broken parser.
 *
 * Ordering is the one thing a real sync makes hardest to observe — it takes
 * fifteen minutes and hits thirteen live boards — so `runTieredSync` takes its
 * sources and its fallback function as parameters and this drives it with fakes
 * on a millisecond timescale.
 *
 * Run with: npx tsx scripts/check-sync-scheduling.ts
 */
import { runTieredSync } from "@/lib/sync-jobs";

type Outcome = { source: string; inserted: number; updated: number; errors?: string[] };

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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main() {
  // ---------------------------------------------------------------------
  console.log("\nA fast failing source does not wait for a slow succeeding one");

  const started = Date.now();
  const log: { event: string; at: number }[] = [];
  const note = (event: string) => log.push({ event, at: Date.now() - started });

  const SLOW_MS = 600;

  let result = await runTieredSync({
    limit: 10,
    concurrency: 2,
    sources: [
      {
        // Stands in for Adzuna: an unconfigured key, failing immediately.
        key: "fastFail",
        run: async () => {
          note("tier1:fastFail:done");
          return { source: "FastFail", inserted: 0, updated: 0, errors: ["key not configured"] };
        },
      },
      {
        // Stands in for Freehire: slow, and it succeeds, so it gets no fallback.
        key: "slowOk",
        run: async () => {
          await sleep(SLOW_MS);
          note("tier1:slowOk:done");
          return { source: "SlowOk", inserted: 1913, updated: 6890 };
        },
      },
    ],
    runFallback: async (name) => {
      note(`tier2:${name}:start`);
      await sleep(50);
      note(`tier2:${name}:done`);
      return { source: `AI Parser (${name})`, inserted: 5, updated: 0 };
    },
    runManual: async () => {
      note("tier3:start");
      return { source: "AI Parser", inserted: 0, updated: 0 };
    },
  });

  const at = (event: string) => log.find((entry) => entry.event === event)?.at ?? -1;

  checkTrue(
    "tier-2 fallback starts before the slow source finishes",
    at("tier2:FastFail:start") >= 0 && at("tier2:FastFail:start") < at("tier1:slowOk:done"),
    `fallback at ${at("tier2:FastFail:start")}ms, slow source at ${at("tier1:slowOk:done")}ms`,
  );
  checkTrue(
    "...and finishes before it too",
    at("tier2:FastFail:done") < at("tier1:slowOk:done"),
    `fallback done ${at("tier2:FastFail:done")}ms vs slow ${at("tier1:slowOk:done")}ms`,
  );
  checkTrue(
    "tier 3 does not wait for tier 1 at all",
    at("tier3:start") < 50,
    `tier 3 started at ${at("tier3:start")}ms`,
  );
  check(
    "no fallback for the source that produced rows",
    log.filter((e) => e.event.startsWith("tier2:")).map((e) => e.event),
    ["tier2:FastFail:start", "tier2:FastFail:done"],
  );
  check("totals include tier 1 + tier 2 + tier 3", [result.results.length, sum(result.results)], [
    4,
    { inserted: 1918, updated: 6890 },
  ]);
  check("fallbacks reported separately", result.fallbacks.map((f) => f.source), [
    "AI Parser (FastFail)",
  ]);

  // ---------------------------------------------------------------------
  console.log("\nConcurrency is capped");

  let active = 0;
  let peak = 0;

  result = await runTieredSync({
    limit: 10,
    concurrency: 2,
    sources: Array.from({ length: 6 }, (_, i) => ({
      key: `empty${i}`,
      run: async () => ({ source: `Empty${i}`, inserted: 0, updated: 0 }),
    })),
    runFallback: async (name) => {
      active += 1;
      peak = Math.max(peak, active);
      await sleep(40);
      active -= 1;
      return { source: `AI Parser (${name})`, inserted: 1, updated: 0 };
    },
    runManual: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await sleep(40);
      active -= 1;
      return { source: "AI Parser", inserted: 0, updated: 0 };
    },
  });

  check("all six fallbacks ran", result.fallbacks.length, 6);
  checkTrue(`peak concurrent model runs <= 2 (was ${peak})`, peak <= 2);
  checkTrue("...and more than one ran at a time, so it is not serial", peak > 1);

  // ---------------------------------------------------------------------
  console.log("\nFailures are contained");

  result = await runTieredSync({
    limit: 10,
    concurrency: 2,
    sources: [
      {
        key: "thrower",
        run: async () => {
          throw new Error("source exploded");
        },
      },
      { key: "ok", run: async () => ({ source: "Ok", inserted: 3, updated: 0 }) },
      { key: "empty", run: async () => ({ source: "Empty", inserted: 0, updated: 0 }) },
    ],
    runFallback: async (name) => {
      if (name === "Empty") throw new Error("model unreachable");
      return null;
    },
    runManual: async () => ({ source: "AI Parser", inserted: 0, updated: 0 }),
  });

  check(
    "a throwing source is skipped, the rest still land",
    result.results.map((r) => r.source).sort(),
    ["AI Parser", "Empty", "Ok"],
  );
  check("a throwing fallback does not abort the sync", sum(result.results), {
    inserted: 3,
    updated: 0,
  });

  // ---------------------------------------------------------------------
  console.log("\nMulti-outcome sources (one fetch, two boards)");

  result = await runTieredSync({
    limit: 10,
    concurrency: 2,
    sources: [
      {
        // syncAfricanJobBoards is the real case: one pass, two SyncRun rows.
        key: "africanBoards",
        run: async () => [
          { source: "BrighterMonday", inserted: 0, updated: 0 },
          { source: "Jobberman", inserted: 4, updated: 1 },
        ],
      },
    ],
    runFallback: async (name) => ({ source: `AI Parser (${name})`, inserted: 2, updated: 0 }),
    runManual: async () => ({ source: "AI Parser", inserted: 0, updated: 0 }),
  });

  check(
    "only the empty board of the pair gets a fallback",
    result.fallbacks.map((f) => f.source),
    ["AI Parser (BrighterMonday)"],
  );
  check("both boards recorded by name", [...result.byName.keys()].sort(), [
    "BrighterMonday",
    "Jobberman",
  ]);

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  if (failures > 0) process.exitCode = 1;
}

function sum(results: Outcome[]) {
  return {
    inserted: results.reduce((n, r) => n + r.inserted, 0),
    updated: results.reduce((n, r) => n + r.updated, 0),
  };
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

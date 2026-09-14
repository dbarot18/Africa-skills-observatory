import { unstable_cache } from "next/cache";
import { getDashboardData, type CountryFilter } from "@/lib/dashboard-data";

/**
 * Cached entry point for the page aggregator.
 *
 * `getDashboardData` issues 17 Prisma calls directly and more through its
 * helpers, arranged in FIVE sequential `Promise.all` stages — each stage waits
 * for the one before it, so a page render is five round-trip waves to Neon in
 * us-east-2, not one. Measured against production from a build: 3.0s for the
 * overview, 3.5s for salary, 4.2s for employers. Every page but `/jobs` and
 * `/sources` paid that on EVERY navigation, because nothing cached the result
 * and the queries do not change between two clicks a second apart.
 *
 * They barely change between two clicks a fortnight apart either. The sync
 * workflow runs on the 1st and 16th, so the underlying rows move twice a month;
 * re-deriving the same aggregate on every request bought freshness that does not
 * exist. A one-hour window is far tighter than the data's own cadence and turns
 * repeat navigation into a memory read.
 *
 * Keyed by country because that is the only input: `?country=` selects the
 * filter and every panel on the page reads the same value, so two countries must
 * not share an entry.
 *
 * Time-based rather than tag-based invalidation, deliberately. The sync runs in
 * GitHub Actions against the database directly — a separate process from the web
 * server, with no way to call `revalidateTag`. A tag here would look like
 * invalidation-on-write while never actually firing, which is worse than an
 * honest TTL. The tag is still attached so a future in-process writer, or a
 * manual revalidate route, has something to target.
 *
 * Safe to cache because the payload is already JSON: `postedAt` is serialised
 * with `.toISOString()` at the query boundary, so nothing here depends on a
 * `Date` instance surviving the cache.
 */
export const DASHBOARD_CACHE_TAG = "dashboard-data";

/** One hour. The data behind it changes twice a month. */
const REVALIDATE_SECONDS = 60 * 60;

export function getCachedDashboardData(country: CountryFilter = "All Countries") {
  // The cache key has to include the country: `unstable_cache` keys on the
  // function's own arguments only when they are part of the closure it is given,
  // so the country is passed through keyParts as well as the inner call.
  return unstable_cache(
    () => getDashboardData(country),
    ["dashboard-data", country],
    { revalidate: REVALIDATE_SECONDS, tags: [DASHBOARD_CACHE_TAG] },
  )();
}

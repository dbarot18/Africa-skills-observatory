/**
 * Shown while a dashboard route's data is still being fetched.
 *
 * Without this file a navigation blocks: Next waits for the server component to
 * resolve before it paints anything, so clicking a sidebar link left the PREVIOUS
 * page on screen, unchanged and unmarked, for the whole render. Measured at 3.0
 * to 4.2 seconds against production. Nothing indicated the click had registered,
 * so the reasonable reading was that the link was broken, and the reasonable
 * response was to click it again — starting a second render.
 *
 * A `loading.tsx` makes the route boundary a Suspense boundary, so the shell
 * paints immediately and the page streams in behind it. It does not make the
 * query faster — `lib/dashboard-cache.ts` does that — but the two fix different
 * halves of the same complaint: caching removes the wait on repeat visits, this
 * removes the silence on the first one.
 *
 * Deliberately a skeleton of the layout rather than a spinner. The panels are a
 * KPI row above a chart grid on every page here, so holding that shape keeps the
 * content from jumping when it arrives.
 */
export default function Loading() {
  return (
    <div className="animate-pulse space-y-5" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>

      {/* KPI row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="dashboard-card p-5">
            <div className="h-3 w-24 bg-[var(--hair)]" />
            <div className="mt-3 h-7 w-28 bg-[var(--hair)]" />
            <div className="mt-3 h-8 w-full bg-[var(--hair)] opacity-60" />
          </div>
        ))}
      </div>

      {/* Chart grid */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="dashboard-card p-5 lg:col-span-8">
          <div className="h-3 w-40 bg-[var(--hair)]" />
          <div className="mt-4 h-64 w-full bg-[var(--hair)] opacity-60" />
        </div>
        <div className="dashboard-card p-5 lg:col-span-4">
          <div className="h-3 w-32 bg-[var(--hair)]" />
          <div className="mt-4 h-64 w-full bg-[var(--hair)] opacity-60" />
        </div>
      </div>
    </div>
  );
}

import { Loader2 } from "lucide-react";

/**
 * Shown while a dashboard route's data is still being fetched.
 *
 * Without this file a navigation blocks: Next paints nothing until the server
 * component resolves, so clicking a sidebar link left the PREVIOUS page on
 * screen, unchanged and unmarked, for the whole render — indistinguishable from
 * a dead link, and the natural response was to click again and start a second
 * render. `lib/dashboard-cache.ts` removes that wait on repeat visits; this
 * removes the silence on the first one.
 *
 * A spinner rather than a skeleton. The skeleton that was here first drew the
 * KPI row and chart grid as grey blocks, which at a glance read as a page that
 * had finished loading and found no data — the one reading this project can
 * least afford, since an empty panel here is supposed to mean "no value for this
 * country" (rule 5). A spinner cannot be mistaken for content.
 *
 * `Loader2` with `animate-spin` is what the rest of the app already uses for
 * this — the sync button, the copilot, the parser, the report downloads — so the
 * gesture is the same everywhere. It is drawn in `--accent-ink` on `--page`, so
 * it follows the dark/light toggle without a second definition.
 */
export default function Loading() {
  return (
    <div
      className="flex min-h-[60vh] flex-col items-center justify-center gap-3"
      aria-busy="true"
      aria-live="polite"
    >
      <Loader2
        className="h-7 w-7 animate-spin text-[var(--accent-ink)]"
        strokeWidth={1.5}
        aria-hidden
      />
      <p className="font-heading text-[11px] uppercase tracking-[0.16em] text-slate-500">
        Loading
      </p>
    </div>
  );
}

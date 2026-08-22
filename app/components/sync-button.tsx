"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, RefreshCw, XCircle } from "lucide-react";

type SyncResult = {
  ok: boolean;
  /** "dispatched" = queued in GitHub Actions, "inline" = ran here, "cooldown" = refused. */
  mode?: "dispatched" | "inline" | "cooldown";
  message?: string;
  inserted?: number;
  updated?: number;
  runsUrl?: string;
  error?: string;
};

/**
 * Ceiling on how long to wait for a reply. In production the route dispatches a
 * workflow and answers in under a second; this only bites when something
 * upstream is wedged, and without it the button spun indefinitely with no way
 * for the user to tell a slow sync from a dead one.
 */
const REQUEST_TIMEOUT_MS = 30_000;

export function SyncButton() {
  const router = useRouter();
  const [isSyncing, setIsSyncing] = useState(false);
  const [status, setStatus] = useState<"idle" | "ok" | "error">("idle");
  const [detail, setDetail] = useState<string | null>(null);
  const [runsUrl, setRunsUrl] = useState<string | null>(null);

  async function syncNow() {
    setIsSyncing(true);
    setStatus("idle");
    setDetail(null);
    setRunsUrl(null);
    const abort = new AbortController();
    const timer = window.setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch("/api/sync", { method: "POST", signal: abort.signal });
      const data = (await res.json()) as SyncResult;
      if (!res.ok || !data.ok) {
        setStatus("error");
        setDetail(data.message ?? data.error ?? "Sync failed");
        return;
      }
      setStatus("ok");
      if (data.mode === "dispatched") {
        // Nothing has changed in the database yet, so refreshing would only
        // re-render the same numbers and imply the sync had finished.
        setDetail(data.message ?? "Sync started in the background.");
        setRunsUrl(data.runsUrl ?? null);
        return;
      }
      const parts = [
        typeof data.inserted === "number" ? `${data.inserted} new` : null,
        typeof data.updated === "number" ? `${data.updated} updated` : null,
      ].filter(Boolean);
      setDetail(parts.length ? parts.join(" · ") : "Jobs refreshed");
      router.refresh();
    } catch (err) {
      setStatus("error");
      setDetail(
        err instanceof DOMException && err.name === "AbortError"
          ? "Timed out waiting for the server. The sync may still be running."
          : err instanceof Error
            ? err.message
            : "Network error",
      );
    } finally {
      window.clearTimeout(timer);
      setIsSyncing(false);
      window.setTimeout(() => {
        setStatus("idle");
        setDetail(null);
        setRunsUrl(null);
      }, 12000);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        // Form-filler extensions (LastPass, 1Password, Dashlane and similar) stamp
        // an fdprocessedid attribute onto buttons before React hydrates, which
        // React reports as a server/client mismatch. The markup is correct —
        // verified in a clean browser, where no such attribute appears and the
        // console is silent — so this suppresses a warning caused by a third
        // party mutating the DOM, not a real mismatch. Scoped to this element,
        // so genuine mismatches elsewhere still surface.
        suppressHydrationWarning
        type="button"
        onClick={syncNow}
        disabled={isSyncing}
        aria-busy={isSyncing}
        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
      >
        <RefreshCw className={`h-4 w-4 ${isSyncing ? "animate-spin" : ""}`} />
        {isSyncing ? "Syncing…" : "Sync jobs"}
      </button>
      {status === "ok" && detail && (
        <p className="flex max-w-[14rem] items-start gap-1 text-[11px] text-emerald-600" role="status">
          <CheckCircle2 className="mt-px h-3 w-3 shrink-0" />
          <span>
            {detail}
            {runsUrl && (
              <>
                {" "}
                <a
                  href={runsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2 hover:text-emerald-700"
                >
                  View run
                </a>
              </>
            )}
          </span>
        </p>
      )}
      {status === "error" && detail && (
        <p className="flex max-w-[14rem] items-center gap-1 text-[11px] text-rose-600" role="alert">
          <XCircle className="h-3 w-3 shrink-0" />
          {detail}
        </p>
      )}
    </div>
  );
}

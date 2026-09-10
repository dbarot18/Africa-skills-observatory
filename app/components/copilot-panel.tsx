"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Bot, Maximize2, X } from "lucide-react";
import { CopilotContent } from "@/app/components/copilot-content";

/**
 * The AI Copilot, docked to the side of every dashboard page.
 *
 * A panel rather than only a page because the questions people ask are about
 * whatever they are currently looking at — "why is that share so high?" only makes
 * sense next to the chart that raised it. It reads the live country filter from the
 * URL, so the panel is always scoped to the same slice as the page behind it, and
 * re-scopes when the filter changes.
 *
 * This file is now just the frame: the conversation itself lives in
 * `copilot-content.tsx`, shared with `/copilot`. That page exists for the sessions
 * the dock is wrong for — reading a long trace, or comparing several answers — and
 * sharing one component is what keeps the two from drifting.
 *
 * Everything displayed is produced the same way as on any other surface: figures
 * come from metric tools and are verified before they are shown, and questions
 * outside this dataset are refused before a model is called. See
 * `lib/copilot/verify.ts` and `lib/copilot/scope.ts`.
 */

const MIN_WIDTH = 380;
const MAX_WIDTH = 860;
const DEFAULT_WIDTH = 468;
const WIDTH_KEY = "copilot-panel-width";

export function CopilotPanel() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const country = searchParams.get("country") ?? "All Countries";

  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState(() => {
    if (typeof window === "undefined") return DEFAULT_WIDTH;
    try {
      const stored = window.localStorage.getItem(WIDTH_KEY);
      const parsed = stored ? Number(stored) : NaN;
      return Number.isFinite(parsed)
        ? Math.min(Math.max(parsed, MIN_WIDTH), MAX_WIDTH)
        : DEFAULT_WIDTH;
    } catch {
      return DEFAULT_WIDTH;
    }
  });
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const restoreFocusTo = useRef<HTMLElement | null>(null);

  const commitWidth = useCallback((next: number) => {
    const clamped = Math.min(Math.max(next, MIN_WIDTH), MAX_WIDTH);
    setWidth(clamped);
    window.localStorage.setItem(WIDTH_KEY, String(clamped));
  }, []);

  // Drag to resize. Listeners live on the window so the pointer can leave the
  // 6px handle mid-drag without the resize stopping.
  useEffect(() => {
    if (!dragging) return;
    const onMove = (event: MouseEvent) => commitWidth(window.innerWidth - event.clientX);
    const onUp = () => setDragging(false);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    document.body.style.userSelect = "none";
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.userSelect = "";
    };
  }, [dragging, commitWidth]);

  // Escape closes, matching every other overlay on the site. Cmd/Ctrl+K toggles,
  // which is what anyone who has used a command palette will try first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((prior) => !prior);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Return focus to the launcher on close, so keyboard users are not dropped at
  // the top of the document.
  useEffect(() => {
    if (open) {
      restoreFocusTo.current = document.activeElement as HTMLElement | null;
    } else {
      restoreFocusTo.current?.focus?.();
    }
  }, [open]);

  // The dock is redundant on the copilot's own page — two copies of the same
  // conversation on one screen, with separate histories, is a trap.
  if (pathname === "/copilot") return null;

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg transition hover:bg-blue-700"
          aria-label="Open the AI Copilot panel"
          title="Open the AI Copilot (⌘K)"
        >
          <Bot className="h-4 w-4" aria-hidden />
          AI Copilot
        </button>
      )}

      {/* Backdrop only below xl: on a wide screen the dashboard stays usable
          beside the panel, which is the point of docking it. */}
      {open && (
        <button
          type="button"
          aria-label="Close the AI Copilot panel"
          className="fixed inset-0 z-40 bg-slate-900/30 xl:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-label="AI Copilot"
        style={{ width: open ? `min(100vw, ${width}px)` : undefined }}
        className={`fixed inset-y-0 right-0 z-50 flex max-w-full flex-col border-l border-slate-200 bg-white shadow-xl transition-transform duration-200 ${
          open ? "translate-x-0" : "w-full max-w-md translate-x-full"
        }`}
        aria-hidden={!open}
      >
        {/* Resize handle. Hidden below xl, where the panel is full-width anyway. */}
        <div
          onMouseDown={() => setDragging(true)}
          onDoubleClick={() => commitWidth(DEFAULT_WIDTH)}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel"
          title="Drag to resize · double-click to reset"
          className="absolute inset-y-0 left-0 hidden w-1.5 cursor-col-resize bg-transparent transition hover:bg-blue-200 xl:block"
        />

        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Bot className="h-4 w-4 text-blue-600" aria-hidden />
              AI Copilot
            </p>
            <p className="truncate text-[11px] text-slate-500">Scoped to {country}</p>
          </div>
          <div className="flex items-center gap-0.5">
            <Link
              href={`/copilot${country !== "All Countries" ? `?country=${encodeURIComponent(country)}` : ""}`}
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              aria-label="Open the copilot as a full page"
              title="Open as a full page"
            >
              <Maximize2 className="h-4 w-4" aria-hidden />
            </Link>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close panel"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>

        {/* Mounted only while open, so an unopened panel costs no insight query. */}
        {open && <CopilotContent country={country} pathname={pathname} compact autoFocus />}
      </aside>
    </>
  );
}

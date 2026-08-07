"use client";

import { useId, useState } from "react";
import { Info } from "lucide-react";

/**
 * An "i" affordance that reveals a caveat on hover or focus.
 *
 * This dashboard's honesty rules mean almost every number ships with a
 * qualification — what it excludes, what unit it is in, why it is null. Printed
 * in full those blocks are longer than the figures they describe and get
 * skipped, which defeats the point. Keeping the headline short and the detail
 * one hover away means the caveat is still attached to the number rather than
 * dropped.
 *
 * Not a native `title` attribute: those are ~1s delayed, unstyled, and never
 * appear on keyboard focus or touch. This opens on hover AND focus, so it is
 * reachable by tab, and is announced via aria-describedby.
 */
export function InfoTip({
  label,
  children,
  align = "left",
}: {
  /** What the tooltip is about, for screen readers, e.g. "About posting volume". */
  label: string;
  children: React.ReactNode;
  align?: "left" | "right";
}) {
  const id = useId();
  const [open, setOpen] = useState(false);

  return (
    <span className="relative inline-flex align-middle">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 transition hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        // Tap toggles on touch devices, where hover does not exist.
        onClick={() => setOpen((v) => !v)}
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className={`absolute bottom-full z-30 mb-1.5 w-72 rounded-lg border border-slate-200 bg-white p-3 text-xs font-normal leading-relaxed text-slate-600 shadow-lg ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {children}
        </span>
      )}
    </span>
  );
}

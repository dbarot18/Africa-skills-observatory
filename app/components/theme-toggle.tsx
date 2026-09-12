"use client";

import { Moon, Sun } from "lucide-react";
import { setTheme, useTheme, type Theme } from "@/lib/theme";

/**
 * The design's header control: two square segments in one hairline box, the
 * active one filled with the accent. Not an icon that toggles — the design
 * shows both states, so the reader can see which one they are in without
 * decoding a glyph.
 */
export function ThemeToggle() {
  const theme = useTheme();

  const segment = (value: Theme, label: string, Icon: typeof Moon) => (
    <button
      type="button"
      aria-pressed={theme === value}
      onClick={() => setTheme(value)}
      /*
       * Form-filler browser extensions stamp their own attribute (e.g.
       * `fdprocessedid`) onto buttons before React hydrates, which React
       * reports as an attribute mismatch on exactly these two elements. Nothing
       * about this markup is non-deterministic — the suppression covers only
       * that injected attribute, on these buttons, and hides no state of ours.
       */
      suppressHydrationWarning
      className={`flex items-center gap-1.5 whitespace-nowrap border-l border-[var(--hair)] px-2.5 py-[5px] font-heading text-[13px] tracking-[0.04em] transition first:border-l-0 ${
        theme === value
          ? "bg-blue-600 text-onaccent"
          : "text-slate-500 hover:bg-[var(--hover)] hover:text-slate-900"
      }`}
    >
      <Icon className="h-[15px] w-[15px]" strokeWidth={1.5} />
      {label}
    </button>
  );

  return (
    <div className="flex border border-[var(--hair)]" role="group" aria-label="Theme">
      {segment("dark", "Dark", Moon)}
      {segment("light", "Light", Sun)}
    </div>
  );
}

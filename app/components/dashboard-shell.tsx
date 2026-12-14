"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, useCallback } from "react";
import { ExternalLink, Menu, X } from "lucide-react";
import { EXTERNAL_NAV_ITEMS, NAV_ITEMS, PAGE_META } from "@/lib/nav";
import { CountryFilter } from "@/app/components/country-filter";
import { SyncButton } from "@/app/components/sync-button";
import { CopilotPanel } from "@/app/components/copilot-panel";
import { ThemeToggle } from "@/app/components/theme-toggle";
import { BrandMark } from "@/app/components/brand-mark";
import { SiteFooter } from "@/app/components/site-footer";

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selectedCountry = searchParams.get("country") ?? "All Countries";
  const meta = PAGE_META[pathname] ?? PAGE_META["/"];
  // The drawer is keyed to the route it was opened on, so a navigation closes it
  // without an effect. A setState-in-effect reset renders one frame of the new
  // route with the drawer still open, and trips React's cascading-render rule.
  const routeKey = `${pathname}?${searchParams.toString()}`;
  const [openOnRoute, setOpenOnRoute] = useState<string | null>(null);
  const mobileOpen = openOnRoute === routeKey;
  const setMobileOpen = useCallback(
    (next: boolean) => setOpenOnRoute(next ? routeKey : null),
    [routeKey],
  );


  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  const qs = searchParams.toString();

  return (
    <div className="flex min-h-screen">
      {/* First focusable thing on the page, ahead of the sidebar links that
          otherwise stand between a keyboard user and the content on every
          route. */}
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {mobileOpen && (
        <button
          type="button"
          aria-label="Close menu"
          // Not a slate utility: the slate scale is inverted for the dark
          // ground, so a scrim has to name the ink colour it dims with.
          className="fixed inset-0 z-40 bg-[rgba(6,10,14,0.6)] lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* The sidebar is the design's own: a flat darker ground, no logo tile, a
          condensed wordmark, and an accent rule on the active item's left edge
          rather than a filled pill. */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-58 flex-col border-r border-(--hair) bg-(--sb) transition-transform duration-200 lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-(--hair) p-(--space-4)">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark className="h-9 w-9 shrink-0" />
            <div className="flex min-w-0 flex-col gap-0.75 leading-[1.1]">
              <span className="font-heading text-[17px] font-bold text-slate-900">
                Skills Observatory
              </span>
              <span className="text-[10px] uppercase tracking-[0.16em] text-slate-500">
                Africa Workforce Insights
              </span>
            </div>
          </div>
          <button
            type="button"
            className="p-1 text-slate-500 hover:bg-(--hover) hover:text-slate-900 lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-(--space-3)">
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href;
            const href = qs ? `${item.href}?${qs}` : item.href;
            return (
              <Link
                key={item.href}
                href={href}
                className={`sidebar-link ${active ? "active" : ""}`}
                onClick={() => setMobileOpen(false)}
              >
                <item.icon className="h-4.5 w-4.5 shrink-0" strokeWidth={1.5} />
                {item.label}
              </Link>
            );
          })}
          <div className="mx-(--space-4) my-(--space-2) border-t border-(--hair)" />
          {/* The other two apps: a plain link in a new tab, without the country
              query string (lib/nav.ts EXTERNAL_NAV_ITEMS). */}
          {EXTERNAL_NAV_ITEMS.map((item) => (
            <a
              key={item.label}
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              className="sidebar-link"
              onClick={() => setMobileOpen(false)}
            >
              <item.icon className="h-4.5 w-4.5 shrink-0" strokeWidth={1.5} />
              {item.label}
              <ExternalLink className="ml-auto h-3.5 w-3.5 shrink-0 opacity-60" strokeWidth={1.5} aria-label="opens in a new tab" />
            </a>
          ))}
        </nav>

        <div className="border-t border-(--hair) p-(--space-4) text-[12px] text-slate-500">
          <p>Country filter is in the top header and applies to every page.</p>
          <Link
            href="/sources"
            className="mt-2 inline-block text-(--accent-ink) hover:underline"
          >
            Verify data sources →
          </Link>
        </div>
      </aside>

      <div className="flex min-h-screen min-w-0 flex-1 flex-col lg:ml-58">
        {/* The design's header is one flat 56px rule — no card, no blur, no
            shadow — with the page name set as a condensed wordmark and its
            subtitle running alongside it rather than beneath. */}
        <header className="sticky top-0 z-20 border-b border-(--hair) bg-(--page) px-4 py-3 sm:px-(--space-6)">
          <div className="flex flex-wrap items-center gap-(--space-4)">
            <button
              type="button"
              className="border border-(--hair) p-2 text-slate-600 hover:bg-(--hover) lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.25 gap-y-0.5">
              <h1 className="font-heading text-[19px] font-bold text-slate-900">{meta.title}</h1>
              <p className="min-w-0 text-[13px] text-slate-500">{meta.subtitle}</p>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <ThemeToggle />
              <CountryFilter />
              <SyncButton />
            </div>
          </div>
          {selectedCountry !== "All Countries" && (
            <p className="mt-1.5 text-xs text-(--accent-ink)">
              Showing data for <strong>{selectedCountry}</strong> only
            </p>
          )}
        </header>
        {/* The Spatial Atlas is a full-bleed canvas: it carries its own chrome,
            legend and dark ground, so the page padding that suits card layouts
            framed it in a light margin with a dead strip beneath — the canvas
            stopped short of the viewport and the page did not scroll to fill it.
            That route gets the whole area under the header instead, and the
            canvas grows into it as a flex child rather than guessing a height
            from `calc(100vh - …)`, which has to be re-guessed whenever the
            header changes. Every other page keeps the card padding. */}
        {/* `flex-1` on both branches so main always fills the column below the
            header. The atlas needs it so its canvas can grow into the space;
            every other route needs it so a short page — a loading state, an
            empty state — can centre against the real content area rather than
            against its own height. */}
        <main
          id="main-content"
          tabIndex={-1}
          className={
            pathname === "/atlas"
              ? "flex min-h-0 flex-1 flex-col"
              : "flex-1 space-y-5 p-4 sm:p-6"
          }
        >
          {children}
        </main>
        <SiteFooter />
      </div>

      {/* Docked beside every page: questions are usually about whatever chart is
          on screen, and the panel reads the same country filter the page uses. */}
      <CopilotPanel />
    </div>
  );
}

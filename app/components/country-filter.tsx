"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Check, ChevronDown, Search } from "lucide-react";
import { COUNTRIES, COUNTRY_FLAGS } from "@/lib/constants";

export function CountryFilter() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selected = searchParams.get("country") ?? "All Countries";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  /**
   * Closes the menu and puts focus back on the button that opened it.
   *
   * Without the focus move, dismissing the menu drops focus onto <body>, and the
   * next Tab restarts from the top of the document — so a keyboard user who
   * opened the filter, changed their mind and pressed Escape lands back at the
   * skip link. The pointer path never shows this because a mouse user's focus
   * was never in the menu to begin with.
   */
  function close({ refocus }: { refocus: boolean }) {
    setOpen(false);
    setQuery("");
    if (refocus) triggerRef.current?.focus();
  }

  const filteredCountries = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return COUNTRIES;
    return COUNTRIES.filter((country) =>
      country.toLocaleLowerCase().includes(normalizedQuery),
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();

    function closeOnOutsideClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }

    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  function onChange(country: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (country === "All Countries") {
      params.delete("country");
    } else {
      params.set("country", country);
    }
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
    close({ refocus: true });
  }

  return (
    <div
      ref={containerRef}
      className="relative"
      // Escape on the CONTAINER, not just on the search input. Previously only
      // the input handled it, so a user who tabbed down into the list had no way
      // out but to tab through all 54 countries.
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close({ refocus: true });
        }
      }}
    >
      <label id="country-filter-label" className="sr-only">
        Filter by country
      </label>
      <button
        // Form-filler extensions (LastPass, 1Password, Dashlane and similar) stamp
        // an fdprocessedid attribute onto buttons before React hydrates, which
        // React reports as a server/client mismatch. The markup is correct —
        // verified in a clean browser, where no such attribute appears and the
        // console is silent — so this suppresses a warning caused by a third
        // party mutating the DOM, not a real mismatch. Scoped to this element,
        // so genuine mismatches elsewhere still surface.
        suppressHydrationWarning
        ref={triggerRef}
        type="button"
        aria-labelledby="country-filter-label"
        // A disclosure, not a listbox. `role="listbox"` commits the widget to
        // the listbox keyboard model — roving tabindex, arrow-key navigation and
        // aria-activedescendant — and this menu implements none of that: its
        // options are ordinary buttons reached with Tab. Announcing a model the
        // widget does not honour leaves a screen-reader user pressing arrow keys
        // that do nothing, which is worse than announcing the simpler truth.
        aria-haspopup="true"
        aria-controls="country-filter-menu"
        aria-expanded={open}
        onClick={() => (open ? close({ refocus: false }) : setOpen(true))}
        className="flex min-w-52 items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm transition hover:border-slate-300 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
      >
        <span className="truncate">
          {selected === "All Countries"
            ? "🌍 All Countries"
            : `${COUNTRY_FLAGS[selected] ?? ""} ${selected}`}
        </span>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500">
              <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  // Escape is handled on the container now, so it works from the
                  // option buttons too; handling it here as well would run the
                  // close twice.
                  if (event.key === "Enter" && filteredCountries.length === 1) {
                    onChange(filteredCountries[0]);
                  }
                }}
                placeholder="Search countries…"
                aria-label="Search countries"
                className="w-full bg-transparent py-2 text-sm text-slate-700 outline-none placeholder:text-slate-400"
              />
            </div>
          </div>

          <ul
            id="country-filter-menu"
            aria-label="Countries"
            className="max-h-72 overflow-y-auto p-1.5"
          >
            {filteredCountries.map((country) => (
              <li key={country}>
                <button
                  type="button"
                  // The check mark is the only thing that marked the active
                  // country, and it is an icon with no text. aria-current states
                  // it for a reader who cannot see it.
                  aria-current={country === selected ? "true" : undefined}
                  onClick={() => onChange(country)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition ${
                    country === selected
                      ? "bg-blue-50 font-medium text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span className="truncate">
                    {country === "All Countries"
                      ? "🌍 All Countries"
                      : `${COUNTRY_FLAGS[country] ?? ""} ${country}`}
                  </span>
                  {country === selected && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                </button>
              </li>
            ))}
            {filteredCountries.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-slate-500">
                No country found
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

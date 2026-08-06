"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { COUNTRIES } from "@/lib/constants";

/**
 * The single source of truth for which country is selected.
 *
 * It lives in the `?country=` URL param, not in component state, so every panel
 * on the page reads the same value and the server re-renders with the matching
 * data. Do NOT add a second copy of this in a panel — the job map and the
 * workforce-readiness map must move together, and "Back to Africa" must reset
 * both at once.
 *
 * `selected` is null in the Africa-wide view.
 */
export function useCountrySelection() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const raw = searchParams.get("country");
  const selected = raw && raw !== "All Countries" ? raw : null;

  const selectable = useMemo(() => new Set<string>(COUNTRIES), []);

  const select = useCallback(
    (country: string | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (!country || country === "All Countries") {
        params.delete("country");
      } else {
        if (!selectable.has(country)) return;
        params.set("country", country);
      }
      const qs = params.toString();
      router.push(qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname, router, searchParams, selectable],
  );

  const clear = useCallback(() => select(null), [select]);

  return { selected, select, clear, selectable };
}

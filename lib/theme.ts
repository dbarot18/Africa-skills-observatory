"use client";

import { useSyncExternalStore } from "react";

/**
 * Dark / light for the whole dashboard.
 *
 * One store, not one per component. The atlas canvas already had its own
 * dark/light control and its own localStorage key; with a second toggle in the
 * page header, two independent stores would let the map and the page around it
 * disagree about which theme they are in. Both now read and write this.
 *
 * The theme lives on `<html data-theme>` because that is what the CSS switches
 * on — every palette variable is redefined under `html[data-theme="light"]`, so
 * setting the attribute re-colours the app without React re-rendering anything.
 * An external store rather than component state for the same reason
 * `use-country-selection` uses the URL: the value is shared by panels that do
 * not share a parent.
 */

export type Theme = "dark" | "light";

/** Also read by the inline script in app/layout.tsx — keep the two in step. */
export const THEME_KEY = "atlas.theme";

const listeners = new Set<() => void>();

export function readTheme(): Theme {
  // The attribute, not storage: the inline boot script has already resolved
  // storage into the attribute before first paint, and reading it here keeps
  // the two from disagreeing if storage is unreadable.
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function setTheme(next: Theme) {
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* private window — the theme just will not persist across loads */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `dark` is the server snapshot, matching what app/layout.tsx renders. A reader
 * who has chosen light sees the correct colours immediately anyway — the boot
 * script sets the attribute, and the CSS does not wait for React.
 */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, readTheme, () => "dark" as Theme);
}

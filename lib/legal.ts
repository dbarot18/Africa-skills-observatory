/**
 * The facts every legal page states, in one place.
 *
 * These pages make CLAIMS ABOUT BEHAVIOUR — "we set no cookies", "questions are
 * not stored" — and a claim that drifts out of date is worse than no page at
 * all, because it is a written assertion that the site does something it no
 * longer does. So the claims live next to the constant that dates them, and the
 * checklist below names exactly which code changes invalidate which sentence.
 *
 * ## Re-check this file when any of these change
 *
 * - A dependency that loads at RUNTIME from a third-party host (an analytics
 *   script, a map tile server, an embedded video, a font loaded by <link> rather
 *   than next/font). COOKIE_POLICY and THIRD_PARTY below both assert there are
 *   none.
 * - `prisma/schema.prisma` gaining a model that holds anything a visitor typed
 *   or anything identifying them. DATA_COLLECTED asserts the schema holds only
 *   scraped job-market records.
 * - `document.cookie`, or any `cookies()` call in a route handler. COOKIE_POLICY
 *   asserts the site sets none.
 * - A new `localStorage` / `sessionStorage` key. LOCAL_STORAGE_KEYS must list it,
 *   because the cookie page renders that array rather than a prose list.
 * - The copilot or parser beginning to LOG or PERSIST prompts. Both pages assert
 *   they do not.
 *
 * Nothing here is legal advice, and none of it has been reviewed by a lawyer.
 * It is an accurate description of what the code does, which is the part an
 * engineer can actually guarantee.
 */

/** Shown as "last updated" on every legal page. Bump when the text changes. */
export const LEGAL_LAST_UPDATED = "25 September 2026";

/**
 * Who operates the site, and where to write.
 *
 * TODO(owner): replace both. A privacy policy with no reachable controller is
 * not merely incomplete — the right of access, correction and erasure all run
 * through this address, so an unanswered one is the defect regulators actually
 * penalise. The placeholder is deliberately conspicuous so it cannot ship
 * unnoticed.
 */
export const OPERATOR = "the Skills Observatory project";
export const CONTACT_EMAIL = "SET_A_REAL_CONTACT_ADDRESS@example.com";

/** True while CONTACT_EMAIL is still the placeholder, so pages can flag it. */
export const CONTACT_IS_PLACEHOLDER = CONTACT_EMAIL.endsWith("@example.com");

/**
 * Every key the site writes to a visitor's browser.
 *
 * All of them are strictly functional, first-party, and hold a display
 * preference rather than an identifier — which is precisely why the site shows
 * no consent banner. See app/(legal)/cookies/page.tsx for the reasoning.
 */
export const LOCAL_STORAGE_KEYS = [
  {
    key: "atlas.theme",
    set: "lib/theme.ts",
    holds: '"light" or "dark"',
    why: "Remembers the theme you picked, so the page does not flash the wrong one on every navigation.",
  },
  {
    key: "copilot-panel-width",
    set: "app/components/copilot-panel.tsx",
    holds: "a number of pixels",
    why: "Remembers how wide you dragged the copilot panel.",
  },
] as const;

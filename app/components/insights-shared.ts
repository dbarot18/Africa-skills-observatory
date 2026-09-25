/**
 * Chart primitives shared by the Insights panels.
 *
 * Extracted so insights-content.tsx and insights-panels.tsx cannot drift into
 * styling their axes and tooltips differently — two charts on one page that
 * disagree about tick size or tooltip border read as two different products.
 */

/** Axis tick styling, in theme tokens so it follows dark/light. */
export const AXIS = { fontSize: 11, fill: "var(--ink-dim)" } as const;

/** Square corners and a hairline, matching the rest of the design. */
export const TOOLTIP = {
  borderRadius: 0,
  border: "1px solid var(--hair)",
  background: "var(--panel)",
  color: "var(--ink)",
  fontSize: 12,
} as const;

/**
 * The label for the collapsed remainder in the skill-mix grid.
 *
 * Lives here rather than in lib/insights-data.ts because the heatmap needs it
 * and that module imports Prisma — a value import of it from a client component
 * pulls `pg` into the browser bundle and fails the build, which is the same trap
 * lib/insights-indicators.ts was split out to avoid. This file holds no server
 * dependency, so both sides can share the constant instead of spelling the
 * string twice and letting the two drift.
 */
export const OTHER_GROUP = "Other";

/**
 * The skill-mix stack palette was REMOVED, not misplaced.
 *
 * It was eight slots of one blue ramp used to encode eight unrelated ESCO
 * groups — a sequential ramp doing a categorical job. Its worst adjacent pair
 * measured ΔE 5.6 in normal vision, far under the 15 floor, so the palest three
 * were indistinguishable to every reader regardless of colour vision.
 *
 * The panel it served now draws a heatmap on a single sequential hue
 * (`--series-rgb`), which is the job that ramp was always shaped for. If a
 * categorical palette is needed here again, it has to be built from distinct
 * HUES and validated before use; re-deriving steps from one hue will fail the
 * same way.
 */


/**
 * Shorten an ESCO tier-1 name for a legend.
 *
 * Only collapses wording that is redundant in context ("software and
 * applications development" → "software development"); it never renames a group
 * into something the taxonomy does not say, because this short form is the only
 * place a reader learns what a column holds. The heatmap keeps the group's FULL
 * ESCO name on the column header's tooltip and in every cell's, so the
 * abbreviation is a convenience rather than the only label.
 */
export function shortGroup(g: string): string {
  return g
    .replace("software and applications development and analysis", "software dev & analysis")
    .replace("software and applications development", "software development")
    .replace("database and network design and administration", "database & network admin")
    .replace("data analysis and business intelligence", "data analysis & BI")
    .replace("network and systems administration", "network & systems admin")
    .replace("management and administration", "management & admin")
    .replace("customer relationship management", "CRM");
}

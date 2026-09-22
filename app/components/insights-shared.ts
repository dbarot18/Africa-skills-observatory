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
 * Stack colours for the skill-mix chart, light to dark in one hue family.
 *
 * Deliberately not a categorical rainbow: the groups are slices of one total,
 * and a rainbow implies they are unrelated series. The last entry is slate, for
 * the "Other" bucket, so the collapsed remainder reads as residual rather than
 * as another named group.
 */
export const MIX_COLOURS = [
  "#dbeafe",
  "#bfdbfe",
  "#93c5fd",
  "#60a5fa",
  "#3b82f6",
  "#2563eb",
  "#1d4ed8",
  "#475569",
];

/**
 * Shorten an ESCO tier-1 name for a legend.
 *
 * Only collapses wording that is redundant in context ("software and
 * applications development" → "software development"); it never renames a group
 * into something the taxonomy does not say, because the legend is the only place
 * a reader learns what a colour means.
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

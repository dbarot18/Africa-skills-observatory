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

/**
 * The severity ramp the Insights charts encode value with.
 *
 * Five anchors, interpolated continuously, from the "Africa Charts Colour"
 * design: green through olive, amber and orange to red. It is a SEQUENTIAL
 * scale doing a sequential job — one country's indicator value against the
 * others in the same chart — never a categorical one (see the note above about
 * the ramp that was removed for that exact misuse).
 *
 * It carries meaning: red is more need for work, green is less. So it may only
 * be applied to an indicator that HAS a `needDirection`; anything null-direction
 * (population, density, migration) keeps the neutral `--series` hue, because
 * colouring it on this ramp would assert a polarity the indicator does not have
 * (rule 5 — null is not a value).
 */
export const SEVERITY_SCALE = ["#1aa37a", "#6aa51d", "#e0b50f", "#ec7a1c", "#d8322a"] as const;

/** Mix two hex colours in sRGB. */
function mixHex(a: string, b: string, t: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = parse(a);
  const y = parse(b);
  return `rgb(${x.map((c, i) => Math.round(c + (y[i] - c) * t)).join(",")})`;
}

/**
 * A colour for position `t` (0 = least need, 1 = most need) on the ramp.
 * Values outside 0-1 clamp rather than extrapolating into a colour off the scale.
 */
export function severityColor(t: number): string {
  const s = Math.max(0, Math.min(1, t)) * (SEVERITY_SCALE.length - 1);
  const i = Math.min(SEVERITY_SCALE.length - 2, Math.floor(s));
  return mixHex(SEVERITY_SCALE[i], SEVERITY_SCALE[i + 1], s - i);
}

/**
 * Build a value→colour function for one chart's own value range.
 *
 * Normalising per chart is what keeps the ramp readable: indicators here run
 * from percentages to US$ and to people per square mile, so there is no shared
 * absolute scale to anchor against, and a fixed one would render every
 * percentage indicator in the first tenth of the ramp. The consequence is that
 * colour is comparable WITHIN a chart and not across two of them — the same
 * constraint rule 6 states for supply units.
 *
 * `direction` is the indicator's `needDirection`. "lower" inverts the ramp so
 * that low literacy, not high, reads red. `null` returns the neutral hue for
 * every value.
 */
export function severityRamp(
  values: number[],
  direction: "higher" | "lower" | null,
): (v: number) => string {
  if (direction === null || values.length === 0) return () => "var(--series)";
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  // One distinct value carries no ranking; the midpoint avoids implying one.
  if (hi === lo) return () => severityColor(0.5);
  return (v: number) => {
    const t = (v - lo) / (hi - lo);
    return severityColor(direction === "higher" ? t : 1 - t);
  };
}

/** A caption-sized strip showing what the ramp's ends mean. */
export const SEVERITY_LEGEND_GRADIENT = `linear-gradient(to right, ${SEVERITY_SCALE.join(", ")})`;

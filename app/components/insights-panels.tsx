"use client";

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { InfoTip } from "@/app/components/info-tip";
import { SeverityLegend } from "@/app/components/severity-legend";
import {
  AXIS,
  OTHER_GROUP,
  SEVERITY_LEGEND_GRADIENT,
  TOOLTIP,
  severityRamp,
  shortGroup,
} from "@/app/components/insights-shared";
import type { InsightsData } from "@/lib/insights-data";

/** The four ILO youth measures worth ranking, in the order they are offered. */
const ILO_METRICS = [
  {
    id: "neetPct",
    label: "NEET",
    unit: "% of youth 15-24",
    note: "Not in employment, education or training — the closest measure to “needs work”.",
    needDirection: "higher",
  },
  {
    id: "youthUnemploymentPct",
    label: "Youth unemployment",
    unit: "% of youth labour force",
    note: "Counts only those actively searching, which is why it can sit far below NEET.",
    needDirection: "higher",
  },
  {
    id: "informalEmploymentPct",
    label: "Informal employment",
    unit: "% of youth in work",
    note: "In work, but without contract or protection. Not the same as unemployed, and often the larger problem.",
    needDirection: "higher",
  },
  {
    id: "labourForceParticipationPct",
    label: "Labour force participation",
    unit: "% of youth 15-24",
    note: "Share in work or looking for it. A low value can mean study, or discouragement — the rate alone cannot say which.",
    // Neither end means more need: a low rate is study as readily as
    // discouragement, so this one is drawn in the neutral hue.
    needDirection: null,
  },
] as const satisfies readonly {
  id: string;
  label: string;
  unit: string;
  note: string;
  needDirection: "higher" | "lower" | null;
}[];

type IloMetricId = (typeof ILO_METRICS)[number]["id"];

/**
 * ILOSTAT youth indicators.
 *
 * A SEPARATE card from the Esri charts, deliberately. These come from a
 * different source with a different methodology, so "unemployment" there and
 * "youth unemployment" here are not two points on one scale and must never share
 * a pair of axes (rule 4). Its own card with its own attribution is what keeps
 * the page from implying otherwise.
 */
export function IloPanel({ data, selected }: { data: InsightsData; selected: string | null }) {
  const [metric, setMetric] = useState<IloMetricId>("neetPct");
  const meta = ILO_METRICS.find((m) => m.id === metric)!;

  const ranked = useMemo(
    () =>
      data.ilo
        .filter((r) => r[metric] !== null)
        .map((r) => ({ country: r.country, value: r[metric] as number }))
        .sort((a, b) => b.value - a.value),
    [data.ilo, metric],
  );

  // Colour is normalised over THIS chart's values, so it is comparable between
  // the bars in front of the reader and not against any other chart.
  const rankedColor = useMemo(
    () => severityRamp(ranked.map((r) => r.value), meta.needDirection),
    [ranked, meta.needDirection],
  );

  // NEET against informal employment separates "no work" from "insecure work" —
  // two different problems that a single unemployment rate hides.
  const pairs = useMemo(
    () =>
      data.ilo
        .filter((r) => r.neetPct !== null && r.informalEmploymentPct !== null)
        .map((r) => ({
          country: r.country,
          x: r.neetPct as number,
          y: r.informalEmploymentPct as number,
        })),
    [data.ilo],
  );

  // The scatter's dots take their colour from NEET, the x axis — higher is more
  // need — so the ramp reads the same way as the bars beside it.
  const pairColor = useMemo(() => severityRamp(pairs.map((p) => p.x), "higher"), [pairs]);

  return (
    <section className="dashboard-card p-5">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-1 font-heading text-sm font-bold text-slate-900">
          Youth labour market ({data.iloAgeGroup})
          <InfoTip label="About this panel" align="left">
            A different source from the charts above — ILOSTAT, compiled from national labour force
            surveys. Its figures are never plotted on the same axes as the Africa GeoPortal layer,
            because the two measure different populations by different methods.
          </InfoTip>
        </h2>
        <label className="flex items-center gap-2 text-xs text-slate-500">
          Show
          <select
            value={metric}
            onChange={(e) => setMetric(e.target.value as IloMetricId)}
            className="border border-(--hair) bg-(--panel) px-2 py-1 text-xs text-slate-900"
          >
            {ILO_METRICS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mb-3 text-xs text-slate-500">{meta.note}</p>

      <div className="grid gap-5 xl:grid-cols-2">
        <div>
          <div className="overflow-x-auto">
            <div style={{ width: Math.max(420, ranked.length * 26), height: 280 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart accessibilityLayer data={ranked} margin={{ top: 4, right: 8, left: 0, bottom: 64 }}>
                  <XAxis
                    type="category"
                    dataKey="country"
                    tick={{ ...AXIS, fontSize: 9 }}
                    axisLine={false}
                    tickLine={false}
                    interval={0}
                    angle={-60}
                    textAnchor="end"
                    height={64}
                  />
                  <YAxis type="number" tick={AXIS} axisLine={false} tickLine={false} width={48} />
                  <Tooltip
                    contentStyle={TOOLTIP}
                    cursor={{ fill: "var(--hover)" }}
                    formatter={(v) => [`${v} ${meta.unit}`, meta.label]}
                  />
                  <Bar dataKey="value" barSize={14}>
                    {ranked.map((d) => (
                      <Cell
                        key={d.country}
                        fill={
                          selected && d.country === selected
                            ? "var(--accent-ink)"
                            : rankedColor(d.value)
                        }
                        fillOpacity={selected && d.country !== selected ? 0.25 : 1}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          {meta.needDirection !== null && <SeverityLegend />}
          <p className="mt-2 text-[11px] text-slate-500">
            {meta.label} — {meta.unit}. {ranked.length} of {data.ilo.length} countries reported a
            value; the rest are omitted rather than drawn as zero.
          </p>
        </div>

        <div>
          <p className="mb-2 text-xs text-slate-500">
            NEET against informal employment — no work against insecure work
          </p>
          <div style={{ height: 280 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart accessibilityLayer margin={{ top: 8, right: 16, bottom: 30, left: 0 }}>
                <CartesianGrid stroke="var(--hair)" strokeDasharray="2 4" />
                <XAxis
                  type="number"
                  dataKey="x"
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                  label={{
                    value: "NEET — % of youth",
                    position: "insideBottom",
                    offset: -18,
                    style: AXIS,
                  }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <ZAxis range={[150, 150]} />
                <Tooltip
                  contentStyle={TOOLTIP}
                  cursor={{ stroke: "var(--hair)" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as { country: string; x: number; y: number };
                    return (
                      <div style={{ ...TOOLTIP, padding: "8px 10px" }}>
                        <div className="font-semibold">{p.country}</div>
                        <div>NEET: {p.x}%</div>
                        <div>Informal employment: {p.y}%</div>
                      </div>
                    );
                  }}
                />
                <Scatter data={pairs}>
                  {pairs.map((d) => (
                    <Cell
                      key={d.country}
                      fill={
                        selected && d.country === selected ? "var(--accent-ink)" : pairColor(d.x)
                      }
                      fillOpacity={selected && d.country !== selected ? 0.25 : 0.95}
                    />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">{pairs.length} countries report both.</p>
        </div>
      </div>

      <p className="mt-3 border-l-2 border-(--hair) pl-3 text-[11px] text-slate-500">
        Source: {data.iloSource}. Ages {data.iloAgeGroup}.
      </p>
    </section>
  );
}

/**
 * What KIND of technology work each market advertises.
 *
 * Shares, not counts. The corpus holds thousands of South African postings and a
 * few hundred Ugandan ones, so counts would only redraw the sampling bias; a
 * share says what the postings we DO have are made of, which is a question the
 * sample can answer. It still cannot speak for a country whose sample is tiny,
 * so anything under `skillMixMinMentions` is left out and the threshold is said
 * out loud.
 *
 * ## Why a heatmap and not the 100% stacked bar this replaces
 *
 * Two failures, one of them measured.
 *
 * The palette was a SEQUENTIAL ramp (seven steps of one blue) doing a
 * CATEGORICAL job — encoding eight unrelated ESCO groups. Its worst adjacent
 * pair scored ΔE 5.6 in NORMAL vision, well under the 15 floor, so the first
 * three legend swatches were indistinguishable to everyone, before considering
 * colour blindness at all.
 *
 * The deeper problem is structural to 100% stacked bars: only the bottom series
 * sits on a common baseline. Comparing "cloud and infrastructure" between two
 * countries meant eyeballing two rectangles floating at different heights — and
 * that comparison is the entire point of the panel.
 *
 * A grid of 21 countries × 8 groups is a matrix, so it is drawn as one. Colour
 * becomes a single sequential hue (which is what those blues always were), every
 * cell carries its own number so colour is never the only channel, countries are
 * rows so long names read horizontally instead of at -60°, and any column can be
 * sorted to rank markets by that one kind of work.
 *
 * ## The scale is global, not per column
 *
 * One scale across the whole matrix, so a cell's darkness means the same thing
 * everywhere. Normalising each column to its own max would make a 4% electronics
 * share as dark as a 41% software share and manufacture an emphasis the data
 * does not have. The honest cost is that genuinely small columns look uniformly
 * pale — which is true, and the printed numbers carry the precision.
 *
 * Fill alpha caps at MAX_ALPHA rather than reaching full strength: measured
 * against the dark theme's panel, the cell ink holds 4.72:1 at 0.50 and fails
 * below 4.5:1 by 0.60. The cap is what lets every cell keep one constant ink
 * instead of flipping to a light ink partway up the ramp.
 */

/** Ceiling on cell fill, set by the dark theme's text contrast. See above. */
const MAX_ALPHA = 0.5;
/** Floor, so a present-but-small share is still visibly a cell rather than blank. */
const MIN_ALPHA = 0.04;

type SortKey = "country" | "mentions" | string;

export function SkillMixPanel({
  data,
  selected,
}: {
  data: InsightsData;
  selected: string | null;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("mentions");
  const [ascending, setAscending] = useState(false);

  /**
   * The largest share among the MEASURED groups, which anchors the colour scale.
   *
   * Derived rather than fixed at 100: no country puts 100% of its mentions in
   * one group, so a 0-100 scale would render the whole grid in the palest tenth
   * of the ramp and waste the entire range.
   *
   * "Other" is excluded from the anchor, and that exclusion is the difference
   * between a grid that reads and one that does not. It is a residual — whatever
   * fell outside the seven largest groups — so it runs much hotter than any real
   * category: Angola's is 65%, against about 40% for the largest genuine share in
   * the matrix. Anchoring on it pushed every measured cell into the bottom third
   * of the ramp and the whole grid rendered nearly flat. Other cells still take a
   * colour, clipped at the top of the scale, so the column stays readable without
   * setting the scale for columns it is not comparable to.
   */
  const maxShare = useMemo(
    () =>
      data.skillMix.reduce(
        (max, row) =>
          data.skillGroups
            .filter((g) => g !== OTHER_GROUP)
            .reduce((m, g) => Math.max(m, row.shares[g] ?? 0), max),
        0,
      ),
    [data.skillMix, data.skillGroups],
  );

  const rows = useMemo(() => {
    const sorted = [...data.skillMix];
    sorted.sort((a, b) => {
      if (sortKey === "country") return a.country.localeCompare(b.country);
      const av = sortKey === "mentions" ? a.mentions : a.shares[sortKey] ?? 0;
      const bv = sortKey === "mentions" ? b.mentions : b.shares[sortKey] ?? 0;
      // Ties break on sample size, so the ordering is stable and the country
      // whose figure rests on more postings comes first.
      return bv - av || b.mentions - a.mentions;
    });
    return ascending ? sorted.reverse() : sorted;
  }, [data.skillMix, sortKey, ascending]);

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setAscending((value) => !value);
      return;
    }
    setSortKey(key);
    // Country reads naturally A-Z; every numeric column reads largest first.
    setAscending(key === "country");
  }

  function ariaSort(key: SortKey) {
    if (key !== sortKey) return "none" as const;
    return ascending ? ("ascending" as const) : ("descending" as const);
  }

  return (
    <section className="dashboard-card p-5">
      <h2 className="flex items-center gap-1 font-heading text-sm font-bold text-slate-900">
        What kind of technology work each market advertises
        <InfoTip label="About this chart" align="left">
          Each row is one country&apos;s skill mentions split across the taxonomy&apos;s own tier-1
          groups, as a percentage of that country&apos;s own total. Shares rather than counts,
          because the corpus is a scraped sample and counts would just redraw which boards we cover.
          Skills come from posting titles and technology tags only — there is no description column
          — so this is the mix of what employers NAME, not the mix of what the jobs require. Colour
          runs on one scale across the whole grid, so a shade means the same share in every column.
        </InfoTip>
      </h2>
      <p className="mb-3 text-xs text-slate-500">
        Share of each country&apos;s technology-skill mentions. Select a column heading to rank
        markets by that kind of work.
      </p>

      <div className="mb-3 flex items-center gap-2 text-[11px] text-slate-500">
        <span>0%</span>
        <span className="flex" aria-hidden="true">
          {[0, 0.25, 0.5, 0.75, 1].map((t) => (
            <span
              key={t}
              className="inline-block h-2.5 w-7"
              style={{ background: `rgb(var(--series-rgb) / ${MIN_ALPHA + (MAX_ALPHA - MIN_ALPHA) * t})` }}
            />
          ))}
        </span>
        <span>{maxShare.toFixed(0)}% or more of a country&apos;s mentions</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-195 border-collapse text-[11px]">
          <caption className="sr-only">
            Share of each country&apos;s technology-skill mentions by skill group. Countries are
            rows, skill groups are columns, and each cell gives the percentage.
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                aria-sort={ariaSort("country")}
                className="sticky left-0 z-10 bg-(--panel) p-0 text-left"
              >
                <button
                  type="button"
                  onClick={() => toggleSort("country")}
                  className="w-full px-2 py-1.5 text-left font-semibold text-slate-600 hover:text-slate-900"
                >
                  Country
                </button>
              </th>
              <th scope="col" aria-sort={ariaSort("mentions")} className="p-0 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("mentions")}
                  className="w-full px-2 py-1.5 text-right font-semibold text-slate-600 hover:text-slate-900"
                  title="Skill mentions behind this row. A bigger sample makes the shares steadier."
                >
                  Mentions
                </button>
              </th>
              {data.skillGroups.map((group) => (
                <th
                  key={group}
                  scope="col"
                  aria-sort={ariaSort(group)}
                  className="p-0 align-bottom"
                >
                  <button
                    type="button"
                    onClick={() => toggleSort(group)}
                    className="w-full px-1.5 py-1.5 text-center font-semibold leading-tight text-slate-600 hover:text-slate-900"
                    title={group}
                  >
                    {shortGroup(group)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isSelected = selected === row.country;
              return (
                <tr
                  key={row.country}
                  style={{ outline: isSelected ? "1px solid var(--color-accent)" : undefined }}
                >
                  <th
                    scope="row"
                    className={`sticky left-0 z-10 whitespace-nowrap border-t border-(--rowline) bg-(--panel) px-2 py-1.5 text-left font-normal ${
                      isSelected ? "font-semibold text-slate-900" : "text-slate-700"
                    }`}
                  >
                    {row.country}
                  </th>
                  <td className="border-t border-(--rowline) px-2 py-1.5 text-right tabular-nums text-slate-500">
                    {row.mentions.toLocaleString()}
                  </td>
                  {data.skillGroups.map((group) => {
                    const share = row.shares[group] ?? 0;
                    const t = maxShare > 0 ? Math.min(share / maxShare, 1) : 0;
                    return (
                      <td
                        key={group}
                        className={`border-t border-(--rowline) px-1.5 py-1.5 text-center tabular-nums text-slate-900 ${
                          // A rule down the left of Other, because it is a
                          // residual and not the eighth member of the series —
                          // its value is "none of the above", which is not
                          // comparable to the measured columns beside it.
                          group === OTHER_GROUP ? "border-l border-l-(--hair)" : ""
                        }`}
                        style={{
                          background: `rgb(var(--series-rgb) / ${MIN_ALPHA + (MAX_ALPHA - MIN_ALPHA) * t})`,
                        }}
                        title={`${row.country} — ${group}: ${share.toFixed(1)}% of ${row.mentions.toLocaleString()} skill mentions`}
                      >
                        {share.toFixed(1)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="mt-2 text-[11px] text-slate-500">
        {rows.length} countries have at least {data.skillMixMinMentions} skill mentions and are
        shown. Below that a single posting moves a share by tens of points, so those countries are
        omitted rather than plotted at a precision the sample cannot support.
      </p>
    </section>
  );
}

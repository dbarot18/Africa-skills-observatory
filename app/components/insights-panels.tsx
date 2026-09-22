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
import { AXIS, MIX_COLOURS, TOOLTIP, shortGroup } from "@/app/components/insights-shared";
import type { InsightsData } from "@/lib/insights-data";

/** The four ILO youth measures worth ranking, in the order they are offered. */
const ILO_METRICS = [
  {
    id: "neetPct",
    label: "NEET",
    unit: "% of youth 15-24",
    note: "Not in employment, education or training — the closest measure to “needs work”.",
  },
  {
    id: "youthUnemploymentPct",
    label: "Youth unemployment",
    unit: "% of youth labour force",
    note: "Counts only those actively searching, which is why it can sit far below NEET.",
  },
  {
    id: "informalEmploymentPct",
    label: "Informal employment",
    unit: "% of youth in work",
    note: "In work, but without contract or protection. Not the same as unemployed, and often the larger problem.",
  },
  {
    id: "labourForceParticipationPct",
    label: "Labour force participation",
    unit: "% of youth 15-24",
    note: "Share in work or looking for it. A low value can mean study, or discouragement — the rate alone cannot say which.",
  },
] as const;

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
            className="border border-[var(--hair)] bg-[var(--panel)] px-2 py-1 text-xs text-slate-900"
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
                <BarChart data={ranked} margin={{ top: 4, right: 8, left: 0, bottom: 64 }}>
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
                          selected && d.country === selected ? "var(--accent-ink)" : "var(--series)"
                        }
                        fillOpacity={selected && d.country !== selected ? 0.25 : 1}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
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
              <ScatterChart margin={{ top: 8, right: 16, bottom: 30, left: 0 }}>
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
                        selected && d.country === selected ? "var(--accent-ink)" : "var(--series)"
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

      <p className="mt-3 border-l-2 border-[var(--hair)] pl-3 text-[11px] text-slate-500">
        Source: {data.iloSource}. Ages {data.iloAgeGroup}.
      </p>
    </section>
  );
}

/**
 * What KIND of technology work each market advertises.
 *
 * Shares, not counts. The corpus holds roughly 14,000 South African postings and
 * a few hundred Ugandan ones, so counts would only redraw the sampling bias; a
 * share says what the postings we DO have are made of, which is a question the
 * sample can answer. It still cannot speak for a country whose sample is tiny,
 * so anything under `skillMixMinMentions` is left out and the threshold is said
 * out loud.
 */
export function SkillMixPanel({
  data,
  selected,
}: {
  data: InsightsData;
  selected: string | null;
}) {
  const rows = useMemo(
    () =>
      data.skillMix.map((r) => ({ country: r.country, mentions: r.mentions, ...r.shares })),
    [data.skillMix],
  );

  return (
    <section className="dashboard-card p-5">
      <h2 className="flex items-center gap-1 font-heading text-sm font-bold text-slate-900">
        What kind of technology work each market advertises
        <InfoTip label="About this chart" align="left">
          Each bar is one country&apos;s skill mentions split across the taxonomy&apos;s own tier-1
          groups, as a percentage of that country&apos;s own total. Shares rather than counts,
          because the corpus is a scraped sample and counts would just redraw which boards we cover.
          Skills come from posting titles and technology tags only — there is no description column
          — so this is the mix of what employers NAME, not the mix of what the jobs require.
        </InfoTip>
      </h2>
      <p className="mb-3 text-xs text-slate-500">
        Share of each country&apos;s technology-skill mentions, largest sample first
      </p>

      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-slate-500">
        {data.skillGroups.map((g, i) => (
          <span key={g} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5"
              style={{ backgroundColor: MIX_COLOURS[i % MIX_COLOURS.length] }}
            />
            {shortGroup(g)}
          </span>
        ))}
      </div>

      <div className="overflow-x-auto">
        <div style={{ width: Math.max(560, rows.length * 34), height: 360 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 74 }}>
              <XAxis
                type="category"
                dataKey="country"
                tick={{ ...AXIS, fontSize: 9 }}
                axisLine={false}
                tickLine={false}
                interval={0}
                angle={-60}
                textAnchor="end"
                height={74}
              />
              {/* tickFormatter, not `unit`: recharts appends the unit outside its
                  width calculation, so "100" + "%" overflowed a 44px gutter and
                  the labels collided into "l0002%". */}
              <YAxis
                type="number"
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v) => `${v}%`}
                tick={AXIS}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                contentStyle={TOOLTIP}
                cursor={{ fill: "var(--hover)" }}
                formatter={(v, n) => [`${v}%`, shortGroup(String(n))]}
              />
              {data.skillGroups.map((g, i) => (
                <Bar
                  key={g}
                  dataKey={g}
                  stackId="mix"
                  fill={MIX_COLOURS[i % MIX_COLOURS.length]}
                  fillOpacity={selected ? 0.9 : 1}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        {rows.length} countries have at least {data.skillMixMinMentions} skill mentions and are
        shown. Below that a single posting moves a share by tens of points, so those countries are
        omitted rather than plotted at a precision the sample cannot support.
      </p>
    </section>
  );
}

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
import { formatInt } from "@/app/components/charts/shared";
import {
  INDICATORS,
  type IndicatorId,
  type IndicatorMeta,
} from "@/lib/insights-indicators";
import type { InsightsData, InsightsRow } from "@/lib/insights-data";

/**
 * Cross-country comparison of the Esri "Africa All Data" indicators.
 *
 * Country is the axis, not year. The layer publishes one undated value per
 * country, and 96% of postings are dated 2026, so a time axis could only be
 * fabricated — the reasoning is in lib/insights-data.ts.
 *
 * Every chart drops the countries missing a value for the chosen indicator and
 * SAYS how many it dropped. Plotting them at zero would read as "this country
 * has no unemployment", which is the null-vs-zero confusion rule 5 exists to
 * stop, and at this scale it would also drag every trend line toward the origin.
 */

const AXIS = { fontSize: 11, fill: "var(--ink-dim)" } as const;
const TOOLTIP = {
  borderRadius: 0,
  border: "1px solid var(--hair)",
  background: "var(--panel)",
  color: "var(--ink)",
  fontSize: 12,
} as const;

function fmt(meta: IndicatorMeta, v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (meta.id === "population" || meta.id === "gdpTotalUsdM") return formatInt(Math.round(v));
  if (meta.unit === "US$") return `$${formatInt(Math.round(v))}`;
  return `${v}`;
}

const metaFor = (id: IndicatorId) => INDICATORS.find((i) => i.id === id) as IndicatorMeta;

/** Grouped <select> over the indicator registry. */
function IndicatorPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: IndicatorId;
  onChange: (id: IndicatorId) => void;
}) {
  const groups = Array.from(new Set(INDICATORS.map((i) => i.group)));
  return (
    <label className="flex items-center gap-2 text-xs text-slate-500">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as IndicatorId)}
        className="border border-[var(--hair)] bg-[var(--panel)] px-2 py-1 text-xs text-slate-900"
      >
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {INDICATORS.filter((i) => i.group === g).map((i) => (
              <option key={i.id} value={i.id}>
                {i.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/** "46 of 54 countries carry a value" — stated, never silently dropped. */
function Coverage({ shown, total, extra }: { shown: number; total: number; extra?: string }) {
  return (
    <p className="mt-2 text-[11px] text-slate-500">
      {shown} of {total} countries carry a value and are plotted; the rest publish none and are
      omitted rather than drawn as zero.
      {extra ? ` ${extra}` : ""}
    </p>
  );
}

export function InsightsContent({ data }: { data: InsightsData }) {
  const total = data.rows.length;

  // ── Ranked bar ──
  const [rankBy, setRankBy] = useState<IndicatorId>("unemploymentPct");
  const rankMeta = metaFor(rankBy);
  const ranked = useMemo(() => {
    return data.rows
      .filter((r) => r.values[rankBy] !== null && r.values[rankBy] !== undefined)
      .map((r) => ({ country: r.country, value: r.values[rankBy] as number }))
      .sort((a, b) => b.value - a.value);
  }, [data.rows, rankBy]);

  // ── Scatter: any indicator against any other ──
  const [xId, setXId] = useState<IndicatorId>("unemploymentPct");
  const [yId, setYId] = useState<IndicatorId>("belowPovertyPct");
  const xMeta = metaFor(xId);
  const yMeta = metaFor(yId);
  const pairs = useMemo(() => {
    return data.rows
      .filter(
        (r) =>
          r.values[xId] !== null &&
          r.values[xId] !== undefined &&
          r.values[yId] !== null &&
          r.values[yId] !== undefined,
      )
      .map((r) => ({
        country: r.country,
        x: r.values[xId] as number,
        y: r.values[yId] as number,
        postings: r.postings,
      }));
  }, [data.rows, xId, yId]);

  // ── Demand vs need ──
  const [needId, setNeedId] = useState<IndicatorId>("unemploymentPct");
  const needMeta = metaFor(needId);
  const demandVsNeed = useMemo(() => {
    return data.rows
      .filter((r) => r.values[needId] !== null && r.values[needId] !== undefined)
      .map((r) => ({
        country: r.country,
        x: r.values[needId] as number,
        y: r.postingsSharePct,
        postings: r.postings,
      }));
  }, [data.rows, needId]);

  return (
    <div className="space-y-5">
      {/* ── Provenance, first rather than last ── */}
      <section className="dashboard-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-heading text-sm font-bold text-slate-900">
              {data.source.title}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {data.source.publisher} · {data.source.portal} · {data.source.licence}
            </p>
          </div>
          <a
            href={data.source.itemUrl}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-xs text-[var(--accent-ink)] hover:underline"
          >
            View the layer →
          </a>
        </div>
        <p className="mt-3 border-l-2 border-[var(--hair)] pl-3 text-xs leading-relaxed text-slate-500">
          {data.source.caveat}
          {" "}
          <strong className="text-slate-600">
            Because the layer states no dates, these charts compare countries, never years.
          </strong>
        </p>
      </section>

      {/* ── 1 · Ranked by country ── */}
      <section className="dashboard-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-heading text-sm font-bold text-slate-900">
            Countries ranked by one indicator
          </h2>
          <IndicatorPicker label="Show" value={rankBy} onChange={setRankBy} />
        </div>
        <div className="h-[560px] overflow-y-auto">
          <div style={{ height: Math.max(360, ranked.length * 22) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={ranked}
                layout="vertical"
                margin={{ top: 0, right: 28, left: 0, bottom: 0 }}
              >
                <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} />
                <YAxis
                  type="category"
                  dataKey="country"
                  width={124}
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                  /* Recharts thins category labels when it judges them crowded,
                     which here dropped every other country and left bars with no
                     name against them. The chart is scrollable and sized from the
                     row count, so there is room for all of them. */
                  interval={0}
                />
                <Tooltip
                  contentStyle={TOOLTIP}
                  formatter={(v) => [`${fmt(rankMeta, v as number)} ${rankMeta.unit}`, rankMeta.label]}
                />
                <Bar dataKey="value" fill="var(--series)" barSize={12} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <Coverage shown={ranked.length} total={total} />
      </section>

      {/* ── 2 · Indicator against indicator ── */}
      <section className="dashboard-card p-5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-1 font-heading text-sm font-bold text-slate-900">
            One indicator against another
            <InfoTip label="About this chart" align="left">
              Both axes come from the same layer, so the two values were measured on the same
              universe and can share a chart. One dot is one country. A relationship visible here is
              an association across countries, not a cause — and with one undated observation per
              country there is no way to test direction.
            </InfoTip>
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <IndicatorPicker label="X" value={xId} onChange={setXId} />
            <IndicatorPicker label="Y" value={yId} onChange={setYId} />
          </div>
        </div>
        <p className="mb-3 text-xs text-slate-500">
          {xMeta.label} ({xMeta.unit}) against {yMeta.label} ({yMeta.unit})
        </p>
        <div className="h-[420px]">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 8, right: 24, bottom: 28, left: 8 }}>
              <CartesianGrid stroke="var(--hair)" strokeDasharray="2 4" />
              <XAxis
                type="number"
                dataKey="x"
                name={xMeta.label}
                tick={AXIS}
                axisLine={false}
                tickLine={false}
                label={{ value: `${xMeta.label} — ${xMeta.unit}`, position: "insideBottom", offset: -16, style: AXIS }}
              />
              <YAxis
                type="number"
                dataKey="y"
                name={yMeta.label}
                tick={AXIS}
                axisLine={false}
                tickLine={false}
                width={64}
              />
              <ZAxis type="number" dataKey="postings" range={[40, 40]} />
              <Tooltip
                contentStyle={TOOLTIP}
                cursor={{ stroke: "var(--hair)" }}
                formatter={(v, n) => {
                  if (n === "x") return [`${fmt(xMeta, v as number)} ${xMeta.unit}`, xMeta.label];
                  if (n === "y") return [`${fmt(yMeta, v as number)} ${yMeta.unit}`, yMeta.label];
                  return [formatInt(v as number), "Postings in corpus"];
                }}
                labelFormatter={() => ""}
                itemSorter={() => 0}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as { country: string; x: number; y: number };
                  return (
                    <div style={{ ...TOOLTIP, padding: "8px 10px" }}>
                      <div className="font-semibold">{p.country}</div>
                      <div>
                        {xMeta.label}: {fmt(xMeta, p.x)} {xMeta.unit}
                      </div>
                      <div>
                        {yMeta.label}: {fmt(yMeta, p.y)} {yMeta.unit}
                      </div>
                    </div>
                  );
                }}
              />
              <Scatter data={pairs} fill="var(--series)" />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <Coverage
          shown={pairs.length}
          total={total}
          extra="A country needs a value for BOTH indicators to appear."
        />
      </section>

      {/* ── 3 · Demand vs need ── */}
      <section className="dashboard-card p-5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-1 font-heading text-sm font-bold text-slate-900">
            Where we observe hiring vs where the need is
            <InfoTip label="About this chart" align="left">
              The vertical axis is each country&apos;s SHARE of the postings this platform has
              collected — a sample from 13 job boards, not a count of vacancies. South Africa sits
              high partly because our sources cover it best. It is plotted as a share, and never
              divided into the indicator beside it, because a scraped count over a national
              percentage has no unit anyone can name.
            </InfoTip>
          </h2>
          <IndicatorPicker label="Need" value={needId} onChange={setNeedId} />
        </div>
        <p className="mb-3 text-xs text-slate-500">
          {needMeta.label} ({needMeta.unit}) against share of all {formatInt(data.totalPostings)}{" "}
          postings collected
        </p>
        <div className="h-[420px]">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 8, right: 24, bottom: 28, left: 8 }}>
              <CartesianGrid stroke="var(--hair)" strokeDasharray="2 4" />
              <XAxis
                type="number"
                dataKey="x"
                tick={AXIS}
                axisLine={false}
                tickLine={false}
                label={{ value: `${needMeta.label} — ${needMeta.unit}`, position: "insideBottom", offset: -16, style: AXIS }}
              />
              <YAxis
                type="number"
                dataKey="y"
                tick={AXIS}
                axisLine={false}
                tickLine={false}
                width={64}
                label={{ value: "% of postings", angle: -90, position: "insideLeft", style: AXIS }}
              />
              <Tooltip
                contentStyle={TOOLTIP}
                cursor={{ stroke: "var(--hair)" }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as {
                    country: string;
                    x: number;
                    y: number;
                    postings: number;
                  };
                  return (
                    <div style={{ ...TOOLTIP, padding: "8px 10px" }}>
                      <div className="font-semibold">{p.country}</div>
                      <div>
                        {needMeta.label}: {fmt(needMeta, p.x)} {needMeta.unit}
                      </div>
                      <div>
                        Postings: {formatInt(p.postings)} ({p.y.toFixed(1)}% of corpus)
                      </div>
                    </div>
                  );
                }}
              />
              <Scatter data={demandVsNeed}>
                {demandVsNeed.map((d) => (
                  <Cell key={d.country} fill={d.postings === 0 ? "var(--hair)" : "var(--series)"} />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <Coverage
          shown={demandVsNeed.length}
          total={total}
          extra="Grey dots are countries with a measured indicator and zero postings collected — zero is a real count here, unlike a missing indicator."
        />
      </section>
    </div>
  );
}

export type { InsightsRow };

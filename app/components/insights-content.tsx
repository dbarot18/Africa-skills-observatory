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
import { useCountrySelection } from "@/lib/use-country-selection";
import { AXIS, TOOLTIP } from "@/app/components/insights-shared";
import { IloPanel, SkillMixPanel } from "@/app/components/insights-panels";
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
  // The same `?country=` the rest of the dashboard reads, so the header filter
  // moves this page with every other panel rather than being ignored here.
  const { selected } = useCountrySelection();
  const selectedRow = selected ? data.rows.find((r) => r.country === selected) ?? null : null;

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

      {/* ── Selected country ── */}
      {selectedRow && (
        <section className="dashboard-card p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-heading text-sm font-bold text-slate-900">
              {selectedRow.country}
            </h2>
            <p className="text-xs text-slate-500">
              {formatInt(selectedRow.postings)} postings collected ·{" "}
              {selectedRow.postingsSharePct.toFixed(1)}% of the corpus
            </p>
          </div>
          <div className="grid grid-cols-2 gap-px sm:grid-cols-3 lg:grid-cols-4">
            {INDICATORS.map((i) => {
              const v = selectedRow.values[i.id];
              return (
                <div key={i.id} className="bg-[var(--page)] px-3 py-2.5 ring-1 ring-[var(--hair)]">
                  <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">
                    {i.label}
                  </p>
                  <p className="mt-0.5 font-heading text-base font-bold text-slate-900">
                    {fmt(i, v)}
                  </p>
                  {/* "—" is an unpublished value, not a zero. Saying which it is
                      beats leaving the reader to guess (rule 5). */}
                  <p className="text-[10px] text-slate-500">
                    {v === null || v === undefined ? "not published for this country" : i.unit}
                  </p>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-[11px] text-slate-500">
            The charts below still draw all 54 countries, with {selectedRow.country} picked out in
            the accent colour. A comparison chart holding one point compares nothing — the value on
            its own is in the grid above.
          </p>
        </section>
      )}

      {/* ── 1 · Two ranked charts, side by side ── */}
      <div className="grid gap-5 xl:grid-cols-2">
        <RankedChart data={data} initial="unemploymentPct" selected={selected} />
        <RankedChart data={data} initial="belowPovertyPct" selected={selected} />
      </div>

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
              {/* Fixed radius: the dot says WHICH country, never how big it is. */}
              <ZAxis range={[150, 150]} />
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
              <Scatter data={pairs}>
                {pairs.map((d) => (
                  <Cell
                    key={d.country}
                    fill={selected && d.country === selected ? "var(--accent-ink)" : "var(--series)"}
                    fillOpacity={selected && d.country !== selected ? 0.25 : 0.95}
                  />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <Coverage
          shown={pairs.length}
          total={total}
          extra="A country needs a value for BOTH indicators to appear."
        />
      </section>

      {/* ── ILOSTAT youth panel ── */}
      <IloPanel data={data} selected={selected} />

      {/* ── Skill composition ── */}
      <SkillMixPanel data={data} selected={selected} />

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
              <ZAxis range={[150, 150]} />
              <Scatter data={demandVsNeed}>
                {demandVsNeed.map((d) => (
                  <Cell
                    key={d.country}
                    fill={
                      selected && d.country === selected
                        ? "var(--accent-ink)"
                        : d.postings === 0
                          ? "var(--hair)"
                          : "var(--series)"
                    }
                    fillOpacity={selected && d.country !== selected ? 0.25 : 0.95}
                  />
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

/**
 * One ranked column chart. Rendered twice side by side so two indicators can be
 * read against each other without switching a picker back and forth — the
 * comparison people actually want is between indicators, and a single chart
 * makes that a memory exercise.
 *
 * Each instance owns its own indicator state, so the pair is independent.
 */
function RankedChart({
  data,
  initial,
  selected,
}: {
  data: InsightsData;
  initial: IndicatorId;
  selected: string | null;
}) {
  const [id, setId] = useState<IndicatorId>(initial);
  const meta = metaFor(id);
  const ranked = useMemo(
    () =>
      data.rows
        .filter((r) => r.values[id] !== null && r.values[id] !== undefined)
        .map((r) => ({ country: r.country, value: r.values[id] as number }))
        .sort((a, b) => b.value - a.value),
    [data.rows, id],
  );

  return (
    <section className="dashboard-card p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-heading text-sm font-bold text-slate-900">Countries ranked</h2>
        <IndicatorPicker label="Show" value={id} onChange={setId} />
      </div>
      {/* Half the previous height: two of these share the row, and the ranking
          is read from the order far more than from the bar heights. */}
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
                formatter={(v) => [`${fmt(meta, v as number)} ${meta.unit}`, meta.label]}
              />
              <Bar dataKey="value" barSize={14}>
                {ranked.map((d) => (
                  <Cell
                    key={d.country}
                    fill={selected && d.country === selected ? "var(--accent-ink)" : "var(--series)"}
                    fillOpacity={selected && d.country !== selected ? 0.25 : 1}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        {meta.label} — {meta.unit}. {ranked.length} of {data.rows.length} countries carry a value;
        the rest publish none and are omitted rather than drawn as zero.
      </p>
    </section>
  );
}

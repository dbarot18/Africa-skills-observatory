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
import { SocioeconomicClusterPanel } from "@/app/components/socioeconomic-cluster-panel";
import { useCountrySelection } from "@/lib/use-country-selection";
import { AXIS, TOOLTIP, severityColor, severityRamp } from "@/app/components/insights-shared";
import { SeverityLegend } from "@/app/components/severity-legend";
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
  only,
}: {
  label: string;
  value: IndicatorId;
  onChange: (id: IndicatorId) => void;
  /**
   * Narrows the offered set. The demand-vs-need panel passes one, because an
   * indicator with no need direction cannot be ranked by need and offering it
   * would produce a list of countries ranked as needy for being populous.
   * Filtering the picker refuses the question at the control rather than
   * rendering an empty panel after the fact.
   */
  only?: (indicator: IndicatorMeta) => boolean;
}) {
  const offered = only ? INDICATORS.filter(only) : INDICATORS;
  const groups = Array.from(new Set(offered.map((i) => i.group)));
  return (
    <label className="flex items-center gap-2 text-xs text-slate-500">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as IndicatorId)}
        className="border border-(--hair) bg-(--panel) px-2 py-1 text-xs text-slate-900"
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

  // Dots take their colour from the X indicator, on its own need direction; an
  // indicator with no direction leaves them in the neutral hue rather than
  // asserting one end is worse.
  const pairColor = useMemo(
    () => severityRamp(pairs.map((p) => p.x), xMeta.needDirection),
    [pairs, xMeta.needDirection],
  );

  // ── Demand vs need ──
  // Only the selection lives here; the ranking and its shaping belong to
  // DemandVsNeedPanel, which is the sole reader of them.
  const [needId, setNeedId] = useState<IndicatorId>("unemploymentPct");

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
            className="shrink-0 text-xs text-(--accent-ink) hover:underline"
          >
            View the layer →
          </a>
        </div>
        <p className="mt-3 border-l-2 border-(--hair) pl-3 text-xs leading-relaxed text-slate-500">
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
                <div key={i.id} className="bg-(--page) px-3 py-2.5 ring-1 ring-(--hair)">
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
        <div className="h-105">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart accessibilityLayer margin={{ top: 8, right: 24, bottom: 28, left: 8 }}>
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
        <Coverage
          shown={pairs.length}
          total={total}
          extra="A country needs a value for BOTH indicators to appear."
        />
      </section>

      {/* ── ILOSTAT youth panel ── */}
      <IloPanel data={data} selected={selected} />

      {/* ── Socio-economic clusters (k-means, computed offline in Python) ── */}
      <SocioeconomicClusterPanel selected={selected} />

      {/* ── Skill composition ── */}
      <SkillMixPanel data={data} selected={selected} />

      {/* ── 3 · Demand vs need ── */}
      <DemandVsNeedPanel
        data={data}
        total={total}
        selected={selected}
        needId={needId}
        setNeedId={setNeedId}
      />
    </div>
  );
}

/**
 * Competition ranking: equal values share a rank, and the next value skips.
 *
 * Ties are not a formality here. Most African countries have zero postings in
 * this corpus, and zero is a real measurement rather than a missing one — but
 * there is nothing inside a set of zeroes to order, so ranking them 31st, 32nd,
 * 33rd would invent a precision the data does not have. They come back sharing
 * one rank, and the panel draws them as one tied block.
 */
function rankBy<T>(items: T[], value: (item: T) => number, descending: boolean) {
  const sorted = [...items].sort((a, b) =>
    descending ? value(b) - value(a) : value(a) - value(b),
  );
  const ranks = new Map<T, number>();
  sorted.forEach((item, index) => {
    if (index > 0 && value(item) === value(sorted[index - 1])) {
      ranks.set(item, ranks.get(sorted[index - 1]) as number);
      return;
    }
    ranks.set(item, index + 1);
  });
  return ranks;
}

/**
 * Where we observe hiring, against where the need is.
 *
 * ## Why two ranks and not two values
 *
 * The two quantities are not on one scale and never can be. Our y is a share of
 * a SCRAPED SAMPLE — South Africa is 62% of the corpus because our thirteen
 * sources cover it best, not because it holds 62% of African vacancies. The need
 * indicator beside it is a national statistic. Plotting them on shared axes was
 * already handled carefully, but it left the chart unreadable for a different
 * reason: that 62% compressed forty-odd countries onto the zero line, where no
 * two of them could be told apart.
 *
 * Ranks survive the mismatch. "We observe the 4th-most hiring here" and "this is
 * the 9th-neediest market" are both ordinal, both honest about a sample, and the
 * distance between the two dots is the only thing the panel claims: a market
 * where the need ranks far above what we observe. It is a statement about OUR
 * COVERAGE as much as about the country, which is the honest reading and is said
 * in the note.
 *
 * ## Direction, not magnitude
 *
 * Ranking by need requires knowing which end of an indicator IS need, so the
 * registry now declares it. Indicators that describe the shape of a population
 * rather than its welfare — total population, density, urban share, migration,
 * birth and fertility rates — carry `needDirection: null` and are withheld from
 * this panel's picker entirely. Offering them would force a guess at polarity
 * and rank countries as needy for being large, which is not a finding.
 */
function DemandVsNeedPanel({
  data,
  total,
  selected,
  needId,
  setNeedId,
}: {
  data: InsightsData;
  total: number;
  selected: string | null;
  needId: IndicatorId;
  setNeedId: (id: IndicatorId) => void;
}) {
  const needMeta = metaFor(needId);

  const rows = useMemo(() => {
    const present = data.rows.filter(
      (r) => r.values[needId] !== null && r.values[needId] !== undefined,
    );
    if (needMeta.needDirection === null) return [];

    // "higher" means a bigger number is more need, so rank descending.
    const needRanks = rankBy(
      present,
      (r) => r.values[needId] as number,
      needMeta.needDirection === "higher",
    );
    const coverageRanks = rankBy(present, (r) => r.postingsSharePct, true);

    return present
      .map((r) => {
        const needRank = needRanks.get(r) as number;
        const coverageRank = coverageRanks.get(r) as number;
        return {
          country: r.country,
          needRank,
          coverageRank,
          // Positive: the need ranks higher than our coverage of it.
          gap: coverageRank - needRank,
          value: r.values[needId] as number,
          postings: r.postings,
          postingsSharePct: r.postingsSharePct,
        };
      })
      .sort((a, b) => b.gap - a.gap || a.needRank - b.needRank);
  }, [data.rows, needId, needMeta.needDirection]);

  const count = rows.length;
  /** Rank 1 sits at the left of the track, the worst rank at the right. */
  const position = (rank: number) => (count > 1 ? ((rank - 1) / (count - 1)) * 100 : 0);

  return (
    <section className="dashboard-card p-5">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-1 font-heading text-sm font-bold text-slate-900">
          Where we observe hiring vs where the need is
          <InfoTip label="About this chart" align="left">
            Two ranks per country, not two values. Our coverage rank comes from each
            country&apos;s SHARE of the postings this platform has collected — a sample from 13 job
            boards, not a count of vacancies — so South Africa ranks first partly because our
            sources cover it best. The need rank comes from the chosen indicator, ranked in the
            direction that means more need. The two are never divided into each other, because a
            scraped share over a national percentage has no unit anyone can name; only the
            DISTANCE between the two ranks is read, and it says as much about our coverage as
            about the country.
          </InfoTip>
        </h2>
        <IndicatorPicker
          label="Need"
          value={needId}
          onChange={setNeedId}
          only={(i) => i.needDirection !== null}
        />
      </div>
      <p className="mb-3 text-xs text-slate-500">
        Need ranked by {needMeta.label.toLowerCase()} ({needMeta.unit},{" "}
        {needMeta.needDirection === "higher" ? "higher" : "lower"} means more need), against rank by
        share of all {formatInt(data.totalPostings)} postings collected. Widest gaps first.
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 rounded-full"
            style={{ background: "var(--series)" }}
          />
          Need rank
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 rounded-full border-2"
            style={{ borderColor: "var(--series)" }}
          />
          Our coverage rank
        </span>
        <span>Rank 1 at the left. A long line means high need where we observe little hiring.</span>
      </div>

      <div className="max-h-115 overflow-y-auto">
        <table className="w-full border-collapse text-[11px]">
          <caption className="sr-only">
            Countries ranked by need against our posting coverage, widest mismatch first. Each row
            gives the need rank, the coverage rank and the gap between them.
          </caption>
          <thead className="sticky top-0 bg-(--panel)">
            <tr className="text-slate-600">
              <th scope="col" className="px-2 py-1.5 text-left font-semibold">
                Country
              </th>
              <th scope="col" className="w-1/2 px-2 py-1.5 text-left font-semibold">
                Need rank vs coverage rank
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                Need
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                Coverage
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                Gap
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isSelected = selected === row.country;
              const from = Math.min(position(row.needRank), position(row.coverageRank));
              const to = Math.max(position(row.needRank), position(row.coverageRank));
              const dim = selected && !isSelected ? 0.35 : 1;
              return (
                <tr
                  key={row.country}
                  className="border-t border-(--rowline)"
                  style={{ outline: isSelected ? "1px solid var(--color-accent)" : undefined }}
                >
                  <th
                    scope="row"
                    className={`whitespace-nowrap px-2 py-1.5 text-left font-normal ${
                      isSelected ? "font-semibold text-slate-900" : "text-slate-700"
                    }`}
                  >
                    {row.country}
                  </th>
                  <td className="px-2 py-1.5">
                    {/* Decorative: every figure it encodes is in the three
                        numeric columns beside it, so announcing it again would
                        only add noise. */}
                    <div className="relative h-3.5" aria-hidden="true" style={{ opacity: dim }}>
                      <span
                        className="absolute top-1/2 h-px -translate-y-1/2"
                        style={{
                          left: `${from}%`,
                          width: `${to - from}%`,
                          background: "var(--series)",
                        }}
                      />
                      <span
                        className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-(--series) bg-(--panel)"
                        style={{ left: `${position(row.coverageRank)}%` }}
                      />
                      <span
                        className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
                        style={{
                          left: `${position(row.needRank)}%`,
                          // Rank 1 is the most need, so it sits at the red end.
                          background:
                            count > 1
                              ? severityColor((count - row.needRank) / (count - 1))
                              : severityColor(0.5),
                        }}
                      />
                    </div>
                  </td>
                  <td
                    className="px-2 py-1.5 text-right tabular-nums text-slate-700"
                    title={`${needMeta.label}: ${fmt(needMeta, row.value)} ${needMeta.unit}`}
                  >
                    {row.needRank}
                  </td>
                  <td
                    className="px-2 py-1.5 text-right tabular-nums text-slate-700"
                    title={`${formatInt(row.postings)} postings — ${row.postingsSharePct.toFixed(1)}% of the corpus`}
                  >
                    {row.coverageRank}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">
                    {row.gap > 0 ? `+${row.gap}` : row.gap}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Coverage
        shown={count}
        total={total}
        extra="Countries with zero postings collected share one coverage rank — zero is a real count, but a set of zeroes holds nothing to order, so they are drawn tied rather than sequenced."
      />
    </section>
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

  const barColor = useMemo(
    () => severityRamp(ranked.map((r) => r.value), meta.needDirection),
    [ranked, meta.needDirection],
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
                formatter={(v) => [`${fmt(meta, v as number)} ${meta.unit}`, meta.label]}
              />
              <Bar dataKey="value" barSize={14}>
                {ranked.map((d) => (
                  <Cell
                    key={d.country}
                    fill={selected && d.country === selected ? "var(--accent-ink)" : barColor(d.value)}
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
        {meta.label} — {meta.unit}. {ranked.length} of {data.rows.length} countries carry a value;
        the rest publish none and are omitted rather than drawn as zero.
      </p>
    </section>
  );
}

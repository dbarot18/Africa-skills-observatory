"use client";

import { useState } from "react";
import type { CountryProfile, ProfileSource, SectorSplit } from "@/lib/country-profiles";
import { InfoTip } from "@/app/components/info-tip";

/**
 * Country socio-economic profile for the Spatial Atlas.
 *
 * Null is rendered as an em-dash everywhere, never as 0 or a blank — the source
 * omits values for some countries and "not reported" must stay distinguishable
 * from "zero" (rule 5).
 *
 * The population chart is hand-built SVG rather than Recharts: it is seven fixed
 * points with no interaction beyond a hover label, and it must inherit the card
 * background, which is simpler to do directly than to theme a chart library into.
 */

const fmtInt = (v: number | null) => (v === null ? "—" : new Intl.NumberFormat("en-US").format(v));
const fmtPct = (v: number | null, dp = 1) => (v === null ? "—" : `${v.toFixed(dp)}%`);
const fmtNum = (v: number | null, dp = 2) => (v === null ? "—" : v.toFixed(dp));

function fmtCompactUsd(millions: number | null) {
  if (millions === null) return "—";
  if (millions >= 1_000_000) return `$${(millions / 1_000_000).toFixed(2)}T`;
  if (millions >= 1000) return `$${(millions / 1000).toFixed(1)}B`;
  return `$${millions.toFixed(0)}M`;
}

export function CountryProfileCard({
  profile,
  source,
  flag,
}: {
  profile: CountryProfile;
  source: ProfileSource;
  flag: string;
}) {
  const [showTable, setShowTable] = useState(false);
  const p = profile;

  return (
    <section className="dashboard-card overflow-hidden p-0">
      {/* ── Header ── */}
      <header className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">{p.country}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {[p.region, p.incomeGroup, p.iso ? `ISO ${p.iso}` : null]
              .filter(Boolean)
              .map((b) => (
                <span
                  key={b as string}
                  className="rounded-full border border-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-600"
                >
                  {b}
                </span>
              ))}
          </div>
        </div>
        <span className="text-3xl leading-none">{flag}</span>
      </header>

      {/* ── Hero ── */}
      <div className="border-b border-slate-200 px-6 py-5">
        <p className="text-xs uppercase tracking-wide text-slate-400">Population</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-3">
          <span className="text-4xl font-bold tracking-tight text-slate-900">
            {fmtInt(p.population)}
          </span>
          {p.growthRate !== null && (
            <span className="text-sm font-bold text-emerald-700">
              ▲ {p.growthRate.toFixed(2)}% annual growth
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-slate-500">
          {p.areaSqKm !== null ? `${fmtInt(Math.round(p.areaSqKm))} km²` : "— km²"}
          {" · "}
          {p.densitySqMi !== null ? `${Math.round(p.densitySqMi)} people/mi²` : "—"}
          {" · "}
          {fmtPct(p.urbanPct, 0)} urban
        </p>
      </div>

      {/* ── Stat grid ── */}
      <div className="grid grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-4">
        <Stat label="Total GDP" value={fmtCompactUsd(p.gdpTotalUsdM)} foot="World Bank, current US$" />
        <Stat
          label="GDP per capita (PPP)"
          value={p.gdpPerCapitaPpp === null ? "—" : `$${fmtInt(p.gdpPerCapitaPpp)}`}
          foot={p.gdpPerCapitaWb === null ? "—" : `$${fmtInt(p.gdpPerCapitaWb)} nominal`}
        />
        <Stat label="Unemployment" value={fmtPct(p.unemploymentPct)} foot="of labour force" />
        <Stat label="Below poverty line" value={fmtPct(p.belowPovertyPct)} foot="national rate" />
        <Stat label="Life expectancy" value={p.lifeExpectancy === null ? "—" : `${p.lifeExpectancy} yrs`} foot="at birth" />
        <Stat label="Literacy rate" value={fmtPct(p.literacyPct, 0)} foot="adult population" />
        <Stat
          label="GDP growth (2021)"
          value={fmtPct(p.gdpGrowth2021)}
          foot={p.gdpGrowth === null ? "—" : `${p.gdpGrowth.toFixed(1)}% latest year`}
        />
        <Stat label="Fertility rate" value={fmtNum(p.fertilityRate)} foot="births per woman" />
      </div>

      {/* ── Population growth ── */}
      {p.populationSeries.length > 1 && (
        <div className="border-b border-slate-200 px-6 py-5">
          <h3 className="text-sm font-bold text-slate-900">
            Population growth, {p.populationSeries[0].year}–
            {p.populationSeries[p.populationSeries.length - 1].year}
          </h3>
          <p className="mb-3 text-xs text-slate-400">Hover a point for the exact value</p>
          <PopulationChart series={p.populationSeries} />
        </div>
      )}

      {/* ── Sector comparison ── */}
      {(p.gdpBySector.primary !== null || p.labourBySector.primary !== null) && (
        <div className="border-b border-slate-200 px-6 py-5">
          <h3 className="text-sm font-bold text-slate-900">
            Where GDP comes from vs where the workforce is
          </h3>
          <p className="mb-3 text-xs text-slate-400">Share of GDP and share of labour force, by sector</p>
          <div className="mb-3 flex flex-wrap gap-4 text-xs text-slate-600">
            <Legend color="#2a78d6" label="Share of GDP" />
            <Legend color="#eb6834" label="Share of labour force" />
          </div>
          <SectorBars gdp={p.gdpBySector} labour={p.labourBySector} />
          <ProductivityCallout country={p.country} gdp={p.gdpBySector} labour={p.labourBySector} />
        </div>
      )}

      {/* ── Age structure ── */}
      {p.ageStructure.working !== null && (
        <div className="border-b border-slate-200 px-6 py-5">
          <h3 className="text-sm font-bold text-slate-900">Age structure</h3>
          <p className="mb-3 text-xs text-slate-400">Share of population by age group</p>
          <div className="flex h-6 w-full overflow-hidden rounded">
            {[
              { v: p.ageStructure.young, c: "#2a78d6" },
              { v: p.ageStructure.working, c: "#eb6834" },
              { v: p.ageStructure.old, c: "#1baf7a" },
            ].map((s, i) =>
              s.v === null ? null : (
                <div key={i} style={{ width: `${s.v}%`, backgroundColor: s.c }} />
              ),
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-4 text-xs text-slate-600">
            <Legend color="#2a78d6" label={`0–14 years — ${fmtPct(p.ageStructure.young, 0)}`} />
            <Legend color="#eb6834" label={`15–64 years — ${fmtPct(p.ageStructure.working, 0)}`} />
            <Legend color="#1baf7a" label={`65+ years — ${fmtPct(p.ageStructure.old, 0)}`} />
          </div>
        </div>
      )}

      {/* ── Health & social ── */}
      <div className="border-b border-slate-200 px-6 py-5">
        <h3 className="mb-3 text-sm font-bold text-slate-900">Health &amp; social indicators</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Tile label="Infant mortality" value={fmtNum(p.infantMortality)} unit="/ 1,000 live births" />
          <Tile label="Maternal mortality" value={fmtInt(p.maternalMortality)} unit="/ 100,000 births" />
          <Tile label="Physicians" value={fmtNum(p.physiciansPer1000)} unit="/ 1,000 people" />
          <Tile label="Birth rate" value={fmtNum(p.birthRate)} unit="/ 1,000" />
          <Tile label="Death rate" value={fmtNum(p.deathRate)} unit="/ 1,000" />
          <Tile label="Net migration" value={fmtNum(p.netMigration)} unit="/ 1,000" />
        </div>

        {(p.literacyMalePct !== null || p.literacyFemalePct !== null) && (
          <div className="mt-5">
            <p className="mb-2.5 text-xs text-slate-400">Literacy rate by gender</p>
            <LiteracyBar who="Male" pct={p.literacyMalePct} color="#2a78d6" />
            <LiteracyBar who="Female" pct={p.literacyFemalePct} color="#eb6834" />
          </div>
        )}
      </div>

      {/* ── Full table + provenance ── */}
      <div className="px-6 py-5">
        <button
          type="button"
          onClick={() => setShowTable((v) => !v)}
          className="text-xs text-slate-500 underline underline-offset-2 hover:text-slate-700"
        >
          {showTable ? "Hide" : "View"} full underlying data table
        </button>
        {showTable && <FullTable p={p} />}

        <p className="mt-4 flex items-start gap-1 text-[11px] leading-relaxed text-slate-500">
          <span>
            Source: {source.title} — {source.publisher}, via {source.portal}. Licensed{" "}
            {source.licence}.
          </span>
          <InfoTip label="About this source" align="right">
            {source.caveat}
            <span className="mt-2 block">
              Where the World Bank series already in this dashboard covers the same indicator
              (population, life expectancy, GDP growth), prefer that one — it carries a stated
              indicator code and year. Treat these figures as context, not as the citation.
            </span>
          </InfoTip>
        </p>
      </div>
    </section>
  );
}

/* ── pieces ─────────────────────────────────────────────────────────────── */

function Stat({ label, value, foot }: { label: string; value: string; foot: string }) {
  return (
    <div className="bg-white px-4 py-3.5">
      <p className="text-[11px] text-slate-400">{label}</p>
      <p className="mt-1 text-xl font-bold tracking-tight text-slate-900">{value}</p>
      <p className="text-[11px] text-slate-400">{foot}</p>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}

function Tile({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="rounded-lg border border-slate-200 px-3.5 py-3">
      <p className="text-[11px] text-slate-400">{label}</p>
      <p className="mt-0.5 text-base font-bold text-slate-900">
        {value} <span className="text-[11px] font-normal text-slate-400">{unit}</span>
      </p>
    </div>
  );
}

function LiteracyBar({ who, pct, color }: { who: string; pct: number | null; color: string }) {
  return (
    <div className="mb-2 flex items-center gap-2.5 text-xs">
      <span className="w-12 text-slate-500">{who}</span>
      <span className="h-2 flex-1 overflow-hidden rounded bg-slate-200">
        {pct !== null && (
          <span className="block h-full rounded" style={{ width: `${pct}%`, backgroundColor: color }} />
        )}
      </span>
      <span className="w-11 text-right font-bold tabular-nums text-slate-700">{fmtPct(pct, 1)}</span>
    </div>
  );
}

/** Seven points, plotted directly. Y axis starts at 0 so the growth is not exaggerated. */
function PopulationChart({ series }: { series: { year: number; value: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 600;
  const H = 200;
  const left = 60;
  const right = 580;
  const top = 20;
  const base = 164;
  const max = Math.max(...series.map((s) => s.value));
  const x = (i: number) => left + (i / (series.length - 1)) * (right - left);
  const y = (v: number) => base - (v / max) * (base - top);
  const line = series.map((s, i) => `${x(i)},${y(s.value)}`).join(" L ");
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible" role="img" aria-label="Population over time">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} y1={base - t * (base - top)} x2={right} y2={base - t * (base - top)} stroke="#e2e8f0" />
          <text x={left - 8} y={base - t * (base - top) + 3} textAnchor="end" fontSize="10.5" fill="#94a3b8">
            {t === 0 ? "0" : `${Math.round((max * t) / 1_000_000)}M`}
          </text>
        </g>
      ))}
      <path d={`M ${line} L ${x(series.length - 1)},${base} L ${x(0)},${base} Z`} fill="#2a78d6" fillOpacity={0.14} />
      <path d={`M ${line}`} fill="none" stroke="#2a78d6" strokeWidth={2} strokeLinecap="round" />
      {series.map((s, i) => (
        <g key={s.year}>
          <circle
            cx={x(i)}
            cy={y(s.value)}
            r={12}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          />
          <circle cx={x(i)} cy={y(s.value)} r={4} fill="#2a78d6" stroke="#fff" strokeWidth={2} />
          <text x={x(i)} y={base + 16} textAnchor="middle" fontSize="10.5" fill="#94a3b8">
            {s.year}
          </text>
        </g>
      ))}
      {hover !== null && (
        <g transform={`translate(${Math.min(Math.max(x(hover) - 60, 4), W - 124)}, ${y(series[hover].value) - 46})`}>
          <rect width={120} height={34} rx={6} fill="#0f172a" />
          <text x={10} y={14} fontSize="11" fontWeight="600" fill="#fff">
            {series[hover].year}
          </text>
          <text x={10} y={27} fontSize="11" fontWeight="600" fill="#fff">
            {new Intl.NumberFormat("en-US").format(series[hover].value)}
          </text>
        </g>
      )}
    </svg>
  );
}

function SectorBars({ gdp, labour }: { gdp: SectorSplit; labour: SectorSplit }) {
  const rows: { label: string; g: number | null; l: number | null }[] = [
    { label: "Primary (agriculture)", g: gdp.primary, l: labour.primary },
    { label: "Secondary (industry)", g: gdp.secondary, l: labour.secondary },
    { label: "Tertiary (services)", g: gdp.tertiary, l: labour.tertiary },
  ];
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.label}>
          <p className="mb-1 text-xs font-semibold text-slate-600">{r.label}</p>
          <Bar pct={r.g} color="#2a78d6" />
          <Bar pct={r.l} color="#eb6834" />
        </div>
      ))}
    </div>
  );
}

function Bar({ pct, color }: { pct: number | null; color: string }) {
  return (
    <div className="mb-1 flex items-center gap-2">
      <span className="h-3.5 flex-1 overflow-hidden rounded bg-slate-100">
        {pct !== null && (
          <span className="block h-full rounded" style={{ width: `${pct}%`, backgroundColor: color }} />
        )}
      </span>
      <span className="w-12 text-right text-[11px] font-semibold tabular-nums text-slate-700">
        {fmtPct(pct, 1)}
      </span>
    </div>
  );
}

/**
 * Only shown when both sides are present and the gap is large. A "productivity
 * gap" claim on partial data would be an invented finding.
 */
function ProductivityCallout({
  country,
  gdp,
  labour,
}: {
  country: string;
  gdp: SectorSplit;
  labour: SectorSplit;
}) {
  if (gdp.primary === null || labour.primary === null) return null;
  const gap = labour.primary - gdp.primary;
  if (gap < 15) return null;
  return (
    <div className="mt-3.5 rounded-lg border border-orange-200 bg-orange-50 px-3.5 py-3 text-xs leading-relaxed text-slate-700">
      <b className="text-slate-900">Sector mismatch:</b> {labour.primary.toFixed(0)}% of{" "}
      {country}&rsquo;s labour force works in agriculture, which produces{" "}
      {gdp.primary.toFixed(0)}% of GDP
      {labour.tertiary !== null && gdp.tertiary !== null && (
        <>
          , while services employ {labour.tertiary.toFixed(0)}% and generate{" "}
          {gdp.tertiary.toFixed(0)}%
        </>
      )}
      . Output per worker differs sharply by sector — worth reading alongside where the job
      postings actually are.
    </div>
  );
}

function FullTable({ p }: { p: CountryProfile }) {
  const rows: [string, string][] = [
    ["Country", p.country],
    ["ISO", p.iso ?? "—"],
    ["Region", p.region ?? "—"],
    ["Income group", p.incomeGroup ?? "—"],
    ["Population", fmtInt(p.population)],
    ["Growth rate", fmtPct(p.growthRate, 2)],
    ["Area (km²)", p.areaSqKm === null ? "—" : fmtInt(Math.round(p.areaSqKm))],
    ["Population density (per mi², 2019)", fmtNum(p.densitySqMi)],
    ["Urban", fmtPct(p.urbanPct, 0)],
    ["Age 0–14", fmtPct(p.ageStructure.young, 0)],
    ["Age 15–64", fmtPct(p.ageStructure.working, 0)],
    ["Age 65+", fmtPct(p.ageStructure.old, 0)],
    ["Total GDP (US$M)", fmtInt(p.gdpTotalUsdM === null ? null : Math.round(p.gdpTotalUsdM))],
    ["GDP per capita (PPP)", p.gdpPerCapitaPpp === null ? "—" : `$${fmtInt(p.gdpPerCapitaPpp)}`],
    ["GDP per capita (World Bank)", p.gdpPerCapitaWb === null ? "—" : `$${fmtInt(p.gdpPerCapitaWb)}`],
    ["GDP growth", fmtPct(p.gdpGrowth)],
    ["GDP growth 2021", fmtPct(p.gdpGrowth2021)],
    ["GDP — primary", fmtPct(p.gdpBySector.primary)],
    ["GDP — secondary", fmtPct(p.gdpBySector.secondary)],
    ["GDP — tertiary", fmtPct(p.gdpBySector.tertiary)],
    ["Labour force — primary", fmtPct(p.labourBySector.primary)],
    ["Labour force — secondary", fmtPct(p.labourBySector.secondary)],
    ["Labour force — tertiary", fmtPct(p.labourBySector.tertiary)],
    ["Unemployment", fmtPct(p.unemploymentPct)],
    ["Below poverty line", fmtPct(p.belowPovertyPct)],
    ["Literacy — overall", fmtPct(p.literacyPct)],
    ["Literacy — male", fmtPct(p.literacyMalePct)],
    ["Literacy — female", fmtPct(p.literacyFemalePct)],
    ["Life expectancy", fmtNum(p.lifeExpectancy, 1)],
    ["Life expectancy — male", fmtNum(p.lifeExpectancyMale, 0)],
    ["Life expectancy — female", fmtNum(p.lifeExpectancyFemale, 0)],
    ["Infant mortality", fmtNum(p.infantMortality)],
    ["Maternal mortality", fmtInt(p.maternalMortality)],
    ["Birth rate", fmtNum(p.birthRate)],
    ["Death rate", fmtNum(p.deathRate)],
    ["Fertility rate", fmtNum(p.fertilityRate)],
    ["Net migration", fmtNum(p.netMigration)],
    ["Physicians (per 1,000)", fmtNum(p.physiciansPer1000)],
  ];
  return (
    <table className="mt-3 w-full text-xs">
      <thead>
        <tr className="border-b border-slate-200 text-left text-slate-400">
          <th className="py-1.5 font-semibold">Field</th>
          <th className="py-1.5 font-semibold">Value</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k} className="border-b border-slate-100 last:border-0">
            <td className="py-1.5 text-slate-600">{k}</td>
            <td className="py-1.5 tabular-nums text-slate-900">{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

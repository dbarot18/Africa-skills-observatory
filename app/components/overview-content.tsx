"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  Briefcase,
  Building2,
  Cloud,
  DollarSign,
  Target,
  TrendingUp,
} from "lucide-react";
import type { DashboardData } from "@/lib/dashboard-data";
import {
  DataSourceBadge,
  formatCurrency,
  formatInt,
  GAP_COLORS,
  KpiCard,
} from "@/app/components/charts/shared";
import { AfricaChoroplethMap } from "@/app/components/africa-choropleth-map";
import {
  NationalAttainmentMap,
  SubnationalAttainmentMap,
} from "@/app/components/attainment-map";
import { YouthEmploymentSnapshotCard } from "@/app/components/youth-employment-snapshot";
import { DemographicsGapCard } from "@/app/components/demographics-gap-card";
import { WorkforceContextStrip } from "@/app/components/workforce-context-strip";
import { useCountrySelection } from "@/lib/use-country-selection";
import { curriculumCountryNames, formatList } from "@/lib/curriculum-countries";
import { InfoTip } from "@/app/components/info-tip";

function trendFrom(change: number | null): "up" | "down" {
  return (change ?? 0) >= 0 ? "up" : "down";
}

export function OverviewContent({ data, country }: { data: DashboardData; country: string }) {
  const [mapView, setMapView] = useState<"map" | "table">("map");
  const [showAllSkills, setShowAllSkills] = useState(false);
  // Same hook the job map uses — one selection, two panels.
  const { select: selectCountry } = useCountrySelection();
  const tableRows =
    country === "All Countries"
      ? data.jobsByCountry
      : data.jobsByCountry.filter((item) => item.country === country);

  const demandMixData = [
    { name: "Technical", value: data.demandMix.technical },
    { name: "Digital", value: data.demandMix.digital },
    { name: "Soft Skills", value: data.demandMix.soft },
    { name: "Business", value: data.demandMix.business },
  ];

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <DataSourceBadge sources={data.meta.dataSources} />
        <p className="text-[11px] text-slate-400">
          Jobs last updated: {new Date(data.meta.lastUpdatedAt).toLocaleString()}
        </p>
      </div>

      <section data-report-capture="snapshot" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard
          title="Total Job Postings"
          value={formatInt(data.kpis.totalJobs)}
          change={data.kpis.growthPct}
          changeLabel="vs previous 30 days"
          trend={trendFrom(data.kpis.growthPct)}
          icon={Briefcase}
          iconBg="bg-blue-500"
          sparkColor="#3b82f6"
          sparkData={data.trends.jobs}
          href={country === "All Countries" ? "/jobs" : `/jobs?country=${encodeURIComponent(country)}`}
        />
        <KpiCard
          title="Unique Companies"
          value={formatInt(data.kpis.uniqueCompanies)}
          change={data.kpis.companyGrowthPct}
          changeLabel="vs previous 30 days"
          trend={trendFrom(data.kpis.companyGrowthPct)}
          icon={Building2}
          iconBg="bg-emerald-500"
          sparkColor="#10b981"
          sparkData={data.trends.companies}
        />
        <KpiCard
          title="In-Demand Skills"
          value={formatInt(data.kpis.inDemandSkills)}
          change={data.kpis.skillsGrowthPct}
          changeLabel="vs previous 30 days"
          trend={trendFrom(data.kpis.skillsGrowthPct)}
          icon={Target}
          iconBg="bg-violet-500"
          sparkColor="#8b5cf6"
          sparkData={data.trends.skills}
        />
        <KpiCard
          title="Avg. Salary (USD)"
          value={data.kpis.avgSalaryUsd > 0 ? formatCurrency(data.kpis.avgSalaryUsd) : "N/A"}
          change={data.kpis.salaryGrowthPct}
          changeLabel="vs previous 30 days"
          trend={trendFrom(data.kpis.salaryGrowthPct)}
          icon={DollarSign}
          iconBg="bg-amber-500"
          sparkColor="#f59e0b"
          sparkData={data.trends.salary}
          sparkFormat={formatCurrency}
        />
        {/* Curriculum gap needs curriculum supply, which exists only for the
            countries in COUNTRY_CURRICULA. Do not name them here — derive the
            list so adding a country cannot leave this copy stale. Anywhere else
            the card shows an explicit blank plus a coverage note, never a 0. */}
        <KpiCard
          title={`Curriculum Gap${data.syllabusGap ? ` — ${data.syllabusGap.country}` : ""}`}
          value={data.kpis.curriculumGapPct == null ? "—" : `${data.kpis.curriculumGapPct}%`}
          caption={
            data.syllabusGap
              ? `${data.syllabusGap.source} · supply in ${data.syllabusGap.supplyUnit} (${data.syllabusGap.granularity}-level)`
              : `Curriculum data not yet available for ${
                  country === "All Countries" ? "this selection" : country
                } — ingested for ${formatList(curriculumCountryNames())}`
          }
          icon={AlertTriangle}
          iconBg={data.syllabusGap ? "bg-red-500" : "bg-slate-300"}
          sparkColor="#ef4444"
        />
      </section>

      <section className="grid gap-4 lg:grid-cols-12">
        <article data-report-capture="jobs-by-country" className="dashboard-card p-5 lg:col-span-4">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              {country !== "All Countries"
                ? `Regional view: ${country}`
                : "Job Postings by Country"}
            </h2>
            <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMapView("map")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mapView === "map" ? "bg-blue-600 text-onaccent" : "text-slate-500"
                }`}
              >
                Map
              </button>
              <button
                type="button"
                onClick={() => setMapView("table")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mapView === "table" ? "bg-blue-600 text-onaccent" : "text-slate-500"
                }`}
              >
                Table
              </button>
            </div>
          </div>
          {mapView === "map" ? (
            <AfricaChoroplethMap
              countries={data.jobsByCountry}
              regionalJobs={data.regionalJobs}
            />
          ) : (
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {tableRows.length === 0 ? (
                <p className="text-sm text-slate-500">No job counts for this filter.</p>
              ) : (
                tableRows.map((item) => (
                  <div key={item.country} className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2 text-slate-700">
                      <span>{item.flag}</span>
                      {item.country}
                    </span>
                    <span className="font-semibold text-slate-900">{formatInt(item.jobs)}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </article>

        <article data-report-capture="top-skills" className="dashboard-card p-5 lg:col-span-4">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Top In-Demand Skills</h2>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                onClick={() => setShowAllSkills(false)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${!showAllSkills ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
              >
                Top 10
              </button>
              <button
                onClick={() => setShowAllSkills(true)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${showAllSkills ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
              >
                Show All
              </button>
            </div>
          </div>
          {(() => {
            const displayed = showAllSkills ? data.topSkills : data.topSkills.slice(0, 10);
            const innerH = Math.max(240, displayed.length * 28);
            return (
              <div className="h-118 overflow-y-auto">
                <div style={{ height: innerH }}>
                  <ResponsiveContainer width="100%" height={innerH}>
                    <BarChart accessibilityLayer data={displayed} layout="vertical" margin={{ top: 0, right: 20, left: 0, bottom: 0 }}>
                      <XAxis type="number" hide />
                      <YAxis type="category" dataKey="name" width={100} tick={{ fontSize: 11, fill: "var(--ink-dim)" }} axisLine={false} tickLine={false} />
                      <Tooltip formatter={(value) => [`${value ?? 0}%`, "Share of demand"]} contentStyle={{ borderRadius: 0, border: "1px solid var(--hair)", background: "var(--panel)", color: "var(--ink)", fontSize: 12 }} />
                      <Bar dataKey="demandPct" fill="var(--series)" radius={[0, 4, 4, 0]} barSize={14} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            );
          })()}
        </article>

        <div className="flex flex-col gap-4 lg:col-span-4">
          {/* Mirrors the job map on the left. Both read the same ?country=
              selection — no per-panel selection state. */}
          <article className="dashboard-card flex-1 p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              {country === "All Countries"
                ? "Workforce Readiness by Country"
                : `Workforce Readiness by Region — ${country}`}
            </h2>
            {country === "All Countries" ? (
              <>
                <p className="mb-3 text-xs text-slate-500">
                  % of population 6+ with secondary or higher education · DHS Program, most recent
                  survey per country
                  {data.attainment.nationalYearSpan && (
                    <>
                      {" "}
                      ({data.attainment.nationalYearSpan.min}–
                      {data.attainment.nationalYearSpan.max})
                    </>
                  )}
                  . Countries are not observed in the same year — hover for each survey year, and
                  read this as coverage, not a like-for-like ranking.
                </p>
                <NationalAttainmentMap
                  national={data.attainment.national}
                  onSelectCountry={selectCountry}
                />
              </>
            ) : data.attainment.country ? (
              <>
                <p className="mb-3 text-xs text-slate-500">
                  % of population 6+ with secondary or higher education ·{" "}
                  {data.attainment.country.source} {data.attainment.country.surveyYear}
                </p>
                <SubnationalAttainmentMap data={data.attainment.country} />
              </>
            ) : (
              // The Africa map above shows a national figure for far more
              // countries than have a regional breakdown built. Saying "DHS has
              // no survey" asserted something about the source that was never
              // checked — the real limit is which countries this app fetched
              // ADM1 data for. Derive that list rather than restating a number,
              // which would go stale the moment the build list changes.
              <div className="mt-4 space-y-2 text-sm text-slate-500">
                <p>
                  No regional breakdown has been built for {country} yet, so nothing is shown
                  here rather than a figure carried over from the national number.
                </p>
                <p className="text-xs">
                  {country}&rsquo;s national figure on the Africa map is real and comes from its
                  own DHS survey. Regional detail is currently built for{" "}
                  <span className="font-medium text-slate-600">
                    {formatList(data.attainment.regionalCountries)}
                  </span>
                  ; whether DHS publishes a regional survey for {country} has not been checked.
                </p>
              </div>
            )}
          </article>

          <article className="dashboard-card p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Top Emerging Technologies</h2>
            <div className="space-y-2">
              {data.emergingTechnologies.slice(0, 5).map((item) => (
                <div key={item.name} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                  <span className="flex items-center gap-2 text-sm text-slate-700">
                    <Cloud className="h-3.5 w-3.5 text-blue-500" />
                    {item.name}
                  </span>
                  <span className="flex items-center gap-1 text-sm font-semibold text-emerald-600">
                    <TrendingUp className="h-3.5 w-3.5" />
                    {item.growthPct}%
                  </span>
                </div>
              ))}
            </div>
          </article>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-12">
        <article className="dashboard-card p-5 lg:col-span-6">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Remote Jobs by City (Top 10)</h2>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart accessibilityLayer data={data.jobsByCity} layout="vertical" margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="city" width={90} tick={{ fontSize: 10, fill: "var(--ink-dim)" }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(value) => [formatInt(Number(value ?? 0)), "Jobs"]} contentStyle={{ borderRadius: 0, border: "1px solid var(--hair)", background: "var(--panel)", color: "var(--ink)", fontSize: 12 }} />
                <Bar dataKey="jobs" fill="var(--series)" radius={[0, 4, 4, 0]} barSize={12} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>

        {/* Demand mix only — no supply series exists for these countries, so
            none is drawn. The curriculum comparison lives on /gaps. */}
        <article data-report-capture="demand-mix" className="dashboard-card p-5 lg:col-span-6">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Mix within technology demand</h2>
          <p className="mb-2 flex items-start gap-1 text-xs text-slate-500">
            <span>Share of technology skill mentions in job postings. Demand only — not a gap.</span>
            <InfoTip label="Why the soft and business shares are zero">
              The platform is scoped to technology, so finance, accounting, leadership,
              communication, customer service and marketing are excluded before this is computed.
              The soft and business slices are near zero by construction — a property of the scope,
              not evidence that employers do not want those skills.
            </InfoTip>
          </p>
          <div className="relative h-44">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={demandMixData} cx="50%" cy="50%" innerRadius={50} outerRadius={72} paddingAngle={3} dataKey="value" isAnimationActive={false}>
                  {demandMixData.map((_, index) => (
                    <Cell key={index} fill={GAP_COLORS[index % GAP_COLORS.length]} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-bold text-slate-900">{data.demandMix.topCategoryShare}%</span>
              <span className="text-[10px] text-slate-500">Top category</span>
            </div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
            {demandMixData.map((item, i) => (
              <div key={item.name} className="flex items-center gap-1.5 text-xs text-slate-600">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: GAP_COLORS[i % GAP_COLORS.length] }} />
                <span className="truncate">{item.name}</span>
                <span className="ml-auto font-semibold text-slate-800">{item.value}%</span>
              </div>
            ))}
          </div>
        </article>
      </section>

      <section>
        <div className="mb-2">
          <h2 className="text-sm font-semibold text-slate-900">Labour-market context</h2>
          <p className="text-xs text-slate-500">
            Official World Bank &amp; ILOSTAT indicators — separate from job-posting demand above.
          </p>
        </div>
        <div className="space-y-4">
          <YouthEmploymentSnapshotCard snapshot={data.youthEmployment} country={country} />
          <WorkforceContextStrip context={data.workforceContext} />
          <DemographicsGapCard snapshot={data.demographics} />
        </div>
      </section>
    </>
  );
}

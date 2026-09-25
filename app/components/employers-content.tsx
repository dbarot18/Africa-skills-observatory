"use client";

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Search } from "lucide-react";
import type { DashboardData } from "@/lib/dashboard-data";
import { InfoTip } from "@/app/components/info-tip";
import { formatInt } from "@/app/components/charts/shared";

/** Rows shown before "Show All" — matches the Top-10 default on Overview's skills. */
const DEFAULT_ROWS = 15;

/**
 * Employer demand. Everything here comes from Job.company and the skill links
 * already in the database — no employer reference data exists, so there is no
 * industry, size, rating or revenue anywhere on this page, and none is inferred.
 *
 * Caveats live behind InfoTips rather than in a printed block: they are as long
 * as the findings, and readers skipped them when they were a wall of amber.
 */
export function EmployersContent({ data }: { data: DashboardData }) {
  const e = data.employerInsights;
  const country = data.meta.country;
  const hasRows = e.rows.length > 0;

  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");

  // Rank is the employer's position in the FULL ranking, carried onto each row.
  // Using the array index would renumber from 1 whenever the list is filtered,
  // so searching a small employer would show it as rank 1.
  const rankedRows = useMemo(
    () => e.rows.map((row, i) => ({ ...row, rank: i + 1 })),
    [e.rows],
  );

  // Search matches on the same normalised key used to merge names, so "standard
  // bank" finds "Standard Bank Group" whichever way the user types it.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!q) return rankedRows;
    return rankedRows.filter((r) =>
      r.employer.toLowerCase().replace(/[^a-z0-9]/g, "").includes(q),
    );
  }, [rankedRows, query]);

  // A search should look through every employer, not just the visible slice —
  // otherwise searching a small company silently returns nothing.
  const searching = query.trim().length > 0;
  const visible = searching || showAll ? filtered : filtered.slice(0, DEFAULT_ROWS);

  // Top 10 keeps the bars readable; the table below carries the full 15.
  const chartData = e.rows.slice(0, 10).map((r) => ({
    employer: r.employer.length > 22 ? `${r.employer.slice(0, 21)}…` : r.employer,
    fullName: r.employer,
    postings: r.postings,
    demandPct: r.demandPct,
    countries: r.countries,
  }));

  return (
    <div className="space-y-4">
      {/* ── KPIs ── */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="dashboard-card p-5">
          <span className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-slate-500">
            Employers hiring
            <InfoTip label="About the employer count">
              Distinct employers after merging spelling variants — one feed emits lowercase
              slugs, so &ldquo;standardbankgroup&rdquo; and &ldquo;Standard Bank Group&rdquo; are
              one company, not two.{" "}
              {e.mergedNameCount > 0 && (
                <>
                  {e.mergedNameCount} employers were affected. Un-merged they would split into
                  separate rows and understate the largest employers.
                </>
              )}
            </InfoTip>
          </span>
          <p className="mt-1 text-3xl font-bold text-slate-900">{formatInt(e.namedEmployers)}</p>
          <p className="text-xs text-slate-500">
            across {formatInt(e.namedPostings)} named postings
          </p>
        </article>

        <article className="dashboard-card p-5">
          <span className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-slate-500">
            Top-10 concentration
            <InfoTip label="About demand concentration">
              Share of named postings from the ten largest employers. A low figure means hiring is
              spread across many organisations rather than dominated by a few; it is not a measure
              of market power, only of who advertises most.
            </InfoTip>
          </span>
          <p className="mt-1 text-3xl font-bold text-slate-900">{e.top10SharePct}%</p>
          <p className="text-xs text-slate-500">of postings from the ten largest</p>
        </article>

        <article className="dashboard-card p-5">
          <span className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-slate-500">
            One-posting employers
            <InfoTip label="About the long tail">
              Employers appearing exactly once. A large number here means demand is broad and
              fragmented — most hiring organisations advertise a single role, so rankings describe
              the visible few rather than the market as a whole.
            </InfoTip>
          </span>
          <p className="mt-1 text-3xl font-bold text-slate-900">
            {formatInt(e.singlePostingEmployers)}
          </p>
          <p className="text-xs text-slate-500">the long tail of demand</p>
        </article>

        <article className="dashboard-card p-5">
          <span className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-slate-500">
            Employer not named
            <InfoTip label="About unnamed employers" align="right">
              {formatInt(e.unknownPostings)} postings carry no company name. They are excluded from
              every figure on this page rather than grouped as an employer called
              &ldquo;Unknown&rdquo;, which would otherwise rank first.
            </InfoTip>
          </span>
          <p className="mt-1 text-3xl font-bold text-slate-900">{e.unknownPct}%</p>
          <p className="text-xs text-slate-500">
            {formatInt(e.unknownPostings)} postings, excluded here
          </p>
        </article>
      </div>

      {/* ── Chart ── */}
      <section className="dashboard-card p-5">
        <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
          Largest employers by posting volume
          <InfoTip label="How to read this chart">
            <span className="block font-medium text-slate-700">Adverts, not headcount.</span>
            This counts job adverts, not hires or employees. A company advertising 200 roles is not
            necessarily larger than one advertising 20 — it may simply advertise more openly, or
            re-post the same role.
            <span className="mt-2 block font-medium text-slate-700">
              Agencies rank as employers.
            </span>
            Several large names are staffing agencies and job-board aggregators posting for
            clients, not the ultimate employer. Nothing in the data distinguishes them, so they are
            shown as-is rather than silently filtered.
          </InfoTip>
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Top 10 of {formatInt(e.namedEmployers)} employers &mdash;{" "}
          {country === "All Countries" ? "Africa-wide" : country}
        </p>

        {!hasRows ? (
          <p className="mt-4 text-sm text-slate-500">
            No named employers in this selection. Nothing is estimated to fill the gap.
          </p>
        ) : (
          <div className="mt-4 h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart accessibilityLayer
                data={chartData}
                layout="vertical"
                margin={{ top: 4, right: 40, bottom: 4, left: 8 }}
              >
                <XAxis type="number" hide />
                <YAxis
                  type="category"
                  dataKey="employer"
                  width={150}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "var(--ink-dim)" }}
                />
                <Tooltip
                  cursor={{ fill: "var(--hover)" }}
                  contentStyle={{
                    borderRadius: 8,
                    border: "1px solid #e2e8f0",
                    fontSize: 12,
                  }}
                  formatter={(value, _name, item) => {
                    const row = item?.payload as (typeof chartData)[number] | undefined;
                    if (!row) return null;
                    return [
                      `${formatInt(Number(value))} postings · ${row.demandPct}% · ${row.countries} ${
                        row.countries === 1 ? "country" : "countries"
                      }`,
                      row.fullName,
                    ];
                  }}
                  labelFormatter={() => ""}
                />
                <Bar dataKey="postings" radius={[0, 4, 4, 0]} barSize={18}>
                  {chartData.map((row) => (
                    // One hue, shaded by rank: the bars are one series, and
                    // categorical colours would imply a distinction that is not there.
                    <Cell key={row.fullName} fill="var(--series)" />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* ── Table ── */}
      <section className="dashboard-card p-5">
        <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
          Employer detail
          <InfoTip label="About this table">
            <span className="block font-medium text-slate-700">No pay comparison.</span>
            Only {e.salaryDisclosure.pct}% of postings ({formatInt(e.salaryDisclosure.withSalary)}{" "}
            of {formatInt(e.salaryDisclosure.total)}) disclose a salary, and the largest employers
            disclose almost none, so ranking employers by pay would rest on a handful of rows. See
            Salary Insights for what the disclosed subset supports.
            <span className="mt-2 block font-medium text-slate-700">
              No industry, size or rating.
            </span>
            The database stores a company name and nothing else. There is no employer reference
            data behind this page and none is inferred.
          </InfoTip>
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Share is of {formatInt(e.namedPostings)} named postings. Skills are the most frequent
          extracted from that employer&rsquo;s own postings.
        </p>

        {/* Search + expand. Every employer is present in the data; these only
            decide how many are on screen. */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="relative min-w-56 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${formatInt(e.namedEmployers)} employers…`}
              aria-label="Search employers by name"
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-sm text-slate-700 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </div>

          {!searching && (
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setShowAll(false)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${!showAll ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
              >
                Top {DEFAULT_ROWS}
              </button>
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${showAll ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
              >
                Show All
              </button>
            </div>
          )}
        </div>

        <p className="mt-2 text-xs text-slate-500">
          {searching ? (
            <>
              {formatInt(filtered.length)}{" "}
              {filtered.length === 1 ? "employer matches" : "employers match"} &ldquo;{query.trim()}
              &rdquo; &mdash; searched across all {formatInt(e.namedEmployers)}.
            </>
          ) : (
            <>
              Showing {formatInt(visible.length)} of {formatInt(e.namedEmployers)} employers.
            </>
          )}
        </p>

        {hasRows && visible.length === 0 && (
          <p className="mt-4 text-sm text-slate-500">
            No employer name matches &ldquo;{query.trim()}&rdquo;. Names come from the posting feeds
            as written, so an employer may appear under a trading name or abbreviation.
          </p>
        )}

        {hasRows && visible.length > 0 && (
          <div className="mt-3 max-h-144 overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-2 pr-3 font-medium">#</th>
                  <th className="pb-2 pr-3 font-medium">Employer</th>
                  <th className="pb-2 pr-3 text-right font-medium">Postings</th>
                  <th className="pb-2 pr-3 text-right font-medium">Share</th>
                  <th className="pb-2 pr-3 text-right font-medium">Countries</th>
                  <th className="pb-2 font-medium">
                    <span className="flex items-center gap-1">
                      Most-requested skills
                      <InfoTip label="About extracted skills" align="right">
                        Skills come from posting titles and technology tags only — there is no
                        job-description column — so an employer with descriptive titles shows more
                        skills than one posting &ldquo;Consultant&rdquo;. An absent skill is not
                        evidence the employer does not want it.
                      </InfoTip>
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.employer} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-3 tabular-nums text-slate-400">{row.rank}</td>
                    <td className="py-2 pr-3 font-medium text-slate-900">
                      {row.employer}
                      {row.variantsMerged > 1 && (
                        <span
                          className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-500"
                          title={`${row.variantsMerged} spellings of this name were merged into one row`}
                        >
                          {row.variantsMerged} spellings
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-slate-700">
                      {formatInt(row.postings)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-slate-700">
                      {row.demandPct}%
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-slate-700">
                      {row.countries}
                    </td>
                    <td className="py-2 text-xs text-slate-600">
                      {row.topSkills.length ? (
                        <span className="flex flex-wrap gap-1">
                          {row.topSkills.map((s) => (
                            <span
                              key={s}
                              className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-700"
                            >
                              {s}
                            </span>
                          ))}
                        </span>
                      ) : (
                        // Real state: the extractor found nothing in these titles.
                        <span className="text-slate-400">no skills extracted</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

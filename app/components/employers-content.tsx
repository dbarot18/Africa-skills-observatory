"use client";

import type { DashboardData } from "@/lib/dashboard-data";

/**
 * Employer demand. Everything here comes from Job.company and the skill links
 * already in the database — no employer reference data exists, so there is no
 * industry, size, rating or revenue anywhere on this page, and none is inferred.
 */
export function EmployersContent({ data }: { data: DashboardData }) {
  const e = data.employerInsights;
  const country = data.meta.country;
  const hasRows = e.rows.length > 0;

  return (
    <div className="space-y-4">
      {/* ── KPIs ── */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="dashboard-card p-5">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Employers hiring
          </span>
          <p className="mt-1 text-3xl font-bold text-slate-900">
            {e.namedEmployers.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500">
            named employers across {e.namedPostings.toLocaleString()} postings
          </p>
        </article>

        <article className="dashboard-card p-5">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Top-10 concentration
          </span>
          <p className="mt-1 text-3xl font-bold text-slate-900">{e.top10SharePct}%</p>
          <p className="text-xs text-slate-500">
            of named postings come from the ten largest employers
          </p>
        </article>

        <article className="dashboard-card p-5">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
            One-posting employers
          </span>
          <p className="mt-1 text-3xl font-bold text-slate-900">
            {e.singlePostingEmployers.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500">
            hired once in this window — the long tail of demand
          </p>
        </article>

        <article className="dashboard-card p-5">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Employer not named
          </span>
          <p className="mt-1 text-3xl font-bold text-slate-900">{e.unknownPct}%</p>
          <p className="text-xs text-slate-500">
            {e.unknownPostings.toLocaleString()} postings carry no company, and are excluded
            from every figure here
          </p>
        </article>
      </div>

      {/* ── What this page cannot say ── */}
      <section className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
        <p>
          <span className="font-semibold">Read as posting volume, not headcount.</span> This counts
          job adverts, not hires or employees. A company advertising 200 roles is not necessarily
          larger than one advertising 20 — it may simply advertise more openly, or re-post the same
          role.
        </p>
        <p className="mt-2">
          <span className="font-semibold">Recruitment agencies rank as employers.</span> Several of
          the largest names are staffing agencies and job-board aggregators posting on behalf of
          clients, not the ultimate employer. Nothing in the data distinguishes them, so they are
          shown as-is rather than silently filtered.
        </p>
        <p className="mt-2">
          <span className="font-semibold">No pay comparison.</span> Only{" "}
          {e.salaryDisclosure.pct}% of postings ({e.salaryDisclosure.withSalary.toLocaleString()} of{" "}
          {e.salaryDisclosure.total.toLocaleString()}) disclose a salary, and the largest employers
          disclose almost none. Ranking employers by pay would rest on a handful of rows, so it is
          not shown at all. See Salary Insights for what the disclosed subset supports.
        </p>
        <p className="mt-2">
          <span className="font-semibold">No industry, size or rating.</span> The database stores a
          company name and nothing else. There is no employer reference data behind this page and
          none is inferred.
        </p>
        {e.mergedNameCount > 0 && (
          <p className="mt-2">
            <span className="font-semibold">Name variants merged:</span> {e.mergedNameCount}{" "}
            {e.mergedNameCount === 1 ? "employer appears" : "employers appear"} under more than one
            spelling across sources — one feed emits lowercase slugs, so
            &ldquo;standardbankgroup&rdquo; and &ldquo;Standard Bank Group&rdquo; are the same
            company. They are combined here; without that they would split into separate rows and
            understate the largest employers.
          </p>
        )}
      </section>

      {/* ── Table ── */}
      <section className="dashboard-card p-5">
        <h2 className="text-base font-semibold text-slate-900">
          Largest employers by posting volume &mdash;{" "}
          {country === "All Countries" ? "Africa-wide" : country}
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Share is of named postings ({e.namedPostings.toLocaleString()}), excluding the{" "}
          {e.unknownPostings.toLocaleString()} with no company. Skills are the most frequent
          extracted from that employer&rsquo;s own postings.
        </p>

        {!hasRows ? (
          <p className="mt-4 text-sm text-slate-500">
            No named employers in this selection. Nothing is estimated to fill the gap.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-2 pr-3 font-medium">#</th>
                  <th className="pb-2 pr-3 font-medium">Employer</th>
                  <th className="pb-2 pr-3 text-right font-medium">Postings</th>
                  <th className="pb-2 pr-3 text-right font-medium">Share</th>
                  <th className="pb-2 pr-3 text-right font-medium">Countries</th>
                  <th className="pb-2 font-medium">Most-requested skills</th>
                </tr>
              </thead>
              <tbody>
                {e.rows.map((row, i) => (
                  <tr key={row.employer} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-3 text-slate-400">{i + 1}</td>
                    <td className="py-2 pr-3 font-medium text-slate-900">
                      {row.employer}
                      {row.variantsMerged > 1 && (
                        <span
                          className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-500"
                          title={`${row.variantsMerged} spellings of this name were merged`}
                        >
                          {row.variantsMerged} spellings
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-slate-700">
                      {row.postings.toLocaleString()}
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

        <p className="mt-3 text-xs text-slate-500">
          Skills are extracted from posting titles and technology tags only &mdash; there is no
          job-description column &mdash; so an employer with descriptive titles will show more
          skills than one posting &ldquo;Consultant&rdquo;. Absence of a skill here is not evidence
          the employer does not want it.
        </p>
      </section>
    </div>
  );
}

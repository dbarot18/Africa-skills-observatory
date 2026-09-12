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
import type { DashboardData } from "@/lib/dashboard-data";
import type { SkillGapRow } from "@/lib/analytics";
import { GAP_COLORS } from "@/app/components/charts/shared";
import { InfoTip } from "@/app/components/info-tip";
import { TECHNOLOGY_SCOPE_NOTE } from "@/lib/technology-skills";
import {
  curriculumCoverageList,
  curriculumSupplyUnits,
  formatList,
} from "@/lib/curriculum-countries";

/**
 * Below this many skill mentions the demand side is thin enough that a few
 * postings move any share materially, so the gap is shown with a small-sample
 * warning. The threshold is a display guard, never applied to the numbers.
 *
 * Set at 1,000 rather than 500 so Ethiopia (507 mentions from 315 postings) is
 * flagged too. At 500 it cleared the line by seven mentions while being just as
 * thin as Rwanda in every way that matters — a threshold that exempts a sample
 * that small is calibrated to the number, not to the uncertainty it stands for.
 * Nigeria (4,013) is comfortably above it.
 */
const SMALL_SAMPLE_MENTIONS = 1000;

/**
 * "3 subject groups", "6 occupational-standard clusters", "7 B.Sc. degree
 * programmes" — each source counts its own kind of thing, so the noun comes from
 * the data. Hardcoding "programme" here misdescribed every school and
 * competency-standard source and made single-cluster sources look narrower than
 * they are.
 */
function programCount(sg: {
  totalPrograms: number;
  programUnit: string;
  programUnitPlural?: string;
}): string {
  const noun =
    sg.totalPrograms === 1
      ? sg.programUnit
      : (sg.programUnitPlural ?? `${sg.programUnit}s`);
  return `${sg.totalPrograms} ${noun}`;
}

// ── helpers ───────────────────────────────────────────────────────────────────

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function gapColor(score: number): string {
  if (score > 20) return "text-rose-600";
  if (score > 5) return "text-amber-500";
  return "text-emerald-600";
}

// ── shared sortable-column header ─────────────────────────────────────────────

function SortTh({
  col,
  label,
  sort,
  asc,
  onSort,
  align = "right",
}: {
  col: string;
  label: string;
  sort: string;
  asc: boolean;
  onSort: (col: string) => void;
  align?: "left" | "right";
}) {
  const active = sort === col;
  return (
    <th
      className={`cursor-pointer select-none pb-2 text-${align} text-xs font-medium text-slate-500 hover:text-slate-700`}
      onClick={() => onSort(col)}
    >
      {label}
      {active ? (asc ? " ▲" : " ▼") : ""}
    </th>
  );
}

// ── progress bar ─────────────────────────────────────────────────────────────

function MiniBar({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="relative h-2 w-24 overflow-hidden rounded-full bg-slate-100">
      <div
        className="h-full rounded-full transition-all"
        style={{ width: `${Math.min(100, Math.abs(pct))}%`, background: color }}
      />
    </div>
  );
}

// ── View A: Skills in Demand ──────────────────────────────────────────────────

type SkillRow = { name: string; tier1: string; mentions: number; demandPct: number };
type DemandSortKey = "mentions" | "demandPct" | "skill" | "tier1";

function SkillsInDemandTable({ skills }: { skills: SkillRow[] }) {
  const [sort, setSort] = useState<DemandSortKey>("mentions");
  const [asc, setAsc] = useState(false);
  const [tier1Filter, setTier1Filter] = useState("All");

  const tiers = ["All", ...Array.from(new Set(skills.map((s) => s.tier1))).sort()];

  const filtered = tier1Filter === "All" ? skills : skills.filter((s) => s.tier1 === tier1Filter);

  const sorted = [...filtered].sort((a, b) => {
    let diff = 0;
    if (sort === "mentions") diff = a.mentions - b.mentions;
    else if (sort === "demandPct") diff = a.demandPct - b.demandPct;
    else if (sort === "skill") diff = a.name.localeCompare(b.name);
    else if (sort === "tier1") diff = a.tier1.localeCompare(b.tier1);
    return asc ? diff : -diff;
  });

  function handleSort(key: string) {
    const k = key as DemandSortKey;
    if (sort === k) setAsc((v) => !v);
    else { setSort(k); setAsc(false); }
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500">Filter by category:</span>
        {tiers.map((t) => (
          <button
            key={t}
            onClick={() => setTier1Filter(t)}
            className={`rounded-full px-3 py-0.5 text-xs font-medium transition ${
              tier1Filter === t ? "bg-blue-600 text-onaccent" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {capitalize(t)}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100">
              <SortTh col="skill" label="Skill" sort={sort} asc={asc} onSort={handleSort} align="left" />
              <SortTh col="tier1" label="Category" sort={sort} asc={asc} onSort={handleSort} align="left" />
              <th className="pb-2 text-right text-xs font-medium text-slate-500">Jobs Mentioning</th>
              <SortTh col="demandPct" label="Demand %" sort={sort} asc={asc} onSort={handleSort} />
            </tr>
          </thead>
          <tbody>
            {sorted.map((s) => (
              <tr key={s.name} className="border-b border-slate-50 hover:bg-slate-50/60">
                <td className="py-2 font-medium text-slate-800">{s.name}</td>
                <td className="py-2 text-xs text-slate-500">{capitalize(s.tier1)}</td>
                <td className="py-2 text-right tabular-nums text-slate-600">{s.mentions}</td>
                <td className="py-2">
                  <div className="flex items-center gap-2">
                    <MiniBar pct={s.demandPct * 5} color="var(--series)" />
                    <span className="tabular-nums text-xs text-slate-600">{s.demandPct}%</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {sorted.length === 0 && (
          <p className="py-6 text-center text-sm text-slate-400">No skills match this filter.</p>
        )}
      </div>
    </div>
  );
}

// ── View B: Curriculum Gap table ──────────────────────────────────────────────

type GapSortKey = "gapScore" | "demandPct" | "supplyPct" | "skill";

function CurriculumGapTable({ rows, supplyUnit }: { rows: SkillGapRow[]; supplyUnit: string }) {
  const [sort, setSort] = useState<GapSortKey>("gapScore");
  const [asc, setAsc] = useState(false);

  const sorted = [...rows].sort((a, b) => {
    let diff = 0;
    // ?? 0 only orders the nulls; it never reaches the rendered value, which
    // stays "—" for sources that publish no weights.
    if (sort === "gapScore") diff = (a.gapScore ?? 0) - (b.gapScore ?? 0);
    else if (sort === "demandPct") diff = a.demandPct - b.demandPct;
    else if (sort === "supplyPct") diff = (a.supplyPct ?? 0) - (b.supplyPct ?? 0);
    else diff = a.skill.localeCompare(b.skill);
    return asc ? diff : -diff;
  });

  function handleSort(key: string) {
    const k = key as GapSortKey;
    if (sort === k) setAsc((v) => !v);
    else { setSort(k); setAsc(false); }
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-100">
            <SortTh col="skill" label="Skill" sort={sort} asc={asc} onSort={handleSort} align="left" />
            <th className="pb-2 text-left text-xs font-medium text-slate-500">Category</th>
            <SortTh col="demandPct" label="Demand %" sort={sort} asc={asc} onSort={handleSort} />
            <SortTh col="supplyPct" label="Supply %" sort={sort} asc={asc} onSort={handleSort} />
            <SortTh col="gapScore" label="Gap Score" sort={sort} asc={asc} onSort={handleSort} />
            <th className="pb-2 text-left pl-4 text-xs font-medium text-slate-500">Status</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.skill} className="border-b border-slate-50 hover:bg-slate-50/60">
              <td className="py-2 font-medium text-slate-800">{r.skill}</td>
              <td className="py-2 text-xs text-slate-500">{capitalize(r.tier1)}</td>
              <td className="py-2 text-right tabular-nums text-slate-700">{r.demandPct}%</td>
              <td className={`py-2 text-right tabular-nums ${(r.supplyPct ?? 0) > 0 ? "text-emerald-600" : "text-slate-400"}`}>
                {r.supplyPct === null ? (
                  <span title="This source publishes no per-skill weights">&mdash;</span>
                ) : (
                  `${r.supplyPct}%`
                )}
              </td>
              <td className="py-2 text-right tabular-nums">
                {r.gapScore === null ? (
                  <span className="text-slate-400" title="No supply share to subtract from demand">
                    &mdash;
                  </span>
                ) : (
                  <span className={`font-semibold ${gapColor(r.gapScore)}`}>
                    {r.gapScore > 0 ? "+" : ""}{r.gapScore}
                  </span>
                )}
              </td>
              <td className="py-2 pl-4">
                {!r.present ? (
                  <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-600">Not covered</span>
                ) : r.gapScore === null ? (
                  <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">Taught, emphasis unknown</span>
                ) : r.gapScore > 0 ? (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">Partially covered</span>
                ) : (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Well covered</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 flex items-center gap-1 text-xs text-slate-500">
        Gap Score = Demand &minus; Supply, in {supplyUnit}
        <InfoTip label="How the gap score is calculated">
          Demand % is a skill&rsquo;s share of all skill mentions in job postings; Supply % is its
          share of this country&rsquo;s total curriculum weight, measured in {supplyUnit}. Both sum
          to 100%, so subtracting them compares like with like &mdash; it measures relative
          emphasis mismatch, not absolute shortage. Positive means under-taught relative to demand;
          negative means taught more heavily than demand.
          <span className="mt-2 block">
            Every curriculum source uses its own unit ({formatList(curriculumSupplyUnits())}), so
            supply shares and raw weights are not comparable across countries and must not be
            ranked against each other.
          </span>
        </InfoTip>
      </p>
    </div>
  );
}

// ── main component ────────────────────────────────────────────────────────────

export function GapsContent({ data }: { data: DashboardData }) {
  const demandMixData = [
    { name: "Technical", value: data.demandMix.technical },
    { name: "Digital", value: data.demandMix.digital },
    { name: "Soft Skills", value: data.demandMix.soft },
    { name: "Business", value: data.demandMix.business },
  ];

  const sg = data.syllabusGap;
  const country = data.meta.country;

  return (
    <div className="space-y-6">

      {/* ── View A: Skills in Demand ── */}
      {/* <section className="dashboard-card p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-slate-900">Skills in Demand</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {data.topSkills.length} unique skills extracted from {data.meta.totalJobs.toLocaleString()} job postings
          </p>
        </div>
        <SkillsInDemandTable skills={data.topSkills} />
      </section> */}

      {/* ── View B: Curriculum Gap — rendered only where a curriculum source
             exists (COUNTRY_CURRICULA). Never name the countries in copy here;
             the absence branch below derives the list. ── */}
      {sg && (
        <section>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Curriculum Gap Analysis — {sg.country}
              </h2>
              <p className="text-xs text-slate-500">
                Source: {sg.source} &middot; {programCount(sg)} &middot; supply measured in{" "}
                {sg.supplyUnit} ({sg.granularity}-level)
              </p>
              <p className="text-xs text-slate-500">
                Demand side: {sg.totalMentions.toLocaleString()} skill{" "}
                {sg.totalMentions === 1 ? "mention" : "mentions"} across{" "}
                {data.meta.totalJobs.toLocaleString()} {sg.country} job postings &mdash; every
                posting in the database, no date window. Last ingested{" "}
                {new Date(data.meta.lastUpdatedAt).toLocaleDateString()}.
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {sg.programNames.map((p) => (
                <span key={p} className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                  {p}
                </span>
              ))}
            </div>
          </div>

          {/* What the source does and does not cover — travels with its numbers,
              but as headings plus hover detail. Printed in full this ran to six
              paragraphs above the figures it qualifies, and got skipped. */}
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs text-amber-900">
            <span className="font-semibold">How to read this</span>

            <span className="flex items-center gap-1 font-medium">
              Technology only
              <InfoTip label="About the technology-only scope">{TECHNOLOGY_SCOPE_NOTE}</InfoTip>
            </span>

            <span className="flex items-center gap-1">
              What the source covers
              <InfoTip label="What this curriculum source covers">{sg.coverageNote}</InfoTip>
            </span>

            {sg.weighting === "presence-only" && (
              <span className="flex items-center gap-1">
                No published weights
                <InfoTip label="Why supply share is unavailable">
                  This source names the skills it teaches but gives no hours, credits or exam
                  items, so there is no emphasis to compare against demand. The coverage rate is
                  real; supply share, per-skill gap score and the gap index are not computable and
                  show as &ldquo;&mdash;&rdquo;. They are not zero, and nothing has been split
                  evenly to fill them in.
                </InfoTip>
              </span>
            )}

            <span className="flex items-center gap-1">
              Comparison scope
              <InfoTip label="About the comparison scope">
                Supply comes from {programCount(sg)}, but demand is every skill mention across all{" "}
                {sg.country} job postings in the database, in every sector. Where a source covers
                one field and the postings span many, the coverage rate reads low because of that
                scope difference as much as any curriculum shortfall. Read the per-skill rows, not
                the headline rate alone.
              </InfoTip>
            </span>

            {sg.totalMentions < SMALL_SAMPLE_MENTIONS && (
              <span className="flex items-center gap-1 font-medium">
                Small demand sample
                <InfoTip label="About the small sample">
                  The gap rests on {sg.totalMentions.toLocaleString()} skill mentions from{" "}
                  {data.meta.totalJobs.toLocaleString()} {sg.country} postings. At this size a
                  single posting can move a skill&rsquo;s demand share by a percentage point or
                  more, so treat individual rows as indicative and prefer the direction of the gap
                  to its exact magnitude. The figures are shown as measured; nothing is smoothed or
                  imputed.
                </InfoTip>
              </span>
            )}

            {sg.unmappedWeight > 0 && sg.unmappedNote && (
              <span className="flex items-center gap-1">
                Unmatched weight ({sg.unmappedSupplyPct}%)
                <InfoTip label="About unmatched curriculum weight">{sg.unmappedNote}</InfoTip>
              </span>
            )}

            {sg.statedButUnweighted && (
              <span className="flex items-center gap-1">
                Declared but unassessed
                <InfoTip label="About declared but unassessed skills">
                  <span className="block font-medium text-slate-700">
                    {sg.statedButUnweighted.skills.join(", ")}
                  </span>
                  {sg.statedButUnweighted.note}
                </InfoTip>
              </span>
            )}
          </div>

          {/* KPI row */}
          <div className="grid gap-4 sm:grid-cols-3 mb-4">
            <article className="dashboard-card p-5 flex flex-col gap-2">
              <span className="text-xs text-slate-500 font-medium uppercase tracking-wide">Curriculum Coverage</span>
              <span className="text-4xl font-bold text-emerald-600">{sg.coverageRate}%</span>
              <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full" style={{ width: `${sg.coverageRate}%`, background: "var(--series)" }} />
              </div>
              <p className="text-xs text-slate-500">of demanded skill mentions are covered by the curriculum</p>
              {/* Invariant 11: the headline rate is scope-sensitive, so the
                  caveat travels with the number, not just with the section. */}
              <p className="text-[11px] leading-snug text-amber-700">
                Scope-sensitive: measured against {programCount(sg)} of {sg.source}, compared with
                postings from every sector. A low rate reflects that scope difference as much as
                any curriculum shortfall.
              </p>
            </article>

            <article className="dashboard-card p-5 flex flex-col gap-2">
              <span className="text-xs text-slate-500 font-medium uppercase tracking-wide">Curriculum Gap</span>
              <span className="text-4xl font-bold text-rose-500">{sg.gapRate}%</span>
              <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full" style={{ width: `${sg.gapRate}%`, background: "#f43f5e" }} />
              </div>
              <p className="text-xs text-slate-500">of demanded skill mentions have no curriculum coverage</p>
              <p className="text-[11px] leading-snug text-slate-400">
                100% &minus; coverage, on the same scope-sensitive basis. Supply is measured in{" "}
                {sg.supplyUnit} ({sg.granularity}-level) and is not comparable with another
                country&rsquo;s supply figures.
              </p>
            </article>

            <article className="dashboard-card p-5 flex flex-col gap-2">
              <span className="text-xs text-slate-500 font-medium uppercase tracking-wide">Skills Analysed</span>
              <span className="text-4xl font-bold text-slate-700">{sg.allSkills.length}</span>
              <div className="flex gap-3 text-xs mt-1">
                <span className="flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                  {sg.coveredSkills.length} covered
                </span>
                <span className="flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-rose-400" />
                  {sg.gapSkills.length} gaps
                </span>
              </div>
              <p className="text-xs text-slate-500">skills from {sg.country} job postings</p>
            </article>
          </div>

          {/* Quick charts */}
          <div className="grid gap-4 lg:grid-cols-2 mb-4">
            <article className="dashboard-card p-5">
              <h3 className="mb-3 text-sm font-semibold text-slate-900 flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-rose-400 inline-block" />
                Most Under-Taught Skills
              </h3>
              {/* These are gapScore > 0 rows, which includes partially covered
                  skills — the old "NOT in Curriculum" heading overstated it. */}
              <p className="mb-3 text-xs text-slate-500">
                Skills whose share of {sg.country} posting demand exceeds their share of the
                curriculum&rsquo;s {sg.supplyUnit}, ordered by that difference. Bars show demand
                share. Some are absent from the source, others are present but weighted below
                demand &mdash; the table below distinguishes the two.
              </p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={sg.gapSkills.slice(0, 10)}
                    layout="vertical"
                    margin={{ left: 8, right: 32, top: 4, bottom: 4 }}
                  >
                    <XAxis type="number" tick={{ fontSize: 11 }} unit="%" />
                    <YAxis type="category" dataKey="skill" tick={{ fontSize: 11 }} width={110} />
                    <Tooltip
                      formatter={(v) => [`${v}%`, "Demand"]}
                      contentStyle={{ borderRadius: 0, border: "1px solid var(--hair)", background: "var(--panel)", color: "var(--ink)", fontSize: 12 }}
                    />
                    <Bar dataKey="demandPct" name="Demand" fill="#f43f5e" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="dashboard-card p-5">
              <h3 className="mb-3 text-sm font-semibold text-slate-900 flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-emerald-500 inline-block" />
                Demand vs Supply — Covered Skills
              </h3>
              <p className="mb-3 text-xs text-slate-500">
                Blue = share of {sg.country} posting demand. Green = share of this
                source&rsquo;s total {sg.supplyUnit} ({sg.granularity}-level). Each side is a share
                of its own total, so the pair is comparable within {sg.country} only.
              </p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={sg.coveredSkills.slice(0, 10)}
                    layout="vertical"
                    margin={{ left: 8, right: 32, top: 4, bottom: 4 }}
                  >
                    <XAxis type="number" tick={{ fontSize: 11 }} unit="%" />
                    <YAxis type="category" dataKey="skill" tick={{ fontSize: 11 }} width={110} />
                    <Tooltip
                      formatter={(v, name) => [`${v}%`, name === "supplyPct" ? "Supply (curriculum)" : "Demand"]}
                      contentStyle={{ borderRadius: 0, border: "1px solid var(--hair)", background: "var(--panel)", color: "var(--ink)", fontSize: 12 }}
                    />
                    <Bar dataKey="demandPct" name="demandPct" fill="var(--series)" radius={[0, 4, 4, 0]} />
                    <Bar dataKey="supplyPct" name="supplyPct" fill="var(--series-2)" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </article>
          </div>

          {/* Full per-skill gap table */}
          <article className="dashboard-card p-5">
            <div className="mb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Skill Gap Detail — Demand vs Curriculum Supply
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Gap Score = Demand% − Supply%. Positive = skill demanded more than the curriculum
                weights. Supply% = the skill&rsquo;s {sg.supplyUnit} / all {sg.supplyUnit} in the
                source.
              </p>
            </div>
            <CurriculumGapTable rows={sg.allSkills} supplyUnit={sg.supplyUnit} />
          </article>
        </section>
      )}

      {/* No curriculum for this country — state the absence, show no numbers. */}
      {!sg && (
        <section className="dashboard-card p-5">
          <h2 className="text-base font-semibold text-slate-900">Curriculum Gap Analysis</h2>
          <p className="mt-1 text-sm text-slate-500">
            Curriculum data not yet available for{" "}
            <span className="font-medium text-slate-700">
              {country === "All Countries" ? "this selection" : country}
            </span>
            .
          </p>
          <p className="mt-3 max-w-2xl text-xs text-slate-500">
            A gap requires curriculum supply data to subtract from posting demand. Curriculum
            sources are currently ingested for{" "}
            <span className="font-medium text-slate-700">{curriculumCoverageList()}</span>. No
            supply figure is estimated, substituted, or carried over from another country, so
            nothing is shown here &mdash; this is unknown supply, not zero supply. The demand mix
            below is measured from job postings and stands on its own.
          </p>
        </section>
      )}

      {/* ── Demand mix (job postings only — no supply term) ── */}
      <section className="grid gap-4 lg:grid-cols-2">
        <article className="dashboard-card p-5 lg:col-span-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Mix within technology demand &mdash;{" "}
            {country === "All Countries" ? "Africa-wide aggregate" : country}
          </h2>
          <p className="mt-1 flex items-start gap-1 text-xs text-slate-500">
            <span>
              Share of technology skill mentions across{" "}
              {data.meta.totalJobs.toLocaleString()}{" "}
              {country === "All Countries" ? "" : `${country} `}job postings &mdash; every posting in
              the database, no date window. Demand composition, not a gap: no curriculum supply
              enters this chart.
            </span>
            <InfoTip label="Why the soft and business shares are zero" align="right">
              The platform is scoped to technology, so finance, accounting, leadership,
              communication, customer service and marketing skills are excluded before this chart is
              computed. The soft and business slices are therefore near zero by construction. That
              is a property of the scope, not a finding that African employers do not value those
              skills &mdash; they are among the largest demand signals in the unfiltered corpus.
            </InfoTip>
          </p>
          {country === "All Countries" && (
            <details className="mb-4 mt-1 text-xs text-slate-500">
              <summary className="cursor-pointer select-none hover:text-slate-700">
                Aggregate of {data.jobsByCountry.length}{" "}
                {data.jobsByCountry.length === 1 ? "country" : "countries"} with postings &mdash;
                show names
              </summary>
              <p className="mt-1 leading-relaxed">
                {formatList(data.jobsByCountry.map((c) => `${c.country} (${c.jobs})`))}. Countries
                with no postings contribute nothing and are not counted.
              </p>
            </details>
          )}
          <div className="relative mx-auto mt-4 h-64 max-w-sm">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={demandMixData}
                  cx="50%" cy="50%"
                  innerRadius={60} outerRadius={90}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {demandMixData.map((_, index) => (
                    <Cell key={index} fill={GAP_COLORS[index % GAP_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => [`${value ?? 0}%`, "Share of demand"]}
                  contentStyle={{ borderRadius: 0, border: "1px solid var(--hair)", background: "var(--panel)", color: "var(--ink)", fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-3xl font-bold text-slate-900">{data.demandMix.topCategoryShare}%</span>
              <span className="text-xs text-slate-500">Top category</span>
            </div>
          </div>
        </article>

        <article className="dashboard-card p-5 lg:col-span-2">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Category Breakdown</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {demandMixData.map((cat, i) => (
              <div key={cat.name} className="rounded-xl border border-slate-100 p-4">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full" style={{ background: GAP_COLORS[i] }} />
                  <span className="text-sm font-medium text-slate-700">{cat.name}</span>
                </div>
                <p className="mt-2 text-2xl font-bold text-slate-900">{cat.value}%</p>
                <p className="text-xs text-slate-500">of total skill demand</p>
              </div>
            ))}
          </div>
        </article>
      </section>
    </div>
  );
}

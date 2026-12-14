"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { KpiData } from "@/lib/kpis";
import { AXIS_TICK_FILL, formatInt, TOOLTIP_STYLE } from "@/app/components/charts/shared";
import { InfoTip } from "@/app/components/info-tip";

// ── shared bits ─────────────────────────────────────────────────────────────

const GOOD = "var(--c-emerald-500)";
const BAD = "var(--c-red-500)";
const BASE = "var(--series)";
const MUTED = "var(--no-value)";
const AXIS = { fontSize: 11, fill: AXIS_TICK_FILL };

/**
 * Broadband Commission for Sustainable Development, 2025 Target 4: internet user
 * penetration of 75% worldwide, 65% in developing countries, 35% in LDCs.
 */
const BROADBAND_TARGET_DEVELOPING = 65;

/** Inclusion groups as the subject of a sentence. */
const GROUP_NOUN: Record<string, string> = {
  Women: "Women",
  Men: "Men",
  "Age 15–24": "Young people (15–24)",
  "Age 25+": "Adults (25+)",
  Disability: "People with disability",
};

function Card({
  id,
  letter,
  title,
  subtitle,
  info,
  children,
  className = "",
}: {
  id?: string;
  letter?: string;
  title: string;
  subtitle: string;
  info?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <article id={id} className={`dashboard-card p-5 ${className}`}>
      <header className="mb-4">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          {letter && <span className="text-(--accent-ink)">{letter} |</span>}
          {title}
          {info && <InfoTip label={`About ${title}`}>{info}</InfoTip>}
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
      </header>
      {children}
    </article>
  );
}

/** Highlights the filtered country in the cross-country charts. */
function barFill(country: string, selected: string, base = BASE) {
  if (selected === "All Countries" || selected === country) return base;
  return MUTED;
}

// ── main ────────────────────────────────────────────────────────────────────

export function KpisContent({ data }: { data: KpiData }) {
  const selected = data.scope.country;
  const verified = data.evidence.items.find((i) => i.label === "Hiring employer verified");

  const reachRows = data.countries
    .filter((c) => c.internetPct != null)
    .map((c) => ({
      country: c.country,
      reach: c.internetPct as number,
      reachable: c.reachableEligible,
      eligible: c.eligible,
      year: c.internetYear,
    }))
    .sort((a, b) => b.reach - a.reach);

  // Null when no country in scope has ILO population data. Then no overall line is
  // drawn and no group is compared against it, rather than both reading 0%
  // (CLAUDE.md rule 5: null is unknown, not zero).
  const overall = data.inclusion.overall;
  const inclusionRows = data.inclusion.groups
    .filter((g) => g.pct != null)
    .map((g) => ({
      group: g.group,
      pct: g.pct as number,
      // Disability is read against the same surveys' all-persons rate.
      benchmark: "surveyOverall" in g && g.surveyOverall != null ? g.surveyOverall : overall,
      source: g.source,
    }));
  const topGroup = Math.max(...inclusionRows.map((r) => r.pct));

  const densityRows = data.countries
    .filter((c) => c.postingsPerThousandEligible != null)
    .map((c) => ({ country: c.country, density: c.postingsPerThousandEligible as number, postings: c.currentPostings }))
    .sort((a, b) => b.density - a.density);

  const incomeRows = data.countries
    .map((c) => {
      const stated = c.meetsThreshold + c.belowThreshold;
      const all = stated + c.payUnknown;
      return {
        country: c.country,
        meets: stated > 0 ? Number(((c.meetsThreshold / stated) * 100).toFixed(1)) : 0,
        below: stated > 0 ? Number(((c.belowThreshold / stated) * 100).toFixed(1)) : 0,
        stated,
        all,
        disclosure: `${formatInt(stated)} of ${formatInt(all)} state pay`,
        threshold: c.incomeThresholdUsd,
      };
    });
  const incomeShown = incomeRows.filter((r) => r.stated > 0).sort((a, b) => b.meets - a.meets);
  const incomeNone = incomeRows.filter((r) => r.stated === 0);
  const stTotals = incomeRows.reduce((s, r) => ({ stated: s.stated + r.stated, all: s.all + r.all }), { stated: 0, all: 0 });

  // One plain sentence per KPI; the charts below carry the detail.
  const meetsAll = incomeRows.reduce((s, r) => s + (r.meets * r.stated) / 100, 0);
  const worstGroup = inclusionRows
    .flatMap((r) => (r.benchmark == null ? [] : [{ ...r, benchmark: r.benchmark }]))
    .sort((a, b) => a.pct - a.benchmark - (b.pct - b.benchmark))[0];
  const onTarget = reachRows.filter((r) => r.reach >= BROADBAND_TARGET_DEVELOPING).map((r) => r.country);
  const summary = [
    {
      id: "kpi-a",
      kpi: "Skill gap priorities",
      text: data.skillGap.rows[0]
        ? `${data.skillGap.rows[0].skill} is the most-demanded skill no TEC course teaches.`
        : "No untaught skill demand in this scope.",
    },
    {
      id: "kpi-b",
      kpi: "Eligible-population reach",
      text: onTarget.length
        ? `Only ${onTarget.join(" and ")} ${onTarget.length === 1 ? "is" : "are"} above the 65% internet-use target; online reach is the limit elsewhere.`
        : "No country is above the 65% internet-use target; online reach is the limit.",
    },
    {
      id: "kpi-c",
      kpi: "Inclusion gap",
      text: worstGroup
        ? `${GROUP_NOUN[worstGroup.group] ?? worstGroup.group} trail most in employment (${worstGroup.pct}% vs ${worstGroup.benchmark}%).`
        : "No group data.",
    },
    {
      id: "kpi-d",
      kpi: "Job posting density",
      text: densityRows.length
        ? `${densityRows[0].country} has the most openings per eligible young person; ${densityRows[densityRows.length - 1].country} the fewest.`
        : "No current postings.",
    },
    {
      id: "kpi-f",
      kpi: "Income-adequate opportunities",
      text:
        stTotals.stated > 0
          ? `Most postings don't state pay; of those that do, ${Math.round((meetsAll / stTotals.stated) * 100)}% meet the local threshold.`
          : "No current posting states pay.",
    },
    {
      id: "kpi-evidence",
      kpi: "Evidence coverage",
      text: `${Math.round(verified?.pct ?? 0)}% of hiring employers are verified by the research pipeline.`,
    },
  ];

  return (
    <>
      <section className="dashboard-card p-5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-(--accent-ink)">
          KPIs at a glance · {data.scope.label}
        </p>
        <ul className="mt-3 divide-y divide-(--rowline) text-sm">
          {summary.map((line) => (
            <li key={line.id}>
              <a href={`#${line.id}`} className="flex gap-3 py-2 hover:bg-(--hover)">
                <span className="w-44 shrink-0 font-medium text-slate-900">{line.kpi}</span>
                <span className="text-slate-600">{line.text}</span>
              </a>
            </li>
          ))}
        </ul>
        {(data.smallSample || !data.scope.inCatchment) && (
          <p className="mt-2 text-xs text-amber-700">
            {!data.scope.inCatchment
              ? `${selected} is outside the eight launch countries; country comparisons show the catchment.`
              : "Small sample for this country — read rates with care."}
          </p>
        )}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        {/* A — Skill gap priorities */}
        <Card
          id="kpi-a"
          letter="A"
          title="Skill gap priorities"
          subtitle={`${data.scope.label} · higher score = greater unmet demand`}
          info={
            <>
              Most-demanded technology skills that no TEC course or certificate teaches. Demand index = postings
              asking for the skill ÷ postings asking for the most-demanded technology skill (
              {data.skillGap.topSkill?.name ?? "—"}, {formatInt(data.skillGap.topSkill?.postings ?? 0)} postings,{" "}
              {data.skillGap.topSkill?.taughtByTec ? "taught by TEC" : "not taught by TEC"}) × 100. Course coverage is
              presence-only, so an untaught skill&rsquo;s gap is its whole demand.
            </>
          }
        >
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart accessibilityLayer data={data.skillGap.rows} layout="vertical" margin={{ top: 0, right: 36, left: 0, bottom: 14 }}>
                <CartesianGrid horizontal={false} stroke="var(--grid)" />
                <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={AXIS} axisLine={false} tickLine={false}
                  label={{ value: "Demand-weighted gap score (0–100)", position: "insideBottom", offset: -8, fill: AXIS_TICK_FILL, fontSize: 11 }} />
                <YAxis type="category" dataKey="skill" width={130} tick={AXIS} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--hover)" }}
                  formatter={(v, _n, item) => [`${v} (${formatInt((item.payload as { postings: number }).postings)} postings)`, "Gap score"]} />
                <Bar dataKey="demandIndex" barSize={18}>
                  {data.skillGap.rows.map((r, i) => <Cell key={r.skill} fill={i === 0 ? GOOD : BASE} />)}
                  <LabelList dataKey="demandIndex" position="right" fill="var(--ink)" fontSize={11} fontWeight={600} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* B — Eligible-population reach */}
        <Card
          id="kpi-b"
          letter="B"
          title="Eligible-population reach"
          subtitle="Eligible youth reachable online ÷ estimated eligible youth"
          info={
            <>
              An online programme can only engage people who are online. Reach = individuals using the internet, %
              of population (ITU, via World Bank WDI IT.NET.USER.ZS, {reachRows[0]?.year ?? "latest"}), applied to
              the estimated NEET youth pool (UN WPP population 15–24 × ILOSTAT NEET rate by sex). It assumes NEET
              youth are online at the national rate; internet use by sex is not used because it is missing or over
              a decade old for half these countries.
              <span className="mt-2 block">
                Dashed line: Broadband Commission 2025 target of {BROADBAND_TARGET_DEVELOPING}% internet use in
                developing countries (35% for least-developed countries: Ethiopia, Rwanda, Senegal).
              </span>
            </>
          }
        >
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart accessibilityLayer data={reachRows} margin={{ top: 18, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis dataKey="country" tick={{ ...AXIS, fontSize: 10 }} axisLine={false} tickLine={false} interval={0} />
                <YAxis domain={[0, 100]} unit="%" tick={AXIS} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--hover)" }}
                  formatter={(v, _n, item) => {
                    const p = item.payload as (typeof reachRows)[number];
                    return [
                      `${v}% · ${p.reachable != null ? formatInt(p.reachable) : "—"} of ${p.eligible != null ? formatInt(p.eligible) : "—"} eligible`,
                      "Reachable online",
                    ];
                  }} />
                <ReferenceLine y={BROADBAND_TARGET_DEVELOPING} stroke="var(--c-amber-500)" strokeDasharray="6 4"
                  label={{ value: `Target: ${BROADBAND_TARGET_DEVELOPING}%`, position: "insideTopRight", fill: "var(--c-amber-500)", fontSize: 11 }} />
                <Bar dataKey="reach" barSize={36}>
                  {reachRows.map((r) => (
                    <Cell key={r.country} fill={barFill(r.country, selected, r.reach >= BROADBAND_TARGET_DEVELOPING ? GOOD : BASE)} />
                  ))}
                  <LabelList dataKey="reach" position="top" fill="var(--ink)" fontSize={11} fontWeight={600} formatter={(v) => `${Math.round(Number(v))}%`} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* C — Inclusion gap */}
        <Card
          id="kpi-c"
          letter="C"
          title="Inclusion gap"
          subtitle={`Within-group employment rates · ${data.inclusion.scopeLabel} · overlapping groups are not additive`}
          info={
            <>
              Employment-to-population ratio within each group. Women, men and the two age groups are ILO modelled
              estimates ({data.inclusion.year}), aggregated as total employed ÷ total population across the scope.
              Disability comes from national labour-force surveys ({inclusionRows.find((r) => r.group === "Disability")?.source}),
              population-weighted, and is compared with those same surveys&rsquo; all-persons rate rather than the
              modelled overall.
              {data.inclusion.disabilityMissing.length > 0 &&
                ` No disability survey: ${data.inclusion.disabilityMissing.join(", ")}.`}
            </>
          }
        >
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart accessibilityLayer data={inclusionRows} layout="vertical" margin={{ top: 16, right: 44, left: 0, bottom: 0 }}>
                <CartesianGrid horizontal={false} stroke="var(--grid)" />
                <XAxis type="number" domain={[0, 100]} unit="%" tick={AXIS} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="group" width={84} tick={AXIS} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--hover)" }}
                  formatter={(v, _n, item) => {
                    const p = item.payload as (typeof inclusionRows)[number];
                    const comparison = p.benchmark != null ? ` (comparison: ${p.benchmark}%)` : "";
                    return [`${v}%${comparison} · ${p.source}`, "Employment rate"];
                  }} />
                {overall != null && (
                  <ReferenceLine x={overall} stroke="var(--ink)" strokeDasharray="4 4"
                    label={{ value: `Overall: ${overall}%`, position: "top", fill: "var(--ink)", fontSize: 11 }} />
                )}
                <Bar dataKey="pct" barSize={22}>
                  {inclusionRows.map((r) => (
                    <Cell key={r.group} fill={r.benchmark != null && r.pct < r.benchmark ? BAD : r.pct === topGroup ? GOOD : BASE} />
                  ))}
                  <LabelList dataKey="pct" position="right" fill="var(--ink)" fontSize={11} fontWeight={600} formatter={(v) => `${v}%`} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* D — Job posting density */}
        <Card
          id="kpi-d"
          letter="D"
          title="Job posting density"
          subtitle={`Current, deduplicated openings per 1,000 estimated NEET youth (last ${data.meta.currentWindowDays} days)`}
          info={
            <>
              Postings dated by their source within the last {data.meta.currentWindowDays} days (back-filled dates
              excluded), from the deduplicated posting store, per 1,000 estimated NEET youth aged 15–24. A posting is
              an advertised opportunity, not a hire, and job-board coverage differs by country.
            </>
          }
        >
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart accessibilityLayer data={densityRows} margin={{ top: 18, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis dataKey="country" tick={{ ...AXIS, fontSize: 10 }} axisLine={false} tickLine={false} interval={0} />
                <YAxis tick={AXIS} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--hover)" }}
                  formatter={(v, _n, item) => [`${v} per 1,000 (${formatInt((item.payload as { postings: number }).postings)} postings)`, "Density"]} />
                <Bar dataKey="density" barSize={36}>
                  {densityRows.map((r) => <Cell key={r.country} fill={barFill(r.country, selected)} />)}
                  <LabelList dataKey="density" position="top" fill="var(--ink)" fontSize={11} fontWeight={600} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* F — Income-adequate opportunities */}
        <Card
          id="kpi-f"
          letter="F"
          title="Income-adequate opportunities"
          subtitle="Of current postings that state pay: share meeting vs. below the local household threshold"
          info={
            <>
              Threshold = annual pay one earner needs to keep an average household above the World Bank poverty line
              for the country&rsquo;s income group ($3.00 / $4.20 / $8.30 per person per day, 2021 PPP), converted
              with the World Bank PPP factor and official exchange rate, × DHS mean household size. A floor for
              adequacy, not a living wage. The posting&rsquo;s minimum advertised salary is compared.
              <span className="mt-2 block">
                Only postings that state pay can be classified; the count that do is shown beside each bar and
                missing pay is never assumed either way. Thresholds:{" "}
                {incomeRows.map((r) => `${r.country} $${r.threshold != null ? formatInt(r.threshold) : "n/a"}`).join(" · ")}.
              </span>
            </>
          }
        >
          <div style={{ height: Math.max(120, incomeShown.length * 40 + 50) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart accessibilityLayer data={incomeShown} layout="vertical" margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid horizontal={false} stroke="var(--grid)" />
                <XAxis type="number" domain={[0, 100]} unit="%" tick={AXIS} axisLine={false} tickLine={false} />
                <YAxis yAxisId="l" type="category" dataKey="country" width={86} tick={AXIS} axisLine={false} tickLine={false} />
                <YAxis yAxisId="r" orientation="right" type="category" dataKey="disclosure" width={118} tick={{ ...AXIS, fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--hover)" }}
                  formatter={(v, n) => [`${v}%`, n]}
                  labelFormatter={(label, payload) => {
                    const p = payload?.[0]?.payload as (typeof incomeShown)[number] | undefined;
                    return p ? `${label} · threshold $${p.threshold != null ? formatInt(p.threshold) : "n/a"}/yr · ${p.disclosure}` : label;
                  }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar yAxisId="l" dataKey="meets" name="Meets local threshold" stackId="p" fill={GOOD} barSize={20}>
                  <LabelList dataKey="meets" position="insideLeft" fill="var(--onaccent)" fontSize={10} fontWeight={600}
                    formatter={(v) => (Number(v) >= 12 ? `${Math.round(Number(v))}%` : "")} />
                </Bar>
                <Bar yAxisId="l" dataKey="below" name="Below threshold" stackId="p" fill={BAD} barSize={20} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            {formatInt(stTotals.stated)} of {formatInt(stTotals.all)} current postings state pay
            {stTotals.all > 0 && ` (${((stTotals.stated / stTotals.all) * 100).toFixed(1)}%)`}.
            {incomeNone.length > 0 && ` No stated pay: ${incomeNone.map((r) => r.country).join(", ")}.`}
          </p>
        </Card>

        {/* Evidence coverage */}
        <Card
          id="kpi-evidence"
          title="Evidence coverage"
          subtitle={`Share of hiring employers with usable verification evidence · ${data.evidence.catchmentFallback ? "catchment" : data.scope.label}`}
          info={
            <>
              From the employer-verification research pipeline (computer use/), snapshot{" "}
              {new Date(data.evidence.snapshotGeneratedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.
              Unit: the {formatInt(data.evidence.employers)} hiring companies the pipeline registered from this
              dashboard&rsquo;s postings. Every fact behind these counts carries a verbatim quote and a screenshot;
              search-engine captures never count as evidence. &ldquo;Hiring employer verified&rdquo; uses the
              pipeline&rsquo;s own verification tag.
              <span className="mt-2 block">
                {formatInt(data.evidence.riskFlagged)} employers carry a quoted risk signal and await human review —
                that is not a finding of fraud.
              </span>
            </>
          }
        >
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart accessibilityLayer data={data.evidence.items} layout="vertical" margin={{ top: 0, right: 44, left: 0, bottom: 0 }}>
                <CartesianGrid horizontal={false} stroke="var(--grid)" />
                <XAxis type="number" domain={[0, 100]} unit="%" tick={AXIS} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="label" width={150} tick={AXIS} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--hover)" }}
                  formatter={(v, _n, item) => {
                    const p = item.payload as (typeof data.evidence.items)[number];
                    return [`${v}% (${formatInt(p.n)} employers) — ${p.note}`, p.label];
                  }} />
                <Bar dataKey="pct" barSize={20}>
                  {data.evidence.items.map((i) => (
                    <Cell key={i.label} fill={i.label === "Hiring employer verified" ? GOOD : i.pct < 25 ? "var(--c-amber-500)" : BASE} />
                  ))}
                  <LabelList dataKey="pct" position="right" fill="var(--ink)" fontSize={11} fontWeight={600} formatter={(v) => `${v}%`} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            {formatInt(data.evidence.employers)} employers · {formatInt(data.evidence.riskFlagged)} flagged for human review
          </p>
        </Card>
      </section>

      <footer className="text-[11px] leading-relaxed text-slate-500">
        Peer-opportunity comparison is intentionally omitted. Sources: job postings (deduplicated store);
        employer-verification research pipeline; ILOSTAT; {data.meta.baselineSource}. TEC_Courses_Workplan.xlsx
        supplies course names only. A posting is an advertised opportunity, not a hire.
      </footer>
    </>
  );
}

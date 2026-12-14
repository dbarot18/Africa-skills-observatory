/**
 * KPIs for the /kpis page.
 *
 * Every figure comes from job postings or standardised open data:
 *
 *   postings    the Job table — the same deduplicated store every other page reads
 *   employers   lib/data/kpi-evidence.json — evidence coverage from the
 *               company-research pipeline (scripts/build-kpi-evidence.mjs)
 *   open data   lib/data/africa-demographics.json (ILOSTAT NEET by sex) and
 *               lib/data/kpi-baseline.json (World Bank WDI / ITU, DHS, ILOSTAT;
 *               scripts/build-kpi-baseline.mjs)
 *
 * TEC documents contribute course names and the skills each course names
 * (lib/tec-programme.ts), used only to tell which demanded skills no course
 * teaches. No TEC target, plan or enrolment number feeds a chart.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import taxonomy from "@/lib/esco-taxonomy.json";
import { isTechnologySkill } from "@/lib/technology-skills";
import demographics from "@/lib/data/africa-demographics.json";
import baseline from "@/lib/data/kpi-baseline.json";
import employerEvidence from "@/lib/data/kpi-evidence.json";
import { OFFICE_SUITE_SKILLS, TEC_COUNTRIES, TEC_COURSES } from "@/lib/tec-programme";

// ── Thresholds ──────────────────────────────────────────────────────────────

/** Below this many postings in scope, every rate on the page carries a small-sample warning. */
export const SMALL_SAMPLE_POSTINGS = 300;

/** "Current" posting window for density and income KPIs. */
export const CURRENT_WINDOW_DAYS = 90;

/**
 * World Bank international poverty lines, 2021 PPP $/person/day (June 2025
 * update), by the country's World Bank income group.
 */
const POVERTY_LINE_BY_INCOME: Record<string, number> = {
  "Low income": 3.0,
  "Lower middle income": 4.2,
  "Upper middle income": 8.3,
};

// ── Taxonomy lookups ───────────────────────────────────────────────────────

type TaxonomyShape = { entries: { tier2: string; tier1: string }[] };
const TAXONOMY = taxonomy as TaxonomyShape;

/** tier1 by lower-cased tier2, from the taxonomy (local Skill rows may carry no tier1). */
const TIER1 = new Map(TAXONOMY.entries.map((e) => [e.tier2.toLowerCase(), e.tier1]));

// ── Types ──────────────────────────────────────────────────────────────────

export type CountryBaselineRow = {
  country: string;
  /** Estimated NEET youth aged 15–24. Null when any input is missing. */
  eligible: number | null;
  eligibleYear: string | null;
  neetFemalePct: number | null;
  neetMalePct: number | null;
  neetYear: number | null;
  womenShareOfEligiblePct: number | null;
  /** Individuals using the internet, % of population (ITU via World Bank). */
  internetPct: number | null;
  internetYear: number | null;
  /** Eligible youth reachable online = eligible × internet use. */
  reachableEligible: number | null;
  currentPostings: number;
  postingsPerThousandEligible: number | null;
  /** Annual USD a sole earner needs to keep an average household above the poverty line. */
  incomeThresholdUsd: number | null;
  incomeThresholdNote: string | null;
  meetsThreshold: number;
  belowThreshold: number;
  payUnknown: number;
};

type Baseline = {
  generatedAt: string;
  source: string;
  countries: Record<
    string,
    {
      incomeLevel?: string | null;
      populationFemale: number | null;
      populationFemaleYear: number | null;
      populationMale: number | null;
      pct15to19Female: number | null;
      pct15to19Male: number | null;
      pct20to24Female: number | null;
      pct20to24Male: number | null;
      pppPrivateConsumption: number | null;
      pppPrivateConsumptionYear: number | null;
      lcuPerUsd: number | null;
      lcuPerUsdYear: number | null;
      householdSize: number | null;
      householdSizeYear: number | null;
      internetPct: number | null;
      internetPctYear: number | null;
      ilo: Record<string, number>;
      disability: { year: number; employmentRatePct: number; surveyTotalPct: number } | null;
    }
  >;
};

type DemographicsRow = {
  neetFemalePct?: number;
  neetFemalePctYear?: number;
  neetMalePct?: number;
  neetMalePctYear?: number;
};

const BASELINE = baseline as Baseline;
const DEMOGRAPHICS = (demographics as { countries: Record<string, DemographicsRow> }).countries;

// ── Open-data baseline (synchronous; build-time JSON) ───────────────────────

function eligibleYouth(country: string) {
  const b = BASELINE.countries[country];
  const d = DEMOGRAPHICS[country];
  if (!b || !d) return null;
  const { populationFemale: pf, populationMale: pm } = b;
  const shareF = b.pct15to19Female != null && b.pct20to24Female != null ? b.pct15to19Female + b.pct20to24Female : null;
  const shareM = b.pct15to19Male != null && b.pct20to24Male != null ? b.pct15to19Male + b.pct20to24Male : null;
  if (pf == null || pm == null || shareF == null || shareM == null) return null;
  if (d.neetFemalePct == null || d.neetMalePct == null) return null;
  const youthF = (pf * shareF) / 100;
  const youthM = (pm * shareM) / 100;
  const neetF = (youthF * d.neetFemalePct) / 100;
  const neetM = (youthM * d.neetMalePct) / 100;
  return {
    total: neetF + neetM,
    womenSharePct: (neetF / (neetF + neetM)) * 100,
    popYear: b.populationFemaleYear,
    neetYear: d.neetFemalePctYear ?? null,
    neetFemalePct: d.neetFemalePct,
    neetMalePct: d.neetMalePct,
  };
}

function incomeThreshold(country: string): { usd: number; note: string } | null {
  const b = BASELINE.countries[country];
  if (!b?.incomeLevel) return null;
  const line = POVERTY_LINE_BY_INCOME[b.incomeLevel];
  if (line == null || b.pppPrivateConsumption == null || b.lcuPerUsd == null || b.householdSize == null) return null;
  const usd = ((line * b.pppPrivateConsumption) / b.lcuPerUsd) * 365 * b.householdSize;
  return {
    usd: Math.round(usd),
    note:
      `$${line.toFixed(2)}/day (2021 PPP, ${b.incomeLevel.toLowerCase()} line) × PPP ${b.pppPrivateConsumptionYear} ` +
      `÷ FX ${b.lcuPerUsdYear} × 365 × ${b.householdSize} people (DHS ${b.householdSizeYear})`,
  };
}

// ── Posting queries ─────────────────────────────────────────────────────────

/**
 * Demanded skills no TEC course teaches, ranked by a 0–100 demand index.
 *
 * Technology skills only, on both sides: they are the only skills stored as
 * rows, so they are the only ones whose demand can be ranked like-for-like.
 * TEC's non-technology skills (project management, marketing) cannot appear
 * as untaught because their demand is never in this table to begin with.
 */
async function getSkillGapPriorities(countries: string[], limit = 8) {
  const rows = await prisma.$queryRaw<{ name: string; tier1: string | null; n: number }[]>`
    SELECT s.name, s.tier1, COUNT(DISTINCT js."jobId")::int AS n
    FROM "JobSkill" js
    JOIN "Skill" s ON s.id = js."skillId"
    JOIN "Job" j ON j.id = js."jobId"
    WHERE j.country = ANY(${countries}::text[])
    GROUP BY s.name, s.tier1
    ORDER BY n DESC`;
  const measurable = rows
    .map((r) => ({ ...r, tier1: r.tier1 ?? TIER1.get(r.name.toLowerCase()) ?? null }))
    .filter((r) => isTechnologySkill(r.name, r.tier1));
  const top = measurable[0]?.n ?? 0;
  if (top === 0) return { rows: [], topSkill: null };

  const taught = new Set(
    [...TEC_COURSES.flatMap((c) => c.skills), ...OFFICE_SUITE_SKILLS].map((s) => s.toLowerCase()),
  );
  const untaught = measurable
    .filter((r) => !taught.has(r.name.toLowerCase()))
    .slice(0, limit)
    .map((r) => ({
      skill: r.name,
      tier1: r.tier1,
      postings: r.n,
      // Index against the single most-demanded measurable skill, TEC-taught or
      // not, so "76" means "76% as often asked for as the top skill".
      demandIndex: Math.round((r.n / top) * 100),
    }));
  return {
    rows: untaught,
    topSkill: { name: measurable[0].name, postings: top, taughtByTec: taught.has(measurable[0].name.toLowerCase()) },
  };
}

type EvidenceCountry = {
  employers: number;
  researched: number;
  evidenceCollected: number;
  officialWebsite: number;
  identityVerified: number;
  registryVerified: number;
  legalNameQuoted: number;
  contactFound: number;
  riskFlagged: number;
};
const EVIDENCE = employerEvidence as {
  generatedAt: string;
  snapshotGeneratedAt: string;
  source: string;
  unit: string;
  countries: Record<string, EvidenceCountry>;
};

/**
 * Employer evidence coverage from the company-research pipeline (computer use/),
 * summed over the scope. Unit: hiring companies, not postings. Percentages are of
 * all employers the pipeline registered for the scope, so a company it has not
 * reached yet counts against coverage rather than silently dropping out.
 */
function getEvidenceCoverage(countries: string[]) {
  const own = countries.filter((c) => EVIDENCE.countries[c]);
  const use = own.length > 0 ? own : TEC_COUNTRIES;
  const sum = (k: keyof EvidenceCountry) => use.reduce((s, c) => s + (EVIDENCE.countries[c]?.[k] ?? 0), 0);
  const employers = sum("employers");
  const pct = (n: number) => (employers > 0 ? Number(((n / employers) * 100).toFixed(1)) : 0);
  const item = (label: string, k: keyof EvidenceCountry, note: string) => ({ label, pct: pct(sum(k)), n: sum(k), note });
  return {
    employers,
    catchmentFallback: own.length === 0,
    riskFlagged: sum("riskFlagged"),
    snapshotGeneratedAt: EVIDENCE.snapshotGeneratedAt,
    items: [
      item("Researched", "researched", "The research agent has visited sources for this employer."),
      item("Evidence collected", "evidenceCollected", "Research concluded with at least one company-evidence page (own site, directory, registry, LinkedIn company page). Search-engine captures never count."),
      item("Legal name quoted", "legalNameQuoted", "A verbatim, screenshot-backed quote of the employer's legal name."),
      item("Contact channel found", "contactFound", "A quoted email, phone number or contact page."),
      item("Official website confirmed", "officialWebsite", "A website vouched for by the page it was found on."),
      item("Hiring employer verified", "identityVerified", "The pipeline's own tag: registry_verified (a government register produced a quoted fact) or verified_evidence (official website and ≥ 2 evidence pages)."),
      item("Registry record quoted", "registryVerified", "A government company register produced a quoted fact about this employer."),
    ],
  };
}

/**
 * Employment-to-population ratio within groups (ILO modelled estimates, 15+),
 * aggregated over the scope as Σ employed ÷ Σ population — never an average of
 * country rates. Disability comes from national surveys only, so it is a
 * population-weighted average over the countries that have one, and its gap is
 * read against the SAME surveys' all-persons rate, not the modelled overall.
 */
function getInclusion(countries: string[]) {
  const rows = countries.map((c) => BASELINE.countries[c]).filter((r) => r?.ilo);
  const sum = (key: string) => rows.reduce((s, r) => s + (r.ilo[key] ?? 0), 0);
  const rate = (emp: string, pop: string) => {
    const p = sum(pop);
    return p > 0 ? Number(((sum(emp) / p) * 100).toFixed(1)) : null;
  };
  const withDsb = countries
    .map((c) => ({ country: c, row: BASELINE.countries[c] }))
    .filter((x) => x.row?.disability && x.row.ilo?.population_total_15plus);
  const w = withDsb.reduce((s, x) => s + x.row.ilo.population_total_15plus, 0);
  const weighted = (f: (d: NonNullable<Baseline["countries"][string]["disability"]>) => number) =>
    w > 0 ? Number((withDsb.reduce((s, x) => s + f(x.row.disability!) * x.row.ilo.population_total_15plus, 0) / w).toFixed(1)) : null;
  const year = rows.find((r) => r.ilo.year)?.ilo.year ?? null;

  return {
    year,
    overall: rate("employed_total_15plus", "population_total_15plus"),
    groups: [
      { group: "Women", pct: rate("employed_female_15plus", "population_female_15plus"), source: `ILO modelled ${year}` },
      { group: "Men", pct: rate("employed_male_15plus", "population_male_15plus"), source: `ILO modelled ${year}` },
      { group: "Age 15–24", pct: rate("employed_total_15to24", "population_total_15to24"), source: `ILO modelled ${year}` },
      { group: "Age 25+", pct: rate("employed_total_25plus", "population_total_25plus"), source: `ILO modelled ${year}` },
      {
        group: "Disability",
        pct: weighted((d) => d.employmentRatePct),
        surveyOverall: weighted((d) => d.surveyTotalPct),
        source:
          withDsb.length === 0
            ? "No national survey"
            : `National LFS: ${withDsb.map((x) => `${x.country} ${x.row.disability!.year}`).join(", ")}`,
      },
    ],
    disabilityMissing: countries.filter((c) => !BASELINE.countries[c]?.disability),
  };
}

async function getCountryBaselines(): Promise<CountryBaselineRow[]> {
  const since = new Date(Date.now() - CURRENT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const thresholds = new Map(TEC_COUNTRIES.map((c) => [c, incomeThreshold(c)]));

  // One pass per country: the threshold differs by country, so it is applied in
  // SQL with a CASE over a VALUES list rather than one query per bucket.
  const values = Prisma.join(
    TEC_COUNTRIES.map((c) => Prisma.sql`(${c}::text, ${thresholds.get(c)?.usd ?? null}::float8)`),
  );
  const rows = await prisma.$queryRaw<
    { country: string; current: number; meets: number; below: number; unknown: number }[]
  >`
    WITH t(country, threshold) AS (VALUES ${values})
    SELECT t.country,
      COUNT(j.id)::int AS current,
      COUNT(j.id) FILTER (WHERE j."salaryMinUsd" IS NOT NULL AND t.threshold IS NOT NULL AND j."salaryMinUsd" >= t.threshold)::int AS meets,
      COUNT(j.id) FILTER (WHERE j."salaryMinUsd" IS NOT NULL AND t.threshold IS NOT NULL AND j."salaryMinUsd" < t.threshold)::int AS below,
      COUNT(j.id) FILTER (WHERE j."salaryMinUsd" IS NULL OR t.threshold IS NULL)::int AS unknown
    FROM t LEFT JOIN "Job" j
      ON j.country = t.country AND j."postedAt" >= ${since} AND NOT j."postedAtEstimated"
    GROUP BY t.country`;
  const byCountry = new Map(rows.map((r) => [r.country, r]));

  return TEC_COUNTRIES.map((country) => {
    const e = eligibleYouth(country);
    const b = BASELINE.countries[country];
    const t = thresholds.get(country) ?? null;
    const r = byCountry.get(country) ?? { current: 0, meets: 0, below: 0, unknown: 0 };
    return {
      country,
      eligible: e ? Math.round(e.total) : null,
      eligibleYear: e ? `pop. ${e.popYear} · NEET ${e.neetYear}` : null,
      neetFemalePct: e ? Number(e.neetFemalePct.toFixed(1)) : null,
      neetMalePct: e ? Number(e.neetMalePct.toFixed(1)) : null,
      neetYear: e?.neetYear ?? null,
      womenShareOfEligiblePct: e ? Number(e.womenSharePct.toFixed(1)) : null,
      internetPct: b?.internetPct != null ? Number(b.internetPct.toFixed(1)) : null,
      internetYear: b?.internetPctYear ?? null,
      reachableEligible: e && b?.internetPct != null ? Math.round((e.total * b.internetPct) / 100) : null,
      currentPostings: r.current,
      postingsPerThousandEligible: e ? Number(((r.current / e.total) * 1000).toFixed(2)) : null,
      incomeThresholdUsd: t?.usd ?? null,
      incomeThresholdNote: t?.note ?? null,
      meetsThreshold: r.meets,
      belowThreshold: r.below,
      payUnknown: r.unknown,
    };
  });
}

// ── Entry point ─────────────────────────────────────────────────────────────

export async function getKpis(country: string) {
  const inCatchment = TEC_COUNTRIES.includes(country);
  // "All Countries" means the TEC catchment on this page: the KPIs are defined
  // for TEC's eight launch countries, not for the continent.
  const scope = country === "All Countries" ? TEC_COUNTRIES : [country];
  const scopeLabel = country === "All Countries" ? "TEC catchment (8 launch countries)" : country;

  const totalPostings = await prisma.job.count({ where: { country: { in: scope } } });
  const [skillGap, countries] = await Promise.all([getSkillGapPriorities(scope), getCountryBaselines()]);
  const evidence = getEvidenceCoverage(scope);

  const inclusionScope = country === "All Countries" || inCatchment ? scope : TEC_COUNTRIES;
  return {
    scope: { country, label: scopeLabel, countries: scope, inCatchment: country === "All Countries" || inCatchment },
    totalPostings,
    smallSample: totalPostings < SMALL_SAMPLE_POSTINGS,
    skillGap,
    evidence,
    countries,
    inclusion: { ...getInclusion(inclusionScope), scopeLabel: inclusionScope === scope ? scopeLabel : "TEC catchment (8 launch countries)" },
    meta: {
      baselineGeneratedAt: BASELINE.generatedAt,
      baselineSource: BASELINE.source,
      currentWindowDays: CURRENT_WINDOW_DAYS,
    },
  };
}

export type KpiData = Awaited<ReturnType<typeof getKpis>>;

import type { DashboardData } from "@/lib/dashboard-data";
import {
  curriculumCountryNames,
  curriculumCoverageList,
  formatList,
} from "@/lib/curriculum-countries";

/**
 * The words in the PDF report.
 *
 * Every sentence here is COMPOSED FROM the same figures the tables print — a
 * share is recomputed from its own numerator and denominator, never asserted.
 * Nothing in this file may introduce a fact the data does not carry: where a
 * value is null the prose says the value is unknown and why, rather than
 * reaching for a substitute (rule 1), and it never calls a null a zero (rule 5).
 *
 * It is a separate module from report-pdf.ts because layout and claims fail
 * differently: a layout bug looks wrong, a claim bug reads fine and is false.
 */

/**
 * Rounds without ever rounding AWAY a distinction that matters.
 *
 * Plain rounding turned 99.93% into "100%" — claiming a single source supplied
 * every posting when two others did — and Chad's 0.07% share into "0%", which
 * reads as none at all. Both are small errors that make a FALSE statement, so
 * the near-zero and near-total ends fall back to a more precise form.
 */
const pct = (n: number) => {
  if (n > 0 && n < 0.5) return "under 0.5%";
  if (n < 100 && n >= 99.5) return `${n.toFixed(1)}%`;
  return `${Math.round(n)}%`;
};

/** "1 posting" / "2 postings" — plural agreement without a library. */
export function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function share(part: number, whole: number): number | null {
  return whole > 0 ? (part / whole) * 100 : null;
}

/**
 * Opening paragraph: what the reader is holding, over what scope, built when.
 * The scope sentence changes with the country filter because a national report
 * and a continental one answer different questions.
 */
export function introParagraphs(data: DashboardData, country: string): string[] {
  const { kpis, meta } = data;
  const scope =
    country === "All Countries"
      ? `all ${plural(meta.dataSources.length, "ingested source")} across every country in the database`
      : `postings placed to ${country}`;

  const sourceLead = [...meta.dataSources].sort(
    (a, b) => b._count.source - a._count.source,
  )[0];
  const leadShare = sourceLead ? share(sourceLead._count.source, meta.totalJobs) : null;

  return [
    `This report summarises what ${plural(meta.totalJobs, "job posting")} reveal about technology ` +
      `skill demand, covering ${scope}. It was generated on ` +
      `${new Date().toLocaleString()} from live database queries — no figure here is a cached or ` +
      `illustrative number, and every table is the same query the dashboard runs.`,

    `Demand is measured by reading skills out of each posting's title and technology tags against ` +
      `the ESCO taxonomy. ${kpis.inDemandSkills.toLocaleString()} technology skills are tracked ` +
      `across ${plural(kpis.uniqueCompanies, "distinct employer")}. ` +
      (sourceLead && leadShare !== null
        ? `The sample is not evenly sourced: ${sourceLead.source} alone supplies ` +
          `${pct(leadShare)} of it (${sourceLead._count.source.toLocaleString()} postings), so ` +
          `whatever that board over-represents, this report over-represents too.`
        : `Source concentration could not be computed because no source breakdown was returned.`),

    `Read every share as a share of POSTINGS, not of jobs that exist. A posting is an advertisement: ` +
      `roles filled informally, by referral or without an online advert are invisible here, and ` +
      `nothing in this report can measure them.`,
  ];
}

/** What the reader should not conclude — derived from this sample, not generic. */
export function limitsParagraph(data: DashboardData): string {
  const salaryCoverage = data.kpis.salaryCoveragePct;
  const salaryClause =
    data.kpis.avgSalaryUsd > 0
      ? `Salary is disclosed by only ${pct(salaryCoverage)} of postings, so the average pay figure ` +
        `describes the disclosing minority and is indicative rather than representative.`
      : `No posting in this selection disclosed a salary, so average pay is reported as unavailable ` +
        `rather than as zero.`;

  return (
    `Skills are extracted from job titles and technology tags only — this dataset has no ` +
    `job-description text. The consequence is specific and worth stating: soft skills such as ` +
    `teamwork, communication and problem solving are essentially unmeasurable here, and their ` +
    `absence from the tables below is a property of the source data, not evidence that employers ` +
    `do not want them. Trade and vocational skills are similarly invisible. ${salaryClause}`
  );
}

/** Explains the demand table directly beneath it, using its own top rows. */
export function topSkillsParagraph(data: DashboardData): string {
  const skills = data.topSkills;
  if (skills.length === 0) {
    return (
      `No skill mentions were extracted for this selection, so no demand ranking can be shown. ` +
      `That is an absence of matched postings, not a finding that these skills are unwanted.`
    );
  }

  const top = skills[0];
  // "The five most-requested skills" is wrong when only two were extracted —
  // which happens on small national samples — so the leader clause describes
  // however many there actually are.
  const leadCount = Math.min(5, skills.length);
  const leadShare = skills.slice(0, leadCount).reduce((sum, s) => sum + s.demandPct, 0);
  const leadClause =
    skills.length <= 5
      ? `Only ${plural(skills.length, "technology skill")} could be extracted for this selection at ` +
        `all, so this ranking rests on very little and a single new posting can reorder it.`
      : `The five most-requested skills together account for ${pct(leadShare)} of all mentions, ` +
        `which is the concentration worth noticing: a curriculum or training programme covering ` +
        `those five addresses most of the measurable demand, while the long tail below them is ` +
        `thin enough that individual ranks move on small changes in posting volume.`;

  return (
    `${top.name} leads this selection at ${top.demandPct}% of technology skill mentions ` +
    `(${plural(top.mentions, "mention")}). ${leadClause} "Demand %" is a skill's share of ` +
    `mentions, so the column sums across skills and does not describe how many postings require ` +
    `that skill on its own.`
  );
}

/** Explains the category split, and why two of its four slices are near zero. */
export function demandMixParagraph(data: DashboardData): string {
  const mix = data.demandMix;
  return (
    `This is the MIX WITHIN DEMAND — how mentions divide across categories — and not a gap against ` +
    `any curriculum. Technical skills take ${mix.technical}% and digital ${mix.digital}%, with the ` +
    `top category at ${mix.topCategoryShare}%. The soft (${mix.soft}%) and business (${mix.business}%) ` +
    `slices are near zero BY CONSTRUCTION: this platform scopes itself to technology skills, so ` +
    `finance, accounting, leadership, communication and customer service are excluded before these ` +
    `shares are computed. Reading those two slices as "employers do not value soft skills" inverts ` +
    `what they mean.`
  );
}

/**
 * Explains the gap section. The two branches are genuinely different claims —
 * one reports a measurement, the other reports an absence — so they are written
 * separately rather than as one sentence with a blank in it.
 */
export function curriculumParagraph(data: DashboardData): string {
  const sg = data.syllabusGap;
  if (!sg) {
    return (
      `No curriculum gap is reported for ${data.meta.country} because no national curriculum has ` +
      `been ingested for it. Curriculum supply currently exists for ${curriculumCoverageList()}. ` +
      `The gap is therefore UNKNOWN, not zero: no estimated, borrowed or placeholder figure has ` +
      `been substituted, and a zero here would have claimed that the curriculum matches demand ` +
      `exactly — a far stronger statement than the evidence supports.`
    );
  }

  const unitLabel =
    sg.totalPrograms === 1 ? sg.programUnit : (sg.programUnitPlural ?? `${sg.programUnit}s`);

  return (
    `Of the technology skills demanded in ${sg.country}, ${sg.coverageRate}% appear somewhere in ` +
    `the ingested curriculum and ${sg.gapRate}% do not. That comparison runs against ` +
    `${sg.totalPrograms} ${unitLabel} from ${sg.source}, whose emphasis is measured in ` +
    `${sg.supplyUnit} at ${sg.granularity} level. Two cautions decide how much weight this number ` +
    `carries. First, the gap is a SUBTRACTION — demand share minus supply share — so it measures a ` +
    `mismatch in relative emphasis, not an absolute shortfall of teaching. Second, coverage is ` +
    `scope-sensitive: a source covering ${sg.totalPrograms} ${unitLabel} is being compared against ` +
    `postings from every sector, so a low rate reflects the narrowness of the document as much as ` +
    `any curriculum shortfall. Supply units differ between countries and must never be ranked ` +
    `against one another. ${sg.coverageNote}`
  );
}

/** Explains the geographic table — concentration is the story in this dataset. */
export function geographyParagraph(data: DashboardData, country: string): string {
  const rows = data.jobsByCountry;
  if (rows.length === 0) return `No postings were placed to a country for this selection.`;

  const total = rows.reduce((sum, r) => sum + r.jobs, 0);
  const top = rows[0];
  const topShare = share(top.jobs, total);
  const topThreeShare = share(
    rows.slice(0, 3).reduce((sum, r) => sum + r.jobs, 0),
    total,
  );

  const concentration =
    topShare === null
      ? ""
      : `${top.country} alone holds ${pct(topShare)} of them` +
        (rows.length >= 3 && topThreeShare !== null
          ? `, and the top three countries hold ${pct(topThreeShare)} between them. ` +
            `Continental totals are therefore dominated by a few national markets: an Africa-wide ` +
            `average is mostly a statement about those markets, not about the continent.`
          : `.`);

  if (country === "All Countries") {
    return (
      `Postings are spread across ${plural(rows.length, "country")}, but far from evenly. ` +
      concentration +
      ` Countries with no postings ingested are absent from this table rather than listed as zero — ` +
      `absence means the ingestion has not reached them, not that nobody is hiring there.`
    );
  }

  // The table is never filtered to one country — it is the comparison that gives
  // the filtered figure its meaning — so this must describe the SELECTED
  // country's own row. Taking rows[0] described whichever country leads the
  // continent and attributed its total to the selection.
  const index = rows.findIndex((r) => r.country === country);
  const selected = index >= 0 ? rows[index] : null;
  if (!selected) {
    return (
      `No postings are currently placed to ${country}, so it does not appear in the table below. ` +
      `That is an absence of ingested postings, not a measurement that hiring there is zero. The ` +
      `table lists every country that does carry postings, for comparison.`
    );
  }

  const selectedShare = share(selected.jobs, total);
  return (
    `${country} carries ${plural(selected.jobs, "posting")}` +
    (selectedShare !== null
      ? `, which is ${pct(selectedShare)} of the ${plural(total, "posting")} ingested across ` +
        `Africa and ranks it ${index + 1} of ${rows.length} countries with postings`
      : "") +
    `. The whole table is shown rather than just that row, because a national total only means ` +
    `something beside the others: a country's size here reflects which job boards have been ` +
    `ingested for it as much as the size of its actual labour market.`
  );
}

/** Closing note on provenance and freshness. */
export function sourcesParagraph(data: DashboardData): string {
  const sources = data.meta.dataSources;
  const updated = new Date(data.meta.lastUpdatedAt);
  return (
    `Postings are ingested from ${plural(sources.length, "source")} and deduplicated; the counts ` +
    `below are what each contributed to this selection. The most recent ingestion completed on ` +
    `${updated.toLocaleString()}, so anything posted after that is not represented. Where a source ` +
    `shows no rows it was either skipped for a missing API key or returned nothing — both are ` +
    `recorded on the Reports page's sync history rather than inferred here.`
  );
}

/**
 * Two or three findings, chosen by testing the data rather than by ranking
 * prose. Each returns null when its condition does not hold, so the section
 * shows only what is true of THIS selection — an empty list prints nothing.
 */
export function keyFindings(data: DashboardData, country: string): string[] {
  const out: (string | null)[] = [];
  const { kpis, demandMix, topSkills, emergingTechnologies, meta } = data;

  out.push(
    kpis.growthPct == null
      ? `Posting growth cannot be computed for this selection: there is not enough data in the ` +
          `prior 30-day window to compare against. This is reported as unavailable, not as flat.`
      : `Posting volume ${kpis.growthPct >= 0 ? "rose" : "fell"} ${Math.abs(kpis.growthPct)}% ` +
          `against the previous 30 days, on ${plural(kpis.jobsLast30Days, "posting")} in the last 30.`,
  );

  out.push(
    demandMix.topCategoryShare >= 50
      ? `Demand is concentrated: one category alone accounts for ${demandMix.topCategoryShare}% of ` +
          `categorized mentions, so aggregate "technology demand" here largely tracks that category.`
      : null,
  );

  const fastest = emergingTechnologies.find((t) => t.growthPct > 20);
  out.push(
    fastest
      ? `${fastest.name} grew ${fastest.growthPct}% over 30 days. Fast growth on a small base moves ` +
          `sharply on a handful of postings, so treat it as a signal to watch rather than a measured ` +
          `trend.`
      : null,
  );

  out.push(
    kpis.curriculumGapPct == null
      ? `No curriculum gap is available for ${country === "All Countries" ? "this selection" : country}, ` +
          `so this report measures demand only. Curriculum supply is ingested for ` +
          `${formatList(curriculumCountryNames())}.`
      : `The curriculum gap stands at ${kpis.curriculumGapPct}% — the share of demanded technology ` +
          `skills the ingested curriculum does not cover.`,
  );

  out.push(
    topSkills.length > 0 && meta.totalJobs > 0
      ? `Every skill figure rests on ${plural(meta.totalJobs, "posting")}; a skill named in only a ` +
          `handful of them can still rank if the overall sample is small, so read the mention counts ` +
          `beside the percentages.`
      : null,
  );

  return out.filter((line): line is string => line !== null);
}

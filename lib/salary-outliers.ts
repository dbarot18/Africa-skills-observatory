/**
 * The rule for deciding a stored salary is not credible, in one place.
 *
 * Two scripts act on this: `scripts/audit-db.ts` reports violations and fails
 * CI, and `scripts/clear-implausible-salaries.ts` nulls them. They MUST agree —
 * an audit that fails on rows the cleanup will not touch reports a problem
 * nobody can act on, and a cleanup that clears rows the audit considers fine
 * destroys data for no stated reason. Duplicating the thresholds is how they
 * would stop agreeing, which is the same failure the exported bounds in
 * lib/salary.ts were extracted to prevent.
 *
 * ## Why the country's own median
 *
 * A single continental band cannot work here. The disclosed medians run from
 * 3,100 (Nigeria) to 18,000 (South Africa), so one threshold either clears every
 * Nigerian error or condemns ordinary South African pay — the point CLAUDE.md
 * invariant 6 makes about per-country units, applied to the demand side.
 *
 * Median, not mean: the mean of a set containing a mis-parsed 356,400 is dragged
 * upward by the very row being hunted, which is how the old global ceiling of
 * 2,000,000 came to be set so far above anything real.
 *
 * ## What this rule can and cannot prove
 *
 * It is a plausibility test on the OUTPUT of `parseSalaryToUsd`, not evidence
 * about the posting. `Job` stores no description, no matched substring, no source
 * currency and no pay period, so nothing here can distinguish a correctly parsed
 * 40,000 from a mis-annualised one that happens to land in range. A high multiple
 * means "no reading of this market supports this number", never "the posting is
 * fake" — the postings behind these rows are real, and only the salary field is
 * in question. That is why the cleanup nulls the field and keeps the row.
 */

/**
 * Multiple of the country median at which a salary is treated as parsing noise
 * rather than pay. Calibrated on the deployed corpus (390 disclosed salaries,
 * Aug 2026): at 15x the rows caught are a Nigerian student internship at
 * 277,300, a Nigerian business development associate at 195,000, a Nigerian
 * operations manager at 84,500 and a South African BD manager at 356,400 — none
 * defensible at any plausible local wage.
 */
export const OUTLIER_ERROR_MULTIPLE = 15;

/**
 * Reported but never cleared. Between 8x and 15x sit a Nigerian CEO at 31,200
 * and a senior BI analyst at 41,300: improbable, not impossible. Deleting a
 * value that might be correct is a worse error than leaving one that might not
 * be, because the first is unrecoverable and invisible afterwards.
 */
export const OUTLIER_WARN_MULTIPLE = 8;

/**
 * Below this many disclosed salaries a country's median is too unstable to judge
 * against — with three disclosed rows the median IS one of the rows, and the
 * multiple it produces says more about the sample size than the salary. Such
 * countries are left to the absolute bounds in lib/salary.ts.
 */
export const MIN_SAMPLE_FOR_OUTLIER_CHECK = 20;

export type SalaryOutlier = {
  id: number;
  country: string;
  /** Stored annual USD minimum — the column both scripts judge. */
  mn: number;
  country_median: number;
  /** mn / country_median, to one decimal. */
  multiple: number;
  title: string;
};

/** Runs one parameterised query and returns its rows. Lets the caller own the driver. */
export type RowQuery = <T>(sql: string, params: unknown[]) => Promise<T[]>;

/**
 * Every stored salary at or above `minMultiple` times its own country's median,
 * worst first. Countries with fewer than MIN_SAMPLE_FOR_OUTLIER_CHECK disclosed
 * salaries are excluded rather than judged on an unstable median.
 */
export async function findSalaryOutliers(
  query: RowQuery,
  minMultiple: number = OUTLIER_WARN_MULTIPLE,
): Promise<SalaryOutlier[]> {
  const rows = await query<SalaryOutlier>(
    `with med as (
       select country,
              percentile_disc(0.5) within group (order by "salaryMinUsd") m,
              count("salaryMinUsd") n
       from "Job" where "salaryMinUsd" is not null group by country
     )
     select j.id, j.country, j."salaryMinUsd"::int mn, med.m::int country_median,
            round((j."salaryMinUsd" / med.m)::numeric, 1) multiple, left(j.title, 40) title
     from "Job" j join med on med.country = j.country
     where med.n >= $1 and med.m > 0 and j."salaryMinUsd" >= med.m * $2
     order by multiple desc`,
    [MIN_SAMPLE_FOR_OUTLIER_CHECK, minMultiple],
  );
  // `multiple` arrives as a numeric string from pg; normalise so callers can
  // compare it without each remembering to coerce.
  return rows.map((r) => ({ ...r, multiple: Number(r.multiple) }));
}

/** One-line rendering, shared so the audit and the cleanup print rows identically. */
export function formatOutlier(o: SalaryOutlier): string {
  return `#${o.id}  ${o.country}  $${o.mn.toLocaleString()}  (${o.multiple}x median $${o.country_median.toLocaleString()})  ${o.title}`;
}

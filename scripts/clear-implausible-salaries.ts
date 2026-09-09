/**
 * Clears stored salaries that cannot be pay, keeping the postings.
 *
 * DRY RUN BY DEFAULT. Pass --apply to write.
 *
 *   npx tsx scripts/clear-implausible-salaries.ts            # show what would change
 *   npx tsx scripts/clear-implausible-salaries.ts --apply    # clear them
 *
 * ## Only the salary columns are cleared
 *
 * `salaryMinUsd`, `salaryMaxUsd` and `currency` are set to null; the row itself
 * stays. The posting is real — a "Student Intern - Customer Support Engineer" in
 * Nigeria exists, it simply does not pay $277,300 — and deleting it would throw
 * away genuine demand and skill signal to fix one wrong column. Null is the
 * correct value, not zero: the dashboard already renders an unknown salary as
 * unknown, and `salaryCoveragePct` reports how thin the disclosed subset is
 * (CLAUDE.md rule 5 — null is "unknown", zero is a measurement).
 *
 * ## Two rules, both from lib
 *
 * 1. Outside the parser's own absolute bounds (lib/salary.ts). These rows predate
 *    a tightening of those bounds: the old ceiling was 2,000,000, which for a
 *    corpus with a median of 5,900 was not a bound at all.
 * 2. At or above OUTLIER_ERROR_MULTIPLE times the country's own median
 *    (lib/salary-outliers.ts). The absolute ceiling alone cannot catch these —
 *    all four rows it now clears sit *under* $400,000, which is exactly why they
 *    survived every previous cleanup.
 *
 * Both rules are imported rather than restated. This file used to carry its own
 * `const MAX_ANNUAL_USD = 400_000`, so tuning the parser would have left the
 * cleanup enforcing a value nothing else believed. The same module backs
 * scripts/audit-db.ts, so what the audit fails on is exactly what this clears.
 *
 * ## What this does NOT establish
 *
 * That a salary is implausible for its market is not evidence that the posting or
 * the employer is fake, and nothing here should be read as such. `Job` stores no
 * description, no matched substring, no source currency and no pay period, so the
 * original text cannot be re-examined — only the output number can be judged.
 * Rows between the warn and error multiples are deliberately left alone: clearing
 * a value that might be correct is worse than keeping one that might not be,
 * because the first is unrecoverable and invisible afterwards.
 */
import "dotenv/config";
import pg from "pg";
import { dbTargetBanner } from "@/lib/db-target";
import { MAX_ANNUAL_USD, MIN_ANNUAL_USD } from "@/lib/salary";
import {
  findSalaryOutliers,
  formatOutlier,
  OUTLIER_ERROR_MULTIPLE,
  OUTLIER_WARN_MULTIPLE,
} from "@/lib/salary-outliers";

const APPLY = process.argv.includes("--apply");

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("Set DATABASE_URL.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString });
const query = async <T>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await pool.query(sql, params)).rows as T[];

type BoundRow = { id: number; country: string; mn: number; title: string };

async function run() {
  // Before anything is listed, let alone written. This script deletes values
  // that cannot be reconstructed, so which database it is pointed at is the
  // single most important line of its output.
  console.log(dbTargetBanner(connectionString));

  // Rule 1 — outside the parser's absolute bounds.
  const outOfBounds = await query<BoundRow>(
    `select id, country, "salaryMinUsd"::int mn, left(title, 40) title from "Job"
     where "salaryMinUsd" is not null and ("salaryMinUsd" < $1 or "salaryMinUsd" > $2)
     order by "salaryMinUsd" desc`,
    [MIN_ANNUAL_USD, MAX_ANNUAL_USD],
  );

  // Rule 2 — implausible against the country's own median.
  const outliers = await findSalaryOutliers(query, OUTLIER_ERROR_MULTIPLE);

  // A row can satisfy both rules; the update must count it once.
  const ids = [...new Set([...outOfBounds.map((r) => r.id), ...outliers.map((r) => r.id)])];

  console.log(
    `\nOutside absolute bounds ($${MIN_ANNUAL_USD.toLocaleString()}–$${MAX_ANNUAL_USD.toLocaleString()}): ${outOfBounds.length}`,
  );
  for (const r of outOfBounds) {
    console.log(`  #${r.id}  ${r.country}  $${r.mn.toLocaleString()}  ${r.title}`);
  }

  console.log(`\nAt or above ${OUTLIER_ERROR_MULTIPLE}x the country median: ${outliers.length}`);
  for (const o of outliers) console.log(`  ${formatOutlier(o)}`);

  // Shown but never cleared, so the run states what it is deliberately leaving
  // behind rather than silently drawing the line somewhere invisible.
  const borderline = (await findSalaryOutliers(query, OUTLIER_WARN_MULTIPLE)).filter(
    (o) => o.multiple < OUTLIER_ERROR_MULTIPLE,
  );
  if (borderline.length > 0) {
    console.log(
      `\nLeft alone — between ${OUTLIER_WARN_MULTIPLE}x and ${OUTLIER_ERROR_MULTIPLE}x the country median (improbable, not impossible): ${borderline.length}`,
    );
    for (const o of borderline) console.log(`  ${formatOutlier(o)}`);
  }

  if (ids.length === 0) {
    console.log("\nNothing to clear.");
    return;
  }

  if (!APPLY) {
    console.log(`\nDRY RUN — ${ids.length} row(s) would have their salary cleared, and no more.`);
    console.log("Re-run with --apply to write.");
    return;
  }

  const result = await pool.query(
    `update "Job" set "salaryMinUsd" = null, "salaryMaxUsd" = null, currency = null
     where id = any($1::int[])`,
    [ids],
  );
  const after = (
    await query<{ with_salary: number; mx: number; p50: number }>(
      `select count(*)::int with_salary, max("salaryMinUsd")::int mx,
              percentile_disc(0.5) within group (order by "salaryMinUsd")::int p50
       from "Job" where "salaryMinUsd" is not null`,
    )
  )[0];
  console.log(`\nCleared ${result.rowCount} row(s). Postings kept.`);
  console.log(
    `Remaining disclosed salaries: ${after.with_salary}, median $${after.p50?.toLocaleString()}, max $${after.mx?.toLocaleString()}.`,
  );
}

run()
  .catch((error) => {
    console.error("Failed:", error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

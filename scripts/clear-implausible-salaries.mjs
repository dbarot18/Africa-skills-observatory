/**
 * Clears stored salaries that the current parser would no longer accept.
 *
 * The bounds in lib/salary.ts were widened after these rows were written: the
 * old ceiling of 2,000,000 was not a bound at all for this corpus (median 5,500,
 * 90th percentile 30,000), and a sub-annual figure in a major currency was
 * annualised with no sanity check, so "Salary: $43,900 per month" was stored as
 * 526,800 a year.
 *
 * Only the salary columns are cleared — the posting itself is real and stays.
 * Null is the correct value: the dashboard renders unknown salary as unknown,
 * and salaryCoveragePct already reports how thin the disclosed subset is.
 *
 * DRY RUN BY DEFAULT. Pass --apply.
 */
import pg from "pg";

const APPLY = process.argv.includes("--apply");
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("Set DATABASE_URL.");
  process.exit(1);
}

const MAX_ANNUAL_USD = 400_000;

const pool = new pg.Pool({ connectionString });
try {
  const bad = (await pool.query(
    `select id, title, country, "salaryMinUsd" mn from "Job"
     where "salaryMinUsd" > $1 order by "salaryMinUsd" desc`, [MAX_ANNUAL_USD],
  )).rows;
  console.log(`salaries above $${MAX_ANNUAL_USD.toLocaleString()}: ${bad.length}`);
  for (const b of bad) console.log(`  ${String(b.mn).padStart(9)}  ${b.country.padEnd(14)} ${b.title.slice(0, 48)}`);

  if (!APPLY) {
    console.log("\nDRY RUN — nothing changed. Re-run with --apply.");
  } else {
    const r = await pool.query(
      `update "Job" set "salaryMinUsd" = null, "salaryMaxUsd" = null, currency = null
       where "salaryMinUsd" > $1`, [MAX_ANNUAL_USD],
    );
    const after = (await pool.query(
      `select count(*)::int with_salary, max("salaryMinUsd")::int mx,
              percentile_disc(0.5) within group (order by "salaryMinUsd")::int p50
       from "Job" where "salaryMinUsd" is not null`,
    )).rows[0];
    console.log(`\ncleared ${r.rowCount} rows`);
    console.log("after:", after);
  }
} finally {
  await pool.end();
}

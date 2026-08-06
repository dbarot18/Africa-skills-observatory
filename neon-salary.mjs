/**
 * Salary coverage by country and by source — how much of the corpus carries a
 * usable salary figure at all.
 *
 * The connection string comes from the environment. NEVER paste it here — this
 * file is committed to a public repository and a Neon URL carries the database
 * password in plaintext.
 *
 * Run with:
 *   NEON_DATABASE_URL="postgresql://…" node neon-salary.mjs
 */
import { Pool } from "pg";

const connectionString = process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("Set NEON_DATABASE_URL (or DATABASE_URL) to the database you want to inspect.");
  process.exit(1);
}

const pool = new Pool({ connectionString });
try {
  const total = await pool.query('select count(*)::int n from "Job"');
  const withSal = await pool.query(
    'select count(*)::int n from "Job" where "salaryMinUsd" is not null'
  );
  console.log(`Total jobs: ${total.rows[0].n} | With salary: ${withSal.rows[0].n}`);
  const byCountry = await pool.query(`
    select country,
           count(*)::int as jobs,
           count("salaryMinUsd")::int as with_salary,
           count(distinct source)::int as sources
    from "Job" group by country order by jobs desc limit 25`);
  console.log("\ncountry | jobs | with_salary | sources");
  for (const r of byCountry.rows)
    console.log(` ${r.country} | ${r.jobs} | ${r.with_salary} | ${r.sources}`);
  const bySource = await pool.query(`
    select source, count(*)::int jobs, count("salaryMinUsd")::int with_salary
    from "Job" group by source order by jobs desc`);
  console.log("\nsource | jobs | with_salary");
  for (const r of bySource.rows)
    console.log(` ${r.source} | ${r.jobs} | ${r.with_salary}`);
} finally {
  await pool.end();
}

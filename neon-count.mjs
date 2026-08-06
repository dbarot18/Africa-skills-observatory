/**
 * Row counts and recent sync history for the deployed database.
 *
 * The connection string comes from the environment. NEVER paste it here — this
 * file is committed to a public repository and a Neon URL carries the database
 * password in plaintext.
 *
 * Run with:
 *   NEON_DATABASE_URL="postgresql://…" node neon-count.mjs
 * or put NEON_DATABASE_URL in .env (gitignored) and:
 *   node --env-file=.env neon-count.mjs
 */
import { Pool } from "pg";

// NEON_DATABASE_URL first, so this cannot silently report on the local Docker
// database when you meant to inspect production.
const connectionString = process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("Set NEON_DATABASE_URL (or DATABASE_URL) to the database you want to inspect.");
  process.exit(1);
}

const pool = new Pool({ connectionString });
try {
  const jobs = await pool.query('select count(*)::int as n from "Job"');
  const skills = await pool.query('select count(*)::int as n from "Skill"');
  const runs = await pool.query(
    'select source, status, inserted, updated, message, "ranAt" from "SyncRun" order by "ranAt" desc limit 15'
  );
  console.log("Jobs:", jobs.rows[0].n, "| Skills:", skills.rows[0].n);
  console.log("Recent SyncRuns:");
  for (const r of runs.rows) {
    console.log(
      ` - ${r.source}: ${r.status} ins=${r.inserted} upd=${r.updated}${r.message ? " msg=" + r.message.slice(0, 80) : ""}`
    );
  }
} finally {
  await pool.end();
}

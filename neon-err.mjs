/**
 * Most recent failed sync runs, with their error messages.
 *
 * The connection string comes from the environment. NEVER paste it here — this
 * file is committed to a public repository and a Neon URL carries the database
 * password in plaintext.
 *
 * Run with:
 *   NEON_DATABASE_URL="postgresql://…" node neon-err.mjs
 */
import { Pool } from "pg";

const connectionString = process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  console.error("Set NEON_DATABASE_URL (or DATABASE_URL) to the database you want to inspect.");
  process.exit(1);
}

const pool = new Pool({ connectionString });
try {
  const r = await pool.query(
    `select source, message, "ranAt" from "SyncRun" where status='error' and message is not null and message <> '' order by "ranAt" desc limit 10`
  );
  for (const row of r.rows) {
    console.log(`\n===== ${row.source} =====`);
    console.log(row.message);
  }
} finally {
  await pool.end();
}

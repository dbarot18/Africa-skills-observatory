/**
 * Removes duplicate Job rows that share a posting URL.
 *
 * How they got in: `externalId` is unique and was doing its job, but it is
 * derived from the source's slug. Freehire re-lists a role with a lightly
 * reworded title ("Senior Software Engineer (Backend): Cards" ->
 * "Senior Software Engineer Backend Cards"), which changes the slug and so the
 * externalId, and the ingest dedup checked title+company+country — which also
 * differs when the title is reworded. The URL stayed identical throughout.
 *
 * scripts/copy-db.mjs made it worse: it upserted on externalId alone, bypassing
 * upsertIngestedJob's dedup entirely, so rows that a normal sync would have
 * skipped were written straight in.
 *
 * lib/ingest/shared.ts now checks the URL on every ingest, so this should not
 * recur. This script cleans up what is already stored.
 *
 * Keeps the most recently created row per URL and deletes the rest. JobSkill
 * rows cascade (onDelete: Cascade in the schema), so links go with them.
 *
 * DRY RUN BY DEFAULT — it prints what it would delete and changes nothing.
 * Pass --apply to actually delete.
 *
 *   DATABASE_URL="postgresql://…" node scripts/dedupe-jobs.mjs
 *   DATABASE_URL="postgresql://…" node scripts/dedupe-jobs.mjs --apply
 */
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL;
const APPLY = process.argv.includes("--apply");

if (!connectionString) {
  console.error("Set DATABASE_URL (or NEON_DATABASE_URL) to the database to clean.");
  process.exit(1);
}

// Keep the newest row per URL; id breaks ties so the choice is deterministic
// rather than dependent on scan order.
const DUPLICATE_IDS = `
  select id from (
    select id, row_number() over (
      partition by url order by "createdAt" desc, id desc
    ) rn
    from "Job"
    where url is not null and btrim(url) <> ''
  ) ranked
  where rn > 1
`;

const pool = new Pool({ connectionString });
try {
  const before = (
    await pool.query(
      'select (select count(*)::int from "Job") jobs, (select count(*)::int from "JobSkill") links',
    )
  ).rows[0];
  console.log("before:", before);

  const doomed = (await pool.query(DUPLICATE_IDS)).rows.map((r) => r.id);
  console.log(`duplicate rows sharing a URL: ${doomed.length}`);

  if (doomed.length) {
    const sample = (
      await pool.query(
        `select title, company, country, source, "externalId" from "Job" where id = any($1::int[]) limit 5`,
        [doomed],
      )
    ).rows;
    console.log("sample of what would go:");
    for (const r of sample) {
      console.log(`  ${r.title} — ${r.company} (${r.country}, ${r.source}) [${r.externalId}]`);
    }
  }

  if (!APPLY) {
    console.log("\nDRY RUN — nothing deleted. Re-run with --apply to remove them.");
  } else if (doomed.length) {
    const res = await pool.query(`delete from "Job" where id = any($1::int[])`, [doomed]);
    console.log(`\ndeleted ${res.rowCount} rows`);
    const after = (
      await pool.query(
        'select (select count(*)::int from "Job") jobs, (select count(*)::int from "JobSkill") links',
      )
    ).rows[0];
    console.log("after:", after);
  }
} finally {
  await pool.end();
}

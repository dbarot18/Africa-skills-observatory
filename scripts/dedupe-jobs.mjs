/**
 * Removes duplicate Job rows, applying the SAME two rules upsertIngestedJob
 * uses — so what is deleted is exactly what the ingest path would refuse to
 * insert today:
 *
 *   1. same posting URL under a different externalId
 *   2. same normalised title||company||country (dedupKey), company known
 *
 * Also BACKFILLS dedupKey. Rows written before that column existed have it null,
 * which made them invisible to the duplicate check both at ingest and in any
 * audit: 20,584 of 22,359 rows on the deployed database, so "2 duplicates by
 * dedupKey" was really "2 among the 8% that had a key". Without the backfill the
 * guard silently does nothing for the bulk of the table.
 *
 * externalId is unique by constraint, so that is never the failing case. The
 * source's slug is not stable — Freehire re-lists a role with a reworded title
 * and it arrives as a new externalId, which is why the other two rules exist.
 *
 * Keeps the most recently created row in each group; id breaks ties so the
 * choice is deterministic. JobSkill links cascade.
 *
 * DRY RUN BY DEFAULT. Pass --apply to delete.
 *
 *   DATABASE_URL="postgresql://…" node scripts/dedupe-jobs.mjs
 *   DATABASE_URL="postgresql://…" node scripts/dedupe-jobs.mjs --apply
 */
import pg from "pg";

const APPLY = process.argv.includes("--apply");
const connectionString = process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL;
if (!connectionString) {
  console.error("Set DATABASE_URL to the database to clean.");
  process.exit(1);
}

const KEY_SQL = `
  regexp_replace(regexp_replace(lower(title), '[^a-z0-9 ]', '', 'g'), '\s+', ' ', 'g')
  || '||' ||
  regexp_replace(regexp_replace(lower(company), '[^a-z0-9 ]', '', 'g'), '\s+', ' ', 'g')
  || '||' ||
  regexp_replace(regexp_replace(lower(country), '[^a-z0-9 ]', '', 'g'), '\s+', ' ', 'g')
`;

const pool = new pg.Pool({ connectionString });
try {
  const one = async (s, p) => (await pool.query(s, p)).rows[0];
  const before = await one('select (select count(*)::int from "Job") jobs, (select count(*)::int from "Job" where "dedupKey" is null) nullkeys');
  console.log("before:", before);

  // ── backfill ────────────────────────────────────────────────────────────
  if (APPLY && before.nullkeys > 0) {
    const r = await pool.query(`update "Job" set "dedupKey" = trim(${KEY_SQL}) where "dedupKey" is null`);
    console.log(`backfilled dedupKey on ${r.rowCount} rows`);
  } else if (before.nullkeys > 0) {
    console.log(`would backfill dedupKey on ${before.nullkeys} rows`);
  }

  // ── rule 1: same URL ────────────────────────────────────────────────────
  const urlDupes = `
    select id from (
      select id, row_number() over (partition by url order by "createdAt" desc, id desc) rn
      from "Job" where url is not null and btrim(url) <> ''
    ) t where rn > 1`;

  // ── rule 2: same normalised identity, known company ─────────────────────
  const keyDupes = `
    select id from (
      select id, row_number() over (
        partition by trim(${KEY_SQL}) order by "createdAt" desc, id desc
      ) rn
      from "Job" where company <> 'Unknown'
    ) t where rn > 1`;

  const nUrl = (await pool.query(`select count(*)::int n from (${urlDupes}) x`)).rows[0].n;
  const nKey = (await pool.query(`select count(*)::int n from (${keyDupes}) x`)).rows[0].n;
  const nBoth = (await pool.query(`select count(*)::int n from (select id from (${urlDupes}) a union select id from (${keyDupes}) b) u`)).rows[0].n;
  console.log(`\nduplicate rows by URL           : ${nUrl}`);
  console.log(`duplicate rows by normalised id : ${nKey}`);
  console.log(`combined (deduplicated union)   : ${nBoth}`);

  if (!APPLY) {
    const sample = (await pool.query(
      `select title, company, country, source from "Job" where id in (select id from (${keyDupes}) x) limit 5`,
    )).rows;
    console.log("\nsample of what would go:");
    for (const s of sample) console.log(`  ${s.title} — ${s.company} (${s.country}, ${s.source})`);
    console.log("\nDRY RUN — nothing deleted. Re-run with --apply.");
  } else {
    const res = await pool.query(
      `delete from "Job" where id in (select id from (${urlDupes}) a union select id from (${keyDupes}) b)`,
    );
    const after = await one('select (select count(*)::int from "Job") jobs, (select count(*)::int from "JobSkill") links, (select count(*)::int from "Job" where "dedupKey" is null) nullkeys');
    console.log(`\ndeleted ${res.rowCount} rows`);
    console.log("after:", after);
  }
} finally {
  await pool.end();
}

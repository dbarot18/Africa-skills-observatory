/**
 * Removes duplicate Job rows using the same identity rules the ingest path
 * enforces, so what is deleted is exactly what upsertIngestedJob would now
 * reject. Also backfills the key columns those rules depend on.
 *
 * Three identities, in order of strength:
 *
 *   1. exact url
 *   2. NORMALISED url — fragment and query stripped, scheme dropped, trailing
 *      slash removed. Aggregators re-list the same page with different tracking
 *      parameters (?utm_source, ?geoID), which the exact match cannot see: 304
 *      such rows survived the first cleanup of the deployed database.
 *   3. normalised title||company||country. This now covers company = 'Unknown'
 *      as well. Exempting those rows left 122 duplicates among 593 unknown-company
 *      postings — "we do not know the employer" is not a reason to keep the same
 *      posting twice.
 *
 * externalId is unique by constraint, so it is never the failing case; the
 * source's slug is not stable, which is why the other rules exist.
 *
 * Keeps the most recently created row per group, id breaking ties so the choice
 * is deterministic. JobSkill links cascade. Job rows are the only thing deleted.
 *
 * DRY RUN BY DEFAULT. Pass --apply to delete.
 */
import pg from "pg";

const APPLY = process.argv.includes("--apply");
const connectionString = process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL;
if (!connectionString) {
  console.error("Set DATABASE_URL to the database to clean.");
  process.exit(1);
}

/**
 * Mirrors dedupKey() in lib/ingest/shared.ts.
 *
 * Uses the POSIX class [[:space:]] rather than \s. Inside a JS template literal
 * a single backslash before s is not a recognised escape and silently becomes the
 * letter s, so the pattern degraded to s+ and this replaced runs of the LETTER s
 * with a space: "Client Success Coach" keyed as "client  ucce  coach". It was
 * conservative rather than destructive — the mangled key is more discriminating,
 * so it under-merged and never collapsed two different postings — but it did not
 * match what ingest computes, leaving the guard ineffective.
 */
const KEY_SQL = `
  trim(regexp_replace(regexp_replace(lower(title), '[^a-z0-9 ]', '', 'g'), '[[:space:]]+', ' ', 'g'))
  || '||' ||
  trim(regexp_replace(regexp_replace(lower(company), '[^a-z0-9 ]', '', 'g'), '[[:space:]]+', ' ', 'g'))
  || '||' ||
  trim(regexp_replace(regexp_replace(lower(country), '[^a-z0-9 ]', '', 'g'), '[[:space:]]+', ' ', 'g'))
`;

/** Mirrors urlKey() in lib/ingest/shared.ts. */
const URL_KEY_SQL = `
  nullif(
    regexp_replace(
      regexp_replace(lower(split_part(split_part(url, '#', 1), '?', 1)), '^https?://', ''),
      '/+$', ''
    ),
    ''
  )
`;

const rank = (partition, from) => `
  select id from (
    select id, row_number() over (partition by ${partition} order by "createdAt" desc, id desc) rn
    from "Job" ${from}
  ) t where rn > 1`;

const urlDupes = rank("url", `where url is not null and btrim(url) <> ''`);
const urlKeyDupes = rank(URL_KEY_SQL, `where url is not null and btrim(url) <> ''`);
const keyDupes = rank(KEY_SQL, "");
const allDupes = `select id from (${urlDupes}) a
  union select id from (${urlKeyDupes}) b
  union select id from (${keyDupes}) c`;

const pool = new pg.Pool({ connectionString });
try {
  const one = async (s) => (await pool.query(s)).rows[0];
  const count = async (sql) => (await pool.query(`select count(*)::int n from (${sql}) x`)).rows[0].n;

  console.log("before:", await one(
    'select (select count(*)::int from "Job") jobs, (select count(*)::int from "Job" where "dedupKey" is null) nullkeys',
  ));

  console.log(`\nduplicate rows by exact url      : ${await count(urlDupes)}`);
  console.log(`duplicate rows by normalised url : ${await count(urlKeyDupes)}`);
  console.log(`duplicate rows by identity key   : ${await count(keyDupes)}`);
  const total = await count(allDupes);
  console.log(`combined (union, no double count): ${total}`);

  if (!APPLY) {
    console.log("\nDRY RUN — nothing deleted. Re-run with --apply.");
  } else {
    const del = await pool.query(`delete from "Job" where id in (${allDupes})`);
    console.log(`\ndeleted ${del.rowCount} rows`);
    // Backfill AFTER deleting: the columns are about to carry unique indexes,
    // so populating them first would fail on the very rows being removed.
    const k = await pool.query(`update "Job" set "dedupKey" = ${KEY_SQL} where "dedupKey" is distinct from ${KEY_SQL}`);
    console.log(`dedupKey written on ${k.rowCount} rows`);
    console.log("after:", await one(
      'select (select count(*)::int from "Job") jobs, (select count(*)::int from "JobSkill") links, (select count(*)::int from "Job" where "dedupKey" is null) nullkeys',
    ));
  }
} finally {
  await pool.end();
}

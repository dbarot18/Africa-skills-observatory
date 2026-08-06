/**
 * Copies Job / Skill / JobSkill rows from one database into another.
 *
 * Why this exists: `npm run sync` writes to whatever DATABASE_URL is in .env,
 * which is the local Docker database. Running it locally therefore fills the
 * LOCAL database and never touches the deployed one, so production quietly fell
 * ~8,700 postings behind while local kept growing. The scheduled sync
 * (.github/workflows/sync.yml) fixes that going forward; this script closes the
 * gap that already opened.
 *
 * Primary keys are autoincrement integers and differ between databases, so rows
 * are matched on their natural keys instead — Job.externalId and Skill.name —
 * and JobSkill links are rebuilt from those. Copying raw ids would corrupt the
 * join.
 *
 * Idempotent: every write is an upsert, so re-running converges rather than
 * duplicating. It never deletes; rows present only in the target are left alone.
 *
 * Run with:
 *   SOURCE_DATABASE_URL="postgresql://…local…" \
 *   TARGET_DATABASE_URL="postgresql://…neon…" \
 *   node scripts/copy-db.mjs
 *
 * Add --dry-run to report what would be written without writing anything.
 */
import { Pool } from "pg";

const SOURCE = process.env.SOURCE_DATABASE_URL;
const TARGET = process.env.TARGET_DATABASE_URL;
const DRY_RUN = process.argv.includes("--dry-run");

if (!SOURCE || !TARGET) {
  console.error(
    "Set SOURCE_DATABASE_URL and TARGET_DATABASE_URL.\n" +
      "Never paste either into this file — it is committed to a public repo.",
  );
  process.exit(1);
}
if (SOURCE === TARGET) {
  console.error("SOURCE_DATABASE_URL and TARGET_DATABASE_URL are the same database. Refusing.");
  process.exit(1);
}

/** Neon rejects very large single statements, and batching keeps memory flat. */
const BATCH = 500;

const chunk = (arr, n) =>
  Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/** Builds ($1,$2,…),($3,$4,…) placeholders for a multi-row INSERT. */
function placeholders(rowCount, colCount) {
  return Array.from({ length: rowCount }, (_, r) => {
    const cols = Array.from({ length: colCount }, (_, c) => `$${r * colCount + c + 1}`);
    return `(${cols.join(",")})`;
  }).join(",");
}

async function main() {
  const src = new Pool({ connectionString: SOURCE });
  const dst = new Pool({ connectionString: TARGET });

  try {
    const before = await dst.query(
      'select (select count(*)::int from "Job") jobs, (select count(*)::int from "Skill") skills, (select count(*)::int from "JobSkill") links',
    );
    console.log("target before:", before.rows[0]);

    // ── Jobs ────────────────────────────────────────────────────────────────
    const jobs = (
      await src.query(
        `select "externalId", title, company, country, city, "salaryMinUsd", "salaryMaxUsd",
                currency, source, url, technologies, "postedAt", "createdAt"
         from "Job"`,
      )
    ).rows;
    console.log(`source jobs: ${jobs.length}`);

    if (!DRY_RUN) {
      let done = 0;
      for (const part of chunk(jobs, BATCH)) {
        const values = part.flatMap((j) => [
          j.externalId, j.title, j.company, j.country, j.city, j.salaryMinUsd, j.salaryMaxUsd,
          j.currency, j.source, j.url, j.technologies, j.postedAt, j.createdAt,
        ]);
        await dst.query(
          `insert into "Job" ("externalId",title,company,country,city,"salaryMinUsd","salaryMaxUsd",
                              currency,source,url,technologies,"postedAt","createdAt","updatedAt")
           -- Parameters inside a VALUES list arrive as text, so every non-text
           -- column needs an explicit cast or Postgres rejects the insert.
           select v."externalId", v.title, v.company, v.country, v.city,
                  v."salaryMinUsd"::double precision, v."salaryMaxUsd"::double precision,
                  v.currency, v.source, v.url, v.technologies,
                  v."postedAt"::timestamptz, v."createdAt"::timestamptz, now()
           from (values ${placeholders(part.length, 13)}) as v("externalId",title,company,country,city,
                 "salaryMinUsd","salaryMaxUsd",currency,source,url,technologies,"postedAt","createdAt")
           on conflict ("externalId") do update set
             title=excluded.title, company=excluded.company, country=excluded.country,
             city=excluded.city, "salaryMinUsd"=excluded."salaryMinUsd",
             "salaryMaxUsd"=excluded."salaryMaxUsd", currency=excluded.currency,
             source=excluded.source, url=excluded.url, technologies=excluded.technologies,
             "postedAt"=excluded."postedAt", "updatedAt"=now()`,
          values,
        );
        done += part.length;
        if (done % 2000 === 0 || done === jobs.length) console.log(`  jobs ${done}/${jobs.length}`);
      }
    }

    // ── Skills ──────────────────────────────────────────────────────────────
    const skills = (await src.query('select name, tier1, "escoUri" from "Skill"')).rows;
    console.log(`source skills: ${skills.length}`);
    if (!DRY_RUN) {
      for (const part of chunk(skills, BATCH)) {
        const values = part.flatMap((s) => [s.name, s.tier1, s.escoUri]);
        await dst.query(
          `insert into "Skill" (name,tier1,"escoUri")
           select v.name, v.tier1, v."escoUri"
           from (values ${placeholders(part.length, 3)}) as v(name,tier1,"escoUri")
           on conflict (name) do update set tier1=excluded.tier1, "escoUri"=excluded."escoUri"`,
          values,
        );
      }
    }

    // ── Links, re-resolved through the target's own ids ──────────────────────
    const links = (
      await src.query(
        `select j."externalId", s.name, js.weight
         from "JobSkill" js
         join "Job" j on j.id = js."jobId"
         join "Skill" s on s.id = js."skillId"`,
      )
    ).rows;
    console.log(`source links: ${links.length}`);

    if (!DRY_RUN) {
      let done = 0;
      for (const part of chunk(links, BATCH)) {
        const values = part.flatMap((l) => [l.externalId, l.name, l.weight]);
        await dst.query(
          `insert into "JobSkill" ("jobId","skillId",weight)
           select j.id, s.id, v.weight::int
           from (values ${placeholders(part.length, 3)}) as v("externalId",name,weight)
           join "Job" j on j."externalId" = v."externalId"
           join "Skill" s on s.name = v.name
           on conflict ("jobId","skillId") do update set weight=excluded.weight`,
          values,
        );
        done += part.length;
        if (done % 5000 === 0 || done === links.length) console.log(`  links ${done}/${links.length}`);
      }
    }

    const after = await dst.query(
      'select (select count(*)::int from "Job") jobs, (select count(*)::int from "Skill") skills, (select count(*)::int from "JobSkill") links',
    );
    console.log(DRY_RUN ? "target unchanged (dry run):" : "target after:", after.rows[0]);
  } finally {
    await src.end();
    await dst.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

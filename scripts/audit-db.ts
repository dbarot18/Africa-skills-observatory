/**
 * Reads the deployed database and fails when the stored data is not credible.
 *
 * Until this existed, nothing ever checked what landed in Neon. The only
 * scheduled job (.github/workflows/sync.yml) writes 13 feeds into production
 * twice a month and exits 0 whatever it wrote, so a batch of nonsense was
 * indistinguishable from a good run — a green tick meant "the process did not
 * crash", never "the data is sound". That is how a $277,300 salary for a
 * "Student Intern" in Nigeria survived: no query ever asked.
 *
 * READ-ONLY, DELIBERATELY. This process issues nothing but SELECTs. Automated
 * deletion against production on a schedule, with nobody watching, is how real
 * data is lost to a rule that turned out to be wrong; and per CLAUDE.md rule 1 a
 * suspect value is not a licence to invent a better one. So the audit reports
 * and sets the exit code. Acting on a finding stays a human decision, run
 * through the targeted cleanup scripts (e.g. clear-implausible-salaries.mjs),
 * which null the offending FIELD and keep the posting — the job is usually real
 * even when one column is not.
 *
 * Two levels. `error` fails the run: an invariant the write path is supposed to
 * make impossible, or a value no reading of the source could justify. `warn` is
 * reported and does not fail: a distribution that has moved, or a row that is
 * merely improbable. Anything that cannot be judged without the source text is a
 * warning, because this database does not store the source text (see
 * "What this audit cannot check" below).
 *
 *   npm run audit          # or: npx tsx scripts/audit-db.ts
 *   npx tsx scripts/audit-db.ts --json    # machine-readable findings
 *
 * ## What this audit cannot check
 *
 * `Job` has no description column and no record of the salary as written — not
 * the matched substring, not the source currency, not the pay period. Once
 * `parseSalaryToUsd` has run, the evidence is gone and only a number remains. So
 * every salary check here is a plausibility test on the OUTPUT, and none of them
 * can tell a correctly-parsed 40,000 from a mis-annualised one that happens to
 * land in range. A currency-vs-country check is not implementable at all: the
 * ingest path writes `currency: job.currency ?? "USD"` unconditionally, so the
 * column reads "USD" on all 17,704 rows including the 17,314 that carry no
 * salary. It records nothing.
 *
 * Storing the parse (raw matched text, source currency, period, FX rate used)
 * would turn most of these heuristics into exact checks. Until then this file is
 * a smoke alarm, not a proof.
 */
import "dotenv/config";
import pg from "pg";
import { AFRICAN_COUNTRIES } from "@/lib/constants";
import { MAX_ANNUAL_USD, MIN_ANNUAL_USD } from "@/lib/salary";

const JSON_OUTPUT = process.argv.includes("--json");

/**
 * A country's own median is the only usable reference point: the disclosed
 * medians run from 3,100 (Nigeria) to 18,000 (South Africa), so a single
 * continental band would either clear every Nigerian error or condemn ordinary
 * South African pay. Invariant 6 makes the same point for curriculum units —
 * per-country scales are not comparable, and a cross-country ranking of them is
 * meaningless.
 *
 * The multiples are calibrated against the deployed corpus (390 disclosed
 * salaries, Aug 2026) and are a triage signal, not a verdict. At 15x the four
 * rows caught are a Nigerian student internship at 277,300, a Nigerian business
 * development associate at 195,000, a Nigerian operations manager at 84,500 and
 * a South African BD manager at 356,400 — none defensible. Between 8x and 15x
 * sit a Nigerian CEO at 31,200 and a senior BI analyst at 41,300, which are
 * improbable but not impossible, so that band warns instead of failing.
 */
const OUTLIER_ERROR_MULTIPLE = 15;
const OUTLIER_WARN_MULTIPLE = 8;

/**
 * Below this many disclosed salaries a country's median is too unstable to
 * judge anything against — with three disclosed rows the median IS one of the
 * rows. Such countries are checked against the absolute bounds only.
 */
const MIN_SAMPLE_FOR_OUTLIER_CHECK = 20;

/**
 * The sync runs on the 1st and 16th, so ~16 days is the expected gap and two
 * consecutive misses is a month. Past that, the site is serving data nobody
 * refreshed and the schedule itself is the thing that broke.
 */
const STALE_DAYS = 35;

/** Share of rows allowed to be missing a dedupe key before it is worth saying. */
const MAX_NULL_KEY_PCT = 5;

/**
 * Navigation furniture that a scraper can mistake for a vacancy. Kept in step
 * with NAVIGATION_TITLES in lib/agent/normalize.ts, which rejects these on the
 * way in; this catches rows written before that guard existed, and any that
 * arrive through a path that does not apply it.
 */
const NAVIGATION_TITLE_SQL =
  '^(post a job|browse jobs|all jobs|latest jobs|search jobs|create (an )?account|sign (in|up)|log ?in|register|home|next|previous|page [0-9]+|view all|more jobs|categories|companies|employers|about( us)?|contact( us)?|privacy|terms|cookie|faq|help|blog|advertise|salary guide|career advice)$';

type Level = "error" | "warn";
type Finding = {
  level: Level;
  check: string;
  message: string;
  /** Example offending rows, for the log. Never the whole set. */
  examples?: string[];
  /** Total affected, when larger than the examples shown. */
  count?: number;
};

const findings: Finding[] = [];
const report = (f: Finding) => findings.push(f);

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set. This audit runs against the deployed database.");
  process.exit(2);
}
const pool = new pg.Pool({ connectionString });

/** First column of the first row, as a number. */
async function scalar(sql: string, params: unknown[] = []): Promise<number> {
  const r = await pool.query(sql, params);
  return Number(Object.values(r.rows[0] ?? { v: 0 })[0] ?? 0);
}

async function rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, params)).rows as T[];
}

/**
 * Counts a violation and reports it, so each check is one call rather than the
 * same four lines of plumbing repeated fifteen times.
 */
async function countCheck(opts: {
  level: Level;
  check: string;
  sql: string;
  message: (n: number) => string;
  /** Optional query returning example rows to print. */
  examplesSql?: string;
  threshold?: number;
}) {
  const n = await scalar(opts.sql);
  if (n <= (opts.threshold ?? 0)) return;
  const examples = opts.examplesSql
    ? (await rows(opts.examplesSql)).map((r) => Object.values(r).join("  |  "))
    : undefined;
  report({ level: opts.level, check: opts.check, message: opts.message(n), count: n, examples });
}

async function audit() {
  const total = await scalar('select count(*) from "Job"');
  if (total === 0) {
    report({
      level: "error",
      check: "empty-database",
      message: "Job table is empty — the sync has never successfully written.",
    });
    return;
  }

  // ---------------------------------------------------------------- pipeline

  // A sync that stops running is not visible anywhere on the site: the postings
  // simply age, and a stale corpus looks exactly like a quiet job market.
  const lastInsert = await rows<{ last: Date | null }>(
    'select max("createdAt") last from "Job"',
  );
  const lastAt = lastInsert[0]?.last;
  const ageDays = lastAt ? (Date.now() - new Date(lastAt).getTime()) / 86_400_000 : Infinity;
  if (ageDays > STALE_DAYS) {
    report({
      level: "error",
      check: "stale-data",
      message: `No posting has been inserted for ${Math.floor(ageDays)} days (limit ${STALE_DAYS}). Last insert: ${lastAt ? new Date(lastAt).toISOString() : "never"}.`,
    });
  }

  // Every source reporting nothing means the run did no work at all, whatever
  // its exit code. Distinguished from the per-source case below because it
  // points at the harness rather than at one feed.
  const lastRun = await rows<{ source: string; status: string; inserted: number; updated: number }>(
    `select distinct on (source) source, status, inserted, updated
     from "SyncRun" order by source, "ranAt" desc`,
  );
  if (lastRun.length === 0) {
    report({
      level: "error",
      check: "no-sync-history",
      message: "SyncRun is empty — no sync has ever recorded a result.",
    });
  } else if (lastRun.every((r) => r.inserted === 0 && r.updated === 0)) {
    report({
      level: "error",
      check: "sync-produced-nothing",
      message: `All ${lastRun.length} sources reported 0 inserted and 0 updated on their most recent run.`,
    });
  }

  // "skipped" is a configured absence (no API key) and is not a fault — that
  // distinction already exists in lib/ingest/shared.ts and is respected here.
  const failing = lastRun.filter((r) => r.status === "error");
  if (failing.length > 0) {
    report({
      level: "warn",
      check: "source-erroring",
      message: `${failing.length} source(s) ended their most recent run in error.`,
      examples: failing.map((r) => `${r.source}  |  ${r.status}`),
    });
  }

  // ------------------------------------------------------------------ salary

  // Both of these are supposed to be unreachable: parseSalaryToUsd returns max
  // >= min, and the ingest path always writes a currency alongside an amount.
  // They are cheap, and an invariant nobody checks is an invariant that has
  // already quietly stopped holding somewhere.
  await countCheck({
    level: "error",
    check: "salary-min-exceeds-max",
    sql: 'select count(*) from "Job" where "salaryMinUsd" > "salaryMaxUsd"',
    message: (n) => `${n} row(s) have salaryMinUsd greater than salaryMaxUsd.`,
    examplesSql: `select id, country, "salaryMinUsd", "salaryMaxUsd", left(title,40)
                  from "Job" where "salaryMinUsd" > "salaryMaxUsd" limit 10`,
  });

  await countCheck({
    level: "error",
    check: "salary-without-currency",
    sql: 'select count(*) from "Job" where "salaryMinUsd" is not null and currency is null',
    message: (n) => `${n} row(s) store an amount with no currency — the unit is unknown.`,
  });

  // The bounds are imported from lib/salary so this cannot drift from what the
  // parser now accepts. Rows outside them predate a tightening, or arrived
  // through a path that bypassed the parser.
  await countCheck({
    level: "error",
    check: "salary-outside-absolute-bounds",
    sql: `select count(*) from "Job" where "salaryMinUsd" is not null
          and ("salaryMinUsd" < ${MIN_ANNUAL_USD} or "salaryMinUsd" > ${MAX_ANNUAL_USD})`,
    message: (n) =>
      `${n} row(s) fall outside the parser's own bounds of $${MIN_ANNUAL_USD.toLocaleString()}–$${MAX_ANNUAL_USD.toLocaleString()}.`,
    examplesSql: `select id, country, "salaryMinUsd"::int, left(title,40) from "Job"
                  where "salaryMinUsd" is not null
                  and ("salaryMinUsd" < ${MIN_ANNUAL_USD} or "salaryMinUsd" > ${MAX_ANNUAL_USD})
                  order by "salaryMinUsd" desc limit 10`,
  });

  // Country-relative outliers. Median rather than mean, because the mean of a
  // set containing a mis-parsed 356,400 is dragged by the very row being hunted.
  const outliers = await rows<{
    id: number;
    country: string;
    mn: number;
    country_median: number;
    multiple: number;
    title: string;
  }>(
    `with med as (
       select country,
              percentile_disc(0.5) within group (order by "salaryMinUsd") m,
              count("salaryMinUsd") n
       from "Job" where "salaryMinUsd" is not null group by country
     )
     select j.id, j.country, j."salaryMinUsd"::int mn, med.m::int country_median,
            round((j."salaryMinUsd" / med.m)::numeric, 1) multiple, left(j.title, 40) title
     from "Job" j join med on med.country = j.country
     where med.n >= $1 and med.m > 0 and j."salaryMinUsd" > med.m * $2
     order by multiple desc`,
    [MIN_SAMPLE_FOR_OUTLIER_CHECK, OUTLIER_WARN_MULTIPLE],
  );
  const fmt = (o: (typeof outliers)[number]) =>
    `#${o.id}  ${o.country}  $${o.mn.toLocaleString()}  (${o.multiple}x median $${o.country_median.toLocaleString()})  ${o.title}`;
  const hard = outliers.filter((o) => Number(o.multiple) >= OUTLIER_ERROR_MULTIPLE);
  const soft = outliers.filter((o) => Number(o.multiple) < OUTLIER_ERROR_MULTIPLE);
  if (hard.length > 0) {
    report({
      level: "error",
      check: "salary-implausible-for-country",
      message: `${hard.length} salary(s) exceed ${OUTLIER_ERROR_MULTIPLE}x their country's median.`,
      count: hard.length,
      examples: hard.slice(0, 10).map(fmt),
    });
  }
  if (soft.length > 0) {
    report({
      level: "warn",
      check: "salary-high-for-country",
      message: `${soft.length} salary(s) sit between ${OUTLIER_WARN_MULTIPLE}x and ${OUTLIER_ERROR_MULTIPLE}x their country's median — improbable, not impossible.`,
      count: soft.length,
      examples: soft.slice(0, 10).map(fmt),
    });
  }

  // Not a data error in itself, but the reason no currency check exists. Worth
  // restating on every run so the column is never mistaken for evidence.
  const currencyNoise = await scalar(
    `select count(*) from "Job" where currency is not null and "salaryMinUsd" is null`,
  );
  if (currencyNoise > 0) {
    report({
      level: "warn",
      check: "currency-column-uninformative",
      message: `${currencyNoise} row(s) carry a currency with no salary. The ingest path writes "USD" unconditionally, so this column records nothing and no currency-vs-country check is possible.`,
    });
  }

  // ------------------------------------------------------------ row integrity

  // detectCountry is supposed to be the only writer of this column, and it
  // resolves against the same list. A value outside it means something else
  // wrote here, and every per-country aggregate silently drops the row.
  const offTaxonomy = await rows<{ country: string; n: string }>(
    `select country, count(*) n from "Job"
     where country <> all($1::text[]) group by country order by 2 desc`,
    [AFRICAN_COUNTRIES],
  );
  if (offTaxonomy.length > 0) {
    report({
      level: "error",
      check: "country-off-taxonomy",
      message: `${offTaxonomy.length} country value(s) are outside AFRICAN_COUNTRIES; every per-country aggregate drops these rows.`,
      examples: offTaxonomy.slice(0, 10).map((r) => `${r.country}  |  ${r.n} row(s)`),
    });
  }

  // A posting dated in the future is not a posting; it breaks every recency
  // window and time series it appears in.
  await countCheck({
    level: "error",
    check: "posted-in-future",
    sql: 'select count(*) from "Job" where "postedAt" > now()',
    message: (n) => `${n} row(s) are dated in the future.`,
    examplesSql: `select id, to_char("postedAt", 'YYYY-MM-DD') posted, country, left(title,40) t
                  from "Job" where "postedAt" > now() order by "postedAt" desc limit 10`,
  });

  await countCheck({
    level: "warn",
    check: "posted-implausibly-old",
    sql: `select count(*) from "Job" where "postedAt" < now() - interval '3 years'`,
    message: (n) =>
      `${n} row(s) are dated more than 3 years ago — likely a source's placeholder date rather than a real publication date.`,
    examplesSql: `select id, to_char("postedAt", 'YYYY-MM-DD') posted, country, left(title,40) t
                  from "Job" where "postedAt" < now() - interval '3 years'
                  order by "postedAt" limit 10`,
  });

  await countCheck({
    level: "error",
    check: "navigation-title",
    sql: `select count(*) from "Job" where title ~* '${NAVIGATION_TITLE_SQL}'`,
    message: (n) => `${n} row(s) have a title that is site navigation, not a vacancy.`,
    examplesSql: `select id, left(title,40), company, source from "Job"
                  where title ~* '${NAVIGATION_TITLE_SQL}' limit 10`,
  });

  // Not proof of a fake employer — see the note in the header — but a company
  // that is a bare number or a URL was not read off the page correctly.
  await countCheck({
    level: "warn",
    check: "company-not-a-name",
    sql: `select count(*) from "Job"
          where company ~ '^[0-9]+$' or company ~* 'http|www\\.' or length(trim(company)) < 2`,
    message: (n) => `${n} row(s) have a company value that is not a name.`,
    examplesSql: `select id, company, source, left(title,36) from "Job"
                  where company ~ '^[0-9]+$' or company ~* 'http|www\\.' or length(trim(company)) < 2
                  limit 10`,
  });

  // A null key is exempt from the unique index, so those rows are the ones
  // duplicate protection does not cover. A rising share means the protection is
  // quietly thinning out.
  const nullKeys = await scalar(
    'select count(*) from "Job" where "dedupKey" is null or "urlKey" is null',
  );
  const nullPct = (nullKeys / total) * 100;
  if (nullPct > MAX_NULL_KEY_PCT) {
    report({
      level: "warn",
      check: "unprotected-from-duplicates",
      message: `${nullKeys} row(s) (${nullPct.toFixed(1)}%) have a null dedupKey or urlKey and so are exempt from the unique indexes.`,
    });
  }

  // ----------------------------------------------------------------- context

  if (!JSON_OUTPUT) {
    const withSalary = await scalar('select count(*) from "Job" where "salaryMinUsd" is not null');
    console.log(
      `\nCorpus: ${total.toLocaleString()} postings, ${withSalary.toLocaleString()} with a disclosed salary ` +
        `(${((withSalary / total) * 100).toFixed(1)}%). Last insert ${Math.floor(ageDays)} day(s) ago.`,
    );
  }
}

// Wrapped rather than top-level await: this project has no "type": "module", so
// tsx transpiles to CJS and a top-level await is a build error, not a runtime one.
async function main() {
  try {
    await audit();
  } finally {
    await pool.end();
  }

  const errors = findings.filter((f) => f.level === "error");
  const warns = findings.filter((f) => f.level === "warn");

  if (JSON_OUTPUT) {
    console.log(
      JSON.stringify({ findings, errors: errors.length, warnings: warns.length }, null, 2),
    );
  } else {
    for (const group of [errors, warns]) {
      for (const f of group) {
        console.log(`\n${f.level === "error" ? "ERROR" : "WARN "}  ${f.check}\n  ${f.message}`);
        for (const ex of f.examples ?? []) console.log(`    ${ex}`);
        if (f.count && f.examples && f.count > f.examples.length) {
          console.log(`    ... and ${f.count - f.examples.length} more`);
        }
      }
    }
    console.log(
      findings.length === 0
        ? "\nNo findings."
        : `\n${errors.length} error(s), ${warns.length} warning(s).`,
    );
  }

  // Warnings never fail the run: they are the findings that need a human to look
  // at the source, and a check that cries wolf gets switched off.
  process.exit(errors.length > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error("Audit failed to run:", error);
  process.exit(2);
});

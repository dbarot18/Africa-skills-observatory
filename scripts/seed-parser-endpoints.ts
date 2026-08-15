/**
 * Seed the tier-2 AI-parser fallback endpoints.
 *
 * One row per built-in source that currently yields nothing, pointing at a
 * PUBLIC page for the same market. This is the whole reason tier 2 exists: four
 * of the five failing sources fail because their API key is absent
 * (`ADZUNA_APP_ID`, `JOOBLE_COUNTRY_KEYS`, `RELIEFWEB_APPNAME`, `APIFY_TOKEN`),
 * and no amount of retrying the keyed endpoint fixes that — an unauthenticated
 * Adzuna call returns an auth error, not jobs. Scraping the public site does
 * recover real postings without a key.
 *
 * Every URL below is a real page, verified with curl to return HTTP 200 and a
 * body worth parsing — none are constructed API endpoints (CLAUDE.md rule 2).
 * Three obvious candidates were rejected on that check rather than assumed:
 * www.adzuna.co.za and ng.jooble.org both 403 a plain client, and
 * myjobmag.com/jobs-by-date 404s. Where the same-publisher page is unreachable
 * the fallback is a different board serving the same market, which is why these
 * rows are labelled "AI Parser (<source>)" and never as the original source.
 *
 * Run: npx tsx scripts/seed-parser-endpoints.ts
 */

import "dotenv/config";
import { prisma } from "../lib/prisma";

const FALLBACKS: {
  fallbackFor: string;
  label: string;
  url: string;
  recencyDays: number;
}[] = [
  {
    // Fails: "Adzuna API keys not configured".
    //
    // Adzuna's own site cannot be the fallback: www.adzuna.co.za returns 403 to a
    // plain client (bot wall), so it would swap a missing-key error for a fetch
    // error. Adzuna's South Africa market is aggregated coverage of SA boards, so
    // the substitute is a directly readable SA-market board instead. Different
    // publisher, same market — labelled as the AI parser, never as Adzuna data.
    fallbackFor: "Adzuna",
    label: "JobWeb Kenya (all jobs)",
    url: "https://www.jobwebkenya.com/jobs/",
    recencyDays: 7,
  },
  {
    // Fails: "JOOBLE_COUNTRY_KEYS not configured". ng.jooble.org also returns 403
    // to a plain client, so a Nigerian board that does serve HTML stands in.
    fallbackFor: "Jooble",
    label: "HotNigerianJobs (latest jobs)",
    url: "https://www.hotnigerianjobs.com/",
    recencyDays: 7,
  },
  {
    // Fails: "RELIEFWEB_APPNAME not configured". The public jobs listing needs no
    // appname and returns 200 (~150KB), though with no JSON-LD, so the agent has
    // to derive selectors from the markup.
    fallbackFor: "ReliefWeb",
    label: "ReliefWeb jobs (newest first)",
    url: "https://reliefweb.int/jobs?advanced-search=%28R251%29&sort=date%3Adesc",
    recencyDays: 14,
  },
  {
    // Fails: "APIFY_TOKEN not configured". The actor scraped Careers24, MyJobMag,
    // Jobberman and BrighterMonday. Careers24 is 403 to a plain client; MyJobMag
    // serves HTML with JSON-LD, so it is the readable half of that coverage.
    fallbackFor: "Apify",
    label: "MyJobMag Nigeria (all jobs)",
    url: "https://www.myjobmag.com/jobs",
    recencyDays: 7,
  },
  {
    // The only genuine parse failure of the five: the .com.gh URLs fail outright
    // and the .co.ke pages return HTTP 200 with zero JSON-LD JobPosting blocks,
    // so the adapter's fixed selectors find nothing. The agent re-derives them.
    fallbackFor: "BrighterMonday",
    label: "BrighterMonday Kenya (all jobs)",
    url: "https://www.brightermonday.co.ke/jobs",
    recencyDays: 7,
  },
  {
    // Records success | 0 | 0 today, which reads as healthy while delivering
    // nothing — same silent JSON-LD failure as BrighterMonday.
    fallbackFor: "Jobberman",
    label: "Jobberman Nigeria (all jobs)",
    url: "https://www.jobberman.com/jobs",
    recencyDays: 7,
  },
];

async function main() {
  for (const entry of FALLBACKS) {
    const saved = await prisma.parsedEndpoint.upsert({
      where: { url: entry.url },
      create: entry,
      // Re-running must not silently re-enable something switched off in the UI,
      // so `enabled` is deliberately not touched here.
      update: {
        label: entry.label,
        fallbackFor: entry.fallbackFor,
        recencyDays: entry.recencyDays,
      },
      select: { id: true, label: true, fallbackFor: true, enabled: true },
    });
    console.log(
      `[seed] ${saved.fallbackFor?.padEnd(15)} -> ${saved.label}${saved.enabled ? "" : " (disabled)"}`,
    );
  }
  const total = await prisma.parsedEndpoint.count();
  console.log(`[seed] ${total} endpoint(s) configured.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

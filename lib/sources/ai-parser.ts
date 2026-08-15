/**
 * AI Job Parser as an ingest source — tiers 2 and 3.
 *
 * Tier 1 is the 13 API/scraper adapters, which always win: they are cheaper,
 * faster and deterministic. This source only covers what tier 1 could not:
 *
 *   tier 2  a `ParsedEndpoint` with `fallbackFor` set, run only when that
 *           built-in source produced no rows this sync.
 *   tier 3  a `ParsedEndpoint` added by hand from the parser page, run every sync.
 *
 * Every record still goes through `upsertIngestedJob`, so the same three
 * duplicate layers and the same skill/country derivation apply as for any other
 * source. Nothing here writes to `Job` directly.
 */

import { prisma } from "@/lib/prisma";
import { parseJobsFromUrl, type ParseRunResult } from "@/lib/agent/job-parser";
import { isModelConfigured } from "@/lib/agent/model-client";
import { runSourceSync, upsertIngestedJob, type SyncResult } from "@/lib/ingest/shared";

export type ParsedEndpointRow = {
  id: number;
  label: string;
  url: string;
  headers: string | null;
  fallbackFor: string | null;
  recencyDays: number;
};

function parseHeaders(raw: string | null): Record<string, string> | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Ingest an already-parsed run. Shared by the sync path and the confirm-ingest route. */
export async function ingestParseResult(result: ParseRunResult): Promise<SyncResult> {
  let inserted = 0;
  let updated = 0;

  for (const { job } of result.outcome.accepted) {
    const { isNew } = await upsertIngestedJob(job);
    if (isNew) inserted += 1;
    else updated += 1;
  }

  const errors: string[] = [];
  if (!result.ok && result.message) errors.push(result.message);

  // Rejections are not failures — they are the filter working. Summarised so the
  // Sync History message says why a run with few rows had few rows.
  const rejected = result.outcome.rejected;
  if (rejected.length) {
    const counts = new Map<string, number>();
    for (const r of rejected) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
    const summary = [...counts.entries()].map(([reason, n]) => `${n} ${reason}`).join(", ");
    errors.push(`skipped ${rejected.length} record(s): ${summary}`);
  }

  return { inserted, updated, errors: errors.length ? errors : undefined };
}

/** Run one endpoint end to end: parse, then ingest. */
export async function runEndpoint(endpoint: ParsedEndpointRow): Promise<SyncResult> {
  const result = await parseJobsFromUrl({
    url: endpoint.url,
    sourceLabel: sourceLabelFor(endpoint),
    recencyDays: endpoint.recencyDays,
    headers: parseHeaders(endpoint.headers),
  });

  const ingest = await ingestParseResult(result);

  await prisma.parsedEndpoint.update({
    where: { id: endpoint.id },
    data: { lastRunAt: new Date() },
  });

  return ingest;
}

/**
 * `Job.source` for rows from an endpoint.
 *
 * Tier-2 rows are labelled "AI Parser (Adzuna)" rather than "Adzuna" so a
 * model-derived row is never mistaken for one the Adzuna API returned. Provenance
 * has to survive into the data, not just the run log.
 */
export function sourceLabelFor(endpoint: ParsedEndpointRow): string {
  return endpoint.fallbackFor ? `AI Parser (${endpoint.fallbackFor})` : "AI Parser";
}

/**
 * Tier 3: every enabled endpoint added by hand. Runs on every sync.
 */
export async function syncManualEndpoints(): Promise<SyncResult> {
  if (!isModelConfigured()) {
    return {
      inserted: 0,
      updated: 0,
      errors: ["AI model API key not configured"],
    };
  }

  const endpoints = await prisma.parsedEndpoint.findMany({
    where: { enabled: true, fallbackFor: null },
    select: {
      id: true,
      label: true,
      url: true,
      headers: true,
      fallbackFor: true,
      recencyDays: true,
    },
  });

  if (endpoints.length === 0) {
    return { inserted: 0, updated: 0 };
  }

  let inserted = 0;
  let updated = 0;
  const errors: string[] = [];

  for (const endpoint of endpoints) {
    try {
      const result = await runEndpoint(endpoint);
      inserted += result.inserted;
      updated += result.updated;
      if (result.errors?.length) errors.push(`${endpoint.label}: ${result.errors.join("; ")}`);
    } catch (error) {
      // One bad endpoint must not abort the rest, matching how a failing source
      // never aborts the whole sync.
      errors.push(
        `${endpoint.label}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { inserted, updated, errors: errors.length ? errors : undefined };
}

/**
 * Tier 2: the fallback for one built-in source that produced nothing.
 *
 * Recorded under its own `SyncRun` source string so the Reports table shows tier 1
 * and tier 2 as separate rows and it stays obvious which produced the data.
 */
export async function runAiFallbackFor(sourceName: string) {
  const endpoint = await prisma.parsedEndpoint.findFirst({
    where: { fallbackFor: sourceName, enabled: true },
    select: {
      id: true,
      label: true,
      url: true,
      headers: true,
      fallbackFor: true,
      recencyDays: true,
    },
  });

  if (!endpoint) return null;

  return runSourceSync(`AI Parser (${sourceName})`, async () => {
    if (!isModelConfigured()) {
      return { inserted: 0, updated: 0, errors: ["AI model API key not configured"] };
    }
    return runEndpoint(endpoint);
  });
}

export async function syncManualEndpointsWithLog() {
  return runSourceSync("AI Parser", syncManualEndpoints);
}

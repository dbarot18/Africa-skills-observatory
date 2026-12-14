import { NextRequest, NextResponse } from "next/server";
import { parseJobsFromUrl } from "@/lib/agent/job-parser";
import { isModelConfigured, modelName } from "@/lib/agent/model-client";
import { ingestParseResult } from "@/lib/sources/ai-parser";
import { prisma } from "@/lib/prisma";

/**
 * Tier 3: parse an arbitrary URL on demand.
 *
 * Two actions on one route:
 *   preview — run the agent and return what it found. Writes nothing.
 *   ingest  — re-run and persist. Deliberately re-parses rather than trusting a
 *             payload posted back from the browser: accepting client-supplied job
 *             rows would let anyone insert whatever they liked into the dataset.
 *
 * Preview-then-confirm exists because of CLAUDE.md rule 1. A model-derived record
 * should be looked at by a person before it becomes data.
 */

// A run drives a model over several HTTP fetches; the default 15s is not enough.
export const maxDuration = 120;

/** Model calls cost money and this page is public, so runs are rate-limited. */
const COOLDOWN_SECONDS = 20;
let lastRunAt = 0;

export async function POST(request: NextRequest) {
  // Same opt-in secret as /api/sync, for the same reason: the button cannot hold
  // a secret, so the cooldown is the standing protection and this is the lock for
  // anyone who wants one.
  if (process.env.SYNC_REQUIRE_SECRET === "1") {
    const expected = process.env.SYNC_SECRET;
    if (!expected || request.headers.get("x-sync-secret") !== expected) {
      return NextResponse.json(
        { ok: false, message: "Unauthorized. Provide x-sync-secret header." },
        { status: 401 },
      );
    }
  }

  if (!isModelConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        message:
          `No API key is set, so ${modelName()} cannot be reached. Add LP_ASSISTANT_BASE_URL and LP_ASSISTANT_API_KEY (or AI_API_KEY) to .env and restart.`,
      },
      { status: 503 },
    );
  }

  let body: {
    url?: string;
    action?: string;
    recencyDays?: number;
    headers?: Record<string, string>;
    save?: boolean;
    label?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Expected a JSON body." }, { status: 400 });
  }

  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!url) {
    return NextResponse.json({ ok: false, message: "A url is required." }, { status: 400 });
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error();
  } catch {
    return NextResponse.json(
      { ok: false, message: "That is not a valid http(s) URL." },
      { status: 400 },
    );
  }

  const elapsed = (Date.now() - lastRunAt) / 1000;
  if (lastRunAt > 0 && elapsed < COOLDOWN_SECONDS) {
    return NextResponse.json(
      {
        ok: false,
        mode: "cooldown",
        message: `Parsed ${Math.floor(elapsed)}s ago — wait ${Math.ceil(COOLDOWN_SECONDS - elapsed)}s.`,
      },
      { status: 429 },
    );
  }
  lastRunAt = Date.now();

  const action = body.action === "ingest" ? "ingest" : "preview";
  const recencyDays = clampDays(body.recencyDays);

  try {
    const result = await parseJobsFromUrl({
      url,
      sourceLabel: "AI Parser",
      recencyDays,
      headers: body.headers,
      maxRecords: 40,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          message: result.message ?? "The parser could not read that page.",
          model: result.model,
          fetchedUrls: result.fetchedUrls,
          iterations: result.iterations,
        },
        { status: 502 },
      );
    }

    const preview = {
      ok: true,
      action,
      url,
      model: result.model,
      recencyDays,
      iterations: result.iterations,
      fetchedUrls: result.fetchedUrls,
      fieldMapping: result.fieldMapping,
      notes: result.notes,
      // The model never confirmed these records; they came straight from the
      // pages' JSON-LD after it became unreachable. Surfaced, not hidden.
      salvaged: result.salvaged ?? false,
      accepted: result.outcome.accepted.map(({ job, provenance }) => ({
        title: job.title,
        company: job.company,
        country: job.country,
        city: job.city,
        url: job.url,
        postedAt: job.postedAt.toISOString(),
        salaryMinUsd: job.salaryMinUsd ?? null,
        salaryMaxUsd: job.salaryMaxUsd ?? null,
        skills: job.skills,
        provenance,
      })),
      rejected: result.outcome.rejected.map((r) => ({
        reason: r.reason,
        detail: r.detail ?? null,
        title: r.record?.title ?? null,
      })),
    };

    if (action === "preview") {
      return NextResponse.json({
        ...preview,
        message: `Found ${preview.accepted.length} posting(s). Nothing has been saved yet.`,
      });
    }

    const ingest = await ingestParseResult(result);

    // Optionally remember the URL so later syncs re-read it automatically.
    let saveNote = "";
    if (body.save) {
      const existing = await prisma.parsedEndpoint.findUnique({
        where: { url },
        select: { fallbackFor: true },
      });

      await prisma.parsedEndpoint.upsert({
        where: { url },
        create: {
          url,
          label: (body.label?.trim() || new URL(url).hostname).slice(0, 120),
          recencyDays,
          headers: body.headers ? JSON.stringify(body.headers) : null,
        },
        // Deliberately does not clear `fallbackFor`: this URL is already the
        // fallback for a built-in source, and promoting it to run on every sync
        // would make it fetch twice whenever that source is healthy.
        update: { recencyDays, lastRunAt: new Date() },
      });

      saveNote = existing?.fallbackFor
        ? ` This URL is already configured as the fallback for ${existing.fallbackFor}, so it stays a fallback and will run when ${existing.fallbackFor} returns nothing.`
        : " Saved — future syncs will re-read this URL.";
    }

    return NextResponse.json({
      ...preview,
      inserted: ingest.inserted,
      updated: ingest.updated,
      saved: Boolean(body.save),
      message:
        `Ingested ${ingest.inserted} new and ${ingest.updated} existing posting(s).` + saveNote,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        message: "The parser run failed.",
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    model: modelName(),
    configured: isModelConfigured(),
    message: "POST { url, action: 'preview' | 'ingest', recencyDays } to parse a page.",
  });
}

/** 0 means "any age"; anything else is clamped to a sane window. */
function clampDays(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), 365);
}

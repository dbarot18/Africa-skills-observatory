import { NextResponse } from "next/server";
import { syncAllJobSources } from "@/lib/sync-jobs";
import { prisma } from "@/lib/prisma";

/**
 * Manual "Sync jobs" trigger.
 *
 * The sync fans out to 13 sources and takes minutes, which no serverless
 * request survives — Netlify kills a function at ~10s. Running it inline here
 * meant the button always failed in production while working locally, where the
 * dev server has no such limit.
 *
 * So there are two modes:
 *
 *   dispatched — production. Fires the `sync-jobs` repository_dispatch event and
 *                returns immediately; .github/workflows/sync.yml does the work
 *                with a 30-minute budget. Requires GITHUB_DISPATCH_TOKEN and
 *                GITHUB_REPOSITORY.
 *   inline     — local development, where waiting is fine and there is usually
 *                no GitHub token configured.
 *
 * Mode is decided by whether the dispatch credentials exist, not by NODE_ENV, so
 * the production path can be tested locally by setting them.
 */

/** Refuse a new sync this soon after the last one started. */
const COOLDOWN_MINUTES = 15;

function dispatchConfig() {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  // Set automatically inside Actions; must be set by hand on Netlify, "user/repo".
  const repo = process.env.GITHUB_REPOSITORY;
  return token && repo ? { token, repo } : null;
}

/**
 * The dashboard is public and unauthenticated, so this endpoint is reachable by
 * anyone. The cooldown is what stops that being a way to hammer 13 external job
 * boards: it bounds how often the work can start, however often the button is
 * clicked.
 */
async function minutesSinceLastRun(): Promise<number | null> {
  const last = await prisma.syncRun.findFirst({
    orderBy: { ranAt: "desc" },
    select: { ranAt: true },
  });
  if (!last) return null;
  return (Date.now() - last.ranAt.getTime()) / 60_000;
}

export async function POST(request: Request) {
  // Opt-in lock: set SYNC_REQUIRE_SECRET=1 and SYNC_SECRET=... to require a
  // header. Off by default so the in-app button keeps working without shipping a
  // secret to the browser; the cooldown is the standing protection.
  if (process.env.SYNC_REQUIRE_SECRET === "1") {
    const expected = process.env.SYNC_SECRET;
    const provided = request.headers.get("x-sync-secret");
    if (!expected || provided !== expected) {
      return NextResponse.json(
        { ok: false, message: "Unauthorized. Provide x-sync-secret header." },
        { status: 401 },
      );
    }
  }

  try {
    const elapsed = await minutesSinceLastRun();
    if (elapsed !== null && elapsed < COOLDOWN_MINUTES) {
      const wait = Math.ceil(COOLDOWN_MINUTES - elapsed);
      return NextResponse.json(
        {
          ok: false,
          mode: "cooldown",
          message: `Synced ${Math.floor(elapsed)} min ago — next sync in ${wait} min.`,
        },
        { status: 429 },
      );
    }

    const gh = dispatchConfig();
    if (gh) {
      const res = await fetch(`https://api.github.com/repos/${gh.repo}/dispatches`, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${gh.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ event_type: "sync-jobs" }),
      });
      if (!res.ok) {
        // Surface GitHub's own status — a 404 here almost always means the token
        // lacks repo scope, not that the repository is missing.
        const detail = await res.text();
        return NextResponse.json(
          {
            ok: false,
            mode: "dispatched",
            message: `Could not start the sync workflow (GitHub returned ${res.status}).`,
            error: detail.slice(0, 300),
          },
          { status: 502 },
        );
      }
      return NextResponse.json({
        ok: true,
        mode: "dispatched",
        message: "Sync started — running in the background.",
        runsUrl: `https://github.com/${gh.repo}/actions/workflows/sync.yml`,
      });
    }

    const result = await syncAllJobSources();
    return NextResponse.json({
      ok: true,
      mode: "inline",
      message: "Data sync completed from all sources.",
      inserted: result.inserted,
      updated: result.updated,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        message: "Data sync failed.",
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

export async function GET() {
  return NextResponse.json(
    {
      ok: false,
      message: "Use POST /api/sync to pull latest jobs from the external source.",
    },
    { status: 405 },
  );
}

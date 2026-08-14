import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * Saved parser endpoints — the rows the sync re-reads on every run.
 *
 * Tier-2 rows (`fallbackFor` set) back a built-in source that produced nothing;
 * tier-3 rows are URLs someone added by hand. Both are listed here so the page can
 * show what the next sync will actually do.
 *
 * `headers` may hold an API key, so it is never returned — only whether one is set.
 */

export const dynamic = "force-dynamic";

export async function GET() {
  const endpoints = await prisma.parsedEndpoint.findMany({
    orderBy: [{ fallbackFor: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      label: true,
      url: true,
      fallbackFor: true,
      recencyDays: true,
      enabled: true,
      lastRunAt: true,
      headers: true,
    },
  });

  return NextResponse.json({
    ok: true,
    endpoints: endpoints.map((e) => ({
      id: e.id,
      label: e.label,
      url: e.url,
      fallbackFor: e.fallbackFor,
      recencyDays: e.recencyDays,
      enabled: e.enabled,
      lastRunAt: e.lastRunAt?.toISOString() ?? null,
      tier: e.fallbackFor ? 2 : 3,
      hasHeaders: Boolean(e.headers),
    })),
  });
}

export async function PATCH(request: NextRequest) {
  let body: { id?: number; enabled?: boolean; recencyDays?: number };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Expected a JSON body." }, { status: 400 });
  }

  const id = Number(body.id);
  if (!Number.isInteger(id)) {
    return NextResponse.json({ ok: false, message: "A numeric id is required." }, { status: 400 });
  }

  const data: { enabled?: boolean; recencyDays?: number } = {};
  if (typeof body.enabled === "boolean") data.enabled = body.enabled;
  if (Number.isFinite(Number(body.recencyDays))) {
    data.recencyDays = Math.max(0, Math.min(365, Math.floor(Number(body.recencyDays))));
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json(
      { ok: false, message: "Nothing to update — send enabled and/or recencyDays." },
      { status: 400 },
    );
  }

  try {
    const updated = await prisma.parsedEndpoint.update({
      where: { id },
      data,
      select: { id: true, label: true, enabled: true, recencyDays: true },
    });
    return NextResponse.json({ ok: true, endpoint: updated });
  } catch {
    return NextResponse.json({ ok: false, message: "No such endpoint." }, { status: 404 });
  }
}

export async function DELETE(request: NextRequest) {
  const id = Number(request.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id)) {
    return NextResponse.json({ ok: false, message: "A numeric id is required." }, { status: 400 });
  }

  try {
    await prisma.parsedEndpoint.delete({ where: { id } });
    // Jobs already ingested from this endpoint are left in place: they are real
    // postings that were read from a real page, and deleting the endpoint is a
    // statement about future syncs, not about the data already collected.
    return NextResponse.json({ ok: true, message: "Endpoint removed. Existing jobs kept." });
  } catch {
    return NextResponse.json({ ok: false, message: "No such endpoint." }, { status: 404 });
  }
}

import { faculty, json } from "@/lib/learning-paths/api";
import { describe, diff, MODEL, ROLES, TIER_NAME, validate } from "@/lib/learning-paths/content";
import { listProposals } from "@/lib/learning-paths/proposals";
import { getVersion, lastPublication } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

const info = (v: Awaited<ReturnType<typeof getVersion>>) => ({ id: v.id, number: v.number, message: v.message, author: v.author, source: v.source, createdAt: v.createdAt });

/** Everything the faculty page needs on load: the draft it edits, what students see, and what is waiting. */
export const GET = faculty(async (_req, s) => {
  const [draft, published, pub, pending] = await Promise.all([getVersion("draft"), getVersion("published"), lastPublication(), listProposals("pending")]);
  return json(200, {
    me: { name: s.name, expiresAt: new Date(s.exp * 1000).toISOString() },
    draft: { version: info(draft), content: draft.content },
    published: { version: info(published), approvedAt: pub?.versionId === published.id ? pub.publishedAt.toISOString() : null, approvedBy: pub?.versionId === published.id ? pub.approvedBy : null },
    changesSincePublished: diff(published.content, draft.content).map(describe),
    validation: validate(draft.content),
    pending: pending.map((p) => ({ id: p.id, summary: p.summary, source: p.source, author: p.author, createdAt: p.createdAt, baseId: p.baseId, baseNumber: p.baseNumber })),
    program: { areas: MODEL.areas.map((a) => ({ key: a.key, name: a.name })), rules: MODEL.rules, roles: ROLES, tiers: TIER_NAME },
    assistant: { configured: Boolean(process.env.LP_ASSISTANT_API_KEY && process.env.LP_ASSISTANT_BASE_URL), model: process.env.LP_ASSISTANT_MODEL ?? null },
  });
});

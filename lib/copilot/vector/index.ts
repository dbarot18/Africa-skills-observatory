/**
 * The committed vector index: load it, search it.
 *
 * A flat cosine scan, not an ANN index. There are under a thousand vectors here,
 * so an exhaustive pass is roughly a third of a millisecond of arithmetic — an
 * HNSW graph would add a build step, a tuning parameter and an approximation, to
 * beat something already far below the cost of the one HTTP call that embedded
 * the question. The ~10k job postings, which genuinely are too many for this, live
 * in pgvector with a real index instead (`lib/vector/store.ts`).
 *
 * The snapshot is a file rather than a table on purpose. The scope gate is the one
 * safety-critical consumer, and a refusal path that stops working when Postgres is
 * unreachable or the `vector` extension is missing is a refusal path that fails
 * OPEN — it would let exactly the questions we are trying to block straight
 * through. Being a committed file means it works in `next dev` with no database,
 * inside the check suite with no network, and on a fresh clone.
 */

import { decodeVector, cosine } from "@/lib/vector/embed";
import type { CorpusKind } from "@/lib/copilot/vector/corpus";
import snapshotJson from "@/lib/copilot/vector/snapshot.json";

export type SnapshotEntry = {
  id: string;
  kind: CorpusKind;
  text: string;
  meta: Record<string, unknown>;
  /** base64 float32. */
  vector: string;
};

export type Snapshot = {
  version: number;
  model: string;
  dim: number;
  /** `corpusHash()` at build time — the staleness tripwire. */
  corpusHash: string;
  builtBy: string;
  entries: SnapshotEntry[];
};

export type Hit = {
  id: string;
  kind: CorpusKind;
  text: string;
  meta: Record<string, unknown>;
  /** Cosine similarity in [-1, 1]. Both sides are L2-normalised. */
  score: number;
};

const SNAPSHOT = snapshotJson as unknown as Snapshot;

/**
 * Vectors are decoded once, lazily, per corpus.
 *
 * Lazily because the scope gate only ever touches `scope`, and decoding the
 * curriculum corpus to answer "what are the top skills" would be pure waste on a
 * serverless cold start.
 */
const decoded = new Map<CorpusKind, { entry: SnapshotEntry; vector: number[] }[]>();

export function snapshotMeta(): { model: string; dim: number; corpusHash: string; count: number } {
  return {
    model: SNAPSHOT.model,
    dim: SNAPSHOT.dim,
    corpusHash: SNAPSHOT.corpusHash,
    count: SNAPSHOT.entries.length,
  };
}

/** Whether the snapshot has actually been built. A placeholder has no entries. */
export function snapshotReady(): boolean {
  return Array.isArray(SNAPSHOT.entries) && SNAPSHOT.entries.length > 0;
}

function corpus(kind: CorpusKind): { entry: SnapshotEntry; vector: number[] }[] {
  const cached = decoded.get(kind);
  if (cached) return cached;

  const rows = SNAPSHOT.entries
    .filter((entry) => entry.kind === kind)
    .map((entry) => ({ entry, vector: decodeVector(entry.vector, SNAPSHOT.dim) }));

  decoded.set(kind, rows);
  return rows;
}

/**
 * Top-k by cosine.
 *
 * The dimension check is not defensive noise: querying a MiniLM index with a
 * 1536-dimensional vector from a hosted model does not throw anywhere else, it
 * just returns confident nonsense. `cosine()` raises on a length mismatch, and
 * this is where that becomes a legible message.
 */
export function nearest(
  query: number[],
  kind: CorpusKind,
  k = 5,
  filter?: (entry: SnapshotEntry) => boolean,
): Hit[] {
  if (!snapshotReady()) return [];

  if (query.length !== SNAPSHOT.dim) {
    throw new Error(
      `The question was embedded to ${query.length} dimensions but the index is built at ` +
        `${SNAPSHOT.dim} with ${SNAPSHOT.model}. Configure a matching EMBED_MODEL, or rebuild ` +
        `the index with scripts/embed-corpus.ts.`,
    );
  }

  const scored: Hit[] = [];
  for (const { entry, vector } of corpus(kind)) {
    if (filter && !filter(entry)) continue;
    scored.push({
      id: entry.id,
      kind: entry.kind,
      text: entry.text,
      meta: entry.meta,
      score: cosine(query, vector),
    });
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, Math.max(1, k));
}

// ---------------------------------------------------------------------------
// Typed views, so callers do not each re-derive the metadata shape
// ---------------------------------------------------------------------------

export type ScopeHit = Hit & { label: "in" | "out"; category: string };

export function nearestScopeAnchors(query: number[], k = 8): ScopeHit[] {
  return nearest(query, "scope", k).map((hit) => ({
    ...hit,
    label: hit.meta.label === "out" ? "out" : "in",
    category: String(hit.meta.category ?? "unknown"),
  }));
}

export type GuardHit = Hit & { guardKind: string };

export function nearestGuardAnchors(query: number[], k = 5, guardKinds?: string[]): GuardHit[] {
  const wanted = guardKinds ? new Set(guardKinds) : null;
  return nearest(query, "guard", k, (entry) =>
    wanted ? wanted.has(String(entry.meta.guardKind)) : true,
  ).map((hit) => ({ ...hit, guardKind: String(hit.meta.guardKind ?? "unknown") }));
}

export function searchGlossary(query: number[], k = 4): Hit[] {
  return nearest(query, "glossary", k);
}

/**
 * Curriculum evidence, optionally narrowed to one country.
 *
 * The country filter is applied BEFORE ranking rather than after, so asking about
 * Rwanda cannot return a top-k that is entirely Nigerian and then be filtered down
 * to nothing.
 */
export function searchCurriculumEvidence(query: number[], k = 6, country?: string): Hit[] {
  return nearest(query, "curriculum", k, (entry) =>
    country ? entry.meta.country === country : true,
  );
}

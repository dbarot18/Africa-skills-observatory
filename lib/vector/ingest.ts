/**
 * The write half of the vector store, kept in its own file.
 *
 * `lib/vector/store.ts` is then provably SELECT-only, which is what
 * `scripts/check-copilot.ts` asserts — the copilot's request path imports the
 * store and never this module, so no question a user asks can reach a statement
 * that mutates anything. Only `scripts/embed-corpus.ts` imports this, and the
 * check suite asserts that too.
 */

import { prisma } from "@/lib/prisma";
import { toPgVector } from "@/lib/vector/embed";

export type PendingEmbedding = { jobId: number; text: string; vector: number[] };

/**
 * Upsert a batch.
 *
 * One statement per batch rather than per row: at ~10k postings a per-row round
 * trip dominates the wall clock, and the embedding call is already the expensive
 * part. Built with an explicit parameter list rather than string interpolation of
 * the values, so a company name with a quote in it cannot break the statement.
 */
export async function upsertJobEmbeddings(
  rows: PendingEmbedding[],
  model: string,
  dim: number,
): Promise<number> {
  if (rows.length === 0) return 0;

  for (const row of rows) {
    if (row.vector.length !== dim) {
      throw new Error(
        `Job ${row.jobId} produced a ${row.vector.length}-dimensional vector but the column is ` +
          `${dim}-dimensional. Refusing to write a mixed-width index.`,
      );
    }
  }

  const values: unknown[] = [];
  const tuples = rows.map((row, index) => {
    const base = index * 4;
    values.push(row.jobId, model, row.text, toPgVector(row.vector));
    return `($${base + 1}::integer, $${base + 2}::text, ${dim}::integer, $${base + 3}::text, $${base + 4}::vector, NOW())`;
  });

  const sql =
    `INSERT INTO "JobEmbedding" ("jobId", "model", "dim", "text", "embedding", "updatedAt") ` +
    `VALUES ${tuples.join(", ")} ` +
    `ON CONFLICT ("jobId") DO UPDATE SET ` +
    `"model" = EXCLUDED."model", "dim" = EXCLUDED."dim", "text" = EXCLUDED."text", ` +
    `"embedding" = EXCLUDED."embedding", "updatedAt" = EXCLUDED."updatedAt"`;

  return prisma.$executeRawUnsafe(sql, ...values);
}

/**
 * Postings that need embedding: no row yet, or a row built from different text or
 * by a different model.
 *
 * The text comparison is what makes a re-index after a sync cheap — only genuinely
 * new or retitled postings are sent to the embedder. It compares against the stored
 * `text` rather than recomputing a hash, so a change to `postingText()` correctly
 * invalidates everything.
 */
export async function findJobsNeedingEmbedding(
  model: string,
  limit?: number,
): Promise<{ id: number; title: string; technologies: string | null }[]> {
  const rows = await prisma.job.findMany({
    select: {
      id: true,
      title: true,
      technologies: true,
      embedding: { select: { model: true, text: true } },
    },
    orderBy: { id: "asc" },
    ...(limit ? { take: limit } : {}),
  });

  // Filtered in JS rather than SQL because the comparison needs postingText(),
  // which is TypeScript. At 10k rows selecting three narrow columns this is a few
  // milliseconds, and it keeps one definition of "what gets embedded".
  const { postingText } = await import("@/lib/vector/store");
  return rows
    .filter((row) => {
      if (!row.embedding) return true;
      if (row.embedding.model !== model) return true;
      return row.embedding.text !== postingText(row);
    })
    .map(({ id, title, technologies }) => ({ id, title, technologies }));
}

/** Drop embeddings from a superseded model, so a re-index does not leave two. */
export async function deleteEmbeddingsForOtherModels(model: string): Promise<number> {
  return prisma.$executeRaw`DELETE FROM "JobEmbedding" WHERE "model" <> ${model}`;
}

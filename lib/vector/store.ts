/**
 * pgvector-backed semantic search over job postings.
 *
 * Deliberately OUTSIDE `lib/copilot/`. `scripts/check-copilot.ts` has a
 * "read-only by construction" section that greps that directory for `$queryRaw`
 * and fails if it finds any, and that check is worth more than the convenience of
 * co-location: it is what guarantees the copilot cannot reach past the governed
 * analytics functions to write its own SQL. Raw SQL is unavoidable here, because
 * Prisma cannot express a `vector` column — so it is quarantined in one file whose
 * every statement is a SELECT, and the check suite asserts that too.
 *
 * WHAT THIS IS FOR, and what it is not:
 *
 * It retrieves EXAMPLE postings. It never counts, aggregates or ranks anything a
 * figure could be read off. "How many renewable energy jobs are there" is answered
 * by `get_top_skills`/`get_scope` over the ESCO join, not by counting rows that came
 * back from a similarity search — a top-k with a threshold is not a population, and
 * treating it as one would put an unverifiable number on screen. The tool wrapper
 * says so in its `note`, and `buildAllowSet` in the verifier excludes numbers found
 * in retrieved text for the same reason.
 *
 * This is also the one corpus that cannot be a committed snapshot: it is derived
 * from ~10k database rows that change on every sync.
 */

import { prisma } from "@/lib/prisma";
import { embedConfig, toPgVector } from "@/lib/vector/embed";

export type StoreStatus =
  | { ready: true; rows: number; model: string; dim: number }
  | {
      ready: false;
      reason: "extension-missing" | "table-missing" | "empty" | "model-mismatch" | "error";
      problem: string;
      rows?: number;
    };

export type PostingHit = {
  jobId: number;
  title: string;
  company: string;
  country: string;
  city: string;
  source: string;
  url: string;
  technologies: string | null;
  postedAt: string;
  /** Cosine similarity in [-1, 1]. Higher is closer. */
  score: number;
  /** The text that was actually embedded, so a hit can be judged rather than trusted. */
  matchedText: string;
};

/**
 * Exactly what gets embedded for a posting.
 *
 * Title plus technology tags, because that is all there is — `Job` has no
 * description column (CLAUDE.md, "What the demand side cannot see"). Shared
 * between the ingest script and the freshness comparison so a change to the
 * formatting cannot leave half the table indexed one way.
 */
export function postingText(job: { title: string; technologies: string | null }): string {
  const technologies = (job.technologies ?? "")
    .split(/[,;|]/)
    .map((part) => part.trim())
    .filter(Boolean);

  return technologies.length > 0
    ? `${job.title}. Technologies: ${technologies.join(", ")}.`
    : job.title;
}

/**
 * Whether a similarity search can run right now, and if not, exactly why.
 *
 * Every failure is a distinct, actionable state rather than one boolean, because
 * they need different messages: a missing extension is an ops task, an empty table
 * is a script to run, and a model mismatch means the index must be rebuilt. The
 * tool renders whichever applies instead of throwing, matching the
 * `executeCopilotTool` contract.
 */
export async function vectorStoreStatus(): Promise<StoreStatus> {
  let config: ReturnType<typeof embedConfig>;
  try {
    config = embedConfig();
  } catch (error) {
    return {
      ready: false,
      reason: "error",
      problem: error instanceof Error ? error.message : String(error),
    };
  }

  try {
    const extension = await prisma.$queryRaw<{ installed: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS installed
    `;
    if (!extension[0]?.installed) {
      return {
        ready: false,
        reason: "extension-missing",
        problem:
          "The pgvector extension is not installed on this database, so semantic search over " +
          "postings is unavailable. Run `CREATE EXTENSION vector;` and apply the JobEmbedding " +
          "migration. Every other tool is unaffected.",
      };
    }

    // The real column width, not the width we believe it has. A migration applied
    // out of order is otherwise indistinguishable from a correct one until a query
    // returns garbage.
    const column = await prisma.$queryRaw<{ dim: number | null }[]>`
      SELECT a.atttypmod AS dim
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'JobEmbedding' AND a.attname = 'embedding' AND a.attnum > 0
    `;
    if (column.length === 0) {
      return {
        ready: false,
        reason: "table-missing",
        problem:
          "The JobEmbedding table does not exist. Apply the migration in " +
          "prisma/migrations/*_add_job_embeddings, then run `npx tsx scripts/embed-corpus.ts --jobs`.",
      };
    }

    const columnDim = column[0].dim ?? -1;
    if (columnDim !== config.dim) {
      return {
        ready: false,
        reason: "model-mismatch",
        problem:
          `The embedding column is ${columnDim}-dimensional but ${config.model} produces ` +
          `${config.dim}. Searching would compare incompatible vectors and return plausible but ` +
          `wrong postings, so it is refused. Configure a ${columnDim}-dimensional model, or write ` +
          `a migration for ${config.dim} and re-index.`,
      };
    }

    const counts = await prisma.$queryRaw<{ model: string; n: bigint }[]>`
      SELECT "model", COUNT(*)::bigint AS n FROM "JobEmbedding" GROUP BY "model"
    `;
    const total = counts.reduce((sum, row) => sum + Number(row.n), 0);
    if (total === 0) {
      return {
        ready: false,
        reason: "empty",
        problem:
          "No postings have been embedded yet. Run `npx tsx scripts/embed-corpus.ts --jobs`.",
      };
    }

    const forThisModel = counts.find((row) => row.model === config.model);
    if (!forThisModel) {
      return {
        ready: false,
        reason: "model-mismatch",
        problem:
          `All ${total.toLocaleString()} embedded postings were built with ` +
          `${counts.map((row) => `${row.model} (${Number(row.n).toLocaleString()})`).join(", ")}, ` +
          `but the live embedder is ${config.model}. Vectors from different models are not ` +
          `comparable, so searching is refused. Re-index with ` +
          `\`npx tsx scripts/embed-corpus.ts --jobs\`.`,
        rows: total,
      };
    }

    return { ready: true, rows: Number(forThisModel.n), model: config.model, dim: config.dim };
  } catch (error) {
    return {
      ready: false,
      reason: "error",
      problem: `Could not inspect the vector store: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export type SearchOptions = {
  limit?: number;
  country?: string;
  /**
   * Discard hits below this cosine similarity.
   *
   * A top-k always returns k rows however unrelated they are, so without a floor
   * "are there any nuclear engineering jobs" comes back with the ten least-unrelated
   * postings and reads as a yes. Returning nothing is the honest answer, and the
   * calibration for this lives in scripts/check-copilot-vector.ts.
   */
  minScore?: number;
};

export async function searchJobPostings(
  queryVector: number[],
  options: SearchOptions = {},
): Promise<{ hits: PostingHit[]; status: StoreStatus }> {
  const status = await vectorStoreStatus();
  if (!status.ready) return { hits: [], status };

  if (queryVector.length !== status.dim) {
    return {
      hits: [],
      status: {
        ready: false,
        reason: "model-mismatch",
        problem:
          `The query vector has ${queryVector.length} dimensions but the index has ${status.dim}.`,
      },
    };
  }

  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 8), 1), 50);
  const minScore = options.minScore ?? 0.25;
  const literal = toPgVector(queryVector);
  const country = options.country && options.country !== "All Countries" ? options.country : null;

  // `<=>` is cosine DISTANCE, so similarity is 1 - distance. Both sides are
  // L2-normalised by lib/vector/embed.ts, which is what makes that identity hold.
  //
  // Parameterised throughout — the vector goes in as a string and is cast, so no
  // caller input is ever concatenated into the statement.
  const rows = await prisma.$queryRaw<
    {
      jobId: number;
      title: string;
      company: string;
      country: string;
      city: string;
      source: string;
      url: string;
      technologies: string | null;
      postedAt: Date;
      text: string;
      score: number;
    }[]
  >`
    SELECT j."id"           AS "jobId",
           j."title",
           j."company",
           j."country",
           j."city",
           j."source",
           j."url",
           j."technologies",
           j."postedAt",
           e."text",
           1 - (e."embedding" <=> ${literal}::vector) AS "score"
    FROM "JobEmbedding" e
    JOIN "Job" j ON j."id" = e."jobId"
    WHERE e."model" = ${status.model}
      AND (${country}::text IS NULL OR j."country" = ${country}::text)
    ORDER BY e."embedding" <=> ${literal}::vector
    LIMIT ${limit}
  `;

  const hits = rows
    .map((row) => ({
      jobId: row.jobId,
      title: row.title,
      company: row.company,
      country: row.country,
      city: row.city,
      source: row.source,
      url: row.url,
      technologies: row.technologies,
      postedAt: row.postedAt.toISOString().slice(0, 10),
      score: Math.round(row.score * 1000) / 1000,
      matchedText: row.text,
    }))
    .filter((hit) => hit.score >= minScore);

  return { hits, status };
}

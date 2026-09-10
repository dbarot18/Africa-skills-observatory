-- Semantic search over job postings, for the copilot's search_postings tool.
--
-- Hand-written rather than generated: `prisma migrate` cannot emit CREATE
-- EXTENSION, and it cannot emit an HNSW index because the operator class belongs
-- to an extension type it does not model. The Prisma schema declares the column
-- as Unsupported("vector(384)") so the two stay in agreement.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE "JobEmbedding" (
    "jobId" INTEGER NOT NULL,
    -- Which model produced the vector. Not assumed: comparing vectors from two
    -- different models silently returns plausible-but-wrong neighbours, so the
    -- store checks this against the live embedder before it will search.
    "model" TEXT NOT NULL,
    "dim" INTEGER NOT NULL,
    -- Exactly the text embedded, so a re-index can skip unchanged rows.
    "text" TEXT NOT NULL,
    -- 384 = all-MiniLM-L6-v2. A different width needs a new migration; the store
    -- reads the real column width and reports a mismatch rather than querying.
    "embedding" vector(384) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobEmbedding_pkey" PRIMARY KEY ("jobId")
);

-- Cascade so deleting a posting cannot leave an embedding that still answers
-- search_postings and cites a row the drill-down link cannot open.
ALTER TABLE "JobEmbedding"
    ADD CONSTRAINT "JobEmbedding_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lets the re-index find rows built by a superseded model without a full scan.
CREATE INDEX "JobEmbedding_model_idx" ON "JobEmbedding"("model");

-- Cosine, matching lib/vector/embed.ts, which L2-normalises every vector from
-- either provider so cosine distance and dot product agree.
--
-- HNSW rather than IVFFlat: IVFFlat must be built on a populated table to learn
-- its cluster centroids, so creating it here — before any rows exist — would
-- produce a degenerate index that has to be dropped and rebuilt after the first
-- ingest. HNSW is incremental and correct from empty.
CREATE INDEX "JobEmbedding_embedding_idx" ON "JobEmbedding"
    USING hnsw ("embedding" vector_cosine_ops);

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "dedupKey" TEXT;

-- CreateTable
CREATE TABLE "ParsedEndpoint" (
    "id" SERIAL NOT NULL,
    "label" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "headers" TEXT,
    "fallbackFor" TEXT,
    "recencyDays" INTEGER NOT NULL DEFAULT 7,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ParsedEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ParsedEndpoint_url_key" ON "ParsedEndpoint"("url");

-- CreateIndex
CREATE INDEX "ParsedEndpoint_fallbackFor_idx" ON "ParsedEndpoint"("fallbackFor");

-- CreateIndex
CREATE INDEX "Job_title_company_country_idx" ON "Job"("title", "company", "country");

-- CreateIndex
CREATE INDEX "Job_url_idx" ON "Job"("url");

-- CreateIndex
CREATE INDEX "Job_dedupKey_idx" ON "Job"("dedupKey");

-- Backfill dedupKey for existing rows.
--
-- Must mirror dedupKey() in lib/ingest/shared.ts exactly — lowercase, strip
-- everything that is not [a-z0-9 ], collapse whitespace, trim, join with '||'.
-- If the two ever diverge, the cross-source duplicate check silently stops
-- matching pre-existing rows against newly ingested ones.
UPDATE "Job"
SET "dedupKey" =
      btrim(regexp_replace(regexp_replace(lower("title"),   '[^a-z0-9 ]', '', 'g'), '\s+', ' ', 'g')) || '||' ||
      btrim(regexp_replace(regexp_replace(lower("company"), '[^a-z0-9 ]', '', 'g'), '\s+', ' ', 'g')) || '||' ||
      btrim(regexp_replace(regexp_replace(lower("country"), '[^a-z0-9 ]', '', 'g'), '\s+', ' ', 'g'))
WHERE "dedupKey" IS NULL;

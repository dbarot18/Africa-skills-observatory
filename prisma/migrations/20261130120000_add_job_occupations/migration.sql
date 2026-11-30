-- The O*NET occupation of each job posting, for the learning paths' live counts.
--
-- Written by onet/scripts/classify_live.py, which runs after each sync with the
-- same pipeline as the October 2026 O*NET layer (embedding shortlist + OpenAI
-- Decisions API, title rules where the model assigns nothing). One row per
-- classified job; a job with no row is still awaiting classification.
-- "onetCode" is NULL when the posting was classified and names no identifiable
-- occupation, so "unknown" stays distinct from "not yet classified".

CREATE TABLE "JobOccupation" (
    "jobId" INTEGER NOT NULL,
    "onetCode" TEXT,
    -- "decision", "title-<tier>" or "unidentified"
    "method" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION,
    "model" TEXT NOT NULL,
    -- title + board tags + ESCO skills: identical items share one decision
    "itemKey" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobOccupation_pkey" PRIMARY KEY ("jobId")
);

CREATE INDEX "JobOccupation_onetCode_idx" ON "JobOccupation"("onetCode");
CREATE INDEX "JobOccupation_itemKey_idx" ON "JobOccupation"("itemKey");

-- Cascade: a deleted posting must not keep counting toward a path.
ALTER TABLE "JobOccupation"
    ADD CONSTRAINT "JobOccupation_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

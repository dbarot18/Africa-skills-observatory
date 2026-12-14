-- Faculty mode for the learning paths (/learning-paths/faculty): versions, the
-- draft and published refs, approvals for students, proposals, course uploads
-- and background scoring jobs. Version 1 (today's generated paths) is created by
-- the application on first use, not here, so the baseline always matches the
-- generated page it was built from (lib/learning-paths/model.json).

CREATE TABLE "LearningPathVersion" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "parentId" TEXT,
    "message" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LearningPathVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LearningPathVersion_number_key" ON "LearningPathVersion"("number");
CREATE INDEX "LearningPathVersion_createdAt_idx" ON "LearningPathVersion"("createdAt");

CREATE TABLE "LearningPathRef" (
    "name" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LearningPathRef_pkey" PRIMARY KEY ("name")
);

CREATE TABLE "LearningPathPublication" (
    "id" SERIAL NOT NULL,
    "versionId" TEXT NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "liveCounts" JSONB,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LearningPathPublication_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LearningPathPublication_versionId_idx" ON "LearningPathPublication"("versionId");

CREATE TABLE "LearningPathProposal" (
    "id" TEXT NOT NULL,
    "baseId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "request" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "ops" JSONB NOT NULL,
    "effects" JSONB NOT NULL,
    "evidenceIds" TEXT[],
    "warnings" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "versionId" TEXT,
    "author" TEXT NOT NULL,
    "decidedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    CONSTRAINT "LearningPathProposal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LearningPathProposal_status_createdAt_idx" ON "LearningPathProposal"("status", "createdAt");

CREATE TABLE "CourseUpload" (
    "id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "text" TEXT NOT NULL,
    "structure" JSONB,
    "dropped" JSONB,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "jobId" TEXT,
    "author" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CourseUpload_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CourseUpload_sha256_idx" ON "CourseUpload"("sha256");

CREATE TABLE "LearningPathJob" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "stage" TEXT,
    "done" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "request" JSONB NOT NULL,
    "result" JSONB,
    "error" TEXT,
    "author" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "LearningPathJob_pkey" PRIMARY KEY ("id")
);

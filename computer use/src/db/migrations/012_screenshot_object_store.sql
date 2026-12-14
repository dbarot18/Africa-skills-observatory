-- A screenshot's bytes may live in S3 instead of in this table.
--
-- The research dataset is ~4 GB, and nearly all of it is screenshot image
-- bytes. That is fine inside a database dump, but it cannot travel through
-- GitHub (100 MB per-file limit) and it would dominate the storage of any
-- hosted Postgres it is imported into. The text of the research — companies,
-- facts, quotes, contacts, verification state — is a small fraction of that.
--
-- So the bytes can now be held in S3 under a content-addressed key,
-- `screenshots/<sha256>.png`, while this row keeps the metadata and the hash.
-- The hash is what makes that safe: an object fetched back is checked against
-- `sha256` before it is trusted, so a screenshot cannot be silently swapped.
--
-- The CHECK is the rule that matters. Rule 3 says every fact carries a real
-- screenshot; a row with neither bytes nor a key would satisfy the foreign key
-- while pointing at nothing, which is the evidence-integrity failure this
-- schema exists to prevent.
ALTER TABLE research.screenshot ALTER COLUMN bytes DROP NOT NULL;

ALTER TABLE research.screenshot ADD COLUMN IF NOT EXISTS s3_key text;

ALTER TABLE research.screenshot
  ADD CONSTRAINT screenshot_retrievable
  CHECK (bytes IS NOT NULL OR s3_key IS NOT NULL);

COMMENT ON COLUMN research.screenshot.s3_key IS
  'Content-addressed object (screenshots/<sha256>.png) holding the bytes when they are not stored inline. Verified against sha256 on fetch.';

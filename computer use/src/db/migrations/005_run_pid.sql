-- Record which OS process owns a run. Startup cleanup previously closed every
-- open run, which wrongly marked a run started from the CLI — and still very
-- much alive — as finished.
ALTER TABLE research.run ADD COLUMN IF NOT EXISTS pid integer;
ALTER TABLE research.run ADD COLUMN IF NOT EXISTS host text;

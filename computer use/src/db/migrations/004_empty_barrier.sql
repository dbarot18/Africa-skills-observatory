-- A page that rendered almost nothing is its own barrier. Previously such a
-- capture was stored as ordinary evidence and displayed as a blank screenshot.
ALTER TABLE research.observation DROP CONSTRAINT IF EXISTS observation_barrier_known;
ALTER TABLE research.observation ADD CONSTRAINT observation_barrier_known
  CHECK (access_barrier IS NULL OR access_barrier IN ('challenge','denied','login_wall','empty'));

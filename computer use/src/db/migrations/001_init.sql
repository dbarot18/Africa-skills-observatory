-- Research schema for company evidence and CRM leads.
-- Owned entirely by "computer use/"; prisma/schema.prisma never describes these
-- tables, so the main application's migrations can never collide with them.
CREATE SCHEMA IF NOT EXISTS research;

-- Screenshot bytes live in the database, not on disk. An evidence row can then
-- never point at a file a redeployed container no longer has.
CREATE TABLE IF NOT EXISTS research.screenshot (
  id           uuid PRIMARY KEY,
  bytes        bytea NOT NULL,
  sha256       text NOT NULL UNIQUE,
  content_type text NOT NULL DEFAULT 'image/png',
  width        integer,
  height       integer,
  byte_size    integer NOT NULL,
  captured_at  timestamptz NOT NULL DEFAULT now()
);

-- One row per hiring company identity (normalized name + country).
CREATE TABLE IF NOT EXISTS research.company (
  id                    text PRIMARY KEY,
  company_name          text NOT NULL,
  normalized_name       text NOT NULL,
  country               text NOT NULL,
  posting_count         integer NOT NULL DEFAULT 0,
  job_sources           text[] NOT NULL DEFAULT '{}',
  identity_note         text,
  research_state        text NOT NULL DEFAULT 'not_researched',
  assessment            text,
  -- Permanently NULL. This is an evidence dataset, not a fraud-labelled
  -- ground truth; nothing here may certify a company as scam-free.
  scam_free             boolean,
  official_website      text,
  official_website_name text,
  limitations           text[] NOT NULL DEFAULT '{}',
  model                 text,
  first_researched_at   timestamptz,
  last_researched_at    timestamptz,
  CONSTRAINT company_identity UNIQUE (normalized_name, country),
  CONSTRAINT company_state_known CHECK (research_state IN
    ('not_researched','researching','evidence_collected','unresolved','blocked','failed')),
  CONSTRAINT company_assessment_known CHECK (assessment IS NULL OR assessment IN
    ('review_required','risk_flagged')),
  CONSTRAINT company_never_certified CHECK (scam_free IS NULL)
);
CREATE INDEX IF NOT EXISTS company_country_name ON research.company (country, company_name);
CREATE INDEX IF NOT EXISTS company_state ON research.company (research_state);

-- Every page the browser actually reached, including the ones that blocked it.
CREATE TABLE IF NOT EXISTS research.observation (
  id             text PRIMARY KEY,
  company_id     text NOT NULL REFERENCES research.company(id) ON DELETE CASCADE,
  url            text NOT NULL,
  website_name   text,
  website_domain text NOT NULL,
  -- company_evidence may ground a fact. discovery_proof (Bing/DuckDuckGo)
  -- proves where a link was found and may never ground a fact. blocked records
  -- an access barrier, which is "unknown", never "absent".
  kind           text NOT NULL,
  access_barrier text,
  page_text      text NOT NULL,
  text_sha256    text NOT NULL,
  retrieved_at   timestamptz NOT NULL,
  screenshot_id  uuid REFERENCES research.screenshot(id),
  CONSTRAINT observation_kind_known CHECK (kind IN ('company_evidence','discovery_proof','blocked')),
  CONSTRAINT observation_barrier_known CHECK (access_barrier IS NULL OR access_barrier IN
    ('challenge','denied','login_wall'))
);
CREATE INDEX IF NOT EXISTS observation_company ON research.observation (company_id, kind);

-- A fact is only ever stored with the verbatim quote that supports it.
CREATE TABLE IF NOT EXISTS research.fact (
  id             bigserial PRIMARY KEY,
  company_id     text NOT NULL REFERENCES research.company(id) ON DELETE CASCADE,
  field          text NOT NULL,
  value          text NOT NULL,
  observation_id text NOT NULL REFERENCES research.observation(id) ON DELETE CASCADE,
  quote          text NOT NULL,
  CONSTRAINT fact_unique UNIQUE (company_id, field, value, observation_id)
);
CREATE INDEX IF NOT EXISTS fact_company ON research.fact (company_id, field);

CREATE TABLE IF NOT EXISTS research.risk_signal (
  id             bigserial PRIMARY KEY,
  company_id     text NOT NULL REFERENCES research.company(id) ON DELETE CASCADE,
  kind           text NOT NULL,
  observation_id text NOT NULL REFERENCES research.observation(id) ON DELETE CASCADE,
  quote          text NOT NULL,
  CONSTRAINT risk_unique UNIQUE (company_id, kind, observation_id, quote)
);

CREATE TABLE IF NOT EXISTS research.run (
  id          uuid PRIMARY KEY,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  model       text NOT NULL,
  concurrency integer NOT NULL,
  companies   integer NOT NULL DEFAULT 0,
  note        text
);

-- The real action trace: what the browser was told to do and by whom.
-- Model reasoning and credentials are never written here.
CREATE TABLE IF NOT EXISTS research.agent_action (
  id         bigserial PRIMARY KEY,
  run_id     uuid REFERENCES research.run(id) ON DELETE CASCADE,
  company_id text REFERENCES research.company(id) ON DELETE CASCADE,
  at         timestamptz NOT NULL DEFAULT now(),
  actor      text NOT NULL,
  event      text NOT NULL,
  url        text,
  action     jsonb
);
CREATE INDEX IF NOT EXISTS agent_action_company ON research.agent_action (company_id, at DESC);

-- CRM layer. A lead exists for every researched company; companies with an
-- observed risk signal are kept as disqualified records rather than deleted,
-- so "we looked and found a problem" stays distinguishable from "never looked".
CREATE TABLE IF NOT EXISTS research.lead (
  id                  bigserial PRIMARY KEY,
  company_id          text NOT NULL UNIQUE REFERENCES research.company(id) ON DELETE CASCADE,
  company_name        text NOT NULL,
  country             text NOT NULL,
  stage               text NOT NULL DEFAULT 'new',
  status              text NOT NULL DEFAULT 'open',
  score               integer NOT NULL DEFAULT 0,
  qualification       text,
  disqualified_reason text,
  industry            text,
  website             text,
  linkedin_url        text,
  -- Postal components are parsed from an evidenced address string only. Where a
  -- page published a city and nothing else these stay NULL: a city is not a
  -- state and never implies a postal code (rule 1 — never fabricate).
  address                text,
  location               text,
  state_region           text,
  postal_code            text,
  address_observation_id text REFERENCES research.observation(id) ON DELETE SET NULL,
  owner               text,
  next_action         text,
  next_action_at      timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lead_stage_known CHECK (stage IN ('new','qualified','contacted','engaged','won','lost')),
  CONSTRAINT lead_status_known CHECK (status IN ('open','on_hold','disqualified')),
  CONSTRAINT lead_score_range CHECK (score BETWEEN 0 AND 100)
);
CREATE INDEX IF NOT EXISTS lead_country_stage ON research.lead (country, stage);

-- Every contact detail carries the observation and quote it came from, so a
-- phone number in the CRM can always be traced back to a captured page.
CREATE TABLE IF NOT EXISTS research.lead_contact (
  id             bigserial PRIMARY KEY,
  lead_id        bigint NOT NULL REFERENCES research.lead(id) ON DELETE CASCADE,
  kind           text NOT NULL,
  value          text NOT NULL,
  observation_id text REFERENCES research.observation(id) ON DELETE SET NULL,
  quote          text,
  CONSTRAINT lead_contact_unique UNIQUE (lead_id, kind, value),
  CONSTRAINT lead_contact_kind_known CHECK (kind IN
    ('email','phone','address','location','contact_page','linkedin_url'))
);

CREATE TABLE IF NOT EXISTS research.lead_activity (
  id      bigserial PRIMARY KEY,
  lead_id bigint NOT NULL REFERENCES research.lead(id) ON DELETE CASCADE,
  at      timestamptz NOT NULL DEFAULT now(),
  actor   text NOT NULL,
  type    text NOT NULL,
  note    text
);
CREATE INDEX IF NOT EXISTS lead_activity_lead ON research.lead_activity (lead_id, at DESC);

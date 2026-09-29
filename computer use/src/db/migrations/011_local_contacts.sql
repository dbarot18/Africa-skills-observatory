-- Every contact records WHERE it reaches, not just what it is.
--
-- The address fix (010) closed one instance of a general problem: a
-- multinational publishes head-office contact details, the model quotes them
-- correctly, and the row asserts a local presence that was never evidenced. A
-- phone number is the same failure in a field that looks more innocent — a
-- Kenyan company listed on +1 512 sends anyone who rings it to Texas.
--
-- 'local'       the value names this company's country
-- 'foreign'     it names another country; a head office, not a local contact
-- 'unspecified' it names none. Most genuinely local values look like this:
--               "0712 345 678" and "Victoria Island, Lagos" both carry no
--               country. Unspecified is a real third state, not a soft 'no'.
--
-- Email is deliberately never classified: a domain says nothing about
-- geography, and info@acme.com may be answered anywhere.
ALTER TABLE research.lead_contact
  ADD COLUMN IF NOT EXISTS locality text
    CHECK (locality IN ('local', 'foreign', 'unspecified'));

COMMENT ON COLUMN research.lead_contact.locality IS
  'Whether this contact was evidenced in the company''s own country. NULL for kinds with no geography.';

DROP VIEW IF EXISTS research.crm_record;
CREATE VIEW research.crm_record AS
WITH fact_value AS (
  SELECT company_id, field, (array_agg(value ORDER BY id))[1] AS value,
         (array_agg(quote ORDER BY id))[1] AS quote
  FROM research.fact GROUP BY company_id, field
),
contact_value AS (
  SELECT l.company_id, c.kind, string_agg(DISTINCT c.value, '; ' ORDER BY c.value) AS value
  FROM research.lead_contact c JOIN research.lead l ON l.id = c.lead_id
  GROUP BY l.company_id, c.kind
),
-- A head-office number is real evidence, but it is not a local contact, so the
-- `phone` column must never surface one. Unspecified counts as local here:
-- "0712 345 678" names no country and is the ordinary shape of a local number,
-- and excluding it would empty the column for most genuinely local companies.
local_contact AS (
  SELECT l.company_id, c.kind, string_agg(DISTINCT c.value, '; ' ORDER BY c.value) AS value
  FROM research.lead_contact c JOIN research.lead l ON l.id = c.lead_id
  WHERE c.locality IS DISTINCT FROM 'foreign'
  GROUP BY l.company_id, c.kind
),
foreign_contact AS (
  SELECT l.company_id, c.kind, string_agg(DISTINCT c.value, '; ' ORDER BY c.value) AS value
  FROM research.lead_contact c JOIN research.lead l ON l.id = c.lead_id
  WHERE c.locality = 'foreign'
  GROUP BY l.company_id, c.kind
),
evidence AS (
  SELECT o.company_id,
         count(*)                                       AS evidence_count,
         count(*) FILTER (
           WHERE o.is_government
             AND EXISTS (SELECT 1 FROM research.fact f WHERE f.observation_id = o.id)
         )                                              AS government_count,
         string_agg(DISTINCT o.url, '; ' ORDER BY o.url)  AS evidence_urls,
         string_agg(DISTINCT o.screenshot_id::text, '; ') AS evidence_screenshot_ids
  FROM research.observation o
  WHERE o.kind = 'company_evidence' AND o.screenshot_id IS NOT NULL
  GROUP BY o.company_id
),
discovery AS (
  SELECT company_id, string_agg(DISTINCT screenshot_id::text, '; ') AS discovery_screenshot_ids
  FROM research.observation
  WHERE kind = 'discovery_proof' AND screenshot_id IS NOT NULL
  GROUP BY company_id
),
risk AS (
  SELECT company_id, string_agg(kind || ': ' || quote, ' | ') AS risk_signals, count(*) AS risk_count
  FROM research.risk_signal GROUP BY company_id
),
fld AS (SELECT * FROM fact_value)
SELECT
  row_number() OVER (ORDER BY c.country, c.company_name)      AS sl_no,
  c.id                                                        AS company_id,
  c.company_name,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='legal_name')       AS legal_name,
  l.address, l.headquarters_address, l.address_locality,
  l.location, l.state_region, c.country, l.postal_code,
  (SELECT value FROM local_contact v WHERE v.company_id=c.id AND v.kind='phone')   AS phone,
  (SELECT value FROM foreign_contact v WHERE v.company_id=c.id AND v.kind='phone') AS foreign_phone,
  (SELECT value FROM contact_value v WHERE v.company_id=c.id AND v.kind='email')   AS email,
  c.official_website                                          AS website,
  c.official_website_name                                     AS website_name,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='linkedin_url')     AS linkedin_url,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='contact_page')     AS contact_page,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='industry')         AS industry,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='description')      AS description,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='registration_id')  AS registration_id,
  -- firmographics
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='employee_count')     AS employee_count,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='company_size_band')  AS company_size_band,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='revenue')            AS revenue,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='founded_year')       AS founded_year,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='company_type')       AS company_type,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='business_model')     AS business_model,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='parent_company')     AS parent_company,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='technologies')       AS technologies,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='funding_total')      AS funding_total,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='last_funding')       AS last_funding,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='certifications')     AS certifications,
  (SELECT value FROM fld f WHERE f.company_id=c.id AND f.field='operating_status')   AS operating_status,
  c.posting_count,
  array_to_string(c.job_sources, '; ')                        AS job_sources,
  CASE
    WHEN COALESCE(r.risk_count,0) > 0                    THEN 'risk_flagged'
    WHEN c.research_state = 'not_researched'             THEN 'not_researched'
    WHEN c.research_state = 'blocked'                    THEN 'blocked'
    WHEN c.research_state = 'evidence_collected'
         AND COALESCE(e.government_count,0) > 0          THEN 'registry_verified'
    WHEN c.research_state = 'evidence_collected'
         AND c.official_website IS NOT NULL
         AND COALESCE(e.evidence_count,0) >= 2           THEN 'verified_evidence'
    WHEN c.research_state = 'evidence_collected'         THEN 'partial_evidence'
    ELSE 'unresolved'
  END                                                         AS verification_tag,
  COALESCE(e.evidence_count, 0)                               AS evidence_count,
  COALESCE(e.government_count, 0)                             AS government_evidence_count,
  (COALESCE(e.government_count, 0) > 0)                       AS government_verified,
  e.evidence_urls, e.evidence_screenshot_ids, d.discovery_screenshot_ids,
  (SELECT quote FROM fld f WHERE f.company_id=c.id AND f.field='legal_name')        AS primary_evidence_quote,
  r.risk_signals,
  l.stage AS lead_stage, l.status AS lead_status, l.score AS lead_score,
  l.qualification, l.disqualified_reason, l.owner, l.next_action, l.next_action_at,
  c.research_state, c.last_researched_at AS researched_at, c.model,
  array_to_string(c.limitations, ' | ')                       AS limitations,
  c.scam_free
FROM research.company c
LEFT JOIN research.lead l ON l.company_id = c.id
LEFT JOIN evidence e      ON e.company_id = c.id
LEFT JOIN discovery d     ON d.company_id = c.id
LEFT JOIN risk r          ON r.company_id = c.id;

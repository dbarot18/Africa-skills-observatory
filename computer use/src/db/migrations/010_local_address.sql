-- The address stored must be an address IN THE COMPANY'S OWN COUNTRY.
--
-- A multinational's website publishes its global headquarters. The model reads
-- "Weena 690, Rotterdam, Netherlands" off the About page of a company hiring in
-- Algeria, quotes it correctly, and the grounding gate passes it: every existing
-- rule was satisfied. The row then said `country = Algeria` with a Dutch
-- address, and nothing noticed.
--
-- That is worse than an empty field. A missing address is visibly missing; a
-- foreign headquarters sitting in an African address column is a confident,
-- plausible, WRONG value. Filtering for companies with a presence in Algeria
-- would return one whose Algerian presence was never established.
--
-- So the two are now separate columns. `address` keeps its meaning — an address
-- in this company's country — and a foreign one goes to `headquarters_address`,
-- where it is still true and still useful. `address_locality` records which
-- test the value passed, because "no country named" is a third state distinct
-- from both local and foreign (rule 5: NULL is not zero, unknown is not absent).
ALTER TABLE research.lead
  ADD COLUMN IF NOT EXISTS headquarters_address text,
  ADD COLUMN IF NOT EXISTS address_locality     text
    CHECK (address_locality IN ('local', 'foreign', 'unspecified'));

COMMENT ON COLUMN research.lead.address IS
  'A postal address in the company''s own country. Never a foreign headquarters.';
COMMENT ON COLUMN research.lead.headquarters_address IS
  'An address evidenced for this company in a DIFFERENT country. Does not establish local presence.';
COMMENT ON COLUMN research.lead.address_locality IS
  'local = names the company''s country; foreign = names another; unspecified = names none.';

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
  (SELECT value FROM contact_value v WHERE v.company_id=c.id AND v.kind='phone')   AS phone,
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

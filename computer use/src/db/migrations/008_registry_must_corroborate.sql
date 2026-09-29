-- registry_verified must mean the register corroborates the company, not that
-- the browser visited a government website.
--
-- Every government page captured before this change grounded zero facts and did
-- not mention the company: they were registry landing pages and search forms.
-- Two companies were marked registry_verified purely for having been there.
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
         -- A government page counts ONLY when it produced a quoted fact about
         -- this company. Visiting a register's landing page or its search form
         -- proves nothing: every such capture so far grounded zero facts and did
         -- not even name the company, yet was being counted as verification.
         count(*) FILTER (
           WHERE o.is_government
             AND EXISTS (SELECT 1 FROM research.fact f WHERE f.observation_id = o.id)
         )                                              AS government_count,
         string_agg(DISTINCT o.url, '; ' ORDER BY o.url)    AS evidence_urls,
         string_agg(DISTINCT o.screenshot_id::text, '; ')   AS evidence_screenshot_ids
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
)
SELECT
  row_number() OVER (ORDER BY c.country, c.company_name)      AS sl_no,
  c.id                                                        AS company_id,
  c.company_name,
  (SELECT value FROM fact_value f WHERE f.company_id=c.id AND f.field='legal_name')      AS legal_name,
  l.address, l.location, l.state_region, c.country, l.postal_code,
  (SELECT value FROM contact_value v WHERE v.company_id=c.id AND v.kind='phone')          AS phone,
  (SELECT value FROM contact_value v WHERE v.company_id=c.id AND v.kind='email')          AS email,
  c.official_website                                          AS website,
  c.official_website_name                                     AS website_name,
  (SELECT value FROM fact_value f WHERE f.company_id=c.id AND f.field='linkedin_url')     AS linkedin_url,
  (SELECT value FROM fact_value f WHERE f.company_id=c.id AND f.field='contact_page')     AS contact_page,
  (SELECT value FROM fact_value f WHERE f.company_id=c.id AND f.field='industry')         AS industry,
  (SELECT value FROM fact_value f WHERE f.company_id=c.id AND f.field='description')      AS description,
  (SELECT value FROM fact_value f WHERE f.company_id=c.id AND f.field='registration_id')  AS registration_id,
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
  (SELECT quote FROM fact_value f WHERE f.company_id=c.id AND f.field='legal_name')       AS primary_evidence_quote,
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

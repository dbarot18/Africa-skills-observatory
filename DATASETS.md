# Datasets — Africa Skills Observatory

> Last updated: 2026-07-07 · Total jobs ingested: **342** · Unique skills tracked: **198**

---

## Data Sources

| Source | Tag | Jobs | Countries covered | Type |
|---|---|---|---|---|
| RemoteOK | `RemoteOK` | 111 | Nigeria, South Africa, Tanzania | Remote job board (API) |
| Arbeitnow | `Arbeitnow` | 90 | Nigeria | Global job board (API) |
| Adzuna | `Adzuna` | 78 | South Africa, Nigeria | Job search API (paid, currency-converted to USD) |
| Remotive | `Remotive` | 30 | Nigeria, South Africa | Remote job board (API) |
| Careers24 | `Careers24` | 15 | South Africa | African job board (Apify scraper) |
| Fuzu | `Fuzu` | 13 | Kenya | East Africa job board (HTML scraper) |
| Jobberman | `Jobberman` | 4 | Nigeria | West Africa job board (Apify scraper) |
| BrighterMonday | `BrighterMonday` | 1 | Kenya | East Africa job board (Apify scraper) |
| **Total** | | **342** | | |

---

## Data Fields by Source

✅ = provided directly by the API/scraper &nbsp;·&nbsp; 🔍 = inferred/extracted from other fields &nbsp;·&nbsp; ⚠️ = rarely present or approximated &nbsp;·&nbsp; ❌ = not available

| Field | RemoteOK | Adzuna | Remotive | Arbeitnow | Careers24 | Fuzu | Jobberman | BrighterMonday |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **Job Title** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Company** | ✅ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ⚠️ | ⚠️ |
| **Country** | 🔍 | ✅ | 🔍 | 🔍 | ✅ | 🔍 | 🔍 | 🔍 |
| **City** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ |
| **Salary (min)** | ❌ | ✅ | ⚠️ | ❌ | ⚠️ | ⚠️ | ⚠️ | ⚠️ |
| **Salary (max)** | ❌ | ✅ | ⚠️ | ❌ | ⚠️ | ⚠️ | ⚠️ | ⚠️ |
| **Salary currency** | — | ✅ local→USD | USD | — | local text | local text | local text | local text |
| **Skills** | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| **Tech tags (raw)** | ✅ | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Job description** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ |
| **Posted date** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ |
| **Apply URL** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Job category** | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Employment type** | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| **Experience level** | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |

> **Skills** are never given directly by any source — they are extracted by keyword matching the job title, description, and tags against a dictionary of 13 skill categories (Excel, Python, SQL, Power BI, Cloud, ML, AI, Cybersecurity, etc.).  
> **Country** marked 🔍 means it is detected from the location/description text, not a structured field.

---

## Coverage by Country

| Country | Sources | Jobs |
|---|---|---|
| Nigeria | `RemoteOK` · `Arbeitnow` · `Adzuna` · `Remotive` · `Jobberman` | 256 |
| South Africa | `Adzuna` · `Careers24` · `Remotive` · `RemoteOK` | 71 |
| Kenya | `Fuzu` · `BrighterMonday` | 14 |
| Tanzania | `RemoteOK` | 1 |

---

## Source Details

### `RemoteOK` — 111 jobs

| Field | What the API returns |
|---|---|
| Job Title | `position` — raw title string |
| Company | `company` — company name |
| Country | Inferred from `location` + `description` + `position` text |
| City | First segment of `location` (e.g. `"Lagos, Nigeria"` → `"Lagos"`) |
| Salary | Not provided |
| Skills | Extracted by keyword-matching `position` + `description` + `tags` |
| Tech tags | `tags[]` — array of strings (e.g. `["python", "react", "aws"]`) |
| Description | `description` — full HTML job description |
| Posted date | `date` — ISO datetime string |
| Apply URL | `url` |

- **API:** Public JSON feed — `https://remoteok.com/api`
- **Countries:** Nigeria (109), South Africa (1), Tanzania (1)
- **Sync:** Automatic on every `npm run sync`

---

### `Adzuna` — 78 jobs

| Field | What the API returns |
|---|---|
| Job Title | `title` |
| Company | `company.display_name` |
| Country | `location.display_name` → text detection, falls back to queried market country |
| City | First segment of `location.display_name` |
| Salary min | `salary_min` — local currency, converted to USD at ingest |
| Salary max | `salary_max` — local currency, converted to USD at ingest |
| Skills | Extracted by keyword-matching `title` + `description` |
| Description | `description` — full text |
| Posted date | `created` — ISO datetime |
| Apply URL | `redirect_url` |

- **API:** `https://api.adzuna.com/v1/api/jobs/{market}/search`
- **Auth required:** `ADZUNA_APP_ID` + `ADZUNA_APP_KEY` in `.env`
- **Currency conversion (2026-07 rates):**

  | Market | Local currency | Conversion |
  |---|---|---|
  | South Africa (`za`) | ZAR | ÷ 18.5 → USD |
  | Nigeria (`ng`) | NGN | ÷ 1,600 → USD |
  | Kenya (`ke`) | KES | ÷ 129 → USD |
  | Ghana (`gh`) | GHS | ÷ 15.5 → USD |

- **Countries:** South Africa (51), Nigeria (27)
- **Sync:** Automatic on every `npm run sync`

---

### `Remotive` — 30 jobs

| Field | What the API returns |
|---|---|
| Job Title | `title` |
| Company | `company_name` |
| Country | Inferred from `candidate_required_location` + `description` text |
| City | First segment of `candidate_required_location` |
| Salary | `salary` — free-text string (e.g. `"$80,000 - $120,000"`) → parsed to min/max |
| Skills | Extracted from `title` + `description` + `tags` + `category` |
| Tech tags | `tags[]` |
| Job category | `category` (e.g. `"Software Development"`, `"Finance"`) |
| Description | `description` — full HTML |
| Posted date | `publication_date` — ISO datetime |
| Apply URL | `url` |

- **API:** `https://remotive.com/api/remote-jobs` — free public API
- **Countries:** Nigeria (26), South Africa (4)
- **Sync:** Automatic on every `npm run sync`

---

### `Arbeitnow` — 90 jobs

| Field | What the API returns |
|---|---|
| Job Title | `title` |
| Company | `company_name` |
| Country | Inferred from `location` + `description` + `title` text |
| City | First segment of `location` |
| Salary | Not provided |
| Skills | Extracted from `title` + `description` + `tags` |
| Tech tags | `tags[]` |
| Description | `description` — full HTML |
| Posted date | `created_at` — Unix timestamp (seconds) |
| Apply URL | `url` |

- **API:** `https://www.arbeitnow.com/api/job-board-api` — free public API
- **Countries:** Nigeria (90)
- **Sync:** Automatic on every `npm run sync`

---

### `Careers24` — 15 jobs  _(via Apify)_

| Field | What the scraper returns |
|---|---|
| Job Title | `title` |
| Company | `company` (sometimes null → stored as `"Unknown"`) |
| Country | `location_country` — ISO-2 code (e.g. `"ZA"`) → mapped to country name |
| City | `location_city` |
| Salary | `salary_range` — free-text string → parsed to min/max |
| Currency | `currency` field (if present) |
| Skills | Extracted from `title` + `description` |
| Description | `description` |
| Employment type | `employment_type` (e.g. `"Full-time"`, `"Contract"`) |
| Experience level | `experience_level` (e.g. `"Senior"`, `"Mid-level"`) |
| Posted date | `posted_at` — text like `"Posted: 07 Jul 2026 … 30 Days left"` → parsed |
| Apply URL | `apply_url` |

- **Ingestion:** Apify actor `6fF8mqZ0K0JhnB0RM` — runs `careers24`, `jobberman`, `brightermonday`, `myjobmag` platforms
- **Countries:** South Africa (15)
- **Sync:** Via `npm run sync` or `npx tsx scripts/ingest-apify-dataset.ts <DATASET_ID>`

---

### `Fuzu` — 13 jobs

| Field | What the scraper returns |
|---|---|
| Job Title | `title` — from JSON-LD `JobPosting.title` or HTML heading |
| Company | `hiringOrganization.name` from JSON-LD, or HTML element |
| Country | Inferred from `jobLocation` + `description` text; defaults to Kenya |
| City | First segment of location text |
| Salary | `baseSalary` from JSON-LD → parsed to min/max (rarely present) |
| Skills | Extracted from `title` + `description` |
| Description | `description` from JSON-LD or page body text |
| Posted date | `datePosted` from JSON-LD; defaults to now if absent |
| Apply URL | `url` / `sameAs` from JSON-LD |

- **Ingestion:** Direct HTML scraper — fetches `https://fuzu.com/jobs` + 5 search paths, parses JSON-LD first then falls back to HTML card parsing
- **Countries:** Kenya (13)
- **Sync:** Automatic on every `npm run sync`

---

### `Jobberman` — 4 jobs

| Field | What the scraper returns |
|---|---|
| Job Title | `title` — from JSON-LD or HTML heading |
| Company | `hiringOrganization.name` or HTML element (often missing) |
| Country | Inferred from location + description text; defaults to Nigeria |
| City | First segment of location text |
| Salary | `baseSalary` from JSON-LD or text (rarely present) |
| Skills | Extracted from `title` + page body text |
| Description | Page body text (up to 2,000 chars) |
| Posted date | `datePosted` from JSON-LD; defaults to now (JS-rendered) |
| Apply URL | Job listing URL |

- **Ingestion:** Apify actor `6fF8mqZ0K0JhnB0RM` + HTML scraper fallback (`lib/sources/african-boards.ts`)
- **Countries:** Nigeria (4)
- **Note:** Page is JavaScript-rendered — scraper yields are low without Apify

---

### `BrighterMonday` — 1 job

| Field | What the scraper returns |
|---|---|
| Job Title | `title` — from JSON-LD or HTML heading |
| Company | `hiringOrganization.name` or HTML element (often missing) |
| Country | Inferred from location + description text; defaults to Kenya |
| City | First segment of location text |
| Salary | `baseSalary` from JSON-LD (rarely present) |
| Skills | Extracted from `title` + page body text |
| Description | Page body text (up to 2,000 chars) |
| Posted date | `datePosted` from JSON-LD; defaults to now (JS-rendered) |
| Apply URL | Job listing URL |

- **Ingestion:** Apify actor `6fF8mqZ0K0JhnB0RM` + HTML scraper fallback (`lib/sources/african-boards.ts`)
- **Countries:** Kenya (1)
- **Note:** JavaScript-rendered; low yield from current scraper

---

## Latest Sync Runs

| Ran at (UTC) | Source | Inserted | Updated | Status |
|---|---|---|---|---|
| 2026-07-07 18:33 | `Apify` | 0 | 0 | ✅ success |
| 2026-07-07 18:31 | `Fuzu` | 0 | 10 | ✅ success |
| 2026-07-07 18:31 | `BrighterMonday` | 0 | 80 | ✅ success |
| 2026-07-07 18:31 | `Jobberman` | 0 | 80 | ✅ success |
| 2026-07-07 18:31 | `RemoteOK` | 0 | 77 | ✅ success |
| 2026-07-07 18:31 | `Arbeitnow` | 0 | 54 | ✅ success |
| 2026-07-07 18:31 | `Adzuna` | 0 | 50 | ✅ success |
| 2026-07-07 18:31 | `Remotive` | 0 | 27 | ✅ success |

---

## Deduplication

Cross-source duplicates are skipped at ingest time. If a job with the same **title + company + country** already exists in the database under a different external ID, the incoming record is discarded. Jobs from unknown/anonymous companies are exempt from this check to avoid false positives.

---

## Adding More Data

To ingest a specific Apify dataset run:

```bash
npx tsx scripts/ingest-apify-dataset.ts <DATASET_ID>
```

To trigger a full sync across all sources:

```bash
npm run sync
```

To add a new country or source, see `lib/sources/` and register it in `lib/sync-jobs.ts`.

---

## Curriculum sources researched but NOT ingested

Verified and downloadable, held back deliberately. Recorded so nobody re-does the
research, and so the reason each was rejected stays attached to the document.
Researched 2026-08-09.

| Document | URL (fetched, HTTP 200) | Why held back |
|---|---|---|
| NUC CCMAS **Social Sciences** (14 B.Sc. programmes) | `https://www.nuc.edu.ng/wp-content/uploads/2026/03/Social-Sciences-CCMAS-FINAL-2023-A.pdf` | Almost everything it contributes is the two General Studies courses every Nigerian undergraduate takes (GST 111 Communication, AMS 103 Introduction to Computing), already counted from other volumes. Its discipline content — economics, statistics, entrepreneurship, psychology, sociology — has no taxonomy counterpart. Would add 14 programmes to the denominator and lower every existing skill's share for no informational gain. |
| Ethiopia MoE competency doc, **BA Management** | `https://wcu.edu.et/ExitExamCoreCompetancy/Identified%20Competencies,%20BA%20in%20Management.docx` | Publishes credit hours but **no exam-weight percentages**, so it cannot join Ethiopia's unified unit without violating invariant 6. Only 9 of 50 credit hours map (Leadership 3, Project Management 3, Finance 3). |
| Ethiopia MoE competency doc, **BA Logistics and Supply Chain Management** | `https://wcu.edu.et/ExitExamCoreCompetancy/Identified%20Competencies,%20BA%20in%20Logisics%20and%20Supply%20Chain%20Mgt.docx` (the misspelling is in the real path) | Taxonomy can represent **3 of 40 credit hours** (7.5%) — only "Ecommerce and Supply Chain Information System". Merging it would render as "Ethiopia does not teach supply chain" while Procurement/Supply Chain Officer is one of its largest posting title clusters. A taxonomy gap, not a curriculum gap. See invariant 15. |
| Ethiopia MoE competency doc, **BA Economics** | `https://wcu.edu.et/ExitExamCoreCompetancy/Identified%20Competencies,%20BA%20in%20Economics.docx` | Maps to **nothing**: 0 of 65 credit hours. `Economics` is not a taxonomy `tier2`. Contributes denominator only. |

Worth doing next, in order: **NUC CCMAS Communication and Media Studies**
(`https://www.nuc.edu.ng/wp-content/uploads/2026/03/Communication-and-Media-Studies-CCMAS-2023-FINAL.pdf`)
— Nigeria's demand carries Digital Marketing 56, Graphic Design 46, Content
Writing 14, and this volume should name several taxonomy-visible skills;
**Ethiopia BA Public Administration and Development Management** (weighted, and
Ethiopia's postings include Policy Analyst and Economic Affairs roles); and the
**Ethiopia BSc Computer Science competency document**, which would give the
existing `blueprint.pdf` a citable non-GitHub provenance. All seventeen CCMAS
volumes are linked from `https://www.nuc.edu.ng/ccmas/`, and ~60 Ethiopian
programme documents are indexed under `https://wcu.edu.et/ExitExamCoreCompetancy/`.

### Dead ends — do not re-research

- **`nuc-ccmas.ng`** (the dedicated CCMAS portal) returns HTTP 500 WordPress
  database errors on every path including `/robots.txt`. Because robots itself is
  unreadable, treat the host as disallowed. Not needed — `nuc.edu.ng` serves the
  same PDFs and its robots.txt disallows only `/wp-admin/`. The Wayback Machine
  has HTML snapshots of the portal's landing pages but **no capture of any PDF**.
- **No official MoE-hosted Ethiopian exit-exam document exists that can be
  verified.** `moe.gov.et/robots.txt` is fully permissive and the site is up, but
  its sitemap has one entry and its Resources sections render document links
  client-side with no file URLs in the served HTML. `eaes.gov.et` fails its TLS
  handshake outright. Do not write a moe.gov.et document URL — there isn't one.
- **The Ethiopian non-computing *Test Blueprints*** (the Table 6-1 item-count
  documents, as distinct from the competency documents actually used) exist for
  Accounting & Finance, Management, IT and others — but **only on Studocu, Scribd,
  Course Hero and SlideShare**. Not citable, not ingested.
- **Nigerian CCMAS credit-unit weights** are published in the volumes but
  `pdftotext -layout` mangles the course-structure tables badly enough that
  per-programme sums cannot be trusted. This is why Nigeria uses presence-per-
  programme rather than credit units. Fixing it needs a table-aware extractor.

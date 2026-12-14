/**
 * Canonical catalogue of every external / internal data source used by the app.
 * Powered cards link here via `/sources#id` so anyone can verify provenance.
 */

export type DataSourceEntry = {
  id: string;
  title: string;
  kind: "jobs" | "labour" | "education" | "geography" | "derived";
  summary: string;
  /** What the user sees that depends on this source */
  powers: string[];
  /** Public docs / API / dataset URL for verification */
  verifyUrl: string;
  verifyLabel: string;
  /** How we refresh the local bundle / DB */
  refresh: string;
  /** Honest caveat when the metric is computed, not raw */
  caveat?: string;
  /**
   * Which side of the gap this source feeds. Demand comes from job postings;
   * supply comes only from a national curriculum. Keeping this explicit is what
   * stops a demand series being read as supply.
   */
  feeds?: "demand" | "supply";
  /**
   * Key into COUNTRY_CURRICULA for education sources, so /sources can print the
   * live supplyUnit, granularity and programme list rather than a copy of them
   * that drifts. Never a country without an ingested curriculum.
   */
  curriculumCountry?: string;
  /**
   * Render the LIVE model, wire format and host for this source instead of
   * describing them in prose. Same reasoning as `curriculumCountry`: a hardcoded
   * vendor name in the summary is a claim that goes stale the moment someone
   * points AI_BASE_URL somewhere else, and provenance copy that drifts is the
   * failure this page exists to prevent.
   */
  modelProvenance?: boolean;
};

export const DATA_SOURCES: DataSourceEntry[] = [
  {
    id: "job-boards",
    title: "African & global job boards",
    kind: "jobs",
    feeds: "demand",
    summary:
      "Live job postings ingested into our Postgres database from Freehire, MyJobMag, Jobberman, BrighterMonday, Adzuna, Jooble, RemoteOK, ReliefWeb, UN Careers, UNDP, UN Women, and related feeds. Skills and salaries are extracted from posting text — not invented.",
    powers: [
      "Total jobs, companies, skills KPIs",
      "Map / regional job counts",
      "Top in-demand skills",
      // Postings are the DEMAND side only. Supply comes from the curriculum
      // sources below; there is no demand-vs-supply chart driven by postings.
      "Skill demand mix, and the demand half of the curriculum gap",
      "Salary Insights",
      "Alerts & insights",
      "KPIs page: skill gap priorities, posting density and income-adequate opportunities",
    ],
    verifyUrl: "/jobs",
    verifyLabel: "Open Jobs Overview",
    refresh: "npm run sync  (or Sync Data in the header)",
  },
  {
    id: "ai-copilot",
    title: "AI Copilot",
    kind: "derived",
    summary:
      "Answers questions about the postings already in this database. The model chooses which analytics function to call and over what slice; it never writes SQL and never does arithmetic, so every figure it reports is a figure the dashboard's own code computed. Each number is then checked against the tool results before the answer is shown — an answer containing a figure no tool returned is withheld, and only the measured figures are displayed. It has no tool that can write anything.",
    modelProvenance: true,
    powers: [
      "The 'What stands out' panel, detected in code from thresholds over live figures",
      "Ad-hoc questions about skills, employers, trends and curriculum coverage",
      "Semantic retrieval over curriculum text and posting titles, and the scope gate that refuses out-of-scope questions",
    ],
    verifyUrl: "/copilot",
    verifyLabel: "Open the AI Copilot",
    refresh: "Answers are computed live on each question; nothing is cached or stored",
    caveat:
      "The model can still be wrong about wording, framing or which slice best answers a question — verification catches fabricated numbers, not every misinterpretation. It also inherits every limit of the demand data: soft skills are unmeasurable, salary is disclosed on a small minority of postings, and curriculum supply exists for a handful of countries only. Where a source publishes no weights, gap figures are null and render as '—'. Semantic retrieval is approximate: postings are matched on title and technology tags only, so a search returns ranked EXAMPLES and its result count is never a measurement.",
  },
  {
    id: "ai-parser",
    title: "AI Job Parser",
    kind: "jobs",
    feeds: "demand",
    summary:
      "Job postings read from public job sites by an agent that is given generic primitives — fetch, read JSON-LD, parse HTML, parse JSON — and no per-site scrapers, so it works out each page itself. It runs only where the official APIs return nothing, plus any URL added by hand on the AI Job Parser page. Nothing the model says is taken on trust: country, salary and skills are all re-derived with the same helpers every other source uses, a field the page does not publish is stored null rather than estimated, and rows are stored with source 'AI Parser' or 'AI Parser (<source>)', never under the name of the API they stand in for. The model actually in use is shown below.",
    modelProvenance: true,
    powers: [
      "Postings from sources whose API key is not configured",
      "Postings from boards whose markup the fixed scrapers cannot read",
      "Ad-hoc ingestion from a pasted job-site URL",
    ],
    verifyUrl: "/parser",
    verifyLabel: "Open AI Job Parser",
    refresh: "Runs inside npm run sync; parse on demand from /parser",
    caveat:
      "Model-read, not API-supplied. The model locates postings on a page and reports each field's text; it is not trusted with the values. Country is re-derived with the same city/country taxonomy every other source uses, salary with the same labelled-amount parser, and skills are matched against the ESCO taxonomy — so the model cannot introduce a skill or country that does not already exist. A field the page does not publish is stored as null, never estimated, and a value the model hedged ('Lagos (inferred from context)') is discarded rather than stored. Posting dates are parsed from the site's own text; where a date cannot be read the record is skipped whenever a recency window is in force, so 'today's jobs' is a real filter and not a label. Where a source's own site blocks automated reads, the fallback is a different board covering the same market — which is why these rows are never labelled as the original source.",
  },
  {
    id: "world-bank",
    title: "World Bank Open Data",
    kind: "labour",
    summary:
      "Official country indicators via the World Bank Indicators API: population by sex, age structure, urbanisation, literacy, labour-force participation, unemployment, and school enrollment. For the KPIs page also internet use (ITU, IT.NET.USER.ZS), the private-consumption PPP conversion factor, the official exchange rate and the income-group classification. Bundled locally so the dashboard stays fast and auditable.",
    powers: [
      "Workforce Demographics (Gender / Age / Education / Urban)",
      "Workforce Context strip",
      "KPIs page: eligible-population reach, job posting density and income-adequate opportunities",
    ],
    verifyUrl: "https://data.worldbank.org/indicator",
    verifyLabel: "Open World Bank Indicators",
    refresh: "npm run build:demographics  ·  npm run build:kpi-baseline",
  },
  {
    id: "ilostat",
    title: "ILOSTAT (ILO)",
    kind: "labour",
    summary:
      "International Labour Organization statistics: youth population (15–24), youth labour-force participation, youth unemployment, informal employment, and youth NEET by sex. For the KPIs page also ILO modelled employment and working-age population by sex and age, and the employment-to-population ratio by disability from national labour-force surveys. Fetched from the ILOSTAT SDMX / rplumber API and stored in a versioned JSON bundle.",
    powers: [
      "Youth Employment Snapshot",
      "Workforce Context (youth population & youth unemployment)",
      "Workforce Demographics (Youth NEET by sex)",
      "KPIs page: inclusion gap, and the NEET youth pool behind reach and posting density",
    ],
    verifyUrl: "https://ilostat.ilo.org/",
    verifyLabel: "Open ILOSTAT",
    refresh: "npm run build:youth  ·  npm run build:demographics  ·  npm run build:kpi-baseline",
  },
  {
    id: "natural-earth",
    title: "Natural Earth administrative boundaries",
    kind: "geography",
    summary:
      "ADM1 (state/province) polygons for African countries, used only for the regional map shapes. Job counts on those regions come from our job database, mapped by city name — not from Natural Earth.",
    powers: ["Regional map drill-down shapes"],
    verifyUrl: "https://www.naturalearthdata.com/",
    verifyLabel: "Natural Earth Data",
    refresh: "npm run build:regions",
  },
  {
    id: "dhs-education-attainment",
    title: "DHS Program — education attainment (population 6+)",
    kind: "education",
    summary:
      "Demographic and Health Survey household data on the share of the de facto population age 6 and over with secondary education or higher, both sexes (indicators ED_EDAT_B_CSC + ED_EDAT_B_HGH, which are mutually exclusive attainment tiers and are summed). Powers the Workforce Readiness panel at national level for Africa and at admin-1 level for the nine countries with an ingested subnational breakdown.",
    powers: ["Workforce Readiness by Country", "Workforce Readiness by Region"],
    verifyUrl: "https://api.dhsprogram.com/rest/dhs/data?indicatorIds=ED_EDAT_B_CSC&f=json",
    verifyLabel: "DHS Program API (open, no key)",
    refresh: "npm run build:attainment",
    caveat:
      "Survey years differ by country and are shown per panel — the most recent DHS round ranges from 2016 (South Africa) to 2024 (Nigeria, Ethiopia), so countries are not observed in the same year and should not be read as a same-year ranking. This is population education supply, not labour demand. Countries DHS has never surveyed render 'Not available', never 0%.",
  },
  {
    id: "dhs-household-size",
    title: "DHS Program — mean household size",
    kind: "labour",
    summary:
      "Demographic and Health Survey mean number of household members (indicator HC_MEMB_H_MNM), from each country's most recent standard DHS round; Malaria Indicator Surveys are excluded because they use a different sampling frame. The KPIs page multiplies it by the World Bank poverty line for the country's income group to get the annual pay one earner needs to keep an average household above that line.",
    powers: ["KPIs page: income-adequate opportunities (the local household threshold)"],
    verifyUrl: "https://api.dhsprogram.com/rest/dhs/data?indicatorIds=HC_MEMB_H_MNM&f=json",
    verifyLabel: "DHS Program API (open, no key)",
    refresh: "npm run build:kpi-baseline",
    caveat:
      "Survey years differ by country (2016 for South Africa to 2025 for Rwanda) and are printed with each threshold. The threshold is a floor for adequacy, not a living wage, and only postings that state pay are compared with it.",
  },
  {
    id: "geoboundaries-adm1",
    title: "geoBoundaries ADM1 (CC BY 4.0)",
    kind: "geography",
    summary:
      "Open administrative boundaries, gbOpen ADM1 release, simplified geometry. Provides the admin-1 polygons the Workforce Readiness regional map draws. Boundary vintages differ from survey vintages, which is why some surveyed regions have no polygon.",
    powers: ["Workforce Readiness by Region (admin-1 polygons)"],
    verifyUrl: "https://www.geoboundaries.org/",
    verifyLabel: "geoBoundaries, William & Mary geoLab — CC BY 4.0",
    refresh: "npm run build:attainment",
    caveat:
      "Attribution required under CC BY 4.0. DHS region names do not match geoBoundaries shapeNames; the join runs only through data/region_aliases.json with no fuzzy matching, and any unmatched region is rendered grey rather than 0%. Two known vintage gaps: Tanzania's Songwe Region (created 2016, absent from the 2015 boundary file) and Ethiopia's four SNNPR successor regions (Sidama, Central/South/South West Ethiopia, split 2020-2023, absent from the 2016 boundary file).",
  },
  {
    id: "nuc-syllabus",
    title: "Nigeria NUC CCMAS — Computing and Administration & Management (parsed syllabus)",
    kind: "education",
    feeds: "supply",
    curriculumCountry: "Nigeria",
    summary:
      "National Universities Commission Core Curriculum and Minimum Academic Standards, two discipline volumes covering 29 B.Sc. programmes: seven Computing & ICT (CS, Cybersecurity, Data Science, ICT, IS, IT, Software Engineering) and 22 Administration and Management (Accounting, Banking and Finance, Marketing, Procurement, HRM, Insurance, Taxation and others). The management volume was added because Finance and Accounting are Nigeria's largest posting-demand signals and a computing-only curriculum scored them as untaught.",
    powers: ["Curriculum Gap Analysis on Skill Mix (Nigeria)"],
    verifyUrl: "https://www.nuc.edu.ng/ccmas/",
    verifyLabel: "National Universities Commission — CCMAS volumes",
    refresh:
      "Static mapping in lib/syllabus-data.ts, parsed from public/data/nigeria-ccmas-administration-management.pdf — extend as further CCMAS volumes are parsed",
    caveat:
      "Published under CC-BY-SA 3.0 IGO; attribution to the National Universities Commission is a licence condition. Adding the management volume moved the denominator from 7 programmes to 29, so every computing skill's supply share is lower than when this source covered computing alone — the scope widened, the computing figures did not change. Management course lists were read from a PDF whose course-structure tables extract imperfectly, so each programme count is a floor: missed courses understate supply and therefore overstate the gap. Most of the management volume's subject matter — insurance, taxation, procurement, economics, entrepreneurship, public administration — has no counterpart in the skill taxonomy and cannot be scored at all, so its coverage rate is partly a taxonomy finding rather than a curriculum one. Edition: the management volume NUC currently serves is labelled 2023; which edition the older computing mapping was read from is not established, so no year is asserted for it. Matching uses keyword overlap between syllabus skill terms and extracted job-posting skills — a structured comparison, not a full document parse of every course module.",
  },
  {
    id: "etv-exit-exam-blueprint",
    title: "Ethiopia MoE national exit examination — Computer Science and Accounting & Finance (parsed)",
    kind: "education",
    feeds: "supply",
    curriculumCountry: "Ethiopia",
    summary:
      "Federal Ministry of Education documents for two programmes of the national exit examination. BSc Computer Science: the Higher Education Sub-sector test blueprint (2015 E.C. / 2023), whose Table 6-1 fixes a 100-item exam across 15 core courses in 6 themes. BA Accounting and Finance: 'Identified Competency Focus Areas and Core Courses' (July 2022), which fixes 15 core courses in 5 themes with the Ministry's own theme exam weights (34/12/30/12/12%). Accounting and Finance was added because Finance and Accounting are Ethiopia's largest posting-demand signals and a Computer Science blueprint scored them as untaught.",
    powers: ["Curriculum Gap Analysis on Skill Mix (Ethiopia)"],
    verifyUrl:
      "https://wcu.edu.et/ExitExamCoreCompetancy/Identified%20Competencies,%20BA%20in%20Accounting%20and%20Finance.docx",
    verifyLabel: "MoE competency document (hosted by Wachemo University)",
    refresh:
      "Static mapping in lib/syllabus-data.ts, parsed from public/data/blueprint.pdf and public/data/ethiopia-moe-exit-competencies-accounting-finance.docx",
    caveat:
      "Examination scope, not a full curriculum: only the courses selected for national assessment, in two programmes out of the country's full offering. Supply is measured in exit-exam weight points, 100 per programme exam — the Computer Science blueprint fixes exactly 100 items, so one item is one point by construction and no CS weight was rescaled or converted; the Accounting percentages are the Ministry's own. Treating each programme's exam as an equal 100-point unit is an explicit choice: neither document publishes enrolment or any other basis for weighting one above the other. Every curriculum source here uses a different unit, so supply shares and raw weights are never comparable across countries. 12 of Computer Science's 100 points (Automata & Complexity Theory, Compiler Design) have no counterpart in the skill taxonomy and stay in the denominator as unmatched; Accounting and Finance has none unmatched. Provenance: the Accounting and Finance document is the Ministry's own text, not a summary of it, but no retrievable copy exists on a Ministry domain (moe.gov.et exposes no file URLs for it; eaes.gov.et fails its TLS handshake), so the verify link points to the copy re-hosted by Wachemo University, a public Ethiopian HEI.",
  },
  {
    id: "mfpa-bts-c2i",
    title: "Senegal MFPA / METFP competency framework — BTS & C2i (secondary summary)",
    kind: "education",
    feeds: "supply",
    curriculumCountry: "Senegal",
    summary:
      "Ministère de la Formation Professionnelle competency-based (APC) framework covering the Brevet de Technicien Supérieur and the Certificat Informatique et Internet, with UNCHK FORCE-N digital training. Skills are matched against skills extracted from Senegal job postings.",
    powers: ["Curriculum Gap Analysis on Skill Mix (Senegal)"],
    verifyUrl: "https://www.dfp.gouv.sn/",
    verifyLabel: "MFPA / Direction de la Formation professionnelle",
    refresh: "Static mapping in lib/syllabus-data.ts",
    caveat:
      "SECONDARY SUMMARY, not the primary MFPA référentiel de compétences — it names the authority and qualifications but reproduces no module list, hours or coefficients, so the recorded evidence is the summary's wording rather than ministry text. Should be replaced with the primary référentiel. Also PRESENCE-ONLY: supply share and gap scores are not computable and show as '—'. BTS/C2i is a technician and digital-literacy level, not a degree. Senegal has only 36 postings in the dataset, so its percentages move several points per posting.",
  },
  {
    id: "metfpa-tice",
    title: "Côte d'Ivoire METFPA / DPFC framework & Programme TICE (secondary summary)",
    kind: "education",
    feeds: "supply",
    curriculumCountry: "Ivory Coast",
    summary:
      "Ministère de l'Enseignement Technique competency-based (APC) framework and the Programme TICE, covering the CQP, BT and BTS Informatique, including an AI-integration strand. Skills are matched against skills extracted from Ivory Coast job postings.",
    powers: ["Curriculum Gap Analysis on Skill Mix (Ivory Coast)"],
    verifyUrl: "https://www.enseignement.gouv.ci/",
    verifyLabel: "METFPA, Côte d'Ivoire",
    refresh: "Static mapping in lib/syllabus-data.ts",
    caveat:
      "SECONDARY SUMMARY, not the primary METFPA programme — same caveat as Senegal. PRESENCE-ONLY, so supply share and gap scores show as '—'. CQP/BT/BTS are vocational and technician qualifications, not degrees. Only 44 postings, and the source names no programming language at all, which is most of why coverage lands at 2%.",
  },
  {
    id: "dbe-caps-ncs",
    title: "South Africa DBE CAPS / National Curriculum Statement (secondary summary)",
    kind: "education",
    feeds: "supply",
    curriculumCountry: "South Africa",
    summary:
      "Department of Basic Education National Curriculum Statement Grades R–12 (CAPS), quality-assured by Umalusi, covering civil, mechanical and electrical technology, engineering graphics and design, Information Technology, Computer Applications Technology, EMS and accounting. Skills are matched against skills extracted from South Africa job postings.",
    powers: ["Curriculum Gap Analysis on Skill Mix (South Africa)"],
    verifyUrl: "https://www.education.gov.za/Curriculum/CurriculumAssessmentPolicyStatements(CAPS).aspx",
    verifyLabel: "DBE, South Africa",
    refresh: "Static mapping in lib/syllabus-data.ts",
    caveat:
      "SECONDARY education (Grades R–12) — the level below every tertiary curriculum here, so its coverage rate is not comparable with Nigeria's or Ethiopia's and a low rate is expected. South Africa also has the largest posting sample (4,538), which sharpens the contrast without making it a finding about South African universities or TVET colleges. Also a SECONDARY SUMMARY rather than the primary CAPS subject statements, and PRESENCE-ONLY, so supply share and gap scores show as '—'.",
  },
  {
    id: "cdacc-ict-level6",
    title: "Kenya TVET CDACC ICT / Computer Science Level 6 (parsed)",
    kind: "education",
    feeds: "supply",
    curriculumCountry: "Kenya",
    summary:
      "TVET Curriculum Development, Assessment and Certification Council occupational standards and curricula at KNQF Level 6, covering computer science and technical systems, digital literacy, employability, entrepreneurship, supply chain and office administration. Skills are matched against skills extracted from Kenya job postings.",
    powers: ["Curriculum Gap Analysis on Skill Mix (Kenya)"],
    verifyUrl: "https://tvetcdacc.go.ke/downloads/",
    verifyLabel: "TVET CDACC downloads",
    refresh: "Static mapping in lib/syllabus-data.ts",
    caveat:
      "PRESENCE-ONLY: the document names competencies but publishes no credit hours, contact hours or assessment weights, so only a coverage rate is computable — supply share, per-skill gap score and the gap index are shown as '—' rather than filled in with an assumed even split. A KNQF Level 6 vocational qualification, not a degree. Three whole clusters (supply chain and procurement, office administration, parts of entrepreneurship) have no counterpart in the skill taxonomy and cannot be scored at all.",
  },
  {
    id: "nacca-shs-curriculum",
    title: "Ghana NaCCA Senior High School curriculum (parsed)",
    kind: "education",
    feeds: "supply",
    curriculumCountry: "Ghana",
    summary:
      "National Council for Curriculum and Assessment Senior High School curriculum, spanning applied technology, aviation, computing and ICT, design and communication technology, engineering and manufacturing, robotics, literature and mathematics. Skills are matched against skills extracted from Ghana job postings.",
    powers: ["Curriculum Gap Analysis on Skill Mix (Ghana)"],
    verifyUrl: "https://nacca.gov.gh/secondary-education-curriculum/",
    verifyLabel: "NaCCA, Ghana",
    refresh: "Static mapping in lib/syllabus-data.ts",
    caveat:
      "SECONDARY education — a level below every other curriculum here (Nigeria B.Sc., Ethiopia BSc exit exam, Rwanda TVET Level 5, Kenya KNQF Level 6). Its coverage rate answers 'how far does school-leaver preparation reach into employer demand?', which is a different question, and a low rate is the expected result rather than a finding about Ghanaian tertiary education. Also PRESENCE-ONLY: no teaching hours are published, so supply share and gap scores are not computable. Most of the curriculum (automotive, building, electrical, metal and wood technology, aviation, literature, school mathematics) has no counterpart in the skill taxonomy and cannot be scored.",
  },
  {
    id: "rtb-rqf-level5",
    title: "Rwanda TVET Board RQF Level 5 curricula (parsed)",
    kind: "education",
    feeds: "supply",
    curriculumCountry: "Rwanda",
    summary:
      "Rwanda TVET Board (RTB) competence-based curricula at RQF Level 5 in the ICT & Multimedia sector, covering two qualifications: Software Development (FHO) and Networking & Internet Technologies (BDC). Each module's curriculum learning hours are used directly as its supply weight and compared against skills extracted from Rwanda job postings.",
    powers: ["Curriculum Gap Analysis on Skill Mix (Rwanda)"],
    // No verified public RTB URL for these documents, so we link the checked-in
    // document itself rather than construct a plausible rtb.gov.rw path.
    verifyUrl: "/data/Rwanda.pdf",
    verifyLabel: "Open the RTB curriculum document (in this repo)",
    refresh: "Static mapping in lib/syllabus-data.ts, parsed from public/data/Rwanda.pdf",
    caveat:
      "A TVET Certificate at RQF Level 5 — a vocational qualification, not a university degree, so it is not the Rwandan equivalent of Nigeria's B.Sc. standards or Ethiopia's BSc exit exam. Supply is measured in curriculum learning hours, a third distinct unit: hours, programme slots and exam items are not interchangeable, so supply shares must never be ranked or compared across countries. Learning hours with no counterpart in the skill taxonomy stay in the denominator as unmatched. Rwanda's posting sample is small, so its demand side moves on few observations — the live mention count is shown next to the gap on /gaps.",
  },
  {
    id: "tec-course-catalogue",
    title: "TEC course catalogue (KPIs page)",
    kind: "education",
    summary:
      "The TEC programme's courses and certificates, taken from its internal courses workplan: each course's title, tier, category and the skills its own title or description names. The KPIs page uses those skills only to tell which demanded technology skills no TEC course teaches. The workplan is not in this repository, so no file path is cited for it.",
    powers: ["KPIs page: skill gap priorities"],
    verifyUrl: "/kpis#kpi-a",
    verifyLabel: "Open skill gap priorities on the KPIs page",
    refresh: "Static mapping in lib/tec-programme.ts, checked by npm run check:tec",
    caveat:
      "Names only: no TEC target, plan or enrolment figure feeds any chart. A training programme's catalogue is not a national curriculum, so it has no supply weight and plays no part in the curriculum gap.",
  },
  {
    id: "employer-verification",
    title: "Employer verification research pipeline (snapshot)",
    kind: "derived",
    summary:
      "The company-research pipeline in computer use/ visits the hiring companies found in this dashboard's postings with a real browser and stores quoted, screenshot-backed facts about each. The KPIs page reports how many of those employers have usable evidence, using the pipeline's own verification tag so the two cannot disagree about what 'verified' means.",
    powers: ["KPIs page: evidence coverage"],
    verifyUrl: "/kpis#kpi-evidence",
    verifyLabel: "Open evidence coverage on the KPIs page",
    refresh: "npm run build:kpi-evidence -- --dir <pipeline snapshot folder>",
    caveat:
      "A snapshot, dated on the KPIs page, not a live link to the pipeline. The unit is hiring companies, not postings, and a company the pipeline has not reached yet counts against coverage. A risk flag is a quoted signal awaiting human review, not a finding of fraud.",
  },
];

export function getDataSource(id: string) {
  return DATA_SOURCES.find((s) => s.id === id);
}

/** Glossary for terms shown on demographic cards */
export const METRIC_GLOSSARY = {
  lfpr: {
    term: "Labour force participation",
    meaning:
      "Share of the working-age population that is either employed or actively looking for work. A lower rate for women means fewer women are in (or seeking) paid work — not a negative literacy score.",
  },
  literacy: {
    term: "Adult literacy",
    meaning:
      "Share of adults who can read and write. When we say women are lower than men, we compare the two rates (e.g. 60% vs 75%), using real World Bank figures.",
  },
  neet: {
    term: "Youth NEET",
    meaning:
      "NEET = Not in Employment, Education or Training. It is the share of young people (usually 15–24) who are neither working, studying, nor in training. Higher NEET is worse.",
  },
  unemployment: {
    term: "Unemployment rate",
    meaning:
      "Share of the labour force that is without work but available and seeking work. Higher unemployment is worse.",
  },
} as const;

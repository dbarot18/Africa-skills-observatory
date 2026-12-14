/**
 * TEC course and certificate NAMES, for the /kpis page.
 *
 * TEC programme documents are used for one thing only: which courses exist and
 * what each one says it teaches (TEC_Courses_Workplan.xlsx — "Courses List",
 * "Tier 1/2 Course Adaption Tracking", "WP Carey Courses"; internal, not in this
 * repo, so no sourceFile path is written — rule 13). No TEC target, plan or
 * enrolment figure feeds any chart; every number on the page comes from job
 * postings or standardised open data.
 *
 * WHAT A COURSE MAPS TO. Only what its own title, description or component-course
 * names evidence (rule 10):
 *
 *   skills  canonical `tier2` names in lib/esco-taxonomy.json — counted through
 *           JobSkill, exactly as every other page counts demand
 *   terms   literal phrases, for skills the taxonomy has no entry for (PowerPoint,
 *           Word, ServiceNow, Design Thinking…; a taxonomy limit, rule 15) and for
 *           soft-skill and application courses
 *
 * WHAT READS IT. Only Skill gap priorities on /kpis, through `skills` and
 * OFFICE_SUITE_SKILLS: a demanded technology skill that no course lists counts
 * as untaught.
 *
 * `terms`, `textOnly` and `officeSuite` served the per-course training-loss
 * measure, which was removed from /kpis on 14 Dec 2026 together with its
 * full-text posting counts. No page reads them now. They stay because they are
 * part of the evidenced mapping (rule 10), the same way lib/syllabus-data.ts keeps
 * entries the gap filters out: deleting them would lose the record, not a number.
 */

export type TecTier = 1 | 2 | 3;

export type TecCourse = {
  tier: TecTier;
  title: string;
  /** "TEC Category" column of the Courses List sheet, or the tracking sheet it came from. */
  category: string;
  /** English adaptation status from the tracking sheets; null where the course is not tracked. */
  status: "Done" | "Not started" | null;
  skills: string[];
  terms: string[];
  /**
   * True for Microsoft 365 application courses: postings that ask for
   * "MS Office" generically also count toward them, because the suite is what
   * the employer asked for and the course teaches part of it. Labelled in the UI
   * so the suite-level demand is never mistaken for demand for the one app.
   */
  officeSuite?: boolean;
  /**
   * Set when the dashboard's posting store cannot see this course's skills (it
   * keeps titles and technology tags, not descriptions), saying why. Only posting
   * text could measure such a course; no page does now (see the header).
   */
  textOnly?: string;
  /** The workplan text the mapping rests on. */
  evidence: string;
};

const SOFT = "Soft skill — named in posting bodies, never in a title or technology tag.";
const JOB_SEARCH = "Application requirement (CV, cover letter, interview…) — stated in posting bodies, not titles or tags.";
const GENERAL = "General business knowledge — named in posting bodies, not in titles or tags.";

/** Microsoft Office suite skills in the taxonomy, shared by the four M365 courses. */
export const OFFICE_SUITE_SKILLS = ["Office software", "possess proficiency in MS office"];
export const OFFICE_SUITE_TERMS = ["ms office", "microsoft office", "microsoft 365", "office 365"];

export const TEC_COURSES: TecCourse[] = [
  // ── Tier 1: foundational (Courses List + Tier 1 Course Adaption Tracking) ──
  { tier: 1, title: "AI Essentials", category: "Required", status: "Done", skills: ["Artificial Intelligence", "Principles of artificial intelligence"], terms: ["generative ai", "chatgpt"], evidence: "Courses List: \"AI Essentials\" (Required). Required sheet: \"Employees should understand basic AI concepts, responsible use…\"" },
  { tier: 1, title: "Fundamentals of Excel for Data Management and Analysis", category: "Required", status: "Done", skills: ["Microsoft Excel"], terms: ["excel"], officeSuite: true, evidence: "Courses List: \"Fundamentals of Excel for Data Management and Analysis\" (Required)." },
  { tier: 1, title: "Microsoft Outlook Essentials", category: "Microsoft Productivity", status: "Done", skills: [], terms: ["outlook"], officeSuite: true, evidence: "Courses List: \"Microsoft Outlook Essentials: Improve Your Email and Calendar Skills\"." },
  { tier: 1, title: "Presenting using PowerPoint", category: "Microsoft Productivity", status: "Done", skills: [], terms: ["powerpoint"], officeSuite: true, evidence: "Courses List: \"Presenting using PowerPoint\"." },
  { tier: 1, title: "Video Conferencing with Microsoft Teams", category: "Microsoft Productivity", status: "Done", skills: ["Video conferencing tool"], terms: ["microsoft teams", "ms teams"], officeSuite: true, evidence: "Courses List: \"Video Conferencing with Microsoft Teams\"." },
  { tier: 1, title: "Writing Well Using Microsoft Word", category: "Microsoft Productivity", status: "Done", skills: [], terms: ["microsoft word", "ms word"], officeSuite: true, evidence: "Courses List: \"Writing Well Using Microsoft Word\"." },
  { tier: 1, title: "SEO Content Writing", category: "Communication", status: "Done", skills: ["Search engine optimisation", "Content Writing"], terms: ["seo", "content writer", "copywriter", "copywriting"], evidence: "Courses List: \"SEO Content Writing\"." },
  { tier: 1, title: "Social Media Best Practices", category: "General", status: "Done", skills: ["Social media management", "Social media marketing techniques", "Administer social media marketing"], terms: ["social media"], evidence: "Courses List: \"Social Media Best Practices: Set Goals to Manage Your Time/SMART Goals\". Only the social-media half is measurable; the goal-setting half is a soft skill." },
  { tier: 1, title: "Basic Python Workshop", category: "Tier 1 tracking", status: "Done", skills: ["Python"], terms: [], evidence: "Tier 1 Course Adaption Tracking: \"Basic Python Workshop\" (TEC_EN_116)." },
  { tier: 1, title: "Keeping Yourself Safe Online", category: "General", status: "Done", skills: [], terms: ["online safety", "internet safety", "data protection", "data privacy", "phishing", "password", "passwords", "cyber hygiene", "security awareness", "cybersecurity awareness"], textOnly: "Awareness-level online safety. Posting demand for \"Cybersecurity\" is the security profession, a different granularity (rule 4), and personal online safety never appears as a title or tag.", evidence: "Required sheet: \"Cybersecurity awareness… safe online behavior, pas[swords]\"." },
  { tier: 1, title: "Business Fundamentals", category: "Required", status: null, skills: [], terms: ["business acumen", "commercial awareness", "commercial acumen", "business fundamentals", "business model", "business models", "understanding of business"], textOnly: GENERAL, evidence: "Courses List: \"Business Fundamentals\" (Required; permission note \"Intro to Business Models?\")." },
  { tier: 1, title: "Introduction to Business Models", category: "Tier 1 tracking", status: "Done", skills: [], terms: ["business model", "business models", "business model canvas", "revenue model", "business acumen"], textOnly: GENERAL, evidence: "Tier 1 Course Adaption Tracking: TEC_EN_117." },
  { tier: 1, title: "Fundamentals of Digital Enterprises", category: "General", status: "Done", skills: [], terms: ["digital transformation", "digital business", "digital economy", "digital platforms", "e commerce", "ecommerce", "online business"], textOnly: GENERAL, evidence: "Courses List: \"Fundamentals of Digital Enterprises\"." },
  { tier: 1, title: "Evaluating Your Sources", category: "General", status: "Done", skills: [], terms: ["research skills", "desk research", "fact checking", "fact check", "source verification", "information literacy", "verify information", "literature review"], textOnly: "Information literacy — never named in a posting title or tag.", evidence: "Courses List: \"Evaluating Your Sources\"." },
  { tier: 1, title: "Collaboration Toolkit", category: "Communication", status: "Done", skills: [], terms: ["collaboration", "collaborate", "collaborative", "collaboratively"], textOnly: SOFT, evidence: "Courses List: \"Collaboration Toolkit\"." },
  { tier: 1, title: "Critical Thinking", category: "Strategic Thinking", status: "Done", skills: [], terms: ["critical thinking", "critical thinker", "analytical thinking", "think critically"], textOnly: SOFT, evidence: "Courses List: \"Critical Thinking\"." },
  { tier: 1, title: "Problem Solving", category: "Strategic Thinking", status: "Done", skills: [], terms: ["problem solving", "problem solver", "solve problems", "solving problems"], textOnly: SOFT, evidence: "Courses List: \"Problem Solving\"." },
  { tier: 1, title: "Public Speaking", category: "Communication", status: "Done", skills: [], terms: ["public speaking", "presentation skills", "speak confidently", "facilitation skills"], textOnly: SOFT, evidence: "Courses List: \"Public Speaking\"." },
  { tier: 1, title: "Atlas of Creative Tools", category: "Strategic Thinking", status: "Not started", skills: [], terms: ["creativity", "creative thinking", "creative problem solving", "innovative thinking", "think creatively"], textOnly: SOFT, evidence: "Courses List: \"Atlas of Creative Tools: A Practical Guide for Thinking Creatively\"." },
  { tier: 1, title: "Creativity: From Spark to Seed", category: "Tier 1 tracking", status: "Done", skills: [], terms: ["creativity", "creative thinking", "creative problem solving", "innovative thinking", "think creatively"], textOnly: SOFT, evidence: "Tier 1 Course Adaption Tracking: TEC_EN_118." },

  // ── Tier 2: employer-preferred (Courses List + Tier 2 Course Adaption Tracking) ──
  { tier: 2, title: "Intermediate Excel", category: "Required", status: "Done", skills: ["Microsoft Excel"], terms: ["excel"], officeSuite: true, evidence: "Courses List: \"Intermediate Excel\" (Required)." },
  { tier: 2, title: "Advanced Excel", category: "Hard Skills", status: "Done", skills: ["Microsoft Excel"], terms: ["excel"], officeSuite: true, evidence: "Courses List: \"Advanced Excel\"." },
  { tier: 2, title: "Intermediate AI in Business", category: "Required", status: "Not started", skills: ["Artificial Intelligence"], terms: ["generative ai"], evidence: "Courses List: \"Intermediate AI in Business\" (Required)." },
  { tier: 2, title: "Intermediate Python for Data Analysis", category: "Hard Skills", status: "Done", skills: ["Python", "Data Analysis"], terms: [], evidence: "Courses List: \"Intermediate Python\" / \"Intermediate Python for Data Analysis\" (TEC_EN_202)." },
  { tier: 2, title: "Programming in Java", category: "Hard Skills", status: "Not started", skills: ["Java"], terms: [], evidence: "Courses List: \"Programming in Java\"." },
  { tier: 2, title: "SEO Marketing", category: "Hard Skills", status: null, skills: ["Search engine optimisation", "Digital Marketing", "Digital marketing techniques"], terms: ["seo"], evidence: "Courses List: \"SEO Marketing\"." },
  { tier: 2, title: "Introduction to Project Management", category: "Hard Skills", status: "Done", skills: ["Project Management"], terms: [], evidence: "Courses List: \"Introduction to Project Management\" (WP Carey sheet: \"prep to sit for CAPM\")." },
  { tier: 2, title: "Fundamentals of Business Analysis", category: "Tier 2 tracking", status: "Done", skills: [], terms: ["business analyst", "business analysis"], evidence: "Tier 2 Course Adaption Tracking: TEC_EN_217. Business analysis has no taxonomy entry (\"Business analytics\" is statistics, a different skill)." },
  { tier: 2, title: "Design Thinking", category: "Hard Skills", status: "Not started", skills: [], terms: ["design thinking"], evidence: "Courses List: \"Design Thinking\"." },
  { tier: 2, title: "Business Foundations", category: "Leadership", status: "Not started", skills: [], terms: ["business acumen", "commercial awareness", "business fundamentals", "business foundations", "understanding of business"], textOnly: GENERAL, evidence: "Courses List: \"Business Foundations\"." },
  { tier: 2, title: "Effective Workplace Communication", category: "Required", status: "Done", skills: [], terms: ["communication skills", "written communication", "verbal communication", "oral communication", "interpersonal skills", "communicate effectively"], textOnly: "Workplace communication. Posting demand for \"Communication\" is the communications PROFESSION (\"Communication Officer\"), not this soft skill.", evidence: "Courses List: \"Effective Workplace Communication\" (Required)." },
  { tier: 2, title: "Powerful Presentations", category: "Required", status: "Done", skills: [], terms: ["presentation skills", "presentations", "deliver presentations", "presenting"], textOnly: SOFT, evidence: "Courses List: \"Powerful Presentations\" (Required)." },
  { tier: 2, title: "Foundational Skills for Excelling as a Leader", category: "Leadership", status: "Done", skills: [], terms: ["leadership", "leadership skills", "lead a team", "team lead", "team leader", "people management"], textOnly: SOFT, evidence: "Courses List: \"Foundational Skills for Excelling as a Leader\" (YTP LDR201)." },
  { tier: 2, title: "Achiever Capabilities: Employable Soft Skills", category: "Leadership", status: "Done", skills: [], terms: ["soft skills", "work ethic", "professionalism", "self motivated", "self starter", "attention to detail", "punctual", "accountability"], textOnly: SOFT, evidence: "Courses List: \"Achiever Capabilities: Employable Soft Skills\"." },
  { tier: 2, title: "Situational Adaptability: Flexible Leadership", category: "Leadership", status: "Done", skills: [], terms: ["adaptability", "adaptable", "flexibility", "flexible", "fast paced", "changing priorities", "dynamic environment"], textOnly: SOFT, evidence: "Courses List: \"Situational Adaptability: Flexible Leadership\"." },
  { tier: 2, title: "Teamwork and Conflict Resolution in the Workplace", category: "Leadership", status: "Done", skills: [], terms: ["teamwork", "team work", "team player", "work in a team", "work as part of a team", "conflict resolution", "team oriented"], textOnly: SOFT, evidence: "Courses List: \"Teamwork and Conflict Resolution in the Workplace\"." },
  { tier: 2, title: "Finding a Job", category: "Career Planning", status: "Done", skills: [], terms: ["how to apply", "apply online", "apply via", "apply through", "application process", "method of application", "interested candidates", "application deadline"], textOnly: JOB_SEARCH, evidence: "Courses List: \"Finding a Job\"." },
  { tier: 2, title: "How to Write a Cover Letter", category: "Career Planning", status: "Done", skills: [], terms: ["cover letter", "covering letter", "motivation letter", "letter of motivation", "application letter"], textOnly: JOB_SEARCH, evidence: "Courses List: \"How to Write a Cover Letter\"." },
  { tier: 2, title: "How to Write Your CV/Resume", category: "Career Planning", status: "Done", skills: [], terms: ["cv", "cvs", "resume", "curriculum vitae"], textOnly: JOB_SEARCH, evidence: "Courses List: \"How to Write Your CV/Resume\"." },
  { tier: 2, title: "Interview Skills", category: "Career Planning", status: "Done", skills: [], terms: ["interview", "interviews", "shortlisted", "shortlisting"], textOnly: JOB_SEARCH, evidence: "Courses List: \"Interview Skills\"." },
  { tier: 2, title: "Professional Networking", category: "Career Planning", status: "Done", skills: [], terms: ["networking", "relationship building", "build relationships", "building relationships", "professional network", "stakeholder engagement"], textOnly: JOB_SEARCH, evidence: "Courses List: \"Professional Networking\"." },
  { tier: 2, title: "Building a Professional Digital Profile", category: "Tier 2 tracking", status: "Done", skills: [], terms: ["linkedin", "online profile", "digital profile", "portfolio", "online presence", "personal brand"], textOnly: JOB_SEARCH, evidence: "Tier 2 Course Adaption Tracking: TEC_EN_214." },
  { tier: 2, title: "Leveraging Your Digital Professional Network", category: "Tier 2 tracking", status: "Done", skills: [], terms: ["linkedin", "professional network", "networking", "referral", "referrals"], textOnly: JOB_SEARCH, evidence: "Tier 2 Course Adaption Tracking: TEC_EN_219." },

  // ── Tier 3: advanced technical certificates (Courses List descriptions + WP Carey Courses) ──
  { tier: 3, title: "AI in Business Certificate", category: "Hard Skills", status: null, skills: ["Artificial Intelligence"], terms: ["generative ai"], evidence: "Courses List: \"Teaches AI integration into business strategies for real-world value.\"" },
  { tier: 3, title: "ASU Salesforce Developer Academy", category: "Hard Skills", status: null, skills: ["Salesforce"], terms: [], evidence: "Courses List: \"Hands-on Salesforce app development experience using Trailhead and ASU coursework.\"" },
  { tier: 3, title: "AWS Cloud Computing Certificate", category: "Hard Skills", status: null, skills: ["Amazon Web Services", "Cloud technologies"], terms: ["aws"], evidence: "Courses List: \"Prepares learners for AWS Cloud Practitioner Certification.\" (CIS 194)" },
  { tier: 3, title: "Business Analysis Fundamentals – IIBA ECBA", category: "Hard Skills", status: null, skills: [], terms: ["business analyst", "business analysis"], evidence: "Courses List: \"Covers requirements gathering, stakeholder analysis, and solution evaluation.\"" },
  { tier: 3, title: "Business Analytics Certificate", category: "Hard Skills", status: null, skills: ["Business analytics", "Data analytics", "Data Analysis", "Data visualisation software", "Visualise data"], terms: [], evidence: "Courses List: \"Focuses on data modeling and translating analysis into business insights.\" WP Carey: CIS 505 Enterprise Data Analytics, CIS 541 Business Data Visualization, SCM 516 Supply Chain Analytics." },
  { tier: 3, title: "Full Stack Developer Certificate", category: "Hard Skills", status: null, skills: ["Java", "HTML", "CSS", "JavaScript", "Database"], terms: ["spring boot", "full stack", "fullstack"], evidence: "Courses List: \"Covers Java, Spring Boot, HTML/CSS, JavaScript, and databases.\"" },
  { tier: 3, title: "Google IT Support Certificate", category: "Hard Skills", status: null, skills: ["Operating systems", "Cybersecurity", "undertake ICT troubleshooting"], terms: ["it support", "help desk", "helpdesk", "desktop support", "technical support", "system administrator", "systems administrator"], evidence: "Courses List: \"Teaches the skills needed for an introductory-level job in IT support\". WP Carey: networking, operating systems, systems administration, IT security (Google 1–5)." },
  { tier: 3, title: "Python Data Science Certificate", category: "Hard Skills", status: null, skills: ["Python", "Data Analysis", "Machine Learning", "Visualise data"], terms: ["pandas", "numpy", "scikit learn", "data science", "data scientist"], evidence: "Courses List: \"Teaches data analysis, visualization, and ML with Pandas, NumPy, and Scikit-learn.\"" },
  { tier: 3, title: "ServiceNow Certified System Administrator", category: "Hard Skills", status: null, skills: [], terms: ["servicenow", "itsm"], evidence: "Courses List: \"Covers ITSM, ServiceNow platform configuration, and certification prep.\"" },
  { tier: 3, title: "Workday Pro Administrator Certification", category: "Hard Skills", status: null, skills: [], terms: ["workday"], evidence: "Courses List: \"Prepares learners to configure and support Workday HCM systems.\"" },
];

/**
 * The eight countries the KPI page treats as its catchment ("All Countries" on
 * /kpis). The app's canonical label is "Ivory Coast", not "Côte d'Ivoire".
 */
export const TEC_COUNTRIES = [
  "Nigeria",
  "Ethiopia",
  "Ivory Coast",
  "Ghana",
  "Rwanda",
  "Kenya",
  "South Africa",
  "Senegal",
];

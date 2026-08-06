/**
 * National curriculum supply data.
 *
 * Every country here is backed by a real, named source document. Countries with
 * no ingested source are simply absent — never present with estimated, borrowed
 * or placeholder figures.
 *
 * GRANULARITY WARNING: sources do not share a unit. Nigeria records which of 7
 * degree programmes teach a skill (programme slots); Ethiopia records how many
 * national exit-exam items a course carries (exam items); Rwanda records how
 * many timetabled learning-outcome hours a module devotes to a skill
 * (curriculum learning hours). All three normalise to a share of their own
 * country's total, so demand − supply is like-with-like WITHIN a country. Supply
 * shares are NOT comparable ACROSS countries, and raw weights are meaningless
 * across countries — 67 programme slots, 100 exam items and 1,684 learning hours
 * are three different things. Always show `supplyUnit`.
 */

export type CurriculumEntry = {
  /** Exact canonical ESCO tier2 name (matches DB Skill.name). */
  skill: string;
  /**
   * Supply weight in this country's own unit — see CountryCurriculum.supplyUnit.
   * NULL when the source names the skill but publishes no weight for it. Null is
   * not zero and not one: it means "taught, emphasis unknown". Sources whose
   * entries are all null are `weighting: "presence-only"` and yield a coverage
   * rate but no supply share and no per-skill gap score.
   */
  weight: number | null;
  /** What in the source document evidences this skill, quoted at source granularity. */
  evidence: string[];
};

export type CountryCurriculum = {
  country: string;
  /** Human-readable citation for the source document. */
  source: string;
  /** Path to the source document in this repo, if it is checked in. */
  sourceFile?: string;
  /** What one unit of `weight` means. Never compare weights across countries. */
  supplyUnit: string;
  /**
   * Whether the source publishes per-skill emphasis at all.
   *
   * "weighted"       — every entry carries a real weight from the document, so
   *                    supply shares, per-skill gap scores and the gap index are
   *                    all computable.
   * "presence-only"  — the document names skills but publishes no hours, credits
   *                    or item counts. Coverage (what share of demanded mentions
   *                    the curriculum touches at all) is still real; supply share
   *                    and gap score are NOT, and must render as "—", never as an
   *                    evenly-split or assumed number.
   */
  weighting: "weighted" | "presence-only";
  /** Granularity of `evidence`. Mixing these without a label is a reporting bug. */
  granularity: "programme" | "course";
  /**
   * How many units of study the source covers. Not necessarily degrees: Nigeria
   * and Ethiopia are degree-level, Rwanda's are TVET Level 5 certificates. Never
   * compare a count across countries without also carrying the qualification level.
   */
  totalPrograms: number;
  /**
   * What ONE of `totalPrograms` is, in this source's own terms. "Programme" is
   * wrong for most of them: Ghana and South Africa publish school SUBJECT
   * GROUPS, Kenya publishes CDACC occupational-standard CLUSTERS, Senegal and
   * Côte d'Ivoire name QUALIFICATIONS. Calling all of these "programmes" both
   * misdescribes the source and understates its breadth — a reader sees "1
   * programme" and assumes a single degree syllabus. Rendered wherever
   * `totalPrograms` is.
   */
  programUnit: string;
  /** Plural of `programUnit` when it is not simply +"s" (curriculum → curricula). */
  programUnitPlural?: string;
  programNames: string[];
  curriculum: CurriculumEntry[];
  /**
   * Weight in the source that has no counterpart in the skill taxonomy, so it
   * can never match posting demand. Counted in the denominator anyway — dropping
   * it would silently inflate every mapped skill's supply share.
   */
  unmappedWeight: number;
  unmappedNote?: string;
  /**
   * Skills the source names for graduates but assigns no assessed weight. Held
   * separately because weight 0 here means "declared, not assessed", which is
   * neither "taught in proportion" nor "absent".
   */
  statedButUnweighted?: { skills: string[]; note: string };
  /** What the source does and does not cover. Shown wherever its numbers are. */
  coverageNote: string;
};

// ─── Nigeria ─────────────────────────────────────────────────────────────────
// NUC CCMAS 2022 — Core Curriculum and Minimum Academic Standards.
// 7 B.Sc. Computing & ICT programmes: CS · Cyb · DS · ICT · IS · IT · SE
// Weight = number of the 7 programmes whose minimum standards carry the skill.

const NG_PROGRAMMES = [
  "Computer Science",
  "Cybersecurity",
  "Data Science",
  "ICT",
  "Information Systems",
  "Information Technology",
  "Software Engineering",
] as const;

/** Nigeria's unit is "taught in programme X", so weight is just the count. */
function ngEntry(skill: string, programs: string[]): CurriculumEntry {
  return { skill, weight: programs.length, evidence: programs };
}

const NIGERIA: CountryCurriculum = {
  country: "Nigeria",
  source: "NUC CCMAS 2022",
  supplyUnit: "programme slots",
  weighting: "weighted",
  granularity: "programme",
  totalPrograms: 7,
  programUnit: "B.Sc. degree programme",
  programNames: [...NG_PROGRAMMES],
  unmappedWeight: 0,
  coverageNote:
    "Core Curriculum and Minimum Academic Standards for 7 B.Sc. Computing & ICT " +
    "programmes. CCMAS sets the national minimum, so it under-reports content " +
    "individual universities add on top.",
  curriculum: [
    // General competencies — all 7 programmes
    ngEntry("Communication", [...NG_PROGRAMMES]),
    ngEntry("Leadership", [...NG_PROGRAMMES]),

    // Core computing / programming
    ngEntry("Python", ["Computer Science", "Cybersecurity", "Data Science"]),
    ngEntry("Java", ["Computer Science", "Software Engineering"]),
    ngEntry("JavaScript", ["Computer Science", "Software Engineering"]),
    ngEntry("C++", ["Computer Science"]),
    ngEntry("REST APIs", ["Computer Science", "Software Engineering"]),
    ngEntry("Microservices", ["Computer Science", "Software Engineering"]),
    ngEntry("Git", ["Computer Science", "Software Engineering"]),
    ngEntry("Agile", ["Computer Science", "Software Engineering"]),
    ngEntry("Software Testing", ["Computer Science", "Software Engineering"]),
    ngEntry("DevOps", ["Software Engineering"]),
    ngEntry("Docker", ["Software Engineering"]),
    ngEntry("Project Management", ["Computer Science", "Information Systems", "Software Engineering"]),

    // Data & AI
    ngEntry("SQL", ["Computer Science", "Data Science", "Information Systems"]),
    ngEntry("Data Analysis", ["Data Science", "Information Systems"]),
    ngEntry("Data Science", ["Data Science"]),
    ngEntry("Machine Learning", ["Computer Science", "Data Science"]),
    ngEntry("Artificial Intelligence", ["Computer Science", "Data Science"]),
    ngEntry("Microsoft Excel", ["ICT", "Information Systems", "Information Technology"]),

    // Infrastructure / cloud
    ngEntry("Linux", ["Cybersecurity", "ICT", "Information Technology"]),
    ngEntry("Network Administration", ["Cybersecurity", "ICT", "Information Technology"]),
    ngEntry("Systems Administration", ["Cybersecurity", "ICT", "Information Technology"]),
    ngEntry("Cybersecurity", ["Cybersecurity", "Information Systems"]),
    ngEntry("Amazon Web Services", ["ICT", "Information Technology"]),
    ngEntry("Microsoft Azure", ["ICT", "Information Technology"]),
    ngEntry("Google Cloud Platform", ["ICT", "Information Technology"]),
  ],
};

// ─── Ethiopia ────────────────────────────────────────────────────────────────
// Federal Ministry of Education, Higher Education Sub-sector — "Test Blueprint
// (Table Specification) for BSc in Computer Science", National Exit Examination
// 2015 E.C. (2023). Source: public/data/blueprint.pdf.
//
// The blueprint fixes a 100-item exam across 15 core courses (49 credit hours)
// grouped into 6 themes, and states each course's item count (Table 6-1). That
// item count IS the weight: it is the Ministry's own statement of how much of
// the assessed programme each course is worth. Every weight below is copied from
// Table 6-1; skills come from the course title plus its Table 6-2 learning
// outcomes. Nothing is inferred from course names alone.
//
// Two mapping decisions, both visible in `evidence`:
//   * "Network and System Administration" (6 items) is one course whose title and
//     outcomes span two distinct taxonomy skills. Its 6 items are split evenly,
//     3/3, rather than counted twice — double-counting would inflate the course
//     against every other course in the exam.
//   * Courses with no taxonomy counterpart keep their weight in `unmappedWeight`.
//
// Skills deliberately NOT asserted, because the document never names them: no
// programming language (the Computer Programming course names none), no Linux
// (Operating System is vendor-neutral), no JavaScript (Web Programming says
// "client-side interactivity"), no Machine Learning (AI outcomes cover reasoning,
// knowledge representation and search, not ML as a separate competency).

const ETHIOPIA: CountryCurriculum = {
  country: "Ethiopia",
  source: "MoE National Exit Exam Test Blueprint — BSc Computer Science, 2015 E.C. (2023)",
  sourceFile: "public/data/blueprint.pdf",
  supplyUnit: "exit-exam items",
  weighting: "weighted",
  granularity: "course",
  totalPrograms: 1,
  programUnit: "BSc degree programme",
  programNames: ["Computer Science"],
  unmappedWeight: 12,
  unmappedNote:
    "Automata and Complexity Theory (6 items) and Compiler Design (6 items) have " +
    "no counterpart in the ESCO-derived skill taxonomy, so they cannot be matched " +
    "against posting demand. Their 12 items stay in the denominator — removing " +
    "them would inflate every other skill's supply share.",
  statedButUnweighted: {
    skills: ["Teamwork", "Communication", "Handling Ethical Issues in Computer Technology"],
    note:
      "Section 3.3 names these as expected graduate attitudes, but Table 6-1 " +
      "allocates 0 of 100 items to the affective and psychomotor domains — all 100 " +
      "are cognitive. They are declared, not assessed, so they carry no supply " +
      "weight and are excluded from the gap rather than recorded as absent.",
  },
  coverageNote:
    "Exit-examination blueprint, not a full curriculum: it covers the 15 core " +
    "courses (49 credit hours) selected for national assessment in one programme, " +
    "BSc Computer Science. Content taught but not examined is out of scope, so " +
    "supply here measures assessed emphasis rather than everything delivered.",
  curriculum: [
    // Theme: System Development — 27 items
    {
      skill: "Systems development life-cycle",
      weight: 6,
      evidence: ["Software Engineering (6 items) — analysis, design, implementation, use-case requirements"],
    },
    {
      skill: "Web programming",
      weight: 9,
      evidence: ["Web Programming (9 items) — server-side scripting, client-side interactivity, client-server design"],
    },
    {
      skill: "Database",
      weight: 6,
      evidence: ["Fundamental of Database Systems (6 items) — database design principles"],
    },
    {
      skill: "Database management systems",
      weight: 6,
      evidence: ["Advance Database Systems (6 items) — architecture, recovery, distribution, query optimisation"],
    },

    // Theme: Programming and Algorithms — 25 items
    {
      skill: "Computer programming",
      weight: 6,
      evidence: ["Computer Programming (6 items) — programming principles, design, code, debug"],
    },
    {
      skill: "Utilise object-oriented programming",
      weight: 6,
      evidence: ["Object Oriented Programming (6 items) — code, debug and run programs with OO principles"],
    },
    {
      skill: "Algorithms",
      weight: 13,
      evidence: [
        "Design and Analysis of Algorithms (6 items) — algorithm analysis, design techniques, complexity",
        "Data Structure and Algorithms (7 items) — stacks, queues, linked lists, sorting, searching",
      ],
    },

    // Theme: Computer Networking and Security — 18 items
    {
      skill: "Network Administration",
      weight: 9,
      evidence: [
        "Data Communication and Computer Networking (6 items) — protocols, TCP/IP and OSI, IP addressing and subnets",
        "Network and System Administration (3 of 6 items) — network services to users",
      ],
    },
    {
      skill: "Systems Administration",
      weight: 3,
      evidence: ["Network and System Administration (3 of 6 items) — system administration, troubleshooting, scripting"],
    },
    {
      skill: "Cybersecurity",
      weight: 6,
      evidence: ["Computer Security (6 items) — program vulnerabilities, trusted OS, database security"],
    },

    // Theme: Intelligent Systems — 6 items
    {
      skill: "Artificial Intelligence",
      weight: 6,
      evidence: ["Introduction to Artificial Intelligence (6 items) — reasoning, knowledge representation, heuristic search"],
    },

    // Theme: Computer Architecture and Operating Systems — 12 items
    {
      skill: "Operating systems",
      weight: 6,
      evidence: ["Operating System (6 items) — scheduling, deadlock, memory management, file systems"],
    },
    {
      skill: "Hardware architectures",
      weight: 6,
      evidence: ["Computer organization and architecture (6 items) — I/O interfaces, CPU operation, hardware structure"],
    },

    // Theme: Compiler and Complexity — 12 items → unmappedWeight, see above.
  ],
};

// ─── Rwanda ──────────────────────────────────────────────────────────────────
// Rwanda TVET Board (RTB) — RQF Level 5 curricula for the ICT and Multimedia
// sector, two programmes in one consolidated document: Software Development
// (FHO, 95 credits / 936 hours) and Networking and Internet Technologies (BDC,
// 120 credits / 748 hours). Source: public/data/Rwanda.pdf.
//
// WEIGHT = LEARNING-OUTCOME HOURS ("TOTAL (HRS)" column, theory + practical).
// Credits are not used: the document publishes credits for modules it gives no
// hours for (all Complementary and Co-Curricular entries, and BDC's Industrial
// Attachment Program), so a credit-weighted total would need hours invented for
// them. Hours are the only figure the document states completely — its two
// module-hour tables close exactly on the stated programme totals
// (120+90+60+144+42+80+100+100+200 = 936 and 100+120+118+80+130+100+40+60 = 748),
// so every mapped weight plus unmappedWeight must sum to 1684. Hours from the
// two programmes are added where a skill is evidenced in both (Python, Machine
// Learning); everything else sits in one programme.
//
// EVERY LO'S HOURS ARE BANKED EXACTLY ONCE (invariant 9). Modules whose LOs span
// distinct taxonomy skills are split by LO, never counted twice, and each split
// is stated in `evidence` with its hours — e.g. the 144-hour React.js module
// splits 66 (React) / 26 (Style sheet languages) / 26 (Web programming) /
// 26 (Solution deployment) = 144. Note that this taxonomy folds "next.js" into
// React as a surface form, so LO1 (React.js, 40h) and LO3 (NextJS, 26h) bank to
// the SAME entry rather than two.
//
// Case-variant picks (invariant 9): "Machine Learning", not "Machine learning";
// "Cybersecurity", not "Cyber security"; "Style sheet languages", not "CSS" —
// in each pair the extractor resolves the common surface forms to the name
// chosen here, so the other variant would never meet demand.
//
// SKILLS DELIBERATELY NOT ASSERTED, because the document does not evidence them:
//   * No AWS / Microsoft Azure / Google Cloud Platform. "Consume cloud service
//     model" and "Connect on-premises datacenter to cloud network" are
//     vendor-neutral; the document names no provider. All Rwandan cloud demand
//     therefore stands as a gap, which is the finding.
//   * No MongoDB. "NoSQL Database Development" names no product. (The extractor
//     resolves the surface form "nosql" to MongoDB, so Rwanda's MongoDB demand
//     will not offset this supply — a taxonomy artefact, not a reason to assert
//     a product the curriculum never names.)
//   * No Flutter. "Apply Basics of Dart" evidences Dart, and Dart is not in the
//     taxonomy at all, so those hours are unmapped rather than promoted to a
//     framework the document never mentions.
//   * No JavaScript / TypeScript. No LO names either language — React, Next.js
//     and Tailwind are named, the language underneath them is not.
//   * No Data Science / Data Analysis. "Apply Data Preprocessing" is a step
//     inside the Machine Learning modules; its hours are already banked there.
//   * No Network Administration. Both programmes touch networks only inside
//     other competencies ("Perform monitoring network traffic" is a security
//     LO, "Connect on-premises datacenter to cloud network" a cloud LO), and
//     splitting those hours out would double-count them.
//   * No Systems Administration. Considered for "Prepare Datacenter
//     environment" / "Configure on-premises Datacenter"; rejected because those
//     LOs are about standing up data-centre infrastructure, not administering
//     systems. Their 78 hours are unmapped instead.
//   * No Git, Docker, Kubernetes, Agile, REST APIs, SQL or Project Management.
//     None is named anywhere in the document.

const RWANDA: CountryCurriculum = {
  country: "Rwanda",
  source:
    "Rwanda TVET Board (RTB) — RQF Level 5 Curricula, ICT & Multimedia sector: " +
    "Software Development (FHO) and Networking & Internet Technologies (BDC)",
  sourceFile: "public/data/Rwanda.pdf",
  supplyUnit: "curriculum learning hours",
  weighting: "weighted",
  granularity: "course",
  totalPrograms: 2,
  programUnit: "TVET Level 5 curriculum",
  programUnitPlural: "TVET Level 5 curricula",
  programNames: [
    "Software Development (RQF Level 5)",
    "Networking and Internet Technologies (RQF Level 5)",
  ],
  unmappedWeight: 461,
  unmappedNote:
    "461 of 1,684 learning hours (27.4%) have no honest counterpart in the " +
    "ESCO-derived taxonomy and stay in the denominator; dropping them would " +
    "inflate every mapped skill's supply share. They are: Zero Client " +
    "Application (80h — zero-client and Ncomputing thin-client deployment, no " +
    "taxonomy entry); Applied Mathematics (60h — the nearest entry, 'Practice " +
    "mathematics', is a generic calculation skill, not exponentials, logarithms " +
    "and probability); Applied Physics (40h — orbital motion, oscillations and " +
    "the greenhouse effect, outside the taxonomy entirely); 78h of Cloud " +
    "Computing Technology in Data Center (LO2 Prepare Datacenter environment " +
    "28h + LO3 Configure on-premises Datacenter 50h — no data-centre skill " +
    "exists in the taxonomy); 70h of Mobile Application Development (LO1 Apply " +
    "Basics of Dart 20h — Dart is absent from the taxonomy; LO3 Integrate " +
    "backend functionality 30h and LO4 Publish Application 20h name no " +
    "technology); and 133h of the Industrial Attachment Program (LO2 Enhance " +
    "creativity and innovation 67h + LO3 Promote and implement professional " +
    "skills transfer 66h — generic workplace outcomes; the taxonomy's Leadership " +
    "entry does cover mentoring, but reading skills transfer as leadership would " +
    "bank 66h onto Rwanda's single highest-demand skill on a stretch).",
  statedButUnweighted: {
    skills: [
      "Entrepreneurship",
      "Professional Ethics",
      "Citizenship",
      "English",
      "Français",
      "Kiswahili",
      "Ikinyarwanda",
      "Information and Communication Technology (ICT)",
    ],
    note:
      "The Complementary modules carry credits (3 each; 24 of BDC's 120 credits " +
      "and 3 of FHO's 95) but the document publishes NO learning-hour breakdown " +
      "for any of them, and both module-hour tables already close exactly on the " +
      "stated totals (936 and 748) without them. They are therefore declared but " +
      "unweighted: assigning them hours would be fabrication, and recording them " +
      "as zero would assert they are not taught. The same applies to the two " +
      "Co-Curricular entries (Sports/Clubs, Self-Study/Library Research, 1 credit " +
      "each in both programmes) and to BDC's Industrial Attachment Program, which " +
      "carries 20 credits with no published hours — note that FHO's equivalent " +
      "IAP module DOES publish 200 hours and is weighted below.",
  },
  coverageNote:
    "Two TVET Certificate Level 5 (RQF 5) vocational curricula in the ICT and " +
    "Multimedia sector — Software Development and Networking & Internet " +
    "Technologies. This is a vocational certificate, NOT a university degree and " +
    "NOT the Rwandan post-secondary system as a whole: no other RTB sector, no " +
    "other RQF level, and no university programme is represented. Two programmes " +
    "are being compared against all-sector Rwandan postings, so a low coverage " +
    "rate reflects that scope mismatch at least as much as any curriculum " +
    "shortfall — read the per-skill rows, not the headline rate.",
  curriculum: [
    // ── Software Development (FHO), 936 hours ────────────────────────────────
    // Module 1: Apply Fundamental of Blockchain — 120h, split 45/25/50.
    {
      skill: "Blockchain",
      weight: 45,
      evidence: [
        "Software Development · Apply Fundamental of Blockchain, LO1 'Design blockchain system architecture' (15h)",
        "Software Development · Apply Fundamental of Blockchain, LO4 'Apply frontend Integration' (30h) — frontend integration with the blockchain system; the LO names no framework or language, so it evidences blockchain application work, not React or JavaScript",
      ],
    },
    {
      skill: "Solidity",
      weight: 25,
      evidence: ["Software Development · Apply Fundamental of Blockchain, LO2 'Apply Solidity Basics' (25h)"],
    },
    {
      skill: "Smart contract",
      weight: 50,
      evidence: ["Software Development · Apply Fundamental of Blockchain, LO3 'Develop Smart contracts system' (50h)"],
    },

    // Module 2: DevOps Techniques — 90h, kept whole.
    {
      skill: "DevOps",
      weight: 90,
      evidence: [
        "Software Development · DevOps Techniques, LO1 'Perform server configuration' (40h), LO2 'Deploy the system' (30h), LO3 'Implement monitoring strategies' (20h) — all three LOs sit inside the DevOps module, so the module's 90h bank once to DevOps rather than being split out to Systems Administration",
      ],
    },

    // Module 3: NoSQL Database Development — 60h, kept whole.
    {
      skill: "NoSQL",
      weight: 60,
      evidence: [
        "Software Development · NoSQL Database Development, LO1 'Prepare database environment' (10h), LO2 'Design database' (20h), LO3 'Implement database' (20h), LO4 'Manage Database' (10h) — the module names no product, so no MongoDB; 'Database' and 'Database management systems' are not additionally asserted because that would re-bank the same 60h",
      ],
    },

    // Module 4: Develop Front End Application using React.js — 144h, split 66/26/26/26.
    {
      skill: "React",
      weight: 66,
      evidence: [
        "Software Development · Develop Front End Application using React.js, LO1 'Develop React.js application' (40h)",
        "Software Development · Develop Front End Application using React.js, LO3 'Develop NextJS Application' (26h) — the taxonomy carries next.js as a surface form of React, so this banks to the same entry rather than a second one",
      ],
    },
    {
      skill: "Style sheet languages",
      weight: 26,
      evidence: [
        "Software Development · Develop Front End Application using React.js, LO2 'Apply Tailwind CSS framework' (26h) — Tailwind is a CSS framework and CSS is the taxonomy's style sheet language; no Tailwind entry exists",
      ],
    },
    {
      skill: "Web programming",
      weight: 26,
      evidence: [
        "Software Development · Develop Front End Application using React.js, LO4 'Apply Progressive Web Application' (26h) — the taxonomy has no PWA entry; a progressive web application is web programming",
      ],
    },
    {
      skill: "Solution deployment",
      weight: 26,
      evidence: [
        "Software Development · Develop Front End Application using React.js, LO5 'Deploy application' (26h)",
      ],
    },

    // Module 5: Quality Assurance — 42h, kept whole.
    {
      skill: "Software Testing",
      weight: 42,
      evidence: [
        "Software Development · Quality Assurance, LO2 'Execute Test' (20h) and LO3 'Generate Test Documentation' (16h)",
        "Software Development · Quality Assurance, LO1 'Perform Requirements Analysis' (6h) — requirements analysis performed inside the QA module as the basis for testing, so its hours stay with this module rather than becoming a separate requirements skill",
      ],
    },

    // Module 6 (FHO, 80h) + Module 5 (BDC, 130h) = 210h.
    {
      skill: "Machine Learning",
      weight: 210,
      evidence: [
        "Software Development · Machine Learning Application (80h) — LO1 'Apply Data Preprocessing' (30h), LO2 'Develop Machine Learning Model' (30h), LO3 'Perform Model deployment' (20h)",
        "Networking & Internet Technologies · Machine Learning Fundamentals (130h) — LO1 'Apply Data Pre-processing' (40h), LO2 'Develop Machine Learning Model' (50h), LO3 'Perform Model deployment' (40h)",
      ],
    },

    // Module 7 (FHO, 100h) + Module 6 (BDC, 100h) = 200h — the same module code
    // taught in both programmes, so both sets of hours count.
    {
      skill: "Python",
      weight: 200,
      evidence: [
        "Software Development · Python Programming SWDPP501 (100h) — LO1 'Prepare python environment' (15h), LO2 'Write basic python program' (45h), LO3 'Apply object-driven in python' (40h)",
        "Networking & Internet Technologies · Python Programming GENPP501 (100h) — identical LO hours; both programmes deliver the module, so both are supplied",
      ],
    },

    // Module 8: Mobile Application Development — 30 of 100h mapped, 70h unmapped.
    {
      skill: "UI/UX Design",
      weight: 30,
      evidence: [
        "Software Development · Mobile Application Development, LO2 'Implement UI designs' (30 of the module's 100h) — the remaining 70h (Dart basics, backend integration, publishing) have no taxonomy counterpart and sit in unmappedWeight",
      ],
    },

    // Module 9: Integrate the Workplace (IAP) — 67 of 200h mapped, 133h unmapped.
    {
      skill: "Leadership",
      weight: 67,
      evidence: [
        "Software Development · Integrate the Workplace (Industrial Attachment Program), LO1 'Demonstrate supervisory skills' (67 of the module's 200h) — the other two LOs (creativity/innovation, professional skills transfer) are generic workplace outcomes and stay unmapped",
      ],
    },

    // ── Networking and Internet Technologies (BDC), 748 hours ────────────────
    // Module 1: Administer Linux Server — 100h, kept whole.
    {
      skill: "Linux",
      weight: 100,
      evidence: [
        "Networking & Internet Technologies · Administer Linux Server, LO1 'Prepare Linux server Environment' (30h), LO2 'Manage Linux File and Directories' (40h), LO3 'Manage Linux Packages and services' (30h) — every LO names Linux, so the module banks whole to Linux; Systems Administration is not additionally asserted because it would re-bank the same 100h",
      ],
    },

    // Module 2: Cyber Security Application — 120h, kept whole.
    {
      skill: "Cybersecurity",
      weight: 120,
      evidence: [
        "Networking & Internet Technologies · Cyber Security Application, LO1 'Assess security risks and vulnerabilities' (30h), LO2 'Implement security measures' (70h), LO3 'Perform monitoring network traffic' (20h) — LO3 is network monitoring performed for security, so it stays with this module instead of being split to Network Administration",
      ],
    },

    // Module 3: Cloud Computing Technology in Data Center — 40 of 118h mapped.
    {
      skill: "Cloud technologies",
      weight: 40,
      evidence: [
        "Networking & Internet Technologies · Cloud Computing Technology in Data Center, LO1 'Consume cloud service model' (20h) and LO4 'Connect on-premises datacenter to cloud network' (20h) — both vendor-neutral; the document names no cloud provider, so AWS, Azure and GCP are not asserted",
      ],
    },

    // Module 4 (Zero Client, 80h), Module 7 (Applied Physics, 40h) and Module 8
    // (Applied Mathematics, 60h) map nowhere → unmappedWeight, see above.
  ],
};

// ─── Kenya ───────────────────────────────────────────────────────────────────
// TVET CDACC occupational standards & curricula, ICT/Computer Science Level 6,
// as summarised in public/data/kenya.pdf ("Integrated Skills Reference Manual").
//
// PRESENCE-ONLY. The document names competencies and their sub-topics but
// publishes no credit hours, contact hours or assessment weights anywhere, so
// there is nothing to normalise into a supply share. Every weight below is null
// and the gap is reported as coverage only. Splitting the six clusters evenly,
// or counting cluster membership as a weight, would be inventing an emphasis
// distribution the document does not state.
//
// Also note this is a derived skills summary, not the primary CDACC curriculum
// PDF; the underlying documents are at tvetcdacc.go.ke/downloads.
//
// Skills deliberately NOT asserted: no Microsoft Excel (the document says
// "Spreadsheets ... SUM, AVERAGE, IF, COUNT, RANK", never naming the product);
// no Leadership (section 3 teaches self-management, emotional intelligence and
// time management, which is not the same competency); no Project Management.

const KENYA: CountryCurriculum = {
  country: "Kenya",
  source: "TVET CDACC Occupational Standards & Curricula — ICT / Computer Science Level 6",
  // No sourceFile: the skills summary this was parsed from was supplied directly
  // and is not checked into the repo. Drop it in public/data/ and set the path
  // here — do not point at a file that does not exist.
  supplyUnit: "unweighted (skill named, emphasis not published)",
  weighting: "presence-only",
  granularity: "course",
  // NOT one programme. The source spans six CDACC occupational-standard
  // clusters, two of which (supply chain, office administration) have no
  // taxonomy counterpart but are still part of what the document covers — see
  // unmappedNote. Labelling this "1 programme" told readers a single CS syllabus
  // was being compared against all-sector demand, which understated the source
  // and made the scope caveat below read as a bigger excuse than it is.
  totalPrograms: 6,
  programUnit: "occupational-standard cluster",
  programNames: [
    "Computer Science & Technical Systems (KNQF Level 6)",
    "Digital Literacy & ICT Applications",
    "Communication, Work Ethics & Employability",
    "Entrepreneurial & Financial Management",
    "Supply Chain & Procurement Operations",
    "Office Administration & Support Services",
  ],
  unmappedWeight: 0,
  unmappedNote:
    "Whole clusters of the document have no counterpart in the ESCO-derived " +
    "taxonomy and so cannot be matched against posting demand: Supply Chain & " +
    "Procurement Operations, Office Administration & Support Services, and parts " +
    "of Entrepreneurial & Financial Management. They are taught; they simply " +
    "cannot be scored here. Because the source publishes no weights there is no " +
    "denominator for them to sit in, so unmappedWeight is 0 rather than an estimate.",
  coverageNote:
    "TVET CDACC competency standards at KNQF Level 6 — a vocational qualification, " +
    "not a university degree, so not comparable in level with Nigeria's B.Sc. or " +
    "Ethiopia's BSc exit exam. Scope is wider than computing: alongside the CS and " +
    "ICT units the source carries CDACC's cross-cutting employability, " +
    "communication, entrepreneurship and financial-management units, plus supply " +
    "chain and office administration. The source names skills but publishes no " +
    "hours or credits, so coverage is real but supply share and per-skill gap " +
    "scores are not computable and are shown as '—'.",
  curriculum: [
    // 1. Computer Science & Technical Systems Skills (Level 6)
    { skill: "Hardware architectures", weight: null, evidence: ["Hardware & Specs Verification — component identification, CPU architecture, memory modules, buses"] },
    { skill: "Operating systems", weight: null, evidence: ["System Operations — OS architecture analysis (monolithic, layered, client-server), partitioning, virtual memory page file configuration"] },
    { skill: "Java", weight: null, evidence: ["Java Development — syntax, Eclipse IDE setup, control flow, methods, parameter passing, method overloading"] },
    { skill: "Utilise object-oriented programming", weight: null, evidence: ["Java Development — OOP principles (Inheritance, Encapsulation, Abstraction, Polymorphism)"] },
    { skill: "Computer programming", weight: null, evidence: ["VB.NET Application Development — IDE controls, event handling, ADO.NET, application deployment"] },
    { skill: "Algorithms", weight: null, evidence: ["Data Structures & Algorithms — time/space complexity, linked lists, stacks, queues, linear/binary search, Bubble/Insertion/Selection sort"] },
    { skill: "Database", weight: null, evidence: ["Relational Database Management (RDBMS) — ER modeling, UML schema, normalization, relational algebra"] },
    { skill: "SQL", weight: null, evidence: ["SQL Operations — DDL (CREATE, ALTER, DROP), DML (INSERT, SELECT, UPDATE, DELETE), complex SQL JOINs"] },
    { skill: "MySQL", weight: null, evidence: ["RDBMS taught across SQL Server, MySQL and Oracle"] },
    { skill: "SQL Server", weight: null, evidence: ["RDBMS taught across SQL Server, MySQL and Oracle"] },
    { skill: "Oracle Relational Database", weight: null, evidence: ["RDBMS taught across SQL Server, MySQL and Oracle"] },
    { skill: "Database management systems", weight: null, evidence: ["Advanced DB Concepts — object-oriented databases, sparse/dense indexing, static/dynamic hashing, views, triggers, data warehousing"] },
    { skill: "Network Administration", weight: null, evidence: ["Networking & Data Communication — topologies, OSI model layers, IP addressing (Classes A/B/C, subnetting, APIPA), ping/tracert/nslookup/netstat"] },
    { skill: "Distributed computing", weight: null, evidence: ["Distributed Systems — layered/object-based/data-centered architectures, parallel processing, distributed file sharing and caching"] },
    { skill: "Python", weight: null, evidence: ["Artificial Intelligence & Python — Python setup, PEP 8 standards, Pandas, NumPy, Matplotlib"] },
    { skill: "Machine Learning", weight: null, evidence: ["Artificial Intelligence & Python — Scikit-Learn, Machine Learning models (K-NN, Naive Bayes)"] },
    { skill: "Artificial Intelligence", weight: null, evidence: ["Artificial Intelligence & Python — propositional and predicate logic"] },
    { skill: "Web programming", weight: null, evidence: ["Web Design & JavaScript — HTML5 markup, layout elements"] },
    { skill: "JavaScript", weight: null, evidence: ["Web Design & JavaScript — JavaScript DOM manipulation, event handling, jQuery library integration"] },
    { skill: "CSS", weight: null, evidence: ["Web Design & JavaScript — inline/external CSS styling"] },
    { skill: "Graphic Design", weight: null, evidence: ["Graphic Design — vector/raster graphics, typography, prepress design using Photoshop, Illustrator, InDesign, CorelDraw"] },
    // 2. Digital Literacy & ICT Applications
    { skill: "Office software", weight: null, evidence: ["Office Productivity Suite — word processing, spreadsheets, electronic presentations"] },
    { skill: "Cybersecurity", weight: null, evidence: ["Internet Services & Cybersecurity — cyber threat detection (Malware, Phishing, DDoS), password/biometric controls, data privacy legislation"] },
    // 3. Communication, Work Ethics & Employability Skills
    { skill: "Communication", weight: null, evidence: ["Communication Channels & Practice; Written & Group Communication — report writing, memos, group facilitation, active listening"] },
    { skill: "Customer Service", weight: null, evidence: ["Customer Care & Problem Solving — identifying customer needs, handling feedback, proactive outreach"] },
    // 4. Entrepreneurial & Financial Management Skills
    { skill: "Finance", weight: null, evidence: ["Financial Literacy — personal/business finance management, budget preparation, debt evaluation, savings, investment decisions"] },
  ],
};

// ─── Ghana ───────────────────────────────────────────────────────────────────
// NaCCA Senior High School curriculum, skills reference (public/data/ghana.pdf).
// Source: https://nacca.gov.gh/secondary-education-curriculum/
//
// PRESENCE-ONLY, and a LEVEL BELOW every other country here. This is SECONDARY
// education, not tertiary: Nigeria is a B.Sc. minimum standard, Ethiopia a BSc
// exit exam, Rwanda a TVET Level 5 certificate, Kenya a KNQF Level 6 vocational
// qualification. Ghana is what pupils study before any of those. Its coverage
// rate answers "how much of employer demand does school-leaver preparation
// touch?" — a genuinely different question from the other four, and low numbers
// here are expected rather than a finding about Ghanaian tertiary education.
//
// The document also spans the whole SHS curriculum (automotive, building,
// electrical, metal and wood technology, aviation, robotics, literature,
// mathematics), not just computing.
//
// Skills deliberately NOT asserted: no Data Analysis (SHS Mathematics teaches
// "statistical reasoning, data presentation, measures of central tendency" —
// school statistics, not the job-market competency); no Communication
// (Literature-in-English is literary analysis, not workplace communication); no
// Cybersecurity as a separate skill ("network security" appears only as a
// component of the networks topic and is already a surface form of Network
// Administration).

const GHANA: CountryCurriculum = {
  country: "Ghana",
  source: "NaCCA Senior High School curriculum — skills reference (nacca.gov.gh)",
  // No sourceFile: parsed from a supplied skills reference, not checked in.
  supplyUnit: "unweighted (skill named, emphasis not published)",
  weighting: "presence-only",
  granularity: "course",
  // SHS subject groups, not programmes — a Ghanaian SHS pupil does not enrol in
  // "Robotics" the way a Nigerian undergraduate enrols in a B.Sc.
  totalPrograms: 8,
  programUnit: "SHS subject group",
  programNames: [
    "Applied Technology",
    "Aviation & Aerospace Engineering",
    "Computing & ICT",
    "Design & Communication Technology",
    "Engineering & Manufacturing",
    "Robotics",
    "Literature-in-English",
    "Mathematics",
  ],
  unmappedWeight: 0,
  unmappedNote:
    "Most of this curriculum has no counterpart in the ESCO-derived taxonomy as " +
    "used here: automotive, building construction, electrical/electronic, metal " +
    "and wood technology, aviation and aerospace, technical drawing, " +
    "literature and school mathematics. Those subjects are taught and are real " +
    "supply; they simply do not resolve to skills our job-posting extractor " +
    "produces, so they cannot be scored. No weights are published, so there is no " +
    "denominator for them to occupy.",
  coverageNote:
    "SECONDARY education (NaCCA SHS), not tertiary — this is the level below " +
    "every other curriculum in this app, so its coverage of professional job " +
    "demand is not comparable with Nigeria's, Ethiopia's, Rwanda's or Kenya's and " +
    "a low rate here is expected. The source names skills per subject but " +
    "publishes no teaching hours, so supply share and per-skill gap scores are " +
    "not computable and render as '—'.",
  curriculum: [
    { skill: "Hardware architectures", weight: null, evidence: ["Computing & ICT — Data Storage & Hardware: memory hierarchy, data representation, computer hardware identification, assembly, software installation"] },
    { skill: "Network Administration", weight: null, evidence: ["Computing & ICT — Data Communication & Networks: guided/unguided transmission media, networking protocols, topology implementation, network security"] },
    { skill: "Office software", weight: null, evidence: ["Computing & ICT — Productivity Tools & Online Systems: essential office suites, document management, cloud storage"] },
    { skill: "Algorithms", weight: null, evidence: ["Computing & ICT — Algorithms & Programming Logic: pseudocode, flowcharts, data structures, algorithm complexity"] },
    { skill: "Web programming", weight: null, evidence: ["Computing & ICT — Application & Web Development: app development methodologies, frontend web design, backend web technologies"] },
    { skill: "Database", weight: null, evidence: ["Computing & ICT — Application & Web Development: relational database management"] },
    { skill: "CAD software", weight: null, evidence: ["Engineering & Manufacturing — Design & Rapid Prototyping: 3D modeling, CAD/CAM drawing for manufacture"] },
    { skill: "Embedded systems", weight: null, evidence: ["Engineering & Manufacturing — Automation & Embedded Systems: sensor/actuator integration, micro-controller embedded systems programming"] },
    { skill: "Robotics", weight: null, evidence: ["Robotics — robotic system principles, design methodologies, chassis assembly, embedded robot programming logic"] },
  ],
};

// ─── Senegal ─────────────────────────────────────────────────────────────────
// MFPA / METFP competency-based (APC) framework, BTS + C2i, with UNCHK
// (FORCE-N) digital training, as summarised in the "Integrated African
// Curriculum Skills Manifest".
//
// PROVENANCE: this is a SECONDARY summary, not the primary MFPA référentiel de
// compétences. It names the authority and qualification but reproduces no
// module list, no hours and no coefficients, so the evidence strings below are
// the summary's own wording rather than quotations from a ministry document.
// Replace with the primary référentiel when it can be obtained.
//
// PRESENCE-ONLY: no hours, credits or coefficients anywhere.
//
// Skills deliberately NOT asserted: no JavaScript and no CSS ("web technologies,
// frontend styling, backend logic" names no language — the same reason
// "client-side interactivity" is not JavaScript for Nigeria); no cloud vendor
// (AWS/Azure/GCP are never named, only "cloud resource usage").

const SENEGAL: CountryCurriculum = {
  country: "Senegal",
  source:
    "MFPA / METFP competency-based framework (APC) — BTS & C2i, with UNCHK FORCE-N digital training [secondary summary]",
  supplyUnit: "unweighted (skill named, emphasis not published)",
  weighting: "presence-only",
  granularity: "course",
  totalPrograms: 2,
  programUnit: "qualification",
  programNames: [
    "Brevet de Technicien Supérieur (BTS) Informatique",
    "Certificat Informatique et Internet (C2i)",
  ],
  unmappedWeight: 0,
  unmappedNote:
    "Named in the source but with no counterpart in the ESCO-derived taxonomy, " +
    "so unscoreable: teamwork, active listening, project-based problem solving " +
    "and professional compliance. These are also invisible on the demand side — " +
    "skills are extracted from posting titles and technology tags only, and no " +
    "African posting in the dataset carries 'teamwork' or 'problem solving' in " +
    "either field. Absence of a soft skill here is a measurement limit, not a " +
    "finding about Senegalese training.",
  coverageNote:
    "BTS (post-secondary technician) and C2i (digital literacy certificate) under " +
    "the MFPA competency-based framework — a vocational/technician level, not a " +
    "university degree. Parsed from a secondary summary rather than the primary " +
    "MFPA référentiel, and the summary publishes no hours or coefficients, so " +
    "coverage is real but supply share and per-skill gap scores are not computable " +
    "and show as '—'.",
  curriculum: [
    // A. Informatique & Digital Literacy (C2i & BT level)
    { skill: "Operating systems", weight: null, evidence: ["Hardware & Hardware Systems — operating system installation, file system organization"] },
    { skill: "Hardware architectures", weight: null, evidence: ["Hardware & Hardware Systems — peripheral management, hardware diagnostics"] },
    { skill: "Office software", weight: null, evidence: ["Software & Document Processing — word processing, spreadsheet analysis, electronic presentations, data formatting"] },
    { skill: "Network Administration", weight: null, evidence: ["Networking & Communication — network concepts, online collaboration tools"] },
    { skill: "Cloud technologies", weight: null, evidence: ["Networking & Communication — cloud resource usage"] },
    { skill: "Cybersecurity", weight: null, evidence: ["Cybersecurity & Digital Responsibility — digital security, threat mitigation"] },
    { skill: "Data protection", weight: null, evidence: ["Cybersecurity & Digital Responsibility — data protection, privacy compliance"] },
    // B. Applied Computer Science & Software Engineering (BTS / tertiary)
    { skill: "Utilise object-oriented programming", weight: null, evidence: ["Software Development & Logic — Object-Oriented Programming"] },
    { skill: "Java", weight: null, evidence: ["Software Development & Logic — Object-Oriented Programming (Java/Python)"] },
    { skill: "Python", weight: null, evidence: ["Software Development & Logic — Object-Oriented Programming (Java/Python)"] },
    { skill: "Algorithms", weight: null, evidence: ["Software Development & Logic — algorithmic thinking, data structures"] },
    { skill: "Database", weight: null, evidence: ["Database Management — relational database design, administrative data modeling"] },
    { skill: "SQL", weight: null, evidence: ["Database Management — SQL querying, data manipulation"] },
    { skill: "Web programming", weight: null, evidence: ["Web & Digital Commerce — web technologies, backend logic"] },
    { skill: "E-commerce systems", weight: null, evidence: ["Web & Digital Commerce — digital commerce workflows"] },
    // C. Employability, Management & Applied Technology
    { skill: "Digital Marketing", weight: null, evidence: ["Digital Commerce & Marketing — digital marketing strategies"] },
    { skill: "Project Management", weight: null, evidence: ["Digital Commerce & Marketing — online project management"] },
    { skill: "Customer Service", weight: null, evidence: ["Digital Commerce & Marketing — customer relations management"] },
    { skill: "Communication", weight: null, evidence: ["Workplace Ethics & Self-Management — technical report writing, active listening"] },
  ],
};

// ─── Côte d'Ivoire ───────────────────────────────────────────────────────────
// METFPA / DPFC competency-based (APC) framework and the Programme TICE, CQP /
// BT / BTS Informatique, as summarised in the same manifest.
//
// PROVENANCE: SECONDARY summary, not the primary METFPA programme. Same caveat
// as Senegal.
//
// PRESENCE-ONLY.
//
// Skills deliberately NOT asserted: no Accounting ("AI tool integration in
// project management and accounting" describes applying AI within accounting
// work, not teaching accounting); no Cybersecurity ("data confidentiality
// control" is a data-handling practice, not the security discipline — Data
// protection is asserted instead); no Java or Python (the source names
// "programming logic" and never a language).

// The app's canonical label for this country is "Ivory Coast" (lib/constants.ts),
// which is also what the Job rows carry. Keying this on "Côte d'Ivoire" would
// silently never match a posting.
const COTE_DIVOIRE: CountryCurriculum = {
  country: "Ivory Coast",
  source:
    "METFPA / DPFC competency-based framework (APC) & Programme TICE — CQP, BT & BTS Informatique [secondary summary]",
  supplyUnit: "unweighted (skill named, emphasis not published)",
  weighting: "presence-only",
  granularity: "course",
  totalPrograms: 3,
  programUnit: "qualification",
  programNames: [
    "Certificat de Qualification Professionnelle (CQP)",
    "Brevet de Technicien (BT) Informatique",
    "Brevet de Technicien Supérieur (BTS) Informatique",
  ],
  unmappedWeight: 0,
  unmappedNote:
    "Named but unscoreable: browser and web-navigation mechanics (hyperlink " +
    "navigation, URL search, online examination systems), preventive hardware " +
    "maintenance and cable work, and applied entrepreneurship (business plan " +
    "execution, project monitoring and evaluation) — none has a counterpart in " +
    "the taxonomy. 'Entrepreneurship' also appears in only 2 of 8,408 postings, " +
    "so it could not be scored even if it were in the taxonomy.",
  coverageNote:
    "CQP / BT / BTS under the METFPA competency-based framework — vocational and " +
    "technician qualifications, not university degrees. Parsed from a secondary " +
    "summary rather than the primary METFPA programme, and no hours or " +
    "coefficients are published, so supply share and per-skill gap scores are not " +
    "computable and show as '—'.",
  curriculum: [
    // A. Systems & Hardware Maintenance (TICE & technical secondary)
    { skill: "Hardware architectures", weight: null, evidence: ["Computer Systems Architecture — unité centrale components, input/output peripherals, expansion ports, system assembly"] },
    { skill: "Operating systems", weight: null, evidence: ["Operating System Administration — OS installation, partition formatting, folder hierarchy management, permissions"] },
    // B. Applied Computing & Web Technologies
    { skill: "Office software", weight: null, evidence: ["Office Suite Productivity — word processing (text capture, formatting, alignment), spreadsheet operations, digital document preparation"] },
    { skill: "Computer programming", weight: null, evidence: ["Software & Application Development — programming logic, application workflows"] },
    { skill: "Database", weight: null, evidence: ["Software & Application Development — database management"] },
    { skill: "Web programming", weight: null, evidence: ["Software & Application Development — web design"] },
    // C. Modern Professional & AI Integration Skills (ia360 / CCPID)
    { skill: "Artificial Intelligence", weight: null, evidence: ["Artificial Intelligence Workflows — prompt engineering, AI workflow structuring, AI tool integration"] },
    { skill: "Data protection", weight: null, evidence: ["Data Verification & Ethics — data confidentiality control, responsible usage of emerging technologies"] },
    { skill: "Project Management", weight: null, evidence: ["Applied Entrepreneurship & Management — project monitoring/evaluation"] },
    { skill: "Communication", weight: null, evidence: ["Applied Entrepreneurship & Management — workplace communication"] },
  ],
};

// ─── South Africa ────────────────────────────────────────────────────────────
// DBE National Curriculum Statement (NCS) Grades R–12 / CAPS, quality-assured by
// Umalusi, as summarised in the same manifest.
//
// PROVENANCE: SECONDARY summary, not the primary CAPS subject statements.
//
// SECONDARY education, like Ghana — DBE is the Department of BASIC Education and
// CAPS covers Grades R–12. This is the level below Nigeria's B.Sc., Ethiopia's
// BSc exit exam and the Rwandan/Kenyan/Senegalese/Ivorian TVET qualifications.
// South Africa also has by far the largest posting sample in this dataset, so a
// low coverage rate here will look dramatic; it is a statement about school
// leavers, not about South African universities or TVET colleges.
//
// Skills deliberately NOT asserted: no Python (IT teaches Delphi/Java only); no
// Microsoft Excel ("spreadsheet analysis (functions, formulas, charts)" names no
// product, as for Kenya); no Data Analysis (spreadsheet charts and school
// statistics are not the job-market competency, as for Ghana); no Software
// Testing ("software debugging" is not the QA discipline); no Digital Marketing
// (EMS names "marketing" generically, with no digital channel).

const SOUTH_AFRICA: CountryCurriculum = {
  country: "South Africa",
  source:
    "DBE National Curriculum Statement (NCS) Grades R–12 / CAPS, quality-assured by Umalusi [secondary summary]",
  supplyUnit: "unweighted (skill named, emphasis not published)",
  weighting: "presence-only",
  granularity: "course",
  // CAPS subject groups, not programmes — same as Ghana.
  totalPrograms: 9,
  programUnit: "CAPS subject group",
  programNames: [
    "Civil Technology",
    "Mechanical Technology",
    "Electrical Technology",
    "Engineering Graphics and Design",
    "Information Technology",
    "Computer Applications Technology",
    "Economic & Management Sciences / Accounting",
    "Agricultural & Hospitality Studies",
    "Physical Sciences & Mathematics",
  ],
  unmappedWeight: 0,
  unmappedNote:
    "Most of CAPS has no counterpart in the taxonomy and cannot be scored: civil " +
    "construction (site layout, concrete, brickwork, roofing, plumbing), " +
    "mechanical trades (engines, fuel injection, braking, bench fitting, lathe " +
    "turning, milling, welding), electrical installation wiring, agriculture and " +
    "animal husbandry, culinary and tourism, and school mathematics and physical " +
    "sciences. Welding appears in 1 of 8,408 postings and food safety in none, so " +
    "the trade subjects could not be scored from this posting sample regardless.",
  coverageNote:
    "SECONDARY education (DBE CAPS, Grades R–12) — the level below every tertiary " +
    "curriculum in this app, so its coverage of professional job demand is not " +
    "comparable with Nigeria's or Ethiopia's and a low rate is expected. South " +
    "Africa also has the largest posting sample here, which makes the contrast " +
    "sharper without making it a finding about South African tertiary education. " +
    "Parsed from a secondary summary; no teaching hours are published, so supply " +
    "share and per-skill gap scores are not computable and show as '—'.",
  curriculum: [
    // A. Technical & Engineering Sciences
    { skill: "Electronics", weight: null, evidence: ["Electrical Technology — PCB design, logic gates"] },
    { skill: "Embedded systems", weight: null, evidence: ["Electrical Technology — micro-controller programming"] },
    { skill: "CAD software", weight: null, evidence: ["Engineering Graphics and Design — orthographic projections, isometric drawing, mechanical assembly drawing, CAD software operations"] },
    // B. Information & Computer Technology
    { skill: "Utilise object-oriented programming", weight: null, evidence: ["Information Technology — Object-Oriented Programming (Delphi/Java)"] },
    { skill: "Java", weight: null, evidence: ["Information Technology — Object-Oriented Programming (Delphi/Java)"] },
    { skill: "Algorithms", weight: null, evidence: ["Information Technology — control flow, algorithms, arrays"] },
    { skill: "Database", weight: null, evidence: ["Information Technology — relational databases; Computer Applications Technology — database management"] },
    { skill: "SQL", weight: null, evidence: ["Information Technology — relational databases (SQL)"] },
    { skill: "Network Administration", weight: null, evidence: ["Information Technology — network design (LAN/WAN)"] },
    { skill: "Office software", weight: null, evidence: ["Computer Applications Technology — word processing, spreadsheet analysis (functions, formulas, charts)"] },
    { skill: "Cloud technologies", weight: null, evidence: ["Computer Applications Technology — cloud computing"] },
    { skill: "Cybersecurity", weight: null, evidence: ["Computer Applications Technology — cybersecurity awareness (awareness level, not the professional discipline)"] },
    // C. Economic Management
    { skill: "Accounting", weight: null, evidence: ["EMS & Accounting — financial recording, general ledgers, balance sheets"] },
    { skill: "Finance", weight: null, evidence: ["EMS & Accounting — cash flow; Mathematics — applied finance"] },
  ],
};

export const COUNTRY_CURRICULA: Record<string, CountryCurriculum> = {
  Nigeria: NIGERIA,
  Ethiopia: ETHIOPIA,
  Rwanda: RWANDA,
  Kenya: KENYA,
  Ghana: GHANA,
  Senegal: SENEGAL,
  "Ivory Coast": COTE_DIVOIRE,
  "South Africa": SOUTH_AFRICA,
};

export function hasSyllabus(country: string): boolean {
  return country in COUNTRY_CURRICULA;
}

/**
 * Denominator that turns a raw weight into a supply share. Includes weight the
 * taxonomy cannot map, so shares reflect the whole source document rather than
 * only its convenient parts.
 */
export function totalSupplyWeight(curriculum: CountryCurriculum): number {
  return (
    curriculum.curriculum.reduce((sum, e) => sum + (e.weight ?? 0), 0) +
    curriculum.unmappedWeight
  );
}

/**
 * Curriculum presence for a canonical skill name.
 *
 * `weight` is raw supply in the country's own unit; divide by totalSupplyWeight()
 * for a share comparable with a skill's share of posting demand.
 * `programCoverage` ("how broadly is this taught", 0-100 of the country's
 * programmes) is only meaningful for programme-granularity sources and is null
 * otherwise. It is NOT commensurable with demand share — never subtract it.
 */
export function getCurriculumCoverage(
  skillName: string,
  curriculum: CountryCurriculum,
): { programCoverage: number | null; weight: number | null; present: boolean; evidence: string[] } {
  const entry = curriculum.curriculum.find(
    (e) => e.skill.toLowerCase() === skillName.toLowerCase(),
  );
  // present=false means absent from the curriculum; weight=null with present=true
  // means named but unweighted. Collapsing those two into 0 is the whole bug
  // this distinction exists to prevent.
  if (!entry) return { programCoverage: null, weight: 0, present: false, evidence: [] };
  return {
    programCoverage: programCoverageOf(entry, curriculum),
    weight: entry.weight,
    present: true,
    evidence: entry.evidence,
  };
}

export function programCoverageOf(
  entry: CurriculumEntry,
  curriculum: CountryCurriculum,
): number | null {
  if (curriculum.granularity !== "programme") return null;
  return Math.round((entry.evidence.length / curriculum.totalPrograms) * 100);
}

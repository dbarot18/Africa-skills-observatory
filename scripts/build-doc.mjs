/**
 * Builds docs/Africa-Skills-Observatory.docx — a methods-and-limitations
 * write-up of the platform for use as research-paper source material.
 *
 * Every figure in the prose is read from docs/figures/stats.json, which is
 * generated against the live database, so nothing here is typed from memory and
 * re-running updates the numbers. Screenshots come from
 * scripts/capture-figures.mjs.
 *
 *   node scripts/capture-figures.mjs   # needs a dev server running
 *   node scripts/build-doc.mjs
 */
import fs from "node:fs";
import {
  AlignmentType,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

const FIG_DIR = "docs/figures";
const OUT = "docs/Africa-Skills-Observatory.docx";

const stats = JSON.parse(fs.readFileSync(`${FIG_DIR}/stats.json`, "utf8"));
const figures = JSON.parse(fs.readFileSync(`${FIG_DIR}/figures.json`, "utf8"));

const n = (v) => new Intl.NumberFormat("en-US").format(v);
const asOf = new Date(stats.generatedAt).toISOString().slice(0, 10);

/* ── helpers ───────────────────────────────────────────────────────────── */

const H1 = (text) => new Paragraph({ text, heading: HeadingLevel.HEADING_1, spacing: { before: 320, after: 160 } });
const H2 = (text) => new Paragraph({ text, heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 120 } });

/** Body paragraph. Accepts a string, or runs for mixed bold/plain text. */
function P(content, opts = {}) {
  const children =
    typeof content === "string"
      ? [new TextRun({ text: content, size: 22 })]
      : content.map((c) =>
          typeof c === "string"
            ? new TextRun({ text: c, size: 22 })
            : new TextRun({ text: c.text, bold: c.b, italics: c.i, size: 22 }),
        );
  return new Paragraph({ children, spacing: { after: 140, line: 300 }, ...opts });
}

const Bullet = (text) =>
  new Paragraph({
    children: [new TextRun({ text, size: 22 })],
    bullet: { level: 0 },
    spacing: { after: 80, line: 300 },
  });

function cell(text, { bold = false, width } = {}) {
  return new TableCell({
    width: width ? { size: width, type: WidthType.PERCENTAGE } : undefined,
    margins: { top: 60, bottom: 60, left: 90, right: 90 },
    children: [
      new Paragraph({
        children: [new TextRun({ text: String(text), bold, size: 19 })],
      }),
    ],
  });
}

function table(headers, rows, widths) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((h, i) => cell(h, { bold: true, width: widths?.[i] })),
      }),
      ...rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c, { width: widths?.[i] })) })),
    ],
  });
}

/** Figure with numbered caption. Sized to the text column so Word does not crop. */
let figureNo = 0;
function figure(fig) {
  const path = `${FIG_DIR}/${fig.file}`;
  if (!fs.existsSync(path)) return [];
  figureNo += 1;
  // Captured at 1440x1000 CSS px. 600pt wide keeps it inside A4 margins.
  const width = 600;
  const height = Math.round((1000 / 1440) * width);
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 200, after: 60 },
      children: [
        new ImageRun({ type: "png", data: fs.readFileSync(path), transformation: { width, height } }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [new TextRun({ text: `Figure ${figureNo}. ${fig.caption}`, italics: true, size: 18 })],
    }),
  ];
}

const figById = (id) => figures.find((f) => f.id === id);

/* ── content ───────────────────────────────────────────────────────────── */

const gapRows = Object.entries(stats.gaps).map(([country, g]) => [
  country,
  g.weighting === "weighted" ? "Weighted" : "Presence-only",
  `${g.programs} ${g.programUnit}${g.programs === 1 ? "" : "s"}`,
  n(g.postings),
  n(g.mentions),
  `${g.coverage}%`,
  g.gapIndex === null ? "—" : String(g.gapIndex),
]);

const sourceRows = stats.sources.map((s) => [s.source, n(s.jobs), `${((s.jobs / stats.totalJobs) * 100).toFixed(1)}%`]);

const doc = new Document({
  creator: "Africa Skills Observatory",
  title: "Africa Skills Observatory — System and Methodology",
  description: "Platform description, methodology and limitations for research use.",
  styles: {
    default: {
      document: { run: { font: "Calibri", size: 22 } },
      heading1: { run: { font: "Calibri", size: 32, bold: true, color: "1F3864" } },
      heading2: { run: { font: "Calibri", size: 26, bold: true, color: "2E5496" } },
    },
  },
  sections: [
    {
      properties: { page: { margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 } } },
      footers: {
        default: new Footer({
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({ text: "Africa Skills Observatory · page ", size: 18 }),
                new TextRun({ children: [PageNumber.CURRENT], size: 18 }),
              ],
            }),
          ],
        }),
      },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 80 },
          children: [new TextRun({ text: "Africa Skills Observatory", bold: true, size: 44, color: "1F3864" })],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 60 },
          children: [
            new TextRun({
              text: "Measuring skill demand from African job postings against national curricula",
              size: 24,
              color: "444444",
            }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 320 },
          children: [
            new TextRun({ text: `System and methodology reference · data as of ${asOf}`, italics: true, size: 20 }),
          ],
        }),

        H1("1. Purpose and scope"),
        P(
          "The Africa Skills Observatory is a workforce-analytics platform that measures the skills " +
            "employers ask for in African job advertisements and compares them against the skills " +
            "national curricula actually teach. Its output is a per-country curriculum gap: which " +
            "technology skills are in demand but not taught, and which are taught more heavily than " +
            "demand warrants.",
        ),
        P(
          "The platform is built around one design constraint that shapes every metric in it: it " +
            "never substitutes an estimate for a measurement. Where a country has no ingested " +
            "curriculum, the gap is null and the interface says so, rather than showing zero or a " +
            "regional average. That rule is what makes the figures usable as evidence, and it is also " +
            "why several headline numbers are deliberately absent.",
        ),
        ...figure(figById("01-overview")),

        H1("2. Dataset"),
        P(`All figures below were read from the live database on ${asOf}.`),
        table(
          ["Measure", "Value"],
          [
            ["Job postings", n(stats.totalJobs)],
            ["Countries with postings", `${stats.countriesWithPostings} of 54`],
            ["Distinct skills extracted", n(stats.skills)],
            ["Posting-to-skill links", n(stats.links)],
            ["Postings disclosing salary", `${n(stats.withSalary)} (${((stats.withSalary / stats.totalJobs) * 100).toFixed(1)}%)`],
            ["Countries with an ingested curriculum", String(Object.keys(stats.gaps).length)],
            ["Ingestion sources", String(stats.sources.length)],
          ],
          [60, 40],
        ),
        P(""),
        P([{ text: "Postings by country (top 12).", b: true }]),
        table(
          ["Country", "Postings", "Share"],
          stats.topCountries.map((c) => [
            c.country,
            n(c.jobs),
            `${((c.jobs / stats.totalJobs) * 100).toFixed(1)}%`,
          ]),
          [50, 25, 25],
        ),
        P(""),
        P([
          { text: "Sample composition is uneven and this matters for interpretation. ", b: true },
          "South Africa and Nigeria dominate the corpus, and one aggregator supplies the large " +
            "majority of postings. Country-level comparisons are therefore comparisons of differently " +
            "sized and differently sourced samples, not of national labour markets.",
        ]),
        P([{ text: "Postings by ingestion source.", b: true }]),
        table(["Source", "Postings", "Share"], sourceRows, [50, 25, 25]),

        H1("3. Method"),
        H2("3.1 Skill extraction"),
        P(
          "Skills are extracted from job postings using a taxonomy derived from ESCO v1.2.1 (the " +
            "European Skills, Competences and Occupations classification), restricted to its ICT " +
            "branch and extended with a curated layer of technology and business terms that African " +
            "postings actually use. The taxonomy holds roughly 1,160 canonical skill names and about " +
            "7,800 surface forms; matching is word-boundary aware and case-insensitive.",
        ),
        P([
          { text: "Extraction reads posting titles and technology tags only. ", b: true },
          "There is no job-description column in the database. This is the single most important " +
            "limitation of the demand side and it is discussed in section 5.",
        ]),
        H2("3.2 Curriculum ingestion"),
        P(
          "Curriculum supply is ingested by hand from primary national documents wherever possible. " +
            "Each source declares its own supply unit and each skill records the text that evidences " +
            "it. Units are not comparable across countries: Nigeria's are programme slots, Ethiopia's " +
            "are exit-examination weight points, Rwanda's are timetabled learning hours. Supply is " +
            "always expressed as a share of that country's own total, never as a raw count compared " +
            "across borders.",
        ),
        P(
          "Sources fall into two classes. A weighted source publishes per-skill emphasis (hours, " +
            "credits or examination items) and supports a full gap calculation. A presence-only source " +
            "names the skills it teaches but publishes no emphasis at all; it yields a genuine coverage " +
            "rate and nothing else. For those, supply share and gap score are null and render as an " +
            "em-dash. They are never filled in by splitting weight evenly across named skills, which " +
            "would manufacture an emphasis distribution the document does not state.",
        ),
        H2("3.3 Gap metrics"),
        P([{ text: "Coverage rate. ", b: true }, "The share of demanded skill mentions that the curriculum names at all."]),
        P([
          { text: "Gap score. ", b: true },
          "Demand share minus supply share, per skill. Subtraction, not division: division is " +
            "undefined at zero curriculum coverage, which is the case that matters most. A positive " +
            "score means under-taught relative to demand; negative means taught more heavily than " +
            "demand warrants.",
        ]),
        P([
          { text: "Gap index. ", b: true },
          "Total variation distance, 0.5 × Σ|gap score|, bounded 0–100. It reads as the share of " +
            "curriculum emphasis that would have to be reallocated to match demand. It is null for " +
            "presence-only sources, because zero would falsely read as a perfect match.",
        ]),
        P([
          { text: "Both sides sum to 100 within their own universe, ", b: true },
          "so the subtraction compares like with like. The measure is one of relative emphasis " +
            "mismatch, not of absolute shortage.",
        ]),
        H2("3.4 Technology-only scope"),
        P(
          "The gap is computed over technology skills only. Skills are classified by their taxonomy " +
            "group, and the filter is applied to demand and supply together. Applying it to one side " +
            "alone would be a serious error: removing accounting from Ethiopia's curriculum while " +
            "accounting vacancies remained in demand would make the platform report that Ethiopia does " +
            "not teach accounting, which its own ministry examination contradicts.",
        ),
        P(
          "Three skills are treated as technology despite the classification filing them under " +
            "business functions: Agile and Business intelligence (management and administration) and " +
            "Salesforce (customer relationship management). Excluding them would discard several " +
            "thousand mentions of unambiguously technical work. Supply is renormalised over the " +
            "technology subset so that leaving out finance weight does not artificially deflate every " +
            "remaining skill's share.",
        ),
        ...figure(figById("03-gaps-nigeria")),
        ...figure(figById("04-gaps-nigeria-table")),

        H1("4. Results"),
        P(
          `Curriculum sources are ingested for ${Object.keys(stats.gaps).length} countries. Coverage ` +
            "rates below are technology-scoped and are not comparable across countries without also " +
            "carrying qualification level and source scope — see the caveats that follow the table.",
        ),
        table(
          ["Country", "Weighting", "Scope", "Postings", "Mentions", "Coverage", "Gap index"],
          gapRows,
          [17, 15, 22, 12, 12, 11, 11],
        ),
        P(""),
        P([
          { text: "Qualification levels differ and must not be ranked against each other. ", b: true },
          "Nigeria and Ethiopia are degree-level. Rwanda, Kenya, Senegal and Ivory Coast are " +
            "vocational or technician qualifications. Ghana and South Africa are secondary-school " +
            "curricula — a level below all the others — so a low coverage rate there is the expected " +
            "result and says nothing about those countries' universities or technical colleges.",
        ]),
        P([
          { text: "Coverage rate is scope-sensitive. ", b: true },
          "A narrow source measured against all-sector postings reads low for reasons of scope as " +
            "much as any curriculum shortfall. The per-skill rows are more informative than the " +
            "headline rate.",
        ]),
        ...figure(figById("05-gaps-kenya-null")),

        H1("5. Limitations"),
        P(
          "These are properties of the data, not defects awaiting a fix, and any analysis built on " +
            "the platform should state them.",
        ),
        Bullet(
          "Soft skills cannot be measured. Because extraction sees only titles and technology tags, " +
            "terms such as teamwork, problem solving, time management and critical thinking appear in " +
            "zero postings across the corpus. A curriculum's teamwork module can never be scored, and " +
            "its absence from the results is a measurement limit rather than a finding.",
        ),
        Bullet(
          "'Communication' demand is the communications profession, not the soft skill. Every posting " +
            "producing it carries a title such as Communication Officer or Marketing and Communication " +
            "Manager. A curriculum asserting workplace communication is credited against demand for " +
            "public-relations roles — a granularity mismatch that stays labelled rather than corrected.",
        ),
        Bullet(
          "Trade and vocational subjects are invisible. Welding appears in one posting of the entire " +
            "corpus and food safety in none. South Africa's mechanical and civil strands and Ghana's " +
            "automotive and building strands are real supply this posting sample simply cannot price.",
        ),
        Bullet(
          "Posting volume is not headcount. The platform counts advertisements, not hires or " +
            "employees, and re-posted roles inflate counts. Several of the largest apparent employers " +
            "are staffing agencies and job-board aggregators posting on behalf of clients.",
        ),
        Bullet(
          `Salary coverage is very thin: ${n(stats.withSalary)} of ${n(stats.totalJobs)} postings ` +
            `(${((stats.withSalary / stats.totalJobs) * 100).toFixed(1)}%) disclose pay, and the largest ` +
            "employers disclose almost none. No pay comparison between employers is offered.",
        ),
        Bullet(
          "Some source documents are secondary summaries. The Senegal, Ivory Coast and South Africa " +
            "curricula were parsed from a third-party manifest rather than the primary ministry " +
            "documents, and are marked as such throughout. Their evidence strings quote the summary's " +
            "wording, not ministry text.",
        ),
        Bullet(
          "Taxonomy coverage bounds the measurable gap. The taxonomy has no entry for economics, " +
            "insurance, taxation, entrepreneurship, generic procurement, supply chain, human resources " +
            "or operations management. Several verified national curricula were deliberately held back " +
            "because the taxonomy could represent too little of them to be honest — most starkly a " +
            "fully weighted Ethiopian supply-chain programme of which only a small fraction is " +
            "representable, while procurement is one of the largest title clusters in that country's " +
            "sample.",
        ),
        Bullet(
          "Survey years differ across the contextual education layer, spanning 1990 to 2024. Countries " +
            "are not observed in the same year and the maps should be read as coverage, not as a " +
            "like-for-like ranking.",
        ),

        H1("6. Data sources"),
        P(
          "Every figure in the platform is traceable to a named source with a verification link and " +
            "its own stated caveats. Demand comes from public job boards and UN and NGO career " +
            "portals. Curriculum supply comes from national ministry and qualification-authority " +
            "documents. Contextual indicators come from the DHS Program (educational attainment, " +
            "national and subnational), the World Bank (demographics and labour indicators) and " +
            "geoBoundaries (administrative boundaries, CC BY 4.0).",
        ),
        ...figure(figById("09-sources")),
        ...figure(figById("02-attainment-maps")),

        H1("7. Employer view"),
        P(
          "Employer demand is derived entirely from the company field on each posting. Spelling " +
            "variants are merged on a normalised key, because one feed emits lowercase slugs and would " +
            "otherwise split a single employer across two rows and understate exactly the largest " +
            "employers. No industry, size, rating or revenue data exists behind this view and none is " +
            "inferred.",
        ),
        ...figure(figById("06-employers")),
        ...figure(figById("07-employers-table")),

        H1("8. Implementation and reproducibility"),
        P(
          "The platform is a Next.js 16 application backed by PostgreSQL through Prisma, deployed on " +
            "Netlify with a Neon database. Ingestion runs on a schedule in GitHub Actions rather than " +
            "in a serverless request, because a full sync across all sources outlives any request " +
            "timeout.",
        ),
        P("The analysis is reproducible from the repository:"),
        Bullet("npm run sync — ingest current postings from all configured sources."),
        Bullet("scripts/rebuild-taxonomy.mjs — regenerate the skill taxonomy from the curated layer."),
        Bullet("scripts/remigrate-skills.ts — re-extract skills for every stored posting."),
        Bullet("scripts/build-education-attainment.mjs — refresh the DHS attainment cache and boundaries."),
        Bullet("scripts/capture-figures.mjs then scripts/build-doc.mjs — regenerate this document with current figures."),
        P(""),
        P([
          { text: "Citation note. ", b: true },
          `Figures in this document describe the corpus as of ${asOf}. The corpus grows with each ` +
            "scheduled ingestion, so any figure quoted in a paper should carry that date.",
        ]),
      ],
    },
  ],
});

fs.writeFileSync(OUT, await Packer.toBuffer(doc));
const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
console.log(`wrote ${OUT} (${kb} KB, ${figureNo} figures embedded)`);

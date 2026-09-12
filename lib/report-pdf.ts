import PDFDocument from "pdfkit";
import type { DashboardData } from "@/lib/dashboard-data";
import type { ReportImages } from "@/lib/report-screenshots";
import { formatList } from "@/lib/curriculum-countries";
import {
  curriculumParagraph,
  demandMixParagraph,
  geographyParagraph,
  introParagraphs,
  keyFindings,
  limitsParagraph,
  plural,
  sourcesParagraph,
  topSkillsParagraph,
} from "@/lib/report-narrative";

const PAGE_MARGIN = 50;

/** Sentence-cases a source-supplied noun for use as a KPI label. */
function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const INK = "#0f172a";
const MUTED = "#64748b";
const FAINT = "#94a3b8";
const ACCENT = "#2563eb";
const BORDER = "#e2e8f0";
const STRIPE = "#f8fafc";
const IMAGE_MAX_HEIGHT = 230;
// sectionTitle no longer reserves room for a following image. Each heading is
// now followed by its explanatory paragraph, and asking to keep heading +
// paragraph + a full-height chart together demanded more than a page held,
// which is what pushed headings onto pages of their own.

function contentWidth(doc: PDFKit.PDFDocument) {
  return doc.page.width - PAGE_MARGIN * 2;
}

/**
 * Breaks to a new page when `needed` will not fit.
 *
 * The `doc.y > PAGE_MARGIN` guard is what stops blank pages. Without it, a
 * request for more space than a WHOLE page holds — a tall chart, or a heading
 * plus its image — breaks to a fresh page, finds it still does not fit, and
 * breaks again, leaving the page it just started completely empty. At the top
 * of a page there is no more room to be had, so the content is placed and
 * allowed to run on instead.
 */
function ensureSpace(doc: PDFKit.PDFDocument, needed: number) {
  const bottom = doc.page.height - PAGE_MARGIN;
  const atPageTop = doc.y <= PAGE_MARGIN + 1;
  if (doc.y + needed > bottom && !atPageTop) {
    doc.addPage();
  }
}

/**
 * Body copy. The report was almost entirely figures and screenshots, which left
 * the reader to infer what each table meant; these paragraphs carry the reading
 * of it, and every one is composed from the data in lib/report-narrative.ts.
 */
function paragraph(doc: PDFKit.PDFDocument, text: string, options: { size?: number } = {}) {
  const size = options.size ?? 9.5;
  const width = contentWidth(doc);
  doc.fontSize(size).font("Helvetica").fillColor(MUTED);
  // Measure before placing: a paragraph that would be split across a page break
  // mid-sentence moves whole, and heightOfString is the only way to know.
  ensureSpace(doc, doc.heightOfString(text, { width }) + 6);
  doc.text(text, PAGE_MARGIN, doc.y, { width, align: "left" });
  doc.moveDown(0.7);
}

/** A short bulleted list — used for the findings, which are one line each. */
function bullets(doc: PDFKit.PDFDocument, items: string[]) {
  if (items.length === 0) return;
  const width = contentWidth(doc) - 14;
  doc.fontSize(9.5).font("Helvetica");
  items.forEach((item) => {
    ensureSpace(doc, doc.heightOfString(item, { width }) + 8);
    const y = doc.y;
    doc.circle(PAGE_MARGIN + 3, y + 5, 1.8).fill(ACCENT);
    doc.fillColor(MUTED).text(item, PAGE_MARGIN + 14, y, { width });
    doc.moveDown(0.45);
  });
  doc.moveDown(0.35);
}

function sectionTitle(doc: PDFKit.PDFDocument, title: string, followingSpace = 0) {
  // Reserve room for the title plus whatever comes right after it (e.g. a
  // chart image), so the heading doesn't get orphaned at the bottom of a page.
  ensureSpace(doc, 40 + followingSpace);
  doc.moveDown(0.6);
  doc
    .fontSize(13)
    .fillColor(INK)
    .font("Helvetica-Bold")
    .text(title, PAGE_MARGIN, doc.y, { continued: false });
  const lineY = doc.y + 4;
  doc
    .moveTo(PAGE_MARGIN, lineY)
    .lineTo(PAGE_MARGIN + contentWidth(doc), lineY)
    .lineWidth(1)
    .strokeColor(ACCENT)
    .stroke();
  doc.moveDown(0.8);
  doc.font("Helvetica");
}

// PNG IHDR chunk stores width/height as big-endian uint32s at fixed offsets —
// reading them directly avoids depending on pdfkit's untyped openImage API.
function pngDimensions(buffer: Buffer): { width: number; height: number } {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function addImage(
  doc: PDFKit.PDFDocument,
  image: Buffer | undefined,
  options: { caption?: string; maxHeight?: number } = {},
) {
  if (!image) return;
  const maxHeight = options.maxHeight ?? IMAGE_MAX_HEIGHT;
  const boxWidth = contentWidth(doc);

  ensureSpace(doc, maxHeight + 40);

  const { width: imgWidth, height: imgHeight } = pngDimensions(image);
  const scale = Math.min(boxWidth / imgWidth, maxHeight / imgHeight);
  const drawWidth = imgWidth * scale;
  const drawHeight = imgHeight * scale;
  const x = PAGE_MARGIN + (boxWidth - drawWidth) / 2;
  const y = doc.y;

  doc
    .roundedRect(x - 1, y - 1, drawWidth + 2, drawHeight + 2, 4)
    .strokeColor(BORDER)
    .lineWidth(1)
    .stroke();
  doc.image(image, x, y, { width: drawWidth, height: drawHeight });
  doc.y = y + drawHeight + 6;

  if (options.caption) {
    doc
      .fontSize(8)
      .fillColor(FAINT)
      .font("Helvetica-Oblique")
      .text(options.caption, PAGE_MARGIN, doc.y, { width: boxWidth, align: "center" });
    doc.font("Helvetica");
  }
  doc.moveDown(0.8);
}

function drawTable(
  doc: PDFKit.PDFDocument,
  columns: { label: string; width: number; align?: "left" | "right" }[],
  rows: string[][],
) {
  const rowHeight = 22;
  const tableX = PAGE_MARGIN;
  const tableWidth = columns.reduce((sum, c) => sum + c.width, 0);

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(tableX, y, tableWidth, rowHeight).fill(INK);
    let x = tableX;
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#ffffff");
    columns.forEach((col) => {
      doc.text(col.label, x + 8, y + 7, {
        width: col.width - 16,
        align: col.align ?? "left",
      });
      x += col.width;
    });
    doc.y = y + rowHeight;
  };

  ensureSpace(doc, rowHeight * 2);
  drawHeader();

  doc.font("Helvetica").fontSize(9.5);
  rows.forEach((row, i) => {
    if (doc.y + rowHeight > doc.page.height - PAGE_MARGIN) {
      doc.addPage();
      drawHeader();
      doc.font("Helvetica").fontSize(9.5);
    }
    const y = doc.y;
    if (i % 2 === 1) {
      doc.rect(tableX, y, tableWidth, rowHeight).fill(STRIPE);
    }
    doc.strokeColor(BORDER).lineWidth(0.5);
    doc.rect(tableX, y, tableWidth, rowHeight).stroke();

    let x = tableX;
    columns.forEach((col, colIndex) => {
      doc.fillColor("#334155").text(row[colIndex] ?? "", x + 8, y + 6.5, {
        width: col.width - 16,
        align: col.align ?? "left",
      });
      x += col.width;
    });
    doc.y = y + rowHeight;
  });

  doc.moveDown(1);
}

function kpiGrid(doc: PDFKit.PDFDocument, items: { label: string; value: string }[]) {
  const colWidth = contentWidth(doc) / 2;
  const rowHeight = 40;
  const startX = PAGE_MARGIN;

  for (let i = 0; i < items.length; i += 2) {
    ensureSpace(doc, rowHeight);
    const y = doc.y;
    const pair = items.slice(i, i + 2);

    pair.forEach((item, idx) => {
      const x = startX + idx * colWidth;
      doc.roundedRect(x, y, colWidth - 12, rowHeight - 8, 4).fillAndStroke(STRIPE, BORDER);
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(item.label.toUpperCase(), x + 12, y + 8, { width: colWidth - 36 });
      doc
        .font("Helvetica-Bold")
        .fontSize(13)
        .fillColor(INK)
        .text(item.value, x + 12, y + 20, { width: colWidth - 36 });
    });

    doc.y = y + rowHeight;
  }
  doc.moveDown(0.5);
}

export async function generatePdfReport(
  data: DashboardData,
  country: string,
  images: ReportImages = {},
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: PAGE_MARGIN, bufferPages: true, size: "A4" });
    const chunks: Buffer[] = [];

    doc.on("data", (chunk) => chunks.push(chunk as Buffer));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const generatedAt = new Date();

    // --- Header band ---
    doc.rect(0, 0, doc.page.width, 110).fill(INK);
    doc
      .fontSize(22)
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .text("Skills Observatory", PAGE_MARGIN, 32);
    doc
      .fontSize(11)
      .fillColor("#cbd5e1")
      .font("Helvetica")
      .text("Africa Workforce Insights — Analytics Report", PAGE_MARGIN, 60);
    doc
      .fontSize(9)
      .fillColor("#94a3b8")
      .text(`Country filter: ${country}  |  Generated: ${generatedAt.toLocaleString()}`, PAGE_MARGIN, 80);

    doc.y = 130;

    // --- What this report is ---
    // Before any figure: a reader opening the PDF cold needs to know what was
    // measured and over what, or the tables below are just numbers.
    sectionTitle(doc, "About This Report");
    introParagraphs(data, country).forEach((text) => paragraph(doc, text));

    // --- Key findings ---
    const findings = keyFindings(data, country);
    if (findings.length > 0) {
      sectionTitle(doc, "Key Findings");
      bullets(doc, findings);
    }

    // --- Executive summary ---
    sectionTitle(doc, "Headline Figures");
    paragraph(
      doc,
      `The six figures below are the report in summary. Each is repeated with its supporting detail ` +
        `in the sections that follow, where the caveats that govern it are stated alongside it.`,
    );
    kpiGrid(doc, [
      { label: "Total job postings", value: data.kpis.totalJobs.toLocaleString() },
      { label: "Unique companies", value: data.kpis.uniqueCompanies.toLocaleString() },
      { label: "In-demand skills tracked", value: data.kpis.inDemandSkills.toLocaleString() },
      {
        label: "Average salary (USD)",
        value: data.kpis.avgSalaryUsd > 0 ? `$${data.kpis.avgSalaryUsd.toLocaleString()}` : "N/A",
      },
      {
        label: "Curriculum gap",
        value:
          data.kpis.curriculumGapPct == null
            ? "No curriculum data"
            : `${data.kpis.curriculumGapPct}%`,
      },
      {
        label: "30-day job growth",
        value: data.kpis.growthPct == null ? "n/a" : `${data.kpis.growthPct}%`,
      },
    ]);

    // --- How to read this / limits ---
    sectionTitle(doc, "What This Data Can And Cannot Show");
    paragraph(doc, limitsParagraph(data));

    // --- Top skills ---
    sectionTitle(doc, "Top In-Demand Skills");
    paragraph(doc, topSkillsParagraph(data));
    addImage(doc, images["top-skills"], { caption: "Share of demand by skill (last 30 days)." });
    drawTable(
      doc,
      [
        { label: "#", width: 30 },
        { label: "Skill", width: contentWidth(doc) - 30 - 90 - 90 },
        { label: "Demand", width: 90, align: "right" },
        { label: "Mentions", width: 90, align: "right" },
      ],
      data.topSkills
        .slice(0, 10)
        .map((skill, i) => [String(i + 1), skill.name, `${skill.demandPct}%`, skill.mentions.toLocaleString()]),
    );

    // --- Demand mix ---
    sectionTitle(doc, "Skill Demand by Category");
    paragraph(doc, demandMixParagraph(data));
    addImage(doc, images["demand-mix"], {
      caption: "Share of categorized skill demand in job postings. Demand only — not a gap.",
    });
    kpiGrid(doc, [
      { label: "Technical", value: `${data.demandMix.technical}%` },
      { label: "Digital", value: `${data.demandMix.digital}%` },
      { label: "Soft skills", value: `${data.demandMix.soft}%` },
      { label: "Business", value: `${data.demandMix.business}%` },
    ]);

    // --- Curriculum gap (only where a curriculum exists) ---
    sectionTitle(doc, "Curriculum Gap");
    // One paragraph for both branches: "there is a gap and here is how to read
    // it" and "there is no curriculum, so the gap is unknown" are both
    // explanations the reader needs, and neither is a footnote to the other.
    paragraph(doc, curriculumParagraph(data));
    if (data.syllabusGap) {
      const sg = data.syllabusGap;
      kpiGrid(doc, [
        { label: "Curriculum coverage", value: `${sg.coverageRate}%` },
        { label: "Curriculum gap", value: `${sg.gapRate}%` },
        // Label comes from the source: "programmes" is wrong for school subject
        // groups and competency-standard clusters.
        {
          label: capitalize(
            sg.totalPrograms === 1
              ? sg.programUnit
              : (sg.programUnitPlural ?? `${sg.programUnit}s`),
          ),
          value: String(sg.totalPrograms),
        },
        { label: "Supply unit", value: `${sg.supplyUnit} (${sg.granularity}-level)` },
      ]);
      // Provenance ships WITH the figures rather than in an appendix: which
      // document, which programmes, and against how many mentions. The reading
      // of the numbers is in the paragraph above; this is the evidence for them.
      paragraph(
        doc,
        `Source: ${sg.source}${sg.sourceFiles?.length ? ` (${sg.sourceFiles.join(", ")})` : ""} — ` +
          `${formatList([...sg.programNames])}. Supply is a skill's share of this source's total ` +
          `${sg.supplyUnit}; demand is its share of ${sg.totalMentions.toLocaleString()} skill ` +
          `mentions across ${data.meta.totalJobs.toLocaleString()} ${sg.country} postings in every ` +
          `sector.`,
        { size: 9 },
      );
      drawTable(
        doc,
        [
          { label: "Skill", width: contentWidth(doc) - 100 - 100 - 100 },
          { label: "Demand %", width: 100, align: "right" },
          { label: `Supply % (${sg.supplyUnit})`, width: 100, align: "right" },
          { label: "Gap", width: 100, align: "right" },
        ],
        sg.allSkills
          .slice(0, 25)
          .map((row) => [row.skill, `${row.demandPct}%`, `${row.supplyPct}%`, `${row.gapScore}`]),
      );
    }

    // --- Jobs by country ---
    const COUNTRY_TABLE_LIMIT = 20;
    const topCountries = data.jobsByCountry.slice(0, COUNTRY_TABLE_LIMIT);
    // The selected country is always shown, even when it ranks below the cut:
    // a Chad report whose table omitted Chad would be missing its own subject.
    const selectedRow =
      country !== "All Countries" && !topCountries.some((r) => r.country === country)
        ? data.jobsByCountry.find((r) => r.country === country)
        : undefined;
    const COUNTRY_ROWS = selectedRow ? [...topCountries, selectedRow] : topCountries;
    const countryTail = data.jobsByCountry
      .slice(COUNTRY_TABLE_LIMIT)
      .filter((r) => r.country !== selectedRow?.country);
    const tailJobs = countryTail.reduce((sum, r) => sum + r.jobs, 0);

    sectionTitle(doc, "Jobs by Country");
    paragraph(doc, geographyParagraph(data, country));
    addImage(doc, images["jobs-by-country"], { caption: "Job postings by country." });
    drawTable(
      doc,
      [
        { label: "Country", width: contentWidth(doc) - 150 },
        { label: "Job Postings", width: 150, align: "right" },
      ],
      COUNTRY_ROWS.map((row) => [row.country, row.jobs.toLocaleString()]),
    );
    // The full list ran to fifty-odd rows and spilled over two further pages of
    // single-digit counts. The tail is summarised rather than dropped: its
    // countries are named and its postings counted, so nothing disappears.
    if (countryTail.length > 0) {
      paragraph(
        doc,
        `A further ${plural(countryTail.length, "country", "countries")} carry ` +
          `${plural(tailJobs, "posting")} between them, each below ` +
          `${topCountries[topCountries.length - 1].jobs.toLocaleString()}: ` +
          `${formatList(countryTail.map((r) => `${r.country} (${r.jobs.toLocaleString()})`))}.`,
        { size: 8.5 },
      );
    }

    // --- Data sources ---
    sectionTitle(doc, "Data Sources");
    paragraph(doc, sourcesParagraph(data));
    drawTable(
      doc,
      [
        { label: "Source", width: contentWidth(doc) - 150 },
        { label: "Jobs Ingested", width: 150, align: "right" },
      ],
      data.meta.dataSources.map((source) => [source.source, source._count.source.toLocaleString()]),
    );

    // --- Footer on every page ---
    /*
     * The footer named a fixed list of six boards on every page, which this
     * report's own Data Sources table contradicted — the Nigeria report is
     * sourced from Freehire and UNDP, neither of which was in that list. It now
     * names the sources that actually contributed to THIS selection.
     */
    const contributing = data.meta.dataSources.map((s) => s.source);
    const footerNote = contributing.length
      ? `Generated from live ingested job data (${formatList(contributing)}).`
      : "Generated from live ingested job data.";

    const pageRange = doc.bufferedPageRange();
    for (let i = 0; i < pageRange.count; i++) {
      doc.switchToPage(i);
      /*
       * The footer sits BELOW the bottom margin, and pdfkit reacts to text
       * placed past that margin by flowing it onto a new page — which is how a
       * footer loop silently appended one blank page per page of the report.
       * Zeroing the margin for the width of this write is the documented way to
       * place fixed furniture; it is restored immediately after.
       */
      const originalBottomMargin = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const bottom = doc.page.height - 34;
      doc
        .moveTo(PAGE_MARGIN, bottom)
        .lineTo(doc.page.width - PAGE_MARGIN, bottom)
        .lineWidth(0.5)
        .strokeColor(BORDER)
        .stroke();
      doc
        .fontSize(8)
        .fillColor(FAINT)
        .font("Helvetica")
        .text(footerNote, PAGE_MARGIN, bottom + 8, {
          width: contentWidth(doc) - 80,
          align: "left",
        });
      doc.text(`Page ${i + 1} of ${pageRange.count}`, doc.page.width - PAGE_MARGIN - 80, bottom + 8, {
        width: 80,
        align: "right",
      });
      doc.page.margins.bottom = originalBottomMargin;
    }

    doc.end();
  });
}

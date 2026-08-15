import PDFDocument from "pdfkit";
import type { DashboardData } from "@/lib/dashboard-data";
import type { ReportImages } from "@/lib/report-screenshots";
import { curriculumCoverageList, formatList } from "@/lib/curriculum-countries";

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
// Space an image + its caption actually consumes, incl. addImage's own margins —
// used both by addImage's own page-break check and by sectionTitle's lookahead,
// so a heading and its image never land on different pages.
const IMAGE_RESERVE = IMAGE_MAX_HEIGHT + 40;

function contentWidth(doc: PDFKit.PDFDocument) {
  return doc.page.width - PAGE_MARGIN * 2;
}

function ensureSpace(doc: PDFKit.PDFDocument, needed: number) {
  const bottom = doc.page.height - PAGE_MARGIN;
  if (doc.y + needed > bottom) {
    doc.addPage();
  }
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

    // --- Dashboard snapshot ---
    if (images.snapshot) {
      sectionTitle(doc, "Dashboard Snapshot", 190 + 40);
      addImage(doc, images.snapshot, {
        caption: "Live KPI snapshot captured from the dashboard at generation time.",
        maxHeight: 190,
      });
    }

    // --- Executive summary ---
    sectionTitle(doc, "Executive Summary");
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

    // --- Top skills ---
    sectionTitle(doc, "Top In-Demand Skills", images["top-skills"] ? IMAGE_RESERVE : 0);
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
    sectionTitle(doc, "Skill Demand by Category", images["demand-mix"] ? IMAGE_RESERVE : 0);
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
      // Every gap number above and below is scope-sensitive and unit-specific.
      // The caveat ships with the figures, not in a separate appendix.
      ensureSpace(doc, 70);
      doc
        .fontSize(9)
        .fillColor(MUTED)
        .font("Helvetica")
        .text(
          `Source: ${sg.source}${sg.sourceFiles?.length ? ` (${sg.sourceFiles.join(", ")})` : ""} — ` +
            `${formatList([...sg.programNames])}. Supply is a skill's share of this source's total ` +
            `${sg.supplyUnit}; demand is its share of ${sg.totalMentions.toLocaleString()} skill ` +
            `mentions across ${data.meta.totalJobs.toLocaleString()} ${sg.country} postings in every ` +
            `sector. Coverage is therefore scope-sensitive: a source covering ` +
            `${sg.totalPrograms} ${sg.totalPrograms === 1 ? sg.programUnit : (sg.programUnitPlural ?? `${sg.programUnit}s`)} against ` +
            `all-sector postings reads low for scope reasons as much as any curriculum shortfall. ` +
            `Gap = Demand% − Supply%, a relative emphasis mismatch, not an absolute shortfall. ` +
            `Supply units differ by country and are never comparable across countries. ` +
            `${sg.coverageNote}`,
          PAGE_MARGIN,
          doc.y,
          { width: contentWidth(doc) },
        );
      doc.moveDown(0.6);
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
    } else {
      ensureSpace(doc, 60);
      doc
        .fontSize(10)
        .fillColor(MUTED)
        .font("Helvetica")
        .text(
          `Curriculum data is not yet available for ${data.meta.country}, so no demand-vs-supply gap ` +
            `can be computed. Curriculum supply is currently ingested for ` +
            `${curriculumCoverageList()}. Supply here is unknown, not zero: no substitute, ` +
            `estimated or borrowed figure is reported.`,
          PAGE_MARGIN,
          doc.y,
          { width: contentWidth(doc) },
        );
      doc.moveDown(0.5);
    }

    // --- Jobs by country ---
    sectionTitle(doc, "Jobs by Country", images["jobs-by-country"] ? IMAGE_RESERVE : 0);
    addImage(doc, images["jobs-by-country"], { caption: "Job postings by country." });
    drawTable(
      doc,
      [
        { label: "Country", width: contentWidth(doc) - 150 },
        { label: "Job Postings", width: 150, align: "right" },
      ],
      data.jobsByCountry.map((row) => [row.country, row.jobs.toLocaleString()]),
    );

    // --- Data sources ---
    sectionTitle(doc, "Data Sources");
    drawTable(
      doc,
      [
        { label: "Source", width: contentWidth(doc) - 150 },
        { label: "Jobs Ingested", width: 150, align: "right" },
      ],
      data.meta.dataSources.map((source) => [source.source, source._count.source.toLocaleString()]),
    );

    // --- Footer on every page ---
    const pageRange = doc.bufferedPageRange();
    for (let i = 0; i < pageRange.count; i++) {
      doc.switchToPage(i);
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
        .text(
          "Generated from live ingested job data (Remotive, Arbeitnow, BrighterMonday, Jobberman, Adzuna, Apify).",
          PAGE_MARGIN,
          bottom + 8,
          { width: contentWidth(doc) - 80, align: "left" },
        );
      doc.text(`Page ${i + 1} of ${pageRange.count}`, doc.page.width - PAGE_MARGIN - 80, bottom + 8, {
        width: 80,
        align: "right",
      });
    }

    doc.end();
  });
}

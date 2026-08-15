/**
 * Screenshots the running dashboard into docs/figures/ for scripts/build-doc.mjs.
 *
 * Viewport-sized captures, not fullPage. A full-page shot of /sources is 8,417px
 * tall; scaled to a Word page that is roughly 0.5 inch wide per screenful and
 * completely illegible. A fixed 1440x1000 viewport scales to ~6.5x4.5 inches,
 * which is readable, and `scrollY` reaches the parts of a page that matter.
 *
 * Needs a dev server already running with DATABASE_URL pointed at the database
 * you want pictured — figures carry real numbers, so which database matters.
 *
 *   BASE_URL=http://localhost:3020 node scripts/capture-figures.mjs
 */
import fs from "node:fs";
import puppeteer from "puppeteer";

const BASE = process.env.BASE_URL ?? "http://localhost:3020";
const OUT = "docs/figures";

/** Recharts animates bars and pies in on mount; capturing sooner catches them half-drawn. */
const SETTLE_MS = 2600;

const FIGURES = [
  {
    id: "01-overview",
    path: "/",
    caption: "Overview: Africa-wide demand, with national education attainment as context.",
  },
  {
    id: "02-attainment-maps",
    path: "/?country=Nigeria",
    scrollY: 1500,
    caption:
      "Paired choropleths. Left: job postings by region. Right: DHS educational attainment. Both follow one country selection.",
  },
  {
    id: "03-gaps-nigeria",
    path: "/gaps?country=Nigeria",
    caption:
      "Curriculum gap, Nigeria (NUC CCMAS). Caveats sit behind hover tips; the technology-only scope is stated first.",
  },
  {
    id: "04-gaps-nigeria-table",
    path: "/gaps?country=Nigeria",
    scrollToText: "Computer technology",
    caption:
      "Per-skill demand, supply and gap score. Positive gap = under-taught relative to demand.",
  },
  {
    id: "05-gaps-kenya-null",
    path: "/gaps?country=Kenya",
    scrollToText: "Taught, emphasis unknown",
    caption:
      "A presence-only source (Kenya, TVET CDACC). Skills the curriculum names are marked " +
      "'Taught, emphasis unknown' with an em-dash for supply and gap score, because the source " +
      "publishes no hours. Skills it does not name show a real 0% supply. The two states are " +
      "distinct and are never conflated.",
  },
  {
    id: "06-employers",
    path: "/employers",
    caption: "Employer insights: posting volume by employer, after merging spelling variants.",
  },
  {
    id: "07-employers-table",
    path: "/employers",
    scrollToText: "Employer detail",
    caption: "Searchable employer list with per-employer skill demand.",
  },
  { id: "08-salary", path: "/salary", caption: "Salary insights, over the 1.6% of postings that disclose pay." },
  {
    id: "09-sources",
    path: "/sources",
    caption: "Every indicator traced to a named source, with its caveats and a verification link.",
  },
];

fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
const captured = [];
try {
  const page = await browser.newPage();
  // deviceScaleFactor 2 keeps text sharp when Word scales the image down.
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 2 });

  for (const fig of FIGURES) {
    process.stdout.write(`  ${fig.id} … `);
    try {
      await page.goto(`${BASE}${fig.path}`, { waitUntil: "networkidle2", timeout: 120000 });
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      // Scrolling to a known string beats guessing a pixel offset: table lengths
      // move with the data, and a hardcoded scrollY silently lands on the wrong
      // rows the moment demand shifts.
      if (fig.scrollToText) {
        const found = await page.evaluate((needle) => {
          const el = [...document.querySelectorAll("td, th, h2, span")].find((n) =>
            n.textContent?.trim() === needle,
          );
          if (!el) return false;
          const top = el.getBoundingClientRect().top + window.scrollY;
          window.scrollTo(0, Math.max(0, top - 260));
          return true;
        }, fig.scrollToText);
        if (!found) throw new Error(`text not found on page: "${fig.scrollToText}"`);
        await new Promise((r) => setTimeout(r, 700));
      } else if (fig.scrollY) {
        await page.evaluate((y) => window.scrollTo(0, y), fig.scrollY);
        await new Promise((r) => setTimeout(r, 700));
      }
      await page.screenshot({ path: `${OUT}/${fig.id}.png` });
      captured.push({ ...fig, file: `${fig.id}.png` });
      console.log("ok");
    } catch (err) {
      // Recorded as missing rather than leaving a stale file to be embedded.
      console.log(`FAILED — ${err.message.slice(0, 80)}`);
    }
  }

  fs.writeFileSync(`${OUT}/figures.json`, JSON.stringify(captured, null, 2) + "\n");
  console.log(`\n${captured.length}/${FIGURES.length} figures captured`);
} finally {
  await browser.close();
}

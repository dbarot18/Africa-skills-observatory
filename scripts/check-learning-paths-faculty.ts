/**
 * Faculty mode checks that need no database, no network and no model: the content model and the program's rules,
 * the diff, sign-in, the CSV export and the assistant's grounding verifier.
 *
 *   npx tsx scripts/check-learning-paths-faculty.ts
 *
 * The assistant's answers on real faculty questions are measured separately (slow, calls DeepSeek):
 *   npx tsx scripts/eval-learning-paths-assistant.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { groundingProblems } from "../lib/learning-paths/assistant";
import { hashPassword, newSession, readSession, signSession, verifyPassword } from "../lib/learning-paths/auth";
import { applyOps, baselineContent, BASE_RULE, canonical, describe, diff, EXCEL, MODEL, OpError, resolve, rulesFor, TIERS, validate, type Op, type ScoredJobs } from "../lib/learning-paths/content";
import { pathsCsv, toCsv } from "../lib/learning-paths/csv";
import { filterWords, matchedTerms, queryTerms } from "../lib/learning-paths/jobsearch";
import { jobsRule } from "../lib/learning-paths/newpath";

let failed = 0, passed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n      ${detail}`}`);
}
/** true when the change is refused outright (OpError), before the rules are even checked */
function refused(f: () => unknown): boolean {
  try { f(); return false; } catch (e) { return e instanceof OpError; }
}
const codes = (ops: Op[]) => validate(applyOps(base, ops)).errors.map((e) => e.code);

// ---------- the content model ----------
const base = baselineContent();
const baseCopy = canonical(base);
const v0 = validate(base);
check("version 1 (the generated paths) passes the program's rules", v0.errors.length === 0, v0.errors.map((e) => e.message).join("; "));
check("version 1 has every generated path with its generated picks",
  base.paths.length === MODEL.paths.length && MODEL.paths.every((m) => {
    const p = base.paths.find((x) => x.key === m.key);
    return p && TIERS.every((t) => JSON.stringify(p.picks[t] ?? []) === JSON.stringify(m.picks[t] ?? []));
  }));

// The server validates, scores and answers from model.json; students and faculty see the D embedded in the page.
const html = readFileSync(path.join(__dirname, "..", "public", "learning-paths", "index.html"), "utf8");
const D = JSON.parse(html.match(/^const D = (\{.*\});$/m)?.[1] ?? "null") as { paths: { key: string; picks: unknown }[]; catalog: { name: string; tier: number; kind: string }[] } | null;
check("the page embeds its data (const D)", Boolean(D));
if (D) {
  check("the page and the server hold the same paths with the same picks",
    D.paths.length === MODEL.paths.length && D.paths.every((p) => canonical(p.picks) === canonical(MODEL.paths.find((m) => m.key === p.key)?.picks)));
  const cat = (xs: { name: string; tier: number; kind: string }[]) => canonical(xs.map((c) => [c.name, c.tier, c.kind]).sort());
  check("the page and the server hold the same catalogue", cat(D.catalog) === cat(MODEL.catalog), `${D.catalog.length} on the page, ${MODEL.catalog.length} on the server`);
}

const analyst = base.paths.find((p) => p.key === "analyst")!;
const weakest = analyst.picks["2"].find((x) => x[1] === "career" && x[0] === "Fundamentals of Business Analysis");
check("fixture: Data Analyst / BI has Fundamentals of Business Analysis as a Tier 2 career course", Boolean(weakest));

const swap: Op = { op: "replace", path: "analyst", tier: "2", from: "Fundamentals of Business Analysis", to: "Foundations of Project Management" };
const swapped = applyOps(base, [swap]);
const d1 = diff(base, swapped);
check("a replacement is one course-replaced change", d1.length === 1 && d1[0].kind === "course-replaced", JSON.stringify(d1));
check("the change reads as a sentence", /Fundamentals of Business Analysis → Foundations of Project Management/.test(describe(d1[0])), describe(d1[0]));
check("applying changes never mutates the version they apply to", canonical(base) === baseCopy);
check("a replacement keeps the slot's role", swapped.paths.find((p) => p.key === "analyst")!.picks["2"].some((x) => x[0] === "Foundations of Project Management" && x[1] === "career"));
check("the low-relevance pick is a warning, not an error",
  validate(swapped).errors.length === 0 && validate(swapped).warnings.some((w) => w.code === "low-relevance" && w.course === "Foundations of Project Management"));

const orientation = MODEL.rules.orientation;
check("the Tier 0 orientation cannot be replaced",
  codes([{ op: "replace", path: "analyst", tier: "0", from: orientation, to: "Critical Thinking" }]).includes("orientation"));
check("nothing can be added beside the orientation",
  codes([{ op: "add", path: "analyst", tier: "0", course: "Critical Thinking", role: "orientation" }]).includes("orientation"));

const cat = resolve(base).catalog;
const withExcel = base.paths.find((p) => TIERS.some((t) => (p.picks[t] ?? []).some((x) => EXCEL.has(x[0]))))!;
const hasExcel = TIERS.flatMap((t) => withExcel.picks[t] ?? []).map((x) => x[0]).find((n) => EXCEL.has(n))!;
const otherExcel = [...EXCEL].find((n) => n !== hasExcel)!;
const excelTier = String(cat[otherExcel].tier) as "1" | "2" | "3";
check(`one Excel course per path: adding ${otherExcel} to ${withExcel.name}, which has ${hasExcel}, is an error`,
  codes([{ op: "add", path: withExcel.key, tier: excelTier, course: otherExcel, role: "elective" }]).includes("excel"));

const tier1Course = Object.values(cat).find((c) => c.tier === 1 && c.kind === "course" && !TIERS.some((t) => (analyst.picks[t] ?? []).some((x) => x[0] === c.name)))!;
check("a course in the wrong tier is an error", codes([{ op: "add", path: "analyst", tier: "2", course: tier1Course.name, role: "elective" }]).includes("tier"));
check("a role the tier does not have is an error", codes([{ op: "role", path: "analyst", tier: "2", course: "Fundamentals of Business Analysis", role: "certificate" }]).includes("role"));
check("a course outside the catalogue is an error", codes([{ op: "add", path: "analyst", tier: "2", course: "Power BI Masterclass", role: "elective" }]).includes("unknown-course"));
check("adding a course already in the tier is refused", refused(() => applyOps(base, [{ op: "add", path: "analyst", tier: "2", course: "Fundamentals of Business Analysis", role: "elective" }])));
check("a change to a path that does not exist is refused", refused(() => applyOps(base, [{ op: "retire", path: "no_such_path" }])));
check("Advanced Excel is an error: it is not in the catalogue (the program uses Excel at Intermediate only)",
  codes([{ op: "add", path: "analyst", tier: "2", course: "Advanced Excel", role: "elective" }]).includes("unknown-course"));

const retired = applyOps(base, [{ op: "retire", path: "banking" }]);
const vr = validate(retired);
check("retiring a path is a path-retired change", diff(base, retired).some((c) => c.kind === "path-retired" && c.path === "banking"));
check("retiring Banking leaves ASU Financial Literacy in no active path (a warning)",
  vr.errors.length === 0 && vr.warnings.some((w) => w.code === "unused-course" && w.course === "ASU Financial Literacy"), JSON.stringify(vr.warnings.filter((w) => w.code === "unused-course")));
const back = applyOps(retired, [{ op: "reinstate", path: "banking" }]);
check("reinstating restores the version exactly", canonical(back) === canonical(base));
check("a retired path drops out of the job-matching rules, so its postings go to other paths",
  rulesFor(base).paths.some((r) => r.key === "banking") && !rulesFor(retired).paths.some((r) => r.key === "banking"));
check("retiring twice is refused", refused(() => applyOps(retired, [{ op: "retire", path: "banking" }])));

const lastT2 = analyst.picks["2"][analyst.picks["2"].length - 1][0];
const moved = applyOps(base, [{ op: "move", path: "analyst", tier: "2", course: lastT2, index: 0 }]);
const dm = diff(base, moved);
check("moving one course is one course-moved change, not a shift of every course", dm.length === 1 && dm[0].kind === "course-moved" && dm[0].course === lastT2, JSON.stringify(dm));
const edited = applyOps(base, [{ op: "edit", path: "analyst", field: "why", value: "A new reason." }]);
check("a text edit is a text change", diff(base, edited).some((c) => c.kind === "text" && c.field === "why"));
check("an edit of an unknown field is refused", refused(() => applyOps(base, [{ op: "edit", path: "analyst", field: "postings" as "why", value: "1" }])));

// ---------- sign-in ----------
const stored = hashPassword("correct horse battery staple");
check("a password verifies against its scrypt hash", verifyPassword("correct horse battery staple", stored));
check("a wrong password does not", !verifyPassword("correct horse battery stapl", stored));
check("a malformed hash verifies nothing", !verifyPassword("x", "sha1:abc") && !verifyPassword("x", ""));
process.env.FACULTY_USERNAME ??= "faculty";
const secret = "test-secret-not-the-real-one", now = Date.now();
const s = newSession("Test Faculty", now);
const token = signSession(s, secret);
check("a signed session reads back", readSession(token, secret, now)?.name === "Test Faculty");
const [payload, sig] = token.split(".");
const forged = Buffer.from(JSON.stringify({ ...s, name: "Someone else" })).toString("base64url") + "." + sig;
check("a tampered session is rejected", readSession(forged, secret, now) === null);
check("a session signed with another secret is rejected", readSession(token, "another-secret", now) === null);
check("an expired session is rejected", readSession(token, secret, (s.exp + 1) * 1000) === null);
check("a token without a signature is rejected", readSession(payload, secret, now) === null);

// ---------- CSV ----------
const csv = toCsv([["a", "b"], ["x,y", 'say "hi"'], ["line\nbreak", "=SUM(A1)"], ["-5 days", -5], ["@cmd", "+1"]]);
check("CSV starts with a byte-order mark, so Excel reads UTF-8", csv.charCodeAt(0) === 0xfeff);
check("CSV quotes commas, quotes and line breaks", csv.includes('"x,y","say ""hi"""') && csv.includes('"line\nbreak"'));
check("CSV defuses cells that a spreadsheet would run as formulas", csv.includes("'=SUM(A1)") && csv.includes("'-5 days") && csv.includes("'@cmd") && csv.includes("'+1"));
check("CSV keeps real numbers as numbers", csv.includes("'-5 days,-5\r\n"));
const rows = pathsCsv({ number: 1, createdAt: new Date() }, base, null, {}).split("\r\n").filter(Boolean);
const placements = base.paths.reduce((n, p) => n + TIERS.reduce((m, t) => m + (p.picks[t]?.length ?? 0), 0), 0);
check("the paths CSV has one row per course placement", rows.length - 1 === placements, `${rows.length - 1} rows, ${placements} placements`);
check("the paths CSV marks every course as from the TEC folders in version 1", rows.slice(1).every((r) => r.endsWith(",TEC course folders")));

// ---------- the assistant's grounding verifier ----------
const pack = {
  ids: new Map([["S3", "Power BI in 58.7% of postings"], ["P1", "196 postings, 1.9% of all"], ["C11", "relevance 0.34"]]),
  itemAllow: new Map([["S3", new Set(["58.7"])], ["P1", new Set(["196", "1.9"])], ["C11", new Set(["0.34"])]]),
  globalAllow: new Set(["0.15", "0.25"]),
};
const ok = (text: string, names: string[] = []) => groundingProblems(text, pack, names).length === 0;
check("a figure cited to the item that states it passes", ok("Power BI is in 58.7% of this path's postings [S3]."));
check("an uncited figure is refused", !ok("Power BI is in 58.7% of this path's postings."));
check("a figure cited to the wrong item is refused", !ok("Power BI is in 58.7% of this path's postings [P1]."));
check("an invented figure is refused even when cited", !ok("There are 50,000 cybersecurity jobs [S3]."));
check("a citation elsewhere in the paragraph covers the sentence", ok("The path has 196 postings. That is 1.9% of all postings [P1]."));
check("the program's fixed thresholds need no citation", ok("Career picks need relevance of at least 0.15."));
check("names, O*NET codes, months and tiers are labels, not figures",
  ok("Business Data Visualization (CIS 310) sits in Tier 3; Information Security Analysts (15-1212.00) peaked in 2026-08.", ["Business Data Visualization (CIS 310)"]));
check("a paragraph break ends a citation's reach", !ok("The path has 196 postings [P1].\n\nIt has 196 postings."));

// ---------- adding a path: what faculty type, matched to job titles ----------
const has = (q: string, title: string) => matchedTerms(queryTerms(q), title) === queryTerms(q).length;
check("typed words lose filler and suffixes", queryTerms("QA & Software Testing").map((t) => t.text).join(",") === "qa,software,test");
check("\"Testing\" finds Software Tester and QA Tester", has("Testing", "Software Tester") && has("Testing", "QA Tester"));
check("\"Nurse\" finds Nursing Officer but not Nursery Manager", has("Nurse", "Nursing Officer") && !has("Nurse", "Nursery Manager"));
check("\"Sales\" finds Sales Executive but not Salesforce Developer", has("Sales", "Sales Executive") && !has("Sales", "Salesforce Developer"));
check("\"Java\" is not JavaScript; \"QA\" is not Qatar", !has("Java", "JavaScript Developer") && !has("QA", "Qatar Airways Agent"));
check("\"Cybersecurity\" finds Cyber Security Analyst", has("Cybersecurity", "Cyber Security Analyst"));
check("\"Data Engineer\" finds Data Engineering Lead, not Database Administrator", has("Data Engineer", "Data Engineering Lead") && !has("Data Engineer", "Database Administrator"));

// ---------- changing a path that exists: its jobs ----------
{
  const base = baselineContent();
  const qa = MODEL.paths.find((p) => p.key === "qa")!;
  const scored: ScoredJobs = {
    picks: JSON.parse(JSON.stringify(qa.picks)), postings: 99, occupations: [["15-1253.00", 99]], weak: false,
    scores: { ...qa.scores, "Excel: Intermediate": [0.5, "changed", null, null, null] }, cov: [["selenium", 0.4]], jz: { mean: 4 },
    trend: { ai_postings: 1, ai_hot_tools: 2 }, taskOccupations: [{ code: "15-1253.00", title: "Software Quality Assurance Analysts and Testers", weight: 1 }],
  };
  const rule = { occ: ["15-1253", "15-1212.00"], title: null };
  const v = applyOps(base, [{ op: "setJobs", path: "qa", rule, scored }]);
  const eff = resolve(v).byKey.qa, r = rulesFor(v).paths.find((x) => x.key === "qa")!;
  check("new jobs replace a generated path's rule and figures", eff.postings === 99 && eff.scores["Excel: Intermediate"][0] === 0.5 && canonical(eff.rule) === canonical(rule));
  check("a changed generated rule keeps its place and its flags", rulesFor(v).paths.findIndex((x) => x.key === "qa") === rulesFor(base).paths.findIndex((x) => x.key === "qa")
    && r.title === null && r.occ.includes("15-1212.00") && r.fallback === false);
  check("the swgeneral title exclusion follows the change", rulesFor(v).paths.find((x) => x.key === "swgeneral")!.notTitle === true);
  const lines = diff(base, v).map(describe);
  check("the history says which jobs changed", lines.some((l) => l.startsWith("QA & Test Automation: jobs changed") && l.includes("Information Security Analysts") && l.includes("every job title counts")), lines.join(" | "));
  check("a fallback path's jobs cannot be changed", refused(() => applyOps(base, [{ op: "setJobs", path: "design", rule: { occ: ["27-1024"], title: null }, scored }])) && BASE_RULE.design.fallback);
  check("a path needs at least one job", refused(() => applyOps(base, [{ op: "setJobs", path: "qa", rule: { occ: [], title: null }, scored }])));
  check("an unchanged version has no jobs line", !diff(base, base).some((c) => c.kind === "jobs"));
}
{
  const live = new Set(["41-1011.00", "41-2031.00", "41-3091.00", "11-2022.00"]);
  check("leaving the jobs alone leaves a prefix rule alone", canonical(jobsRule([...live], ["41-", "11-2022"], live)) === canonical(["41-", "11-2022"]));
  const drop = jobsRule(["41-1011.00", "41-3091.00", "11-2022.00"], ["41-", "11-2022"], live);
  check("unticking one job under a prefix spells the prefix out", canonical(drop) === canonical(["11-2022", "41-1011.00", "41-3091.00"]), drop.join(","));
  check("a new job is added to the rule", jobsRule([...live, "15-1212.00"], ["41-", "11-2022"], live).includes("15-1212.00"));
  check("a prefix with no live job under it was never shown, so it stays", jobsRule(["15-1253.00"], ["15-1253", "15-1254"], new Set(["15-1253.00"])).includes("15-1254"));
}
check("a title filter reads as plain words", filterWords(BASE_RULE.qa.title).join(",") === "qa,test,quality assurance,sdet"
  && filterWords(BASE_RULE.fullstack.title).slice(0, 2).join(",") === "full stack,front end" && filterWords("\\b(?:power\\s+bi|c\\+\\+)").join(",") === "power bi,c++");

console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);

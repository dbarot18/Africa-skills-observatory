/**
 * Faculty mode checks that need no database, no network and no model: the content model and the program's rules,
 * the diff, sign-in, the CSV export, course changes made in the path dialog, and course records edited or added in
 * the course catalogue.
 *
 *   npx tsx scripts/check-learning-paths-faculty.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { hashPassword, newSession, readSession, signSession, verifyPassword } from "../lib/learning-paths/auth";
import { applyOps, baselineContent, BASE_RULE, canonical, describe, diff, EXCEL, GENERATED_EVIDENCE, MODEL, OpError, relevanceOf, resolve, rulesFor, TIER_NAME, TIERS, validate, type Content, type Op, type ScoredJobs } from "../lib/learning-paths/content";
import { buildCourse, inputFrom, readInput } from "../lib/learning-paths/catalogue";
import { pathsCsv, toCsv } from "../lib/learning-paths/csv";
import { filterWords, matchedTerms, queryTerms } from "../lib/learning-paths/jobsearch";
import { courseEdit, courseOps, jobsRule } from "../lib/learning-paths/newpath";
import { VersionError } from "../lib/learning-paths/versions";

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
// ---------- changing a path's courses in the path dialog ----------
{
  const base = baselineContent();
  const refusedShape = (raw: unknown, key = "qa") => { try { courseOps(raw, key); return false; } catch (e) { return e instanceof VersionError && e.status === 400; } };
  check("the dialog's course changes keep only the fields applyOps reads",
    canonical(courseOps([{ op: "move", path: "qa", tier: "1", course: " Public Speaking ", index: 0, extra: 1 }], "qa")) === canonical([{ op: "move", path: "qa", tier: "1", course: "Public Speaking", index: 0 }]));
  check("no course changes is an empty list", courseOps(undefined, "qa").length === 0 && courseOps(null, "qa").length === 0);
  check("a course change to another path is refused", refusedShape([{ op: "remove", path: "fullstack", tier: "1", course: "Public Speaking" }]));
  check("the orientation cannot be changed from the dialog", refusedShape([{ op: "remove", path: "qa", tier: "0", course: MODEL.rules.orientation }]));
  check("only course changes pass: retiring a path or setting its jobs does not", refusedShape([{ op: "retire", path: "qa" }]) && refusedShape([{ op: "setJobs", path: "qa", tier: "1" }]));
  check("a move needs its new position", refusedShape([{ op: "move", path: "qa", tier: "1", course: "Public Speaking" }]));
  check("courses must be a list", refusedShape({ op: "remove" }));

  const T = (t: "1" | "2" | "3") => TIER_NAME[t];
  const ops: Op[] = [
    { op: "move", path: "qa", tier: "1", course: "Public Speaking", index: 0 },
    { op: "role", path: "qa", tier: "1", course: "Creativity: From Spark to Seed", role: "elective" },
    { op: "remove", path: "qa", tier: "2", course: "Critical Thinking" },
  ];
  const e = courseEdit(base, "qa", [], ops);
  check("course changes are worded as the history words them, without the path's name",
    canonical(e.lines) === canonical([
      `${T("1")}: moved Public Speaking from position 3 to 1`,
      `${T("1")}: Creativity: From Spark to Seed is now elective (was foundation)`,
      `${T("2")}: removed Critical Thinking`,
    ]), e.lines.join(" | "));
  check("changes within the program's rules have no problems", e.changed && e.problems.length === 0, e.problems.join("; "));
  check("a dropped core course is a warning, not an error", e.warnings.some((w) => w.includes("core slots filled")), e.warnings.join("; "));
  check("the path's skill coverage is given before and after",
    Boolean(e.coverage?.before && e.coverage?.after) && e.coverage!.after!.value <= e.coverage!.before!.value && e.coverage!.before!.value <= 1);

  const net = courseEdit(base, "qa", [], [
    { op: "add", path: "qa", tier: "3", course: "AWS Solutions Architect", role: "certificate" },
    { op: "remove", path: "qa", tier: "3", course: "AWS Solutions Architect" },
  ]);
  check("changes that cancel out change nothing", !net.changed && net.lines.length === 0 && net.problems.length === 0);
  const cannot = courseEdit(base, "qa", [], [{ op: "remove", path: "qa", tier: "1", course: "Excel: Intermediate" }]);
  check("a change that cannot be made is a problem", cannot.problems.length === 1 && cannot.problems[0].startsWith("A course change cannot be made"), cannot.problems.join("; "));
  const broken = courseEdit(base, "qa", [], [{ op: "role", path: "qa", tier: "3", course: "Full Stack Developer (AZNextFSD)", role: "course" }]);
  check("a change that breaks the program's rules is a problem", broken.problems.some((m) => m.includes("is not a standalone Tier 3 course")), broken.problems.join("; "));
  const named = courseEdit(base, "qa", [{ op: "edit", path: "qa", field: "name", value: "QA Renamed" }], [{ op: "remove", path: "qa", tier: "2", course: "Critical Thinking" }]);
  check("a rename in the same save is not counted as a course change", canonical(named.lines) === canonical([`${T("2")}: removed Critical Thinking`]), named.lines.join(" | "));
  const retired = courseEdit(applyOps(base, [{ op: "retire", path: "qa" }]), "qa", [], [{ op: "remove", path: "qa", tier: "2", course: "Critical Thinking" }]);
  check("a retired path's courses are not changed", retired.problems.some((m) => m.includes("is retired")) && retired.coverage?.after === null);
  check("the course changes leave the draft itself alone", canonical(base) === canonical(baselineContent()));
}
// ---------- the course catalogue: editing and adding course records ----------
{
  const when = new Date("2026-12-14T10:00:00Z"), cat = resolve(base).catalog;
  const edit = (content: Content, name: string, f: (i: ReturnType<typeof inputFrom>) => void = () => {}) => {
    const i = inputFrom(resolve(content).catalog[name]); f(i);
    return buildCourse(content, "edit", readInput(JSON.parse(JSON.stringify(i))), when);
  };
  const add = (f: (i: ReturnType<typeof inputFrom>) => void) => {
    const i = inputFrom(cat["Public Speaking"]);
    Object.assign(i, { name: "Prompting at Work", kind: "course", tier: 1, codes: ["AI110"], rating: [], tools: [], modules: [{ title: "Writing prompts", topics: ["roles", "worked examples"] }],
      skills: [{ key: "generative ai", depth: "core", shownBy: 0, relevance: true }] });
    f(i);
    return buildCourse(base, "add", readInput(JSON.parse(JSON.stringify(i))), when);
  };
  check("vocab.json holds the relevance evidence of every generated course",
    MODEL.catalog.every((c) => Array.isArray(GENERATED_EVIDENCE[c.name])) && Object.keys(GENERATED_EVIDENCE).length === MODEL.catalog.length);
  check("its posting evidence is the catalogue's own \"teaches\" list, course by course",
    MODEL.catalog.every((c) => canonical([...relevanceOf(c).posting].sort()) === canonical([...c.teaches].sort())));
  const still = Object.keys(cat).filter((n) => { const b = edit(base, n); return b.changed || b.problems.length > 0; });
  check("every catalogue course sent back as the form shows it is no change and no problem", still.length === 0, still.join(", "));

  const dur = edit(base, "Public Speaking", (i) => { i.duration = "3 hours"; i.modules[0].topics.push("eye contact"); });
  check("a new duration and a new topic leave relevance as it is", dur.changed && !dur.rescore && canonical(dur.fields) === canonical(["topics", "duration"]), JSON.stringify(dur.fields));
  const durA = applyOps(base, [{ op: "updateCourse", course: dur.record, scores: dur.scores }]);
  check("...its scores stay the generated ones on every path",
    MODEL.paths.every((p) => canonical(resolve(durA).byKey[p.key].scores["Public Speaking"] ?? null) === canonical(p.scores["Public Speaking"] ?? null)));
  check("...and the history says what changed and that relevance did not",
    diff(base, durA).map(describe).join(" | ") === "Public Speaking: course record edited (topics and duration); relevance unchanged", diff(base, durA).map(describe).join(" | "));
  check("an edited record says it is the faculty's, first among its sources (students see it; not who: the history records that)",
    dur.record.source[0] === "Updated by TEC faculty, 14 Dec 2026" && dur.record.source.length === 2 && !dur.record.source.join(" ").includes("Dr Test"));
  const twice = edit(applyOps(base, [{ op: "updateCourse", course: dur.record, scores: dur.scores }]), "Public Speaking", (i) => { i.duration = "2 hours"; });
  check("...and a later edit replaces that line rather than adding another", twice.record.source.filter((x) => x.includes("TEC faculty")).length === 1);

  const el = edit(base, "Public Speaking", (i) => { i.rating.push("Persuasion"); });
  check("adding an O*NET element scores the course again, from the same text (no new Decisions API questions)",
    el.rescore && !el.newText && (el.record.spec as { cacheKey?: string }).cacheKey === "Public Speaking", JSON.stringify(el.record.spec));
  check("...with the generated evidence it had, plus the new element",
    canonical((el.record.spec as { evidence: unknown }).evidence) === canonical([["rating", [...GENERATED_EVIDENCE["Public Speaking"][0][1], "Persuasion"]]]));
  const sum = edit(base, "Public Speaking", (i) => { i.summary += " Learners also record and review a short video talk."; });
  check("a new content summary is new text: the course is scored again under a new task-fit key",
    sum.rescore && sum.newText && /^faculty:[0-9a-f]{16}$/.test(String((sum.record.spec as { cacheKey?: string }).cacheKey)));
  const ready = edit(base, "Finding a Job", (i) => { i.summary = "Job search strategies, platforms and follow-up."; });
  check("a career-readiness course is never scored: its relevance is the program design's", ready.changed && !ready.rescore && !ready.record.spec);

  const taught = edit(base, "Public Speaking", (i) => { i.skills.push({ key: "content marketing", depth: "applied", shownBy: 1, relevance: false }); });
  check("a skill taught is shown by the module that teaches it, and attributed",
    canonical(taught.record.evidence["content marketing"]) === canonical([`${cat["Public Speaking"].modules[1].title}: ${cat["Public Speaking"].modules[1].topics.slice(0, 4).join("; ")}`, "Updated by TEC faculty, 14 Dec 2026"]));
  check("...it counts toward coverage, not as relevance evidence (it was not marked to)", taught.record.skills["content marketing"] === "applied" && !taught.record.teaches.includes("content marketing"));
  check("...and since the skills taught are part of the course's text, the course is scored again", taught.rescore && taught.newText);
  check("every skill a record teaches has the line that shows it (the course panel quotes it)",
    [dur, el, sum, ready, taught].every((b) => Object.keys(b.record.skills).every((k) => Array.isArray(b.record.evidence[k]) && b.record.evidence[k].length === 2)));
  check("a skill taught with no module or line to show it is refused",
    edit(base, "Public Speaking", (i) => { i.skills.push({ key: "sql", depth: "core", shownBy: null, relevance: false }); }).problems.some((p) => p.startsWith("sql: choose the module")));
  check("a module that does not exist cannot show a skill",
    edit(base, "Public Speaking", (i) => { i.skills.push({ key: "sql", depth: "core", shownBy: 99, relevance: false }); }).problems.length === 1);
  check("a skill postings do not name is refused", edit(base, "Public Speaking", (i) => { i.skills.push({ key: "juggling", depth: null, shownBy: null, relevance: true }); }).problems.some((p) => p.includes("juggling")));
  check("a course's own evidence stands where today's vocabulary has moved on (AI Essentials rests on \"ai\")",
    !edit(base, "AI Essentials", (i) => { i.duration = "2 hours"; }).problems.length && relevanceOf(cat["AI Essentials"]).posting.includes("ai"));
  check("a level must be the pipeline's own word", edit(base, "Public Speaking", (i) => { i.level = "Beginner"; }).problems.some((p) => p.includes("is not a level")));
  check("an edit keeps the course's name, tier and kind",
    (() => { try { buildCourse(base, "edit", readInput({ ...inputFrom(cat["Public Speaking"]), name: "Public Speaking 2" }), when); return false; } catch (e) { return e instanceof VersionError && e.status === 404; } })()
    && edit(base, "Public Speaking", (i) => { i.tier = 3; i.kind = "certificate"; }).record.tier === 1);
  const sf = edit(base, "ASU Salesforce Developer Academy", (i) => { i.summary += " Updated for this term."; });
  check("tools left as they were keep the evidence the course was scored with (a tool listed, relevance from postings)",
    canonical((sf.record.spec as { evidence: unknown }).evidence) === canonical(GENERATED_EVIDENCE["ASU Salesforce Developer Academy"]) && canonical(sf.record.tools) === canonical(["Salesforce software"]));
  check("T3- codes are the pipeline's own: they are kept and never shown",
    canonical(edit(base, "AWS Solutions Architect", (i) => { i.codes = ["AWS-SAA"]; }).record.codes) === canonical(["AWS-SAA", ...cat["AWS Solutions Architect"].codes.filter((c) => /^T3-/.test(c))]));
  check("readInput refuses what is not a course", (() => { try { readInput([]); return false; } catch (e) { return e instanceof VersionError && e.status === 400; } })());

  const nw = add(() => {});
  check("a new course is checked, then scored and placed (no problems)", nw.changed && nw.rescore && nw.problems.length === 0, nw.problems.join("; "));
  check("...asking one core-task question per occupation the paths are scored on (92 for the generated paths, as the scorer counts them)", nw.questions === 92, String(nw.questions));
  check("an edit whose text is unchanged asks none", el.rescore && el.questions === 0 && dur.questions === 0);
  check("...and its record is attributed as entered by faculty", nw.record.source[0] === "Entered by TEC faculty, 14 Dec 2026" && nw.record.uploaded === undefined);
  check("a new course cannot take a catalogue course's name", add((i) => { i.name = "public speaking"; }).problems.some((p) => p.includes("already in the catalogue")));
  check("a new course must be a Tier 1 or 2 course, a certificate or a university course",
    add((i) => { i.kind = "readiness"; i.tier = 2; }).problems.some((p) => p.startsWith("Choose what the course is")) && add((i) => { i.kind = "course"; i.tier = 3; }).problems.length === 1);
  check("a new course needs something its relevance rests on", add((i) => { i.skills = [{ key: "generative ai", depth: "core", shownBy: 0, relevance: false }]; }).problems.some((p) => p.startsWith("Relevance needs")));
  check("a new course may not use a skill outside today's vocabulary", add((i) => { i.skills = [{ key: "ai", depth: null, shownBy: null, relevance: true }]; }).problems.some((p) => p.includes("“ai”")));

  // a re-scored faculty record keeps its own per-path scores; new jobs for a path replace them on that path
  const re = edit(base, "Public Speaking", (i) => { i.rating.push("Persuasion"); });
  const scores = Object.fromEntries(MODEL.paths.map((p) => [p.key, [0.42, "faculty test", null, null, null]])) as Record<string, [number, string, null, null, null]>;
  const rescored = applyOps(base, [{ op: "updateCourse", course: re.record, scores }]);
  check("a re-scored record's scores replace the generated ones on every path", resolve(rescored).byKey.qa.scores["Public Speaking"][0] === 0.42);
  check("...and the history says relevance was scored again",
    diff(base, rescored).map(describe)[0] === "Public Speaking: course record edited (relevance evidence); relevance re-scored on every path", diff(base, rescored).map(describe)[0]);
  const later = edit(rescored, "Public Speaking", (i) => { i.duration = "45 minutes"; });
  check("a later edit that leaves relevance alone keeps the record's scores and its scored evidence",
    !later.rescore && canonical(later.scores) === canonical(scores) && canonical((later.record.spec as { evidence: unknown }).evidence) === canonical((re.record.spec as { evidence: unknown }).evidence));
  const qa = MODEL.paths.find((p) => p.key === "qa")!;
  const scored: ScoredJobs = { picks: qa.picks, postings: qa.postings, occupations: qa.occupations, weak: qa.weak, scores: { ...qa.scores, "Public Speaking": [0.11, "new jobs", null, null, null] },
    cov: qa.cov, jz: qa.jz, trend: qa.trend, taskOccupations: [] };
  const moved = applyOps(rescored, [{ op: "setJobs", path: "qa", rule: { occ: ["15-1253"], title: null }, scored }]);
  check("new jobs for a path re-score a faculty course there, and nowhere else",
    resolve(moved).byKey.qa.scores["Public Speaking"][0] === 0.11 && resolve(moved).byKey.analyst.scores["Public Speaking"][0] === 0.42);
  check("the catalogue edits leave the draft itself alone", canonical(base) === canonical(baselineContent()));
}
check("a title filter reads as plain words", filterWords(BASE_RULE.qa.title).join(",") === "qa,test,quality assurance,sdet"
  && filterWords(BASE_RULE.fullstack.title).slice(0, 2).join(",") === "full stack,front end" && filterWords("\\b(?:power\\s+bi|c\\+\\+)").join(",") === "power bi,c++");

console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);

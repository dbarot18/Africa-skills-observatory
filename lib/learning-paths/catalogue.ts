/**
 * The course catalogue faculty keep: every course a path can use. A course's record is what students read on its
 * panel (its description and content, modules and topics, and the skills it teaches, each with the line of the
 * syllabus that shows it); its relevance to each path rests on evidence (posting skills, O*NET elements and tools).
 * Faculty edit a record here when a syllabus changes, and add courses here; uploading a course plan (uploads.ts)
 * fills the same record from a document instead.
 *
 * Every edit is a proposal, approved like any other change. An edit that changes what relevance is computed from
 * (the description, the content summary, module titles, the skills taught, or the evidence) has the course scored
 * again on every path by the pipeline's own method (onet/scripts/learning_paths_score.py), exactly as an upload is;
 * its core-task fit is asked of the Decisions API again only when the course's text changed. Any other edit (code,
 * level, duration, topics, how deeply a skill is taught) leaves its relevance as it is. Career-readiness and
 * orientation courses take their relevance from the program design (learning_paths_mix.py), so their records never
 * need scoring.
 */
import { createHash } from "node:crypto";
import {
  canonical, MODEL, recordFields, relevanceOf, resolve, TIERS,
  type CatalogCourse, type Content, type Op, type Relevance, type ScoreTuple,
} from "./content";
import type { Progress } from "./jobs";
import { createProposal, type ProposalView } from "./proposals";
import { runScorer, scorerContext } from "./scorer";
import { placements } from "./uploads";
import { getVersion, VersionError } from "./versions";
import onetJson from "./onet.json";
import vocabJson from "./vocab.json";

const VOCAB = vocabJson as unknown as { posting: [string, number][]; rating: string[]; unstated: string[] };
const lookup = (xs: string[]) => new Map(xs.map((k) => [k.toLowerCase(), k]));
const POSTING = lookup(VOCAB.posting.map(([k]) => k)), RATING = lookup(VOCAB.rating), TOOLS = lookup(VOCAB.unstated);
const GENERATED = new Set(MODEL.catalog.map((c) => c.name));
/** each generated path's task-fit occupations (task_fit.json, via onet.json) */
const TASK_OCC = (onetJson as unknown as { paths: Record<string, { code: string }[]> }).paths;

/**
 * How many core-task questions a course with new text sends the Decisions API: one per occupation the active paths are
 * scored on (a path whose jobs faculty changed, or added, has its own). It is what learning_paths_score.py asks for a
 * course whose task-fit key is new, so faculty see the cost before they submit.
 */
export function questionsFor(content: Content): number {
  const codes = new Set<string>();
  for (const p of content.paths) if (p.status === "active") for (const o of p.taskOccupations ?? TASK_OCC[p.key] ?? []) codes.add(o.code);
  return codes.size;
}

/** The kinds the scorer scores. Career readiness and orientation take their relevance from the program design. */
export const SCORED_KINDS = new Set(["course", "certificate", "t3course"]);
export const DEPTHS = ["core", "applied", "introduced", "supporting"];
/** The pipeline's own level words. "entry" matters: it settles ties between certificates on paths whose jobs need little preparation (learning_paths_mix.pick_path). */
export const LEVELS = ["entry", "intermediate", "advanced"];
/** What faculty can add, and the tiers each takes. */
export const NEW_KINDS: Record<string, number[]> = { course: [1, 2], certificate: [3], t3course: [3] };
const MAX = { name: 120, code: 30, codes: 4, level: 40, duration: 80, desc: 300, summary: 2000, modules: 40, title: 300, topics: 30, topic: 300, skills: 80, keys: 40, key: 120 };

export type SkillRow = {
  key: string;
  /** how deeply the course teaches it; null: not taught, only part of the relevance evidence */
  depth: string | null;
  /** the line that shows it is taught: "kept" (the record's own line), or a module's index */
  shownBy: "kept" | number | null;
  /** part of what the course's relevance is scored from */
  relevance: boolean;
};
export type CourseInput = {
  name: string; kind: string; tier: number; codes: string[]; level: string | null; duration: string | null;
  desc: string; summary: string; modules: { title: string; topics: string[] }[]; skills: SkillRow[];
  /** O*NET elements and tools the course's relevance rests on */
  rating: string[]; tools: string[];
};

const str = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
function list(v: unknown, what: string, max: number): unknown[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new VersionError(400, `${what} must be a list.`);
  if (v.length > max) throw new VersionError(400, `A course takes at most ${max} ${what}.`);
  return v;
}
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;

/** The course as the faculty page sends it, in its shape: every field trimmed to its limit. */
export function readInput(raw: unknown): CourseInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new VersionError(400, "Send the course as an object.");
  const r = raw as Record<string, unknown>;
  return {
    name: str(r.name, MAX.name),
    kind: str(r.kind, 20),
    tier: Number(r.tier),
    codes: [...new Set(list(r.codes, "course codes", MAX.codes).map((x) => str(x, MAX.code)).filter(Boolean))],
    level: str(r.level, MAX.level) || null,
    duration: str(r.duration, MAX.duration) || null,
    desc: str(r.desc, MAX.desc),
    summary: str(r.summary, MAX.summary),
    modules: list(r.modules, "modules", MAX.modules).map((m) => ({
      title: str(obj(m).title, MAX.title),
      topics: list(obj(m).topics, "topics in a module", MAX.topics).map((t) => str(t, MAX.topic)).filter(Boolean),
    })),
    skills: list(r.skills, "skills", MAX.skills).map((x) => {
      const o = obj(x);
      return {
        key: str(o.key, MAX.key), depth: str(o.depth, 20) || null, relevance: o.relevance === true,
        shownBy: o.shownBy === "kept" ? "kept" : Number.isInteger(o.shownBy) ? (o.shownBy as number) : null,
      };
    }),
    rating: list(r.rating, "O*NET elements", MAX.keys).map((x) => str(x, MAX.key)).filter(Boolean),
    tools: list(r.tools, "tools", MAX.keys).map((x) => str(x, MAX.key)).filter(Boolean),
  };
}

export type Built = {
  mode: "add" | "edit";
  name: string;
  /** the record as the draft holds it (null for a new course) */
  was: CatalogCourse | null;
  record: CatalogCourse;
  /** the course is scored again: a new course, or a scored kind whose relevance inputs changed */
  rescore: boolean;
  /** what the core-task fit question reads about the course changed, so the Decisions API is asked again */
  newText: boolean;
  /** the questions that asks (0 when the answers on record stand) */
  questions: number;
  /** the course's own relevance scores as they stand, kept when it is not scored again */
  scores: Record<string, ScoreTuple>;
  fields: string[];
  changed: boolean;
  problems: string[];
};

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const sorted = (xs: string[]) => [...xs].sort();
/** What the core-task fit question reads about a course (learning_paths_tasks.describe_course): a change here asks it again. */
const textOf = (c: CatalogCourse) => canonical({
  name: c.name, kind: c.kind, tier: c.tier, desc: c.desc, summary: c.summary ?? "",
  modules: (c.modules ?? []).map((m) => m.title), skills: sorted(Object.keys(c.skills ?? {})),
});
/** Everything a course's relevance is computed from. */
const inputsOf = (c: CatalogCourse, r: Relevance) =>
  canonical({ text: textOf(c), posting: sorted(r.posting), rating: sorted(r.rating), unstated: sorted(r.unstated), tools: sorted(c.tools ?? []) });
const sameEvidence = (a: Relevance, b: Relevance) =>
  canonical([sorted(a.posting), sorted(a.rating), sorted(a.unstated)]) === canonical([sorted(b.posting), sorted(b.rating), sorted(b.unstated)]);
const dayOf = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** A module, as the line that shows a skill is taught. */
const moduleLine = (m: { title: string; topics: string[] }) => (m.topics.length ? `${m.title}: ${m.topics.slice(0, 4).join("; ")}` : m.title).slice(0, 300);
/** The source line a faculty record starts with. */
export const FACULTY_STAMP = /^(Updated|Entered) by TEC faculty, /;
const listOf = (xs: string[]) => xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/**
 * The record an edit (or a new course) gives, checked: problems refuse it. Whether its relevance must be scored again
 * is decided here, by comparing what relevance is computed from before and after.
 */
export function buildCourse(content: Content, mode: "add" | "edit", input: CourseInput, when: Date): Built {
  const catalog = resolve(content).catalog;
  const problems: string[] = [];
  const name = input.name;
  let was: CatalogCourse | null = null, kind = input.kind, tier = input.tier;
  if (mode === "edit") {
    was = catalog[name] ?? null;
    if (!was) throw new VersionError(404, `There is no course named "${name}" in the catalogue.`);
    ({ kind, tier } = was);
  } else {
    if (!name) problems.push("Give the course a name.");
    else if (Object.keys(catalog).some((n) => n.toLowerCase() === name.toLowerCase())) problems.push(`“${name}” is already in the catalogue: edit that course, or give this one another name.`);
    if (!NEW_KINDS[kind]?.includes(tier)) problems.push("Choose what the course is: a course is Tier 1 or 2; a certificate program or a standalone university course is Tier 3.");
  }
  const scored = SCORED_KINDS.has(kind);
  // Students read this on the course panel: it says the record is the faculty's, not whose (the history records who).
  const stamp = `${mode === "add" ? "Entered" : "Updated"} by TEC faculty, ${dayOf(when)}`;

  // Text sent back as it was keeps its stored form: the form collapses spaces a document's extracted text may hold, and
  // that alone must not read as an edit (a changed text asks the Decisions API again).
  const keep = (v: string, old: (string | null | undefined)[], max: number) => (v && old.find((o) => o != null && str(o, max) === v)) || v;
  const wasTitles = (was?.modules ?? []).map((m) => m.title), wasTopics = (was?.modules ?? []).flatMap((m) => m.topics ?? []);
  const desc = keep(input.desc, [was?.desc], MAX.desc), summary = keep(input.summary, [was?.summary], MAX.summary);
  const duration = input.duration && keep(input.duration, [was?.duration], MAX.duration);
  const modules = input.modules.map((m) => ({ title: keep(m.title, wasTitles, MAX.title), topics: m.topics.map((t) => keep(t, wasTopics, MAX.topic)) }));
  if (!desc) problems.push("Give the course a one-line description: lists and the course panel show it.");
  modules.forEach((m, i) => { if (!m.title) problems.push(`Module ${i + 1} has no title.`); });
  const said = input.level?.toLowerCase() ?? null;
  const level = !input.level ? null : said && LEVELS.includes(said) ? said : input.level === was?.level ? input.level : null;
  if (input.level && !level) problems.push(`“${input.level}” is not a level: choose entry, intermediate or advanced.`);

  // A record's own skills, elements and tools stand even where the vocabulary has since moved on.
  const wasRel: Relevance = was ? relevanceOf(was) : { posting: [], rating: [], unstated: [] };
  const own = new Set([...wasRel.posting, ...Object.keys(was?.skills ?? {})]);
  const skills: Record<string, string> = {}, evidence: Record<string, [string, string]> = {}, posting: string[] = [];
  const seen = new Set<string>();
  for (const s of input.skills) {
    const key = own.has(s.key) ? s.key : POSTING.get(s.key.toLowerCase());
    if (!key) { problems.push(`“${s.key}” is not a skill job postings name, so it can be neither counted nor scored.`); continue; }
    if (seen.has(key)) { problems.push(`“${key}” is listed twice.`); continue; }
    seen.add(key);
    if (s.depth) {
      if (!DEPTHS.includes(s.depth)) { problems.push(`${key}: “${s.depth}” is not one of ${DEPTHS.join(", ")}.`); continue; }
      const kept = was?.evidence?.[key];
      if (s.shownBy === "kept") {
        if (!kept) { problems.push(`${key}: there is no earlier line to keep; choose the module that teaches it.`); continue; }
        evidence[key] = [kept[0], kept[1]];
      } else if (typeof s.shownBy === "number" && modules[s.shownBy]?.title) {
        evidence[key] = [moduleLine(modules[s.shownBy]), stamp];
      } else { problems.push(`${key}: choose the module that teaches it.`); continue; }
      skills[key] = s.depth;
    }
    if (s.relevance && scored) posting.push(key);
  }
  const keys = (xs: string[], vocab: Map<string, string>, mine: string[], what: string) => {
    const out: string[] = [];
    for (const x of xs) {
      const k = mine.includes(x) ? x : vocab.get(x.toLowerCase());
      if (!k) problems.push(`“${x}” is not ${what}.`);
      else if (!out.includes(k)) out.push(k);
    }
    return out;
  };
  const rating = scored ? keys(input.rating, RATING, wasRel.rating, "an O*NET 31.0 skill, knowledge area or ability") : [];
  const tools = scored ? keys(input.tools, TOOLS, [...(was?.tools ?? []), ...wasRel.unstated], "one of the O*NET tools the pipeline knows") : [...(was?.tools ?? [])];
  if (scored && !posting.length && !rating.length && !tools.length)
    problems.push("Relevance needs something to rest on: a skill that counts for relevance, an O*NET element or a tool. Without one the course cannot be scored.");
  // Tools left as they were keep the evidence they were scored with: a course can list a tool without resting its relevance on it.
  const unstated = !scored ? [] : canonical(sorted(tools)) === canonical(sorted(was?.tools ?? [])) ? [...wasRel.unstated] : [...tools];
  const rel: Relevance = { posting, rating, unstated };

  const record: CatalogCourse = {
    ...(was ? clone(was) : ({} as CatalogCourse)),
    tier, name, kind, desc, summary, modules, duration, level,
    // codes starting T3- are the pipeline's own identifiers for Tier 3 programmes, never shown: they stay
    codes: [...input.codes, ...(was?.codes ?? []).filter((x): x is string => typeof x === "string" && /^T3-/.test(x))],
    units: was ? [...(was.units ?? [])] : input.codes.slice(0, 1),
    tools, skills, evidence,
    teaches: scored ? posting : [...(was?.teaches ?? [])],
    basis_kind: !scored || (was && sameEvidence(rel, wasRel)) ? (was?.basis_kind ?? "none") : posting.length ? "posting" : rating.length ? "rating" : "unstated",
    status: "verified",
    plans: was ? [...(was.plans ?? [])] : [name],
    effort: was?.effort ?? "",
    other: was ? [...(was.other ?? [])] : [],
    source: [stamp, ...(was?.source ?? []).filter((x) => !FACULTY_STAMP.test(x))].slice(0, 4),
  };
  delete record.uploaded;
  delete record.revises;

  const newText = !was || textOf(was) !== textOf(record);
  const rescore = scored && (!was || inputsOf(was, wasRel) !== inputsOf(record, rel));
  const wasSpec = was?.spec;
  if (rescore) {
    record.spec = {
      name, tier, kind, desc: record.desc, level, duration: record.duration,
      // the task-fit answers are cached by this key: new text, a new key; the same text keeps the answers it has
      cacheKey: newText ? `faculty:${createHash("sha256").update(textOf(record)).digest("hex").slice(0, 16)}` : String(wasSpec?.cacheKey ?? name),
      evidence: ([["posting", posting], ["rating", rating], ["unstated", unstated]] as [string, string[]][]).filter(([, k]) => k.length),
      tools: [...tools],
      unit: { summary: record.summary, modules: record.modules, skills },
    };
  } else if (wasSpec) {
    record.spec = { ...clone(wasSpec), level, duration: record.duration, unit: { ...obj(wasSpec.unit), modules: record.modules, skills } };
  } else delete record.spec;

  const fields = was ? recordFields(was, record) : [];
  return {
    mode, name, was, record, rescore, newText, questions: rescore && newText ? questionsFor(content) : 0, scores: clone(content.courseScores[name] ?? {}), fields,
    changed: mode === "add" || fields.length > 0, problems,
  };
}

/** A record as the catalogue dialog's form starts it: what an edit that changes nothing sends back. */
export function inputFrom(c: CatalogCourse): CourseInput {
  const rel = relevanceOf(c), taught = c.skills ?? {};
  return {
    name: c.name, kind: c.kind, tier: c.tier, codes: (c.codes ?? []).filter((x) => x && !/^T3-/.test(x)),
    level: c.level ?? null, duration: c.duration ?? null, desc: c.desc, summary: c.summary ?? "", modules: clone(c.modules ?? []),
    skills: [...Object.keys(taught), ...rel.posting.filter((k) => !(k in taught))]
      .map((key) => ({ key, depth: taught[key] ?? null, shownBy: taught[key] ? "kept" as const : null, relevance: rel.posting.includes(key) })),
    rating: [...rel.rating], tools: [...(c.tools ?? [])],
  };
}

export const previewOf = (b: Built) => ({ name: b.name, changed: b.changed, fields: b.fields, rescore: b.rescore, newText: b.newText, questions: b.questions, problems: b.problems });

const requestOf = (b: Built) => b.mode === "add" ? `Add ${b.name} to the course catalogue` : `Edit ${b.name} in the course catalogue (${listOf(b.fields)})`;
/** the proposal without the content it gives (the page fetches that when it previews it), so a job's stored result stays small */
const lean = ({ after: _after, ...p }: ProposalView) => p;

/** An edit that leaves the course's relevance as it is: proposed at once, with its scores as they stand. */
export async function proposeRecord(b: Built, author: string, baseId: string) {
  return createProposal({ ops: [{ op: "updateCourse", course: b.record, scores: b.scores }], source: "catalogue", request: requestOf(b), author, baseId });
}

/** Job: score an added or edited course on every path by the pipeline's method, then propose it; a new course is placed where the pick rules would put it. */
export async function scoreCourse(mode: "add" | "edit", input: CourseInput, author: string, progress: Progress) {
  const draft = await getVersion("draft");
  const b = buildCourse(draft.content, mode, input, new Date());
  if (b.problems.length) throw new VersionError(422, b.problems[0]);
  if (!b.changed) throw new VersionError(422, "Nothing in the course record has changed.");
  if (!b.rescore) return { proposal: lean(await proposeRecord(b, author, draft.id)), placed: false, suggest: [], notes: [] };
  const result = await runScorer("course", { ...scorerContext(draft.content), course: b.record.spec, replace: mode === "edit", taskFit: true }, progress);
  progress("preparing the proposal");
  const op: Op = mode === "edit" ? { op: "updateCourse", course: b.record, scores: result.scores } : { op: "addCourse", course: b.record, scores: result.scores };
  const tries = mode === "edit" ? [[op]] : [...placements(result, b.name, draft.content).map((p) => [op, ...p]), [op]];
  let lastError = "";
  for (const ops of tries) {
    try {
      const proposal = await createProposal({ ops, source: "catalogue", request: requestOf(b), author, baseId: draft.id });
      return { proposal: lean(proposal), placed: ops.length > 1, suggest: result.suggest, mean: result.mean, task: result.task, notes: result.notes };
    } catch (e) {
      if (!(e instanceof VersionError)) throw e;
      lastError = e.message;
    }
  }
  throw new VersionError(422, `The scored course could not be proposed: ${lastError}`);
}

/** What the catalogue dialog needs beyond the page's own catalogue: each course's relevance evidence and use in the draft, and the vocabularies its fields take. */
export function catalogueInfo(content: Content) {
  const eff = resolve(content);
  const used: Record<string, number> = {};
  for (const p of eff.paths) if (p.status === "active") for (const t of TIERS) for (const [n] of p.picks[t] ?? []) used[n] = (used[n] ?? 0) + 1;
  return {
    courses: Object.values(eff.catalog).map((c) => ({
      name: c.name, relevance: relevanceOf(c), paths: used[c.name] ?? 0, scored: SCORED_KINDS.has(c.kind),
      origin: !content.courses[c.name] ? "generated" : GENERATED.has(c.name) ? "revised" : "added",
    })),
    vocab: { posting: VOCAB.posting.map(([k]) => k), rating: VOCAB.rating, tools: VOCAB.unstated },
    levels: LEVELS, depths: DEPTHS, kinds: NEW_KINDS,
  };
}

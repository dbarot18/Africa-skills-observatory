/**
 * Verification suite for the AI analytical copilot.
 *
 * The thing most likely to be wrong here is not a crash — it is an answer that
 * looks right. A fabricated figure, a supply comparison across incompatible
 * units, a null rendered as zero: each of those produces a confident, well-formed
 * sentence that a passing app would happily display. So almost everything below
 * asserts a REFUSAL, and the negative controls matter as much as the positives: a
 * verifier that blocks everything is as useless as one that blocks nothing.
 *
 * Runs offline. The verifier, the resolver, the detectors and the loop's control
 * flow are all pure functions of their inputs, which is why the agent takes an
 * injectable `call` and the detectors are split from their database loader.
 * `--live` adds one real model call.
 *
 * Run with: npx tsx scripts/check-copilot.ts [--live]
 */
import "dotenv/config";

import type { StoredResult } from "@/lib/copilot/result-store";
import type { CopilotAnswer } from "@/lib/copilot/verify";
import type { InsightSnapshot } from "@/lib/copilot/detectors";
import type { CallParams, ModelResponse } from "@/lib/agent/model-client";

let failures = 0;
let skipped = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) console.log(`  ok    ${label}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${label}\n          expected ${e}\n          actual   ${a}`);
  }
}

function checkTrue(label: string, actual: boolean, detail = "") {
  if (actual) console.log(`  ok    ${label}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${label}${detail ? `\n          ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/** A tool result as the store holds it. */
function stored(id: string, tool: string, result: unknown, args: Record<string, unknown> = {}): StoredResult {
  return { id, tool, args, result, isError: false, ms: 1 };
}

/** Evidence used across the verifier cases. */
const EVIDENCE: StoredResult[] = [
  stored("t1", "get_scope", {
    totalJobs: 10512,
    countriesWithJobs: 49,
    withSalary: 176,
    salaryPct: 1.7,
    topCountries: [{ country: "South Africa", jobs: 6583 }],
  }),
  stored("t2", "get_top_skills", {
    country: "Nigeria",
    totalJobs: 2125,
    skills: [
      { name: "Data Analysis", mentions: 732, demandPct: 12.4 },
      { name: "Python", mentions: 310, demandPct: 5.2 },
    ],
  }),
];

/** A minimal, fully-verifiable answer. */
function goodAnswer(): CopilotAnswer {
  return {
    summary: "Data Analysis leads demand in Nigeria at {{f1}}% of skill mentions.",
    figures: [
      { id: "f1", label: "Data Analysis share", value: "12.4", unit: "% of skill mentions", resultId: "t2", field: "skills[0].demandPct" },
    ],
    claims: [{ text: "It appears in {{f2}} postings.", resultId: "t2" }],
    caveats: ["Skills come from job titles and technology tags only."],
  };
}

async function main() {
  const live = process.argv.includes("--live");

  const { resolveEntities } = await import("@/lib/copilot/resolve");
  const verify = await import("@/lib/copilot/verify");
  const tools = await import("@/lib/copilot/tools");
  const detectors = await import("@/lib/copilot/detectors");
  const { ResultStore, previewResult } = await import("@/lib/copilot/result-store");
  const { buildSemanticLayer } = await import("@/lib/copilot/semantics");
  const { curriculumCountries } = await import("@/lib/curriculum-countries");
  const google = await import("@/lib/agent/model/providers/google");

  // =========================================================================
  section("Tool schema hygiene");

  const all = tools.copilotTools();
  checkTrue("every tool has a name and a description", all.every((t) => t.name && t.description.length > 20));
  checkTrue(
    "every input_schema is an object schema",
    all.every((t) => (t.input_schema as { type?: string }).type === "object"),
  );
  checkTrue(
    "required is always a subset of properties",
    all.every((t) => {
      const schema = t.input_schema as { properties?: Record<string, unknown>; required?: string[] };
      return (schema.required ?? []).every((key) => key in (schema.properties ?? {}));
    }),
  );
  // Gemini rewrites property-less objects into strings; none of ours should be.
  check("no free-form object arguments (breaks Gemini)", google.stringifiedObjectPaths(all), {});
  checkTrue("submit and abstain tools are present", all.some((t) => t.name === tools.SUBMIT_TOOL_NAME) && all.some((t) => t.name === tools.ABSTAIN_TOOL_NAME));

  // =========================================================================
  section("Tool dispatch never throws");

  const unknown = await tools.executeCopilotTool("does_not_exist", {});
  checkTrue("unknown tool returns isError, not a throw", unknown.isError);
  checkTrue(
    "...and names the valid tools",
    /Available:/.test(String((unknown.result as { error?: string }).error)),
  );

  const badCountry = await tools.executeCopilotTool("get_top_skills", { country: "Wakanda" });
  checkTrue("unknown country is an error result", badCountry.isError);
  checkTrue(
    "...and mentions the Ivory Coast naming trap",
    /Ivory Coast/.test(String((badCountry.result as { error?: string }).error)),
  );

  const noSkills = await tools.executeCopilotTool("get_skill_trend", { skills: [] });
  checkTrue("empty skills array is rejected legibly", noSkills.isError);

  const noPhrases = await tools.executeCopilotTool("resolve_entities", { phrases: [] });
  checkTrue("empty phrases array is rejected legibly", noPhrases.isError);

  // =========================================================================
  section("Entity resolution");

  const r = resolveEntities([
    "ml", "excel", "data science", "javascrip", "cloud", "teamwork", "welding",
    "SA", "Cote dIvoire", "ZAF", "Mali", "banana tractor",
  ]);
  const skillOf = (q: string) => r.skills.find((s) => s.query === q)?.skill ?? null;
  const countryOf = (q: string) => r.countries.find((c) => c.query === q)?.country ?? null;

  // "ML" is also Mali's ISO-3166 code — a strong skill match must win.
  check("'ml' resolves to the skill, not Mali", skillOf("ml"), "Machine Learning");
  check("'Mali' still resolves to the country", countryOf("Mali"), "Mali");
  check("'excel' resolves via surface form", skillOf("excel"), "Microsoft Excel");
  check("'data science' resolves exactly", skillOf("data science"), "Data Science");
  check("a typo resolves fuzzily", skillOf("javascrip"), "JavaScript");
  check("'SA' aliases to South Africa", countryOf("SA"), "South Africa");
  check("the app's canonical Ivory Coast label is used", countryOf("Cote dIvoire"), "Ivory Coast");
  // Resolved on its own: the batch dedupes by country, so "SA" would have already
  // claimed South Africa and this would assert nothing.
  check("ISO3 resolves", resolveEntities(["ZAF"]).countries[0]?.country, "South Africa");
  check(
    "soft skills come back unmeasurable, not unknown",
    r.unmeasurable.map((u) => u.query).sort(),
    ["teamwork", "welding"],
  );
  checkTrue(
    "...with a reason that explains why, not a zero",
    r.unmeasurable.every((u) => u.reason.length > 40),
  );
  check("an unknown phrase is unresolved, never guessed", r.unresolved, ["cloud", "banana tractor"]);

  // =========================================================================
  section("Verifier: numeric grounding");

  const ok = verify.verifyAnswer(
    {
      ...goodAnswer(),
      claims: [{ text: "It appears in {{f2}} postings.", resultId: "t2" }],
      figures: [
        { id: "f1", label: "share", value: "12.4", unit: "%", resultId: "t2" },
        { id: "f2", label: "mentions", value: "732", unit: "postings", resultId: "t2" },
      ],
    },
    EVIDENCE,
  );
  check("a fully grounded answer verifies", ok.ok, true);
  check("...and renders with placeholders substituted", ok.rendered.summary, "Data Analysis leads demand in Nigeria at 12.4% of skill mentions.");

  const fabricated = verify.verifyAnswer(
    {
      summary: "Nigeria has {{f1}} postings.",
      figures: [{ id: "f1", label: "postings", value: "99999", unit: "postings", resultId: "t2" }],
      claims: [],
    },
    EVIDENCE,
  );
  check("a fabricated figure value is caught", fabricated.ok, false);
  checkTrue(
    "...as figure-not-in-results",
    fabricated.issues.some((i) => i.kind === "figure-not-in-results"),
    JSON.stringify(fabricated.issues.map((i) => i.kind)),
  );

  const typedDigits = verify.verifyAnswer(
    { summary: "Nigeria has 4,321 postings.", figures: [], claims: [] },
    EVIDENCE,
  );
  check("a digit typed straight into the prose is caught by the backstop", typedDigits.ok, false);
  checkTrue(
    "...as unverified-figure",
    typedDigits.issues.some((i) => i.kind === "unverified-figure"),
  );

  const formatted = verify.verifyAnswer(
    { summary: "There are {{f1}} postings.", figures: [{ id: "f1", label: "n", value: "10,512", unit: "postings", resultId: "t1" }], claims: [] },
    EVIDENCE,
  );
  check("the app's own comma formatting is accepted", formatted.ok, true);

  const rounded = verify.verifyAnswer(
    { summary: "Salary coverage is {{f1}}%.", figures: [{ id: "f1", label: "pct", value: "2", unit: "%", resultId: "t1" }], claims: [] },
    EVIDENCE,
  );
  check("a correctly rounded value is accepted (1.7 -> 2)", rounded.ok, true);

  // 47 is not a rounding of anything in the evidence. (5 would be wrong to reject:
  // it is the correct rounding of Python's 5.2 demandPct.)
  const wrongValue = verify.verifyAnswer(
    { summary: "Salary coverage is {{f1}}%.", figures: [{ id: "f1", label: "pct", value: "47", unit: "%", resultId: "t1" }], claims: [] },
    EVIDENCE,
  );
  check("a plausible but absent value is rejected", wrongValue.ok, false);

  // Guards the removal of the old blanket 0-10 allowance, which let any small
  // integer through and made "5%" indistinguishable from a measurement.
  const smallInteger = verify.verifyAnswer(
    { summary: "There are {{f1}} such countries.", figures: [{ id: "f1", label: "n", value: "8", unit: "countries", resultId: "t1" }], claims: [] },
    EVIDENCE,
  );
  check("a small integer is not waved through as an ordinal", smallInteger.ok, false);

  const danglingPlaceholder = verify.verifyAnswer(
    { summary: "It is {{f7}} postings.", figures: [], claims: [] },
    EVIDENCE,
  );
  checkTrue(
    "a placeholder with no figure is caught",
    danglingPlaceholder.issues.some((i) => i.kind === "unknown-placeholder"),
  );

  const badResultId = verify.verifyAnswer(
    { summary: "There are {{f1}} postings.", figures: [{ id: "f1", label: "n", value: "10512", unit: "postings", resultId: "t99" }], claims: [] },
    EVIDENCE,
  );
  checkTrue(
    "a citation to a tool call that never happened is caught",
    badResultId.issues.some((i) => i.kind === "unknown-result-id"),
  );

  const arithmetic = verify.verifyAnswer(
    { summary: "Demand for Python has doubled since last month.", figures: [], claims: [] },
    EVIDENCE,
  );
  checkTrue(
    "a computed relationship the tools did not return is caught",
    arithmetic.issues.some((i) => i.kind === "model-did-arithmetic"),
  );

  const nullFigure = verify.verifyAnswer(
    { summary: "Supply share is {{f1}}.", figures: [{ id: "f1", label: "supply", value: "—", unit: "%", resultId: "t2" }], claims: [] },
    EVIDENCE,
  );
  check("an em dash for a null passes and renders as '—'", nullFigure.rendered.summary, "Supply share is —.");

  const yearOnly = verify.verifyAnswer(
    { summary: "Postings run from 2012 to 2026.", figures: [], claims: [] },
    EVIDENCE,
  );
  check("bare years are labels, not claims", yearOnly.ok, true);

  // =========================================================================
  section("Verifier: structural rules (CLAUDE.md invariants)");

  const gapEvidence: StoredResult[] = [
    stored("g1", "get_curriculum_gap", {
      country: "Nigeria",
      hasCurriculum: true,
      weighting: "weighted",
      supplyUnit: "programme slots",
      qualificationLevel: "degree (B.Sc.)",
      coverageRate: 34.2,
    }),
    stored("g2", "get_curriculum_gap", {
      country: "Rwanda",
      hasCurriculum: true,
      weighting: "weighted",
      supplyUnit: "curriculum learning hours",
      qualificationLevel: "vocational / technician (TVET RQF Level 5)",
      coverageRate: 21.5,
    }),
    stored("g3", "get_curriculum_gap", {
      country: "Ghana",
      hasCurriculum: true,
      weighting: "presence-only",
      supplyUnit: "unweighted (skill named, emphasis not published)",
      qualificationLevel: "SECONDARY school (senior high)",
      coverageRate: 8.1,
    }),
  ];

  const crossCountry = verify.verifyAnswer(
    {
      summary: "Nigeria has a higher supply share than Rwanda.",
      figures: [],
      claims: [],
    },
    gapEvidence,
  );
  checkTrue(
    "rule 6: cross-country supply comparison is blocked",
    crossCountry.issues.some((i) => i.kind === "cross-country-supply"),
  );

  const crossLevel = verify.verifyAnswer(
    { summary: "Nigeria's coverage is better than Ghana's coverage.", figures: [], claims: [] },
    gapEvidence,
  );
  checkTrue(
    "rule 12: coverage ranked across qualification levels is blocked",
    crossLevel.issues.some((i) => i.kind === "cross-level-ranking"),
  );

  const presenceOnlyGap = verify.verifyAnswer(
    { summary: "Ghana's supply share is {{f1}}%.", figures: [{ id: "f1", label: "supply", value: "8.1", unit: "%", resultId: "g3" }], claims: [] },
    gapEvidence,
  );
  checkTrue(
    "rule 11: a supply figure for a presence-only source is blocked",
    presenceOnlyGap.issues.some((i) => i.kind === "presence-only-gap"),
  );

  const mixEvidence = [stored("m1", "get_demand_mix", { technical: 44, digital: 20, soft: 6, business: 30, topCategoryShare: 44 })];
  const mixAsGap = verify.verifyAnswer(
    { summary: "There is a technical skills gap of {{f1}}%.", figures: [{ id: "f1", label: "share", value: "44", unit: "%", resultId: "m1" }], claims: [] },
    mixEvidence,
  );
  checkTrue(
    "demand mix relabelled as a gap is blocked",
    mixAsGap.issues.some((i) => i.kind === "demand-mix-called-gap"),
  );

  // Negative controls: the rules must not fire on legitimate answers.
  const legitSingleCountry = verify.verifyAnswer(
    { summary: "The Nigeria curriculum covers {{f1}}% of measured demand.", figures: [{ id: "f1", label: "coverage", value: "34.2", unit: "%", resultId: "g1" }], claims: [] },
    gapEvidence,
  );
  check("negative control: one country's own coverage is fine", legitSingleCountry.ok, true);

  const legitMix = verify.verifyAnswer(
    { summary: "Technical skills are {{f1}}% of categorised demand mix.", figures: [{ id: "f1", label: "share", value: "44", unit: "%", resultId: "m1" }], claims: [] },
    mixEvidence,
  );
  check("negative control: demand mix called demand mix is fine", legitMix.ok, true);

  // =========================================================================
  section("Insight detection is deterministic");

  const emptySnapshot: InsightSnapshot = {
    country: "Chad",
    totalJobs: 0,
    topSkills: [],
    demandMix: { technical: 0, digital: 0, soft: 0, business: 0, topCategoryShare: 0 },
    emerging: [],
    employers: { top10SharePct: 0, singlePostingEmployers: 0, namedEmployers: 0, unknownPct: 0, salaryDisclosure: { withSalary: 0, total: 0, pct: 0 } },
    gap: null,
  };
  check("an empty slice yields no insights at all", detectors.detectInsightCandidates(emptySnapshot).length, 0);

  const snapshot: InsightSnapshot = {
    country: "Nigeria",
    totalJobs: 2125,
    topSkills: [
      { name: "Data Analysis", tier1: "data", demandPct: 12.4, mentions: 732 },
      { name: "Python", tier1: "software", demandPct: 5.2, mentions: 310 },
    ],
    demandMix: { technical: 55, digital: 20, soft: 5, business: 20, topCategoryShare: 55 },
    emerging: [
      { name: "Kubernetes", growthPct: 40, recentCount: 12, priorCount: 8 },
      { name: "Noise", growthPct: 400, recentCount: 2, priorCount: 1 },
      { name: "NotComparable", growthPct: null, recentCount: 40, priorCount: 0 },
    ],
    employers: { top10SharePct: 52, singlePostingEmployers: 300, namedEmployers: 800, unknownPct: 3, salaryDisclosure: { withSalary: 20, total: 2125, pct: 0.9 } },
    gap: {
      country: "Nigeria",
      coverageRate: 34.2,
      weighting: "weighted",
      supplyUnit: "programme slots",
      unmappedSupplyPct: 14,
      statedButUnweighted: null,
      topGapSkill: { skill: "Data Analysis", demandPct: 12.4, supplyPct: 2.1, gapScore: 10.3 },
      mostOverTaught: { skill: "Mathematics", demandPct: 0.4, supplyPct: 9.0, gapScore: -8.6 },
    },
  };

  const candidates = detectors.detectInsightCandidates(snapshot);
  const ids = candidates.map((c) => c.id);
  checkTrue("a real growth signal becomes a candidate", ids.includes("emerging:Kubernetes"));
  checkTrue(
    "a large % over a tiny base does NOT (noise floor)",
    !ids.some((id) => id === "emerging:Noise"),
  );
  checkTrue(
    "a null growthPct never becomes a candidate",
    !ids.some((id) => id === "emerging:NotComparable"),
  );
  checkTrue("curriculum coverage is detected", ids.includes("coverage:Nigeria"));
  checkTrue("the over-taught side of the distribution is surfaced too", ids.some((id) => id.startsWith("over-taught:")));
  checkTrue(
    "every figure carries a unit and a source",
    candidates.every((c) => c.figures.every((f) => f.unit.length > 0 && f.from.length > 0)),
  );
  checkTrue(
    "every candidate has deterministic prose with no placeholders",
    candidates.every((c) => c.fallbackSentence.length > 30 && !c.fallbackSentence.includes("{{")),
  );
  checkTrue(
    "a null figure renders as an em dash, never 0",
    detectors
      .detectInsightCandidates({ ...snapshot, gap: { ...snapshot.gap!, topGapSkill: { skill: "X", demandPct: 5, supplyPct: null, gapScore: 5 } } })
      .flatMap((c) => c.figures)
      .filter((f) => f.value === null)
      .every((f) => f.valueText === "—"),
  );

  const curated = detectors.curateCandidates(candidates);
  checkTrue("curation caps the panel", curated.length <= 5);
  check(
    "curation is stable across calls (the panel must not reshuffle)",
    detectors.curateCandidates(candidates).map((c) => c.id),
    curated.map((c) => c.id),
  );
  checkTrue(
    "at most two candidates per family",
    Object.values(
      curated.reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.family]: (acc[c.family] ?? 0) + 1 }), {}),
    ).every((n) => n <= 2),
  );

  const presenceSnapshot: InsightSnapshot = {
    ...snapshot,
    country: "Ghana",
    gap: { ...snapshot.gap!, country: "Ghana", weighting: "presence-only", unmappedSupplyPct: null, topGapSkill: null, mostOverTaught: null },
  };
  const presenceCandidates = detectors.detectInsightCandidates(presenceSnapshot);
  checkTrue(
    "a presence-only source produces the limitation as an insight",
    presenceCandidates.some((c) => c.id === "presence-only:Ghana"),
  );
  checkTrue(
    "...and carries no supply figure at all",
    presenceCandidates.find((c) => c.id === "presence-only:Ghana")!.figures.length === 0,
  );
  checkTrue(
    "...and produces no gap-skill candidate",
    !presenceCandidates.some((c) => c.id.startsWith("gap-skill:")),
  );

  // =========================================================================
  section("Semantic layer stays in sync with code");

  const doc = buildSemanticLayer({
    totalJobs: 10512,
    countriesWithJobs: 49,
    topCountries: [{ country: "South Africa", jobs: 6583 }],
    withSalary: 176,
    salaryPct: 1.7,
    unknownCompany: 292,
    estimatedDates: 0,
    earliest: "2012-08-17",
    latest: "2026-08-14",
    skillsWithJobs: 272,
  });

  checkTrue(`stays inside the size budget (${doc.length} chars)`, doc.length <= 6144);
  checkTrue(
    "names every curriculum country from the live registry",
    curriculumCountries().every((c) => doc.includes(c.country)),
  );
  checkTrue(
    "names every supply unit in use",
    curriculumCountries()
      .filter((c) => c.weighting === "weighted")
      .every((c) => doc.includes(c.supplyUnit)),
  );
  checkTrue("uses the canonical Ivory Coast label", doc.includes("Ivory Coast") && !doc.includes("Côte d'Ivoire"));
  checkTrue("states the subtraction rule", /demandPct MINUS supplyPct/.test(doc));
  checkTrue("states that soft skills are unmeasurable", /SOFT SKILLS ARE UNMEASURABLE/.test(doc));
  checkTrue("states the dominant-country skew", /63% of all postings/.test(doc));
  checkTrue("invents no URLs (CLAUDE.md rule 2)", !/https?:\/\//.test(doc));
  checkTrue(
    "does not hardcode a country list outside the registry",
    !doc.includes("Nigeria, Ethiopia and Rwanda only"),
  );

  // =========================================================================
  section("Result store keeps payloads out of the conversation");

  const store = new ResultStore();
  store.put(stored("s1", "get_jobs", { postings: Array.from({ length: 400 }, (_, i) => ({ title: `Job ${i}`, company: "X".repeat(200) })) }));
  const preview = previewResult((store.get("s1") as StoredResult).result, "s1");
  checkTrue(
    "a large result is previewed, not inlined whole",
    JSON.stringify(preview).length < JSON.stringify((store.get("s1") as StoredResult).result).length,
  );
  const small = previewResult({ a: 1 }, "s2");
  check("a small result passes through untouched", small, { a: 1 });

  const arrayPreview = previewResult(Array.from({ length: 300 }, (_, i) => ({ n: i })), "s3") as Record<string, unknown>;
  checkTrue("array previews state how many rows were omitted", typeof arrayPreview.omitted === "number" && (arrayPreview.omitted as number) > 0);
  checkTrue("array previews keep whole elements, so nothing is malformed", Array.isArray(arrayPreview.rows));

  // =========================================================================
  section("Agent loop control flow (injected model)");

  const { answerQuestion } = await import("@/lib/copilot/agent");

  function fakeModel(script: ((params: CallParams) => ModelResponse | Promise<ModelResponse>)[]) {
    let turn = 0;
    const seen: CallParams[] = [];
    const call = async (params: CallParams): Promise<ModelResponse> => {
      seen.push(params);
      const step = script[Math.min(turn, script.length - 1)];
      turn += 1;
      return step(params);
    };
    return { call: call as unknown as typeof import("@/lib/agent/model-client").callModel, seen };
  }

  const toolUse = (id: string, name: string, input: Record<string, unknown>): ModelResponse => ({
    id: "m", model: "fake", role: "assistant", stop_reason: "tool_use",
    content: [{ type: "tool_use", id, name, input }],
  });

  if (!process.env.DATABASE_URL) {
    skipped += 1;
    console.log("  skip  loop checks need DATABASE_URL (the semantic layer reads live counts)");
  } else {
    const abstain = fakeModel([
      () => toolUse("a1", tools.ABSTAIN_TOOL_NAME, { reason: "not-measurable", explanation: "Soft skills are not visible in this corpus." }),
    ]);
    const abstained = await answerQuestion({ question: "How much teamwork is in demand?", call: abstain.call });
    check("cannot_answer short-circuits and is a success", [abstained.ok, abstained.mode], [true, "abstained"]);
    check("...with the reason preserved", abstained.abstention?.reason, "not-measurable");

    const silent = fakeModel([
      () => ({ id: "m", model: "fake", role: "assistant", stop_reason: "end_turn", content: [] }),
    ]);
    const stalled = await answerQuestion({ question: "anything", call: silent.call });
    checkTrue("three empty responses ends the run instead of spinning 10 times", stalled.iterations <= 4, `iterations=${stalled.iterations}`);

    const dies = fakeModel([
      () => toolUse("d1", "get_scope", {}),
      () => {
        throw new Error("model unreachable");
      },
    ]);
    const salvaged = await answerQuestion({ question: "how many postings?", call: dies.call });
    check("a model death after a successful tool call salvages the figures", [salvaged.ok, salvaged.mode], [true, "salvaged"]);
    checkTrue("...and the evidence is preserved", salvaged.evidence.length === 1);

    const forced = fakeModel([() => toolUse("f1", "get_scope", {})]);
    await answerQuestion({ question: "x", call: forced.call });
    const lastChoices = forced.seen.map((p) => p.toolChoice);
    checkTrue(
      "the terminal tool is forced at the end of the budget",
      lastChoices.some((c) => c?.type === "tool" && c.name === tools.SUBMIT_TOOL_NAME),
    );
    checkTrue(
      "...and not forced at the start",
      lastChoices[0]?.type === "auto",
    );
    // A slow model: ASU's gateway takes 20-60 s a turn. Scaled down to 1.5 s turns
    // against a 4 s budget, so one tool round leaves time for exactly one answer turn.
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const slow = fakeModel([
      async () => {
        await sleep(1500);
        return toolUse("s1", "get_scope", {});
      },
    ]);
    const slowRun = await answerQuestion({ question: "how many postings?", call: slow.call, budgetMs: 4000 });
    check("a slow model's first turn is free to fetch figures", slow.seen[0]?.toolChoice, { type: "auto" });
    check(
      "...and once the time left fits one turn but not two, the answer is forced",
      slow.seen[1]?.toolChoice,
      { type: "tool", name: tools.SUBMIT_TOOL_NAME },
    );
    checkTrue(
      "a run that runs out of time says so, not that it ran out of steps",
      /time limit/.test(slowRun.caveats[0] ?? "") && !/10 steps/.test(slowRun.caveats[0] ?? ""),
      JSON.stringify(slowRun.caveats),
    );

    // The verifier rejects the answer, then time runs out before the repair. This is
    // the run in the user's screenshot: it used to drop the answer and show
    // "Figures only" with no figures at all.
    const late = fakeModel([
      () => toolUse("l1", "get_scope", {}),
      async () => {
        await sleep(2000);
        return toolUse("l2", tools.SUBMIT_TOOL_NAME, {
          summary: "There are {{f1}} postings.",
          figures: [{ id: "f1", label: "Postings", value: "123456789", unit: "postings", resultId: "l1" }],
          claims: [],
        });
      },
    ]);
    const lateRun = await answerQuestion({ question: "how many postings?", call: late.call, budgetMs: 1500 });
    check("a rejected answer with no time to repair ends as withheld wording", lateRun.mode, "blocked");
    checkTrue("...its prose is not shown", lateRun.answer === null);
    checkTrue(
      "...and the figure that failed the check is not shown either",
      !(lateRun.figures ?? []).some((figure) => figure.value === "123456789"),
    );

    checkTrue(
      "the country filter is restated in the prompt so it survives a follow-up",
      /Filter in force: Kenya/.test(
        JSON.stringify(
          (await (async () => {
            const probe = fakeModel([() => toolUse("p1", "get_scope", {})]);
            await answerQuestion({ question: "and Kenya?", country: "Kenya", call: probe.call });
            return probe.seen[0].messages;
          })()),
        ),
      ),
    );
  }

  // =========================================================================
  section("Read-only by construction");

  const { readFileSync, readdirSync } = await import("node:fs");
  const copilotSources = readdirSync("lib/copilot").filter((f) => f.endsWith(".ts"));
  const combined = copilotSources.map((f) => readFileSync(`lib/copilot/${f}`, "utf8")).join("\n");
  checkTrue("no raw SQL anywhere in lib/copilot", !/\$queryRaw|\$executeRaw/.test(combined));
  checkTrue(
    "no write operations anywhere in lib/copilot",
    !/prisma\.\w+\.(create|update|upsert|delete|createMany|deleteMany)/.test(combined),
  );
  checkTrue(
    "the expensive page aggregator is not imported (it runs ~40 queries)",
    !/import\s*\{[^}]*getDashboardData/.test(combined),
  );
  checkTrue(
    "the removed demand-vs-supply metrics are not reintroduced",
    !/getDemandVsSupply|getWeeklyGapTrend/.test(combined),
  );
  checkTrue(
    "trend queries exclude estimated posting dates",
    /postedAtEstimated: false/.test(readFileSync("lib/copilot/tools.ts", "utf8")),
  );

  // =========================================================================
  if (!live) {
    console.log("\n(skipping live call — pass --live to ask the real model one question)");
  } else {
    const { isModelConfigured, configurationProblem, modelName, providerName } = await import("@/lib/agent/model-client");
    if (!isModelConfigured()) {
      skipped += 1;
      console.log(`\n  skip  not configured: ${configurationProblem()}`);
    } else {
      section(`Live: ${providerName()} / ${modelName()}`);
      const run = await answerQuestion({
        question: "What are the top 3 skills in Nigeria?",
        country: "Nigeria",
      });
      console.log(`  mode=${run.mode} iterations=${run.iterations} toolCalls=${run.trace.length}`);
      console.log(`  tools: ${run.trace.map((t) => t.tool).join(" -> ") || "(none)"}`);
      if (run.answer) console.log(`  answer: ${run.answer.summary}`);
      if (run.abstention) console.log(`  abstained: ${run.abstention.reason} — ${run.abstention.explanation}`);
      if (run.issues.length) console.log(`  issues: ${run.issues.map((i) => i.kind).join(", ")}`);
      checkTrue("live: the run completed without an error", run.ok, run.message ?? "");
      checkTrue(
        "live: no unverified figure reached the output",
        run.mode !== "answered" || run.issues.length === 0,
      );
      checkTrue("live: at least one metric tool was called", run.trace.length > 0);
    }
  }

  console.log(
    failures === 0
      ? `\nAll checks passed.${skipped ? ` (${skipped} skipped)` : ""}`
      : `\n${failures} check(s) FAILED.`,
  );
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

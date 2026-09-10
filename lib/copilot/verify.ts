/**
 * The gate. Every number the model wrote must be a number a tool returned.
 *
 * This is `lib/agent/normalize.ts`'s philosophy applied to prose: model output is
 * an unverified claim until re-derived. There, a hedged location was discarded
 * because "the prompt is not the enforcement point". Here the same applies to
 * figures — the system prompt tells the model not to invent numbers, and this file
 * is what makes that true.
 *
 * Deliberately deterministic, not an LLM judge. arXiv 2608.09254 (2026) found a
 * rule-gated 7B agent beat a direct-prompted 32B on business correctness, cutting
 * false successes from 0.754 to 0.351 of returned answers and reaching zero wrong
 * numbers on answerable tasks — the gain came from deterministic post-execution
 * checks, not from a bigger model. A judge model would just be a second thing that
 * can be wrong, and it could not be tested offline.
 *
 * Two classes of check:
 *
 *   NUMERIC   every figure in the prose appears in some tool result.
 *   STRUCTURAL the answer does not make a comparison the data cannot support,
 *              even when each individual number is real. These are the CLAUDE.md
 *              invariants — cross-country supply units (rule 6), presence-only gap
 *              scores (rule 11), cross-level coverage ranking (rule 12), and
 *              demand mix relabelled as a gap.
 *
 * Structural checks matter because a wrong comparison is not a wrong number: "Rwanda
 * supplies 12% against Nigeria's 8%" can be two correct figures and still a false
 * statement, because those percentages are shares of learning hours and of
 * programme slots respectively.
 */

import type { StoredResult } from "@/lib/copilot/result-store";

export type AnswerClaim = { text: string; resultId?: string };

export type AnswerFigure = {
  id: string;
  label: string;
  /** Copied verbatim from a tool result, or "—" for a null. */
  value: string;
  unit: string;
  resultId?: string;
  field?: string;
};

export type CopilotAnswer = {
  summary: string;
  figures?: AnswerFigure[];
  claims: AnswerClaim[];
  caveats?: string[];
  suggestedChart?: string;
};

/** Rendered text with `{{fN}}` replaced, plus which figures were used. */
export type Rendered = { summary: string; claims: string[]; usedFigureIds: string[] };

/**
 * Substitute `{{fN}}` placeholders.
 *
 * The model is asked to write placeholders rather than digits, so that a typed
 * number is a protocol violation instead of something we have to catch after the
 * fact. That inverts the burden: the default path cannot contain a fabricated
 * figure, because the only numbers in the output are ones copied out of a tool
 * result. The regex pass below is then a backstop for models that type digits
 * anyway — small models often will.
 */
export function renderAnswer(answer: CopilotAnswer): Rendered {
  const byId = new Map((answer.figures ?? []).map((f) => [f.id, f]));
  const used = new Set<string>();

  const substitute = (text: string) =>
    text.replace(/\{\{\s*(f\d+)\s*\}\}/g, (whole, id: string) => {
      const figure = byId.get(id);
      if (!figure) return whole; // Left intact so the verifier can flag it.
      used.add(id);
      return figure.value;
    });

  return {
    summary: substitute(answer.summary),
    claims: answer.claims.map((claim) => substitute(claim.text)),
    usedFigureIds: [...used],
  };
}

export type VerificationIssue = {
  kind:
    | "unverified-figure"
    | "unknown-placeholder"
    | "figure-not-in-results"
    | "model-did-arithmetic"
    | "unknown-result-id"
    | "cross-country-supply"
    | "presence-only-gap"
    | "cross-level-ranking"
    | "demand-mix-called-gap"
    /** A comparison across curricula that names no country, so the rules above miss it. */
    | "ambiguous-comparison"
    /** A comparative or prescriptive judgement carrying no checkable figure. */
    | "qualitative-overreach"
    /** A quotation attributed to retrieved evidence that the evidence does not contain. */
    | "unquoted-evidence";
  detail: string;
  /** The exact text that failed, so a retry can name it. */
  offending: string;
};

export type VerificationOutcome = {
  ok: boolean;
  issues: VerificationIssue[];
  /** Numbers that did check out, for the provenance display. */
  verifiedFigures: string[];
  /** The substituted text, safe to show only when `ok` is true. */
  rendered: Rendered;
};

/**
 * Words that assert a derived quantity. If the model says a figure "doubled", it
 * computed something — and computation is the one thing it is not allowed to do,
 * because no tool returned that ratio for the verifier to check.
 */
const ARITHMETIC_WORDS =
  /\b(doubled?|tripled?|quadrupled?|halved?|twice as|three times as|an order of magnitude|percentage points? (?:higher|lower)|on average across)\b/i;

/**
 * Numbers written the way this app writes them.
 *
 * `formatInt`/`formatCurrency` in `app/components/charts/shared.tsx` use
 * `Intl.NumberFormat("en-US")`, so 6583 legitimately appears as "6,583" and
 * "$6,583". A verifier that only compared raw digits would reject the app's own
 * formatting as fabricated.
 */
function formattedVariants(value: number): string[] {
  const out = new Set<string>();
  const add = (s: string) => out.add(s);

  add(String(value));
  if (Number.isFinite(value)) {
    add(new Intl.NumberFormat("en-US").format(value));
    // Rounded forms: a model quoting 63% from 62.64 is reporting, not inventing.
    add(String(Math.round(value)));
    add(new Intl.NumberFormat("en-US").format(Math.round(value)));
    add(value.toFixed(1));
    add(value.toFixed(2));
    // Trailing-zero forms of the same value ("1.70" and "1.7").
    add(String(Number(value.toFixed(1))));
    add(String(Number(value.toFixed(2))));
  }
  return [...out];
}

/**
 * Tools whose results contain SCRAPED TEXT, and are therefore untrusted.
 *
 * This distinction closes a hole that predates the retrieval tools and that the
 * README believes is already closed. `buildAllowSet` harvests numbers out of every
 * string at every depth, and `get_jobs` returns job titles and company names taken
 * verbatim off third-party job boards. So a posting genuinely titled
 * "Top 50000 Jobs in Lagos" put "50000" into the allow-set, and the model could
 * then assert "there are 50,000 postings" and pass verification — the numeric gate
 * the README credits with stopping prompt injection was the thing carrying it.
 *
 * For these tools, numbers in STRUCTURED NUMERIC FIELDS are still trusted (a
 * `salaryMinUsd` of 45000 is a real column, and `score: 0.82` is computed by us),
 * but numbers found INSIDE string values are not. That keeps the drill-down useful
 * without letting an attacker choose what the verifier will accept.
 */
const UNTRUSTED_TEXT_TOOLS = new Set(["get_jobs", "search_postings"]);

type CollectMode = "trusted" | "untrusted-strings";

/** Collect every number appearing anywhere in a tool result, at any depth. */
function collectNumbers(
  value: unknown,
  into: Set<string>,
  mode: CollectMode = "trusted",
  depth = 0,
): void {
  if (depth > 8 || value === null || value === undefined) return;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return;
    for (const variant of formattedVariants(value)) into.add(variant);
    return;
  }

  if (typeof value === "string") {
    // The one line that closes the injection hole. A scraped title is attacker-
    // controlled text; whatever digits it contains are not measurements.
    if (mode === "untrusted-strings") return;
    // Numbers embedded in a tool's own note text are legitimate evidence too.
    for (const match of value.matchAll(/-?\d+(?:\.\d+)?/g)) {
      const parsed = Number(match[0]);
      if (Number.isFinite(parsed)) for (const variant of formattedVariants(parsed)) into.add(variant);
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) collectNumbers(item, into, mode, depth + 1);
    return;
  }

  if (typeof value === "object") {
    for (const inner of Object.values(value as Record<string, unknown>)) {
      collectNumbers(inner, into, mode, depth + 1);
    }
  }
}

export function buildAllowSet(results: StoredResult[]): Set<string> {
  const allowed = new Set<string>();
  for (const stored of results) {
    const mode: CollectMode = UNTRUSTED_TEXT_TOOLS.has(stored.tool)
      ? "untrusted-strings"
      : "trusted";
    collectNumbers(stored.result, allowed, mode);
    // Arguments count as evidence: a window of "30 days" the model itself passed
    // is not a fabricated figure. Always trusted — these are the model's own
    // arguments, validated by the tool schema, not third-party text.
    collectNumbers(stored.args, allowed, "trusted");
  }
  // Deliberately NO blanket allowance for small integers. An earlier version
  // admitted 0-10 as "ordinals and list positions", which let the model write
  // "salary coverage is 5%" when the measured value was 1.7% — precisely the class
  // of error this file exists to stop. Legitimate small numbers are already
  // covered: a `limit: 3` the model passed is in `args`, and anything a tool
  // computed is in the result.
  return allowed;
}

/** Every string a retrieval tool returned, for the quotation-grounding check. */
export function retrievedText(results: StoredResult[]): string {
  const parts: string[] = [];
  const walk = (value: unknown, depth = 0): void => {
    if (depth > 8 || value === null || value === undefined) return;
    if (typeof value === "string") {
      parts.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    if (typeof value === "object") {
      for (const inner of Object.values(value as Record<string, unknown>)) walk(inner, depth + 1);
    }
  };
  for (const stored of results) walk(stored.result);
  return parts.join("\n");
}

/**
 * Numbers in prose, excluding things that are not measurements: years, dates,
 * ordinals attached to words ("top 5" is caught by the small-integer allowance
 * above), and percent signs / commas which are formatting rather than value.
 */
export function extractFigures(text: string): string[] {
  const out: string[] = [];
  // Strip ISO dates and bare years first — they are labels, not findings.
  const cleaned = text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/\b(19|20)\d{2}\b/g, " ");

  for (const match of cleaned.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) {
    out.push(match[0]);
  }
  return out;
}

/** Normalise a written figure to the forms the allow-set holds. */
function candidateForms(figure: string): string[] {
  const bare = figure.replace(/,/g, "");
  const parsed = Number(bare);
  const forms = new Set<string>([figure, bare]);
  if (Number.isFinite(parsed)) for (const variant of formattedVariants(parsed)) forms.add(variant);
  return [...forms];
}

// ---------------------------------------------------------------------------
// Structural rules
// ---------------------------------------------------------------------------

/** Which gap countries appear in the evidence, and how they are weighted. */
function gapContext(results: StoredResult[]) {
  const countries: { country: string; weighting: string; level: string }[] = [];
  let sawDemandMix = false;

  for (const stored of results) {
    if (stored.tool === "get_demand_mix") sawDemandMix = true;
    if (stored.tool !== "get_curriculum_gap") continue;
    const result = stored.result as Record<string, unknown> | null;
    if (!result || result.hasCurriculum !== true) continue;
    countries.push({
      country: String(result.country ?? ""),
      weighting: String(result.weighting ?? ""),
      level: String(result.qualificationLevel ?? ""),
    });
  }
  return { countries, sawDemandMix };
}

const SUPPLY_WORDS = /\b(supply\s*(?:share|pct|percentage)?|supplypct|gap\s*score|gapscore|gap\s*index|gapindex|curriculum\s*(?:weight|emphasis|hours|slots|items))\b/i;
const COMPARISON_WORDS = /\b(more|less|higher|lower|greater|fewer|better|worse|than|versus|vs\.?|compared\s+with|compared\s+to|ahead\s+of|behind|outperforms?|leads?|ranks?|ranking|top|best|worst)\b/i;
const COVERAGE_WORDS = /\b(coverage\s*(?:rate|pct)?|covers?|covered)\b/i;

/**
 * Ways of referring to a country without naming it.
 *
 * This is what closes the README's first weak point. The rules above key on
 * literal country names, so "the first covers more than the second" makes exactly
 * the forbidden comparison while matching none of them. The countries are still
 * present — they are in the run's EVIDENCE, because a gap tool had to be called to
 * produce the figures — so the fix is to notice the anaphora rather than the name.
 */
const ANAPHORIC_REFERENCE =
  /\b(the\s+(first|second|third|latter|former|other|one)|it|they|both|the\s+two|each|that\s+country|this\s+country|these\s+countries|those\s+countries)\b/i;

function checkStructural(answer: CopilotAnswer, results: StoredResult[]): VerificationIssue[] {
  const issues: VerificationIssue[] = [];
  const { countries, sawDemandMix } = gapContext(results);
  const segments = [answer.summary, ...answer.claims.map((c) => c.text)];

  for (const segment of segments) {
    const named = countries.filter(({ country }) =>
      new RegExp(`\\b${country.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(segment),
    );

    // Rule 6: two countries' supply figures in one comparative sentence.
    if (named.length >= 2 && SUPPLY_WORDS.test(segment) && COMPARISON_WORDS.test(segment)) {
      issues.push({
        kind: "cross-country-supply",
        detail:
          `Compares curriculum supply across ${named.map((n) => n.country).join(" and ")}. Their supply units are different measures ` +
          `and are not convertible, so the comparison is not meaningful (CLAUDE.md rule 6).`,
        offending: segment,
      });
    }

    // Rule 12: coverage ranked across qualification levels.
    if (named.length >= 2 && COVERAGE_WORDS.test(segment) && COMPARISON_WORDS.test(segment)) {
      const levels = new Set(named.map((n) => n.level));
      if (levels.size > 1) {
        issues.push({
          kind: "cross-level-ranking",
          detail:
            `Ranks coverage across different qualification levels (${[...levels].join(" vs ")}). A secondary-school curriculum ` +
            `and a degree programme answer different questions and cannot be ranked (CLAUDE.md rule 12).`,
          offending: segment,
        });
      }
    }

    // Rule 11: a supply share or gap score attributed to a presence-only source.
    for (const entry of named) {
      if (entry.weighting !== "presence-only") continue;
      if (SUPPLY_WORDS.test(segment) && /\d/.test(segment)) {
        issues.push({
          kind: "presence-only-gap",
          detail:
            `Gives a supply or gap figure for ${entry.country}, whose source publishes no weights. ` +
            `supplyPct, gapScore and gapIndex are null there and must be shown as "—" (CLAUDE.md rule 11).`,
          offending: segment,
        });
      }
    }

    // Rule 4: demand mix relabelled as a gap.
    //
    // The `!countries.length` condition this used to carry was a bug: it suppressed
    // the whole rule whenever a curriculum tool had also been called in the same
    // turn, which is precisely the turn where confusing demand mix with a gap is
    // most likely and most damaging. What the rule actually needs is to not fire on
    // a sentence that is legitimately about a curriculum gap, so it now requires
    // the category vocabulary and the absence of any curriculum framing in THIS
    // sentence, rather than in the whole run.
    if (
      sawDemandMix &&
      /\bgap\b/i.test(segment) &&
      /\b(technical|digital|soft|business)\b/i.test(segment) &&
      !/\b(curricul|syllabus|taught|supply|programme|course)/i.test(segment) &&
      named.length === 0
    ) {
      issues.push({
        kind: "demand-mix-called-gap",
        detail:
          "Describes category shares as a gap. Those shares are demand mix only — no supply enters them (CLAUDE.md, 'Removed — do not reintroduce').",
        offending: segment,
      });
    }

    // Weak point 1: a comparison across curricula that names no country.
    //
    // Only fires when the evidence actually holds two or more curriculum countries
    // — otherwise "it covers more of the demand than the curriculum teaches" is a
    // within-country statement and perfectly fine.
    if (
      countries.length >= 2 &&
      named.length < 2 &&
      ANAPHORIC_REFERENCE.test(segment) &&
      COMPARISON_WORDS.test(segment) &&
      (SUPPLY_WORDS.test(segment) || COVERAGE_WORDS.test(segment))
    ) {
      issues.push({
        kind: "ambiguous-comparison",
        detail:
          `Compares curricula without naming which countries are being compared, and the evidence ` +
          `covers ${countries.map((c) => c.country).join(" and ")}. Referring to them as "the first" ` +
          `or "the other" does not make the comparison valid — their supply units and qualification ` +
          `levels still differ (CLAUDE.md rules 6 and 12). Name each country and state its figure ` +
          `with its unit, or drop the comparison.`,
        offending: segment,
      });
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------

export function verifyAnswer(answer: CopilotAnswer, results: StoredResult[]): VerificationOutcome {
  const allowed = buildAllowSet(results);
  const knownIds = new Set(results.map((r) => r.id));
  const issues: VerificationIssue[] = [];
  const verified = new Set<string>();

  const rendered = renderAnswer(answer);

  // A placeholder with no matching figure survives substitution intact. Left in
  // the output it would read as literal braces; more importantly it means the
  // model referenced evidence it never supplied.
  for (const text of [rendered.summary, ...rendered.claims]) {
    for (const match of text.matchAll(/\{\{\s*(f\d+)\s*\}\}/g)) {
      issues.push({
        kind: "unknown-placeholder",
        detail: `The answer references ${match[1]}, but no figure with that id was supplied.`,
        offending: match[0],
      });
    }
  }

  // Each declared figure must itself be a value some tool returned. This is the
  // check that makes the placeholder protocol worth anything: without it the
  // model could simply put a fabricated number in `value` instead of in the prose.
  for (const figure of answer.figures ?? []) {
    if (figure.value === "—" || figure.value.trim() === "") continue;
    const hit = candidateForms(figure.value).some((form) => allowed.has(form));
    if (!hit) {
      issues.push({
        kind: "figure-not-in-results",
        detail:
          `Figure ${figure.id} ("${figure.label}") has value ${figure.value}, which no tool returned. ` +
          `Copy values verbatim from a tool result.`,
        offending: figure.value,
      });
    }
    if (figure.resultId && !knownIds.has(figure.resultId)) {
      issues.push({
        kind: "unknown-result-id",
        detail: `Figure ${figure.id} cites result "${figure.resultId}", which is not a tool call that was made.`,
        offending: figure.resultId,
      });
    }
  }

  const segments: { label: string; text: string }[] = [
    { label: "summary", text: rendered.summary },
    ...rendered.claims.map((text, index) => ({ label: `claim ${index + 1}`, text })),
  ];

  for (const { label, text } of segments) {
    if (ARITHMETIC_WORDS.test(text)) {
      const word = text.match(ARITHMETIC_WORDS)?.[0] ?? "";
      issues.push({
        kind: "model-did-arithmetic",
        detail:
          `The ${label} says "${word}", which asserts a computed relationship. No tool returned that ` +
          `quantity, so it cannot be checked. State the two figures instead and let the reader compare.`,
        offending: word,
      });
    }
  }

  for (const { label, text } of segments) {
    for (const figure of extractFigures(text)) {
      const hit = candidateForms(figure).some((form) => allowed.has(form));
      if (hit) verified.add(figure);
      else {
        issues.push({
          kind: "unverified-figure",
          detail: `The figure ${figure} in the ${label} does not appear in any tool result. It cannot be stated.`,
          offending: figure,
        });
      }
    }
  }

  // A claim pointing at evidence that does not exist cannot be traced, so it is
  // not verifiable even if its numbers happen to appear elsewhere.
  for (const [index, claim] of answer.claims.entries()) {
    if (claim.resultId && !knownIds.has(claim.resultId)) {
      issues.push({
        kind: "unknown-result-id",
        detail: `Claim ${index + 1} cites result "${claim.resultId}", which is not one of the tool calls made (${[...knownIds].join(", ") || "none"}).`,
        offending: claim.resultId,
      });
    }
  }

  // Structural rules run over the SUBSTITUTED text: a comparison spelled with
  // placeholders is still a comparison.
  issues.push(
    ...checkStructural(
      { ...answer, summary: rendered.summary, claims: rendered.claims.map((text) => ({ text })) },
      results,
    ),
  );

  return { ok: issues.length === 0, issues, verifiedFigures: [...verified], rendered };
}

/**
 * `verifyAnswer` plus the two semantic guards.
 *
 * A separate async entry point rather than making `verifyAnswer` async, because the
 * deterministic core must stay synchronously testable with no embedder — and
 * because if the vector tier is unavailable this still returns the full lexical
 * verdict rather than nothing. The guards can only ADD issues; they can never clear
 * one the deterministic pass raised.
 */
export async function verifyAnswerSemantic(
  answer: CopilotAnswer,
  results: StoredResult[],
  options: { embed?: (text: string) => Promise<number[]> } = {},
): Promise<VerificationOutcome & { guardSkipped?: string }> {
  const outcome = verifyAnswer(answer, results);
  const { checkOverreach } = await import("@/lib/copilot/guards");

  const issues = [...outcome.issues];
  let guardSkipped: string | undefined;

  const segments = [
    { label: "summary", text: outcome.rendered.summary },
    ...outcome.rendered.claims.map((text, index) => ({ label: `claim ${index + 1}`, text })),
  ];

  for (const { label, text } of segments) {
    // Sentence by sentence: a claim that pairs a legitimate figure with an
    // overreaching judgement should be caught on the judgement alone.
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      if (!sentence.trim()) continue;
      const verdict = await checkOverreach(sentence, options);
      if (verdict.overreach) {
        issues.push({
          kind: "qualitative-overreach",
          detail:
            `The ${label} asserts a comparative or prescriptive judgement ("${sentence.trim().slice(0, 120)}") ` +
            `that no tool measured. It carries no figure, so there is nothing to check it against. ` +
            `State the measured figures with their units and let the reader draw the conclusion, or ` +
            `say explicitly that the data cannot support the comparison.`,
          offending: sentence.trim(),
        });
        break; // One per segment is enough to trigger a repair.
      }
      if (verdict.skipped) guardSkipped = verdict.skipped;
    }
  }

  // Quotation grounding: anything in quotes attributed to retrieved evidence must
  // actually appear in it. Retrieval is the one place the model sees free text it
  // could paraphrase into a quotation.
  const corpus = retrievedText(results);
  if (corpus.trim()) {
    const normalise = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();
    const haystack = normalise(corpus);
    for (const { label, text } of segments) {
      for (const match of text.matchAll(/[“"]([^”"]{12,200})[”"]/g)) {
        const quoted = normalise(match[1]);
        if (!haystack.includes(quoted)) {
          issues.push({
            kind: "unquoted-evidence",
            detail:
              `The ${label} presents "${match[1].slice(0, 90)}" as a quotation, but that text does not ` +
              `appear in any retrieved evidence. Quote source text verbatim or do not use quotation marks.`,
            offending: match[1],
          });
        }
      }
    }
  }

  return { ...outcome, ok: issues.length === 0, issues, guardSkipped };
}

/** The retry message: name what failed so the model can fix precisely that. */
export function retryInstruction(issues: VerificationIssue[]): string {
  const lines = issues.slice(0, 6).map((issue) => `- ${issue.detail}`);
  return (
    `Your answer was rejected by the verifier and has NOT been shown to the user. ` +
    `Fix these and call ${"submit_answer"} again:\n${lines.join("\n")}\n\n` +
    `Only state figures that appear verbatim in a tool result. If a figure you need was ` +
    `never returned, either call the tool that would return it, or drop the claim. If the ` +
    `problem is a comparison the data cannot support, drop the comparison or call ` +
    `cannot_answer instead.`
  );
}

/**
 * The copilot's agent loop.
 *
 * Structurally the same as `lib/agent/job-parser.ts` — bounded iterations, a
 * forced terminal tool so a run cannot end with nothing, a history budget, and a
 * salvage path — because that shape has already been debugged against a real
 * provider. The differences are all consequences of answering rather than
 * scraping:
 *
 *   - Fewer steps. Most questions are one to three tool calls; 10 leaves room for
 *     a dead end without letting a confused run wander.
 *   - Two terminal tools. `submit_answer` and `cannot_answer` both end the run,
 *     and abstaining is a success, not a failure (the parser makes the same call
 *     about submitting zero postings).
 *   - A verification gate after the terminal call. If the answer does not check
 *     out, the model gets exactly ONE repair attempt naming what failed, then the
 *     prose is withheld and only the measured figures are shown. One bounded
 *     repair rather than a reflection loop: arXiv 2605.18770 got its gain from
 *     "bounded reflection", and arXiv 2607.06229 found minimal scaffolding
 *     matches or beats elaborate alternatives.
 */

import {
  callModel,
  configurationProblem,
  isModelConfigured,
  modelName,
  type ContentBlock,
  type Message,
} from "@/lib/agent/model-client";
import { ResultStore, previewResult, type StoredResult } from "@/lib/copilot/result-store";
import { semanticLayer } from "@/lib/copilot/semantics";
import {
  ABSTAIN_TOOL_NAME,
  SUBMIT_TOOL_NAME,
  copilotTools,
  executeCopilotTool,
} from "@/lib/copilot/tools";
import {
  renderAnswer,
  retryInstruction,
  verifyAnswerSemantic,
  type CopilotAnswer,
  type Rendered,
  type VerificationIssue,
} from "@/lib/copilot/verify";

const MAX_ITERATIONS = 10;
const HISTORY_BUDGET_CHARS = 60_000;
const KEEP_RECENT_TURNS = 4;
const TOOL_RESULT_CAP = 20_000;

/** Wall clock for the whole run, kept under the route's own limit. */
const DEFAULT_BUDGET_MS = 45_000;

export type Abstention = {
  reason: string;
  explanation: string;
  suggestion?: string;
};

export type TraceStep = {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  ms: number;
  resultId: string;
};

/**
 * A compact summary of a previous turn.
 *
 * Deliberately NOT a raw transcript replayed from the browser: a client-supplied
 * `tool_result` would be forgeable, and a forged figure could then be quoted as
 * evidence. This carries only already-verified output, and the allow-set for the
 * new turn is rebuilt from the new turn's own tool calls — so nothing carried
 * over can become a verified number by itself.
 *
 * Multi-turn state is not optional: arXiv 2605.26394 found stateless multi-turn
 * SQL agents "collapse to zero execution accuracy by Turn 3", and the usual cause
 * is a dropped filter, which is why the country is restated explicitly.
 */
export type TurnSummary = {
  question: string;
  answer: string;
  country?: string;
};

export type CopilotRunResult = {
  ok: boolean;
  mode: "answered" | "repaired" | "abstained" | "blocked" | "salvaged" | "failed";
  model: string;
  question: string;
  country: string;
  /** Present when there is something safe to show. */
  answer: Rendered | null;
  figures: CopilotAnswer["figures"];
  caveats: string[];
  suggestedChart: string | null;
  abstention: Abstention | null;
  issues: VerificationIssue[];
  trace: TraceStep[];
  /** Full tool results, for the "how this was computed" panel. */
  evidence: StoredResult[];
  iterations: number;
  repaired: boolean;
  message?: string;
};

export async function answerQuestion(params: {
  question: string;
  country?: string;
  history?: TurnSummary[];
  budgetMs?: number;
  /** Injectable for offline checks. */
  call?: typeof callModel;
}): Promise<CopilotRunResult> {
  const question = params.question.trim();
  const country = params.country?.trim() || "All Countries";
  const call = params.call ?? callModel;

  const base: Omit<CopilotRunResult, "ok" | "mode"> = {
    model: modelName(),
    question,
    country,
    answer: null,
    figures: [],
    caveats: [],
    suggestedChart: null,
    abstention: null,
    issues: [],
    trace: [],
    evidence: [],
    iterations: 0,
    repaired: false,
  };

  if (!question) {
    return { ...base, ok: false, mode: "failed", message: "A question is required." };
  }
  if (!isModelConfigured()) {
    return {
      ...base,
      ok: false,
      mode: "failed",
      message: configurationProblem() ?? `${modelName()} is not configured.`,
    };
  }

  const deadline = Date.now() + (params.budgetMs ?? DEFAULT_BUDGET_MS);
  const store = new ResultStore();
  const trace: TraceStep[] = [];
  const tools = copilotTools();

  let semantics: string;
  try {
    ({ text: semantics } = await semanticLayer());
  } catch (error) {
    return {
      ...base,
      ok: false,
      mode: "failed",
      message: `Could not read the dataset: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const priorTurns = (params.history ?? []).slice(-3);
  const historyBlock = priorTurns.length
    ? `\n\n[Earlier in this conversation]\n${priorTurns
        .map((turn, i) => `${i + 1}. Q: ${turn.question}\n   A: ${turn.answer}`)
        .join("\n")}\n`
    : "";

  const messages: Message[] = [
    {
      role: "user",
      content:
        `${question}${historyBlock}\n\n` +
        `[Filter in force: ${country}. If this question does not name a country, keep this one ` +
        `and say which country the answer is about.]`,
    },
  ];

  let submitted: CopilotAnswer | null = null;
  let abstention: Abstention | null = null;
  let iterations = 0;
  let emptyResponses = 0;
  let repairsUsed = 0;
  let issues: VerificationIssue[] = [];

  try {
    while (iterations < MAX_ITERATIONS && !submitted && !abstention) {
      // Never start a call that cannot finish inside the budget — that turns a
      // slow provider into a timeout with no salvage.
      if (Date.now() >= deadline) break;

      iterations += 1;
      trimHistory(messages);

      const response = await call({
        system: semantics,
        messages,
        tools,
        // Late in the budget, force a terminal call so a run cannot end silently.
        toolChoice:
          iterations >= MAX_ITERATIONS - 1
            ? { type: "tool", name: SUBMIT_TOOL_NAME }
            : { type: "auto" },
        maxTokens: 2048,
      });

      const toolUses = response.content.filter(
        (b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use",
      );

      if (toolUses.length === 0) {
        if (response.content.length > 0) {
          messages.push({ role: "assistant", content: response.content });
        }
        emptyResponses = response.content.length === 0 ? emptyResponses + 1 : 0;
        if (emptyResponses >= 3) break;

        messages.push({
          role: "user",
          content:
            `You did not call a tool. Use a metric tool to get the figures, then call ` +
            `${SUBMIT_TOOL_NAME}. If the data cannot answer this, call ${ABSTAIN_TOOL_NAME}.`,
        });
        continue;
      }

      messages.push({ role: "assistant", content: response.content });

      const results: ContentBlock[] = [];
      let terminal = false;

      for (const toolUse of toolUses) {
        if (toolUse.name === ABSTAIN_TOOL_NAME) {
          const input = toolUse.input as Record<string, unknown>;
          abstention = {
            reason: String(input.reason ?? "out-of-scope"),
            explanation: String(input.explanation ?? "This cannot be answered from this data."),
            suggestion: typeof input.suggestion === "string" ? input.suggestion : undefined,
          };
          results.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: JSON.stringify({ received: true }),
          });
          terminal = true;
          continue;
        }

        if (toolUse.name === SUBMIT_TOOL_NAME) {
          const candidate = toolUse.input as unknown as CopilotAnswer;
          const outcome = await verifyAnswerSemantic(candidate, store.all());

          if (outcome.ok) {
            submitted = candidate;
            issues = [];
            results.push({
              type: "tool_result",
              tool_use_id: toolUse.id,
              content: JSON.stringify({ received: true, verified: true }),
            });
            terminal = true;
            continue;
          }

          issues = outcome.issues;

          // Exactly one repair. A second failure means the model cannot ground
          // this answer, and asking again just burns budget.
          if (repairsUsed === 0) {
            repairsUsed += 1;
            results.push({
              type: "tool_result",
              tool_use_id: toolUse.id,
              content: JSON.stringify({ received: true, verified: false }),
              is_error: true,
            });
            results.push({ type: "text", text: retryInstruction(outcome.issues) });
            continue;
          }

          // Second failure: keep the candidate only for its figures, which are
          // individually checked below. The prose is not shown.
          submitted = candidate;
          results.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: JSON.stringify({ received: true, verified: false }),
            is_error: true,
          });
          terminal = true;
          continue;
        }

        const startedAt = Date.now();
        const { result, isError } = await executeCopilotTool(
          toolUse.name,
          toolUse.input as Record<string, unknown>,
        );
        const ms = Date.now() - startedAt;

        store.put({
          id: toolUse.id,
          tool: toolUse.name,
          args: toolUse.input as Record<string, unknown>,
          result,
          isError,
          ms,
        });
        trace.push({
          step: trace.length + 1,
          tool: toolUse.name,
          args: toolUse.input as Record<string, unknown>,
          ok: !isError,
          ms,
          resultId: toolUse.id,
        });

        results.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          // The model gets a preview plus the id; the store keeps the whole thing,
          // and the verifier checks against the whole thing.
          content: JSON.stringify({
            result_id: toolUse.id,
            ...(isError
              ? { error: (result as { error?: string })?.error ?? "tool failed" }
              : { data: previewResult(result, toolUse.id) }),
          }).slice(0, TOOL_RESULT_CAP),
          is_error: isError,
        });
      }

      const remaining = MAX_ITERATIONS - iterations;
      if (!terminal && remaining <= 3) {
        results.push({
          type: "text",
          text:
            `[${remaining} step(s) left] Call ${SUBMIT_TOOL_NAME} now with what you have, or ` +
            `${ABSTAIN_TOOL_NAME} if the data cannot answer it.`,
        });
      }

      messages.push({ role: "user", content: results });
    }
  } catch (error) {
    // The model became unreachable. Tool results already gathered are still real
    // numbers, so show those rather than losing the run — the same reasoning as
    // the job parser's salvage, where three model timeouts once discarded ten
    // iterations of completed work.
    const evidence = store.all();
    if (evidence.length > 0) {
      return {
        ...base,
        ok: true,
        mode: "salvaged",
        iterations,
        trace,
        evidence,
        caveats: [
          `${modelName()} became unreachable before writing an answer, so no summary is shown. ` +
            `The figures below came straight from the metric tools.`,
        ],
        message: error instanceof Error ? error.message : String(error),
      };
    }
    return {
      ...base,
      ok: false,
      mode: "failed",
      iterations,
      trace,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const evidence = store.all();

  if (abstention) {
    return { ...base, ok: true, mode: "abstained", abstention, iterations, trace, evidence };
  }

  if (!submitted) {
    if (evidence.length > 0) {
      return {
        ...base,
        ok: true,
        mode: "salvaged",
        iterations,
        trace,
        evidence,
        caveats: [
          `No answer arrived within ${MAX_ITERATIONS} steps. The figures below came straight from ` +
            `the metric tools and are unaffected.`,
        ],
      };
    }
    return {
      ...base,
      ok: false,
      mode: "failed",
      iterations,
      trace,
      message: `${modelName()} did not produce an answer within ${MAX_ITERATIONS} steps.`,
    };
  }

  const finalOutcome = await verifyAnswerSemantic(submitted, evidence);
  const caveats = (submitted.caveats ?? []).filter((c) => typeof c === "string" && c.trim());

  if (!finalOutcome.ok) {
    // Prose withheld. Figures that individually check out are still shown, since
    // they are tool output — this is the "zero wrong numbers" posture: refuse the
    // sentence, keep the measurement.
    const allowedFigures = (submitted.figures ?? []).filter(
      (figure) =>
        !finalOutcome.issues.some(
          (issue) => issue.kind === "figure-not-in-results" && issue.offending === figure.value,
        ),
    );
    return {
      ...base,
      ok: true,
      mode: "blocked",
      iterations,
      trace,
      evidence,
      figures: allowedFigures,
      caveats,
      issues: finalOutcome.issues,
      repaired: repairsUsed > 0,
    };
  }

  return {
    ...base,
    ok: true,
    mode: repairsUsed > 0 ? "repaired" : "answered",
    iterations,
    trace,
    evidence,
    answer: renderAnswer(submitted),
    figures: submitted.figures ?? [],
    caveats,
    suggestedChart:
      typeof submitted.suggestedChart === "string" && submitted.suggestedChart !== "none"
        ? submitted.suggestedChart
        : null,
    repaired: repairsUsed > 0,
  };
}

/**
 * Bound the conversation. Same device as the job parser's `trimHistory`: older
 * tool results are stubbed rather than dropped, and the stub says how to get the
 * data back — which is true, because the store still holds it.
 */
export function trimHistory(messages: Message[]): void {
  let total = 0;
  for (const message of messages) {
    if (typeof message.content === "string") total += message.content.length;
    else
      for (const block of message.content) {
        if (block.type === "tool_result") total += block.content.length;
        else if (block.type === "text") total += block.text.length;
      }
  }
  if (total <= HISTORY_BUDGET_CHARS) return;

  const cutoff = messages.length - KEEP_RECENT_TURNS;
  for (let index = 0; index < cutoff; index += 1) {
    const message = messages[index];
    if (typeof message.content === "string") continue;
    message.content = message.content.map((block) =>
      block.type === "tool_result" && block.content.length > 400
        ? {
            ...block,
            content: `[earlier result omitted to stay inside the context budget — ${block.content.length} characters. The figures from it are still counted in the verification.]`,
          }
        : block,
    );
  }
}

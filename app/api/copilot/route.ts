import { NextRequest, NextResponse } from "next/server";
import {
  configurationProblem,
  endpointUrl,
  isModelConfigured,
  modelName,
} from "@/lib/agent/model-client";
import { answerQuestion, type TurnSummary } from "@/lib/copilot/agent";
import { COUNTRIES } from "@/lib/dashboard-data";
import { curateCandidates, detectInsightCandidates, loadInsightSnapshot } from "@/lib/copilot/detectors";
import { classifyScope, inScopeSuggestions } from "@/lib/copilot/scope";
import { IN_SCOPE_CATEGORIES } from "@/lib/copilot/vector/anchors";
import { conversationalReply } from "@/lib/copilot/conversation";

/**
 * Ask the dataset a question.
 *
 * Read-only by construction: the copilot's tools only ever call analytics
 * functions, so unlike /api/parser there is no preview-then-confirm step — there
 * is nothing to confirm, because nothing is ever written.
 *
 * Two actions:
 *   ask      run the agent over a question and return a verified answer.
 *   insights deterministic insight candidates for a country. No model needed;
 *            the panel renders from these even when nothing is configured.
 */

// The agent's own wall clock is 45 s, or 150 s on ASU's gateway where one DeepSeek
// turn takes 20-60 s (copilotBudgetMs). A turn already started when the budget runs
// out is allowed to finish, so this leaves room for one more turn plus the request.
// A hosting platform's own function limit still applies on top of this.
export const maxDuration = 300;

/**
 * Model calls cost money and this page is public.
 *
 * Its own counter, not the parser's: that one is module-scope inside
 * `app/api/parser/route.ts`, and sharing it would make asking a question block a
 * page parse and vice versa. Per-instance and best-effort — on a serverless host
 * each instance has its own, which is the same honest limitation the parser route
 * documents rather than pretending to global rate limiting.
 */
const COOLDOWN_SECONDS = 5;
let lastRunAt = 0;

const MAX_QUESTION_CHARS = 500;

function validCountry(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  return (COUNTRIES as readonly string[]).includes(value) ? value : "All Countries";
}

function parseHistory(raw: unknown): TurnSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-3)
    .map((entry) => {
      const turn = (entry ?? {}) as Record<string, unknown>;
      return {
        question: String(turn.question ?? "").slice(0, MAX_QUESTION_CHARS),
        answer: String(turn.answer ?? "").slice(0, 600),
        country: typeof turn.country === "string" ? turn.country : undefined,
      };
    })
    .filter((turn) => turn.question && turn.answer);
}

export async function POST(request: NextRequest) {
  // Same opt-in lock as /api/sync and /api/parser, for the same reason: the page
  // cannot hold a secret, so the cooldown is the standing protection and this is
  // the lock for anyone who wants one.
  if (process.env.SYNC_REQUIRE_SECRET === "1") {
    const expected = process.env.SYNC_SECRET;
    if (!expected || request.headers.get("x-sync-secret") !== expected) {
      return NextResponse.json(
        { ok: false, message: "Unauthorized. Provide x-sync-secret header." },
        { status: 401 },
      );
    }
  }

  let body: { question?: string; country?: string; history?: unknown; action?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Expected a JSON body." }, { status: 400 });
  }

  const country = validCountry(body.country);

  // Insight candidates are pure analytics — no model, so no key and no cooldown.
  if (body.action === "insights") {
    try {
      const snapshot = await loadInsightSnapshot(country);
      const candidates = curateCandidates(detectInsightCandidates(snapshot));
      return NextResponse.json({
        ok: true,
        action: "insights",
        country,
        totalJobs: snapshot.totalJobs,
        candidates,
        modelConfigured: isModelConfigured(),
      });
    } catch (error) {
      return NextResponse.json(
        {
          ok: false,
          message: "Could not compute insights.",
          error: error instanceof Error ? error.message : "Unknown error",
        },
        { status: 500 },
      );
    }
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) {
    return NextResponse.json({ ok: false, message: "A question is required." }, { status: 400 });
  }
  if (question.length > MAX_QUESTION_CHARS) {
    return NextResponse.json(
      { ok: false, message: `Questions are limited to ${MAX_QUESTION_CHARS} characters.` },
      { status: 400 },
    );
  }

  const reply = conversationalReply(question);
  if (reply) {
    return NextResponse.json({
      ok: true,
      mode: "conversation",
      country,
      question,
      answer: { summary: reply, claims: [] },
      figures: [],
      caveats: [],
      trace: [],
      evidence: [],
    });
  }

  // ---------------------------------------------------------------------
  // The scope gate, BEFORE the cooldown and before any model call.
  //
  // Before the gate: refusing was a decision the model made, so "evaluate the
  // integral of x squared" reached a small model that answered it happily, under
  // this app's own "every figure is verified" banner. The output verifier could
  // not help — there is no number in "the antiderivative is x³/3 + C" to check.
  //
  // Ahead of the cooldown deliberately: an out-of-scope question costs no tokens,
  // so rate-limiting it would only punish the user for a refusal that was free.
  // Returned 200, like `abstained` and `blocked` — the gate working is a correct
  // outcome, not a server error.
  // ---------------------------------------------------------------------
  const scope = await classifyScope(question);
  if (scope.verdict === "refuse") {
    return NextResponse.json({
      ok: true,
      mode: "out-of-scope",
      country,
      question,
      outOfScope: {
        category: scope.category,
        explanation: scope.explanation,
        tier: scope.tier,
        confidence: scope.confidence,
        inScope: Object.entries(IN_SCOPE_CATEGORIES).map(([id, description]) => ({
          id,
          description,
        })),
        suggestions: inScopeSuggestions(country),
      },
      scopeGate: { mode: scope.mode, tier: scope.tier, neighbours: scope.neighbours },
    });
  }

  // Checked only once the question is known to be in scope. The gate needs no
  // model, so an unconfigured install should still refuse a maths question
  // properly rather than reporting a configuration problem it does not have.
  if (!isModelConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        message:
          configurationProblem() ??
          `${modelName()} is not configured, so questions cannot be answered.`,
      },
      { status: 503 },
    );
  }

  const elapsed = (Date.now() - lastRunAt) / 1000;
  if (lastRunAt > 0 && elapsed < COOLDOWN_SECONDS) {
    return NextResponse.json(
      {
        ok: false,
        mode: "cooldown",
        message: `Asked ${Math.floor(elapsed)}s ago — wait ${Math.ceil(COOLDOWN_SECONDS - elapsed)}s.`,
      },
      { status: 429 },
    );
  }
  lastRunAt = Date.now();

  try {
    const run = await answerQuestion({
      question,
      country,
      history: parseHistory(body.history),
    });

    if (!run.ok) {
      // The agent ran but could not reach the model and had nothing to salvage.
      return NextResponse.json(
        {
          ok: false,
          mode: run.mode,
          message: run.message ?? "The question could not be answered.",
          model: run.model,
          iterations: run.iterations,
          trace: run.trace,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      // "abstained" and "blocked" are correct outcomes, not errors — they are the
      // gate working, so they come back 200 with an explanation.
      mode: run.mode,
      model: run.model,
      endpointHost: safeHost(),
      country: run.country,
      question: run.question,
      answer: run.answer,
      figures: run.figures,
      caveats: run.caveats,
      suggestedChart: run.suggestedChart,
      abstention: run.abstention,
      issues: run.issues,
      repaired: run.repaired,
      iterations: run.iterations,
      trace: run.trace,
      // Full tool results, so "how this was computed" can be audited.
      evidence: run.evidence.map((entry) => ({
        id: entry.id,
        tool: entry.tool,
        args: entry.args,
        ok: !entry.isError,
        ms: entry.ms,
        result: entry.result,
      })),
      verification: {
        figuresShown: run.figures?.length ?? 0,
        issues: run.issues.length,
        blocked: run.mode === "blocked",
      },
      // Surfaced on success too, so "the semantic tier is off" is visible rather
      // than being a silent difference in how strictly the question was screened.
      scopeGate: {
        mode: scope.mode,
        tier: scope.tier,
        category: scope.category,
        degradedReason: scope.degradedReason ?? null,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        message: "The copilot run failed.",
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

function safeHost(): string | null {
  try {
    return new URL(endpointUrl()).host;
  } catch {
    return null;
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    model: modelName(),
    endpointHost: safeHost(),
    configured: isModelConfigured(),
    message:
      "POST { question, country?, history? } to ask, or { action: 'insights', country? } for deterministic insight candidates.",
  });
}

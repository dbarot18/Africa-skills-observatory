/**
 * The wire shape of `POST /api/copilot`, shared by the docked panel and the
 * `/copilot` page.
 *
 * Its own module so the two surfaces cannot drift apart: they render the same
 * modes, the same issue labels and the same refusal state, and a mode added to the
 * route needs handling in exactly one place.
 */

import type { InsightCandidate } from "@/lib/copilot/detectors";

export type Figure = {
  id: string;
  label: string;
  value: string;
  unit: string;
  resultId?: string;
  field?: string;
};

export type TraceStep = {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  ms: number;
  resultId: string;
};

export type EvidenceEntry = {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  ms: number;
  result: unknown;
};

export type OutOfScope = {
  category: string | null;
  explanation: string;
  tier: string;
  confidence: number | null;
  inScope: { id: string; description: string }[];
  suggestions: string[];
};

export type ScopeGate = {
  mode: "full" | "lexical-only";
  tier: string;
  category?: string | null;
  degradedReason?: string | null;
  neighbours?: { text: string; label: "in" | "out"; category: string; score: number }[];
};

export type AnswerMode =
  | "conversation"
  | "answered"
  | "repaired"
  | "abstained"
  | "blocked"
  | "salvaged"
  | "failed"
  | "cooldown"
  | "out-of-scope";

export type Answer = {
  ok: boolean;
  mode: AnswerMode;
  message?: string;
  answer?: { summary: string; claims: string[] } | null;
  figures?: Figure[];
  caveats?: string[];
  abstention?: { reason: string; explanation: string; suggestion?: string } | null;
  issues?: { kind: string; detail: string; offending: string }[];
  repaired?: boolean;
  iterations?: number;
  trace?: TraceStep[];
  suggestedChart?: string | null;
  evidence?: EvidenceEntry[];
  outOfScope?: OutOfScope;
  scopeGate?: ScopeGate;
};

export type Turn = { question: string; country: string; result: Answer };

export type CopilotConfig = {
  configured: boolean;
  model: string;
  endpointHost: string | null;
  message?: string;
};

export type InsightState = { candidates: InsightCandidate[] | null; totalJobs: number | null };

/** Plain-English name for each verifier issue kind. */
export const ISSUE_LABEL: Record<string, string> = {
  "unverified-figure": "a number no metric tool returned",
  "unknown-placeholder": "a reference to a figure never supplied",
  "figure-not-in-results": "a figure whose value no tool produced",
  "model-did-arithmetic": "a calculated comparison the tools did not compute",
  "unknown-result-id": "a citation to a tool call that was not made",
  "cross-country-supply": "a supply comparison across countries with different units",
  "presence-only-gap": "a gap figure for a source that publishes no weights",
  "cross-level-ranking": "a coverage ranking across qualification levels",
  "demand-mix-called-gap": "demand mix described as a gap",
  "ambiguous-comparison": "a comparison between curricula that named neither country",
  "qualitative-overreach": "a judgement no measurement supports",
  "unquoted-evidence": "a quotation the source text does not contain",
};

export const ABSTAIN_LABEL: Record<string, string> = {
  "not-measurable": "This dataset cannot measure that",
  "no-data-for-country": "There is no data for that country",
  "out-of-scope": "That is outside what this dataset covers",
  ambiguous: "The question needs narrowing first",
  "would-violate-comparison-rule": "That comparison would not be meaningful",
};

/** Which tools retrieve text rather than compute a metric. */
export const RETRIEVAL_TOOLS = new Set([
  "search_postings",
  "search_curriculum_evidence",
  "explain_metric",
]);

/** Human labels for the execution trace, so it reads as steps not function names. */
export const TOOL_LABEL: Record<string, string> = {
  resolve_entities: "Resolved names",
  get_scope: "Checked dataset scope",
  get_top_skills: "Ranked skills",
  get_skill_trend: "Measured trend",
  get_emerging_tech: "Compared 30-day windows",
  get_demand_mix: "Computed demand mix",
  get_employers: "Analysed employers",
  get_jobs: "Pulled example postings",
  get_curriculum_gap: "Computed curriculum gap",
  search_postings: "Searched postings by meaning",
  search_curriculum_evidence: "Searched curriculum text",
  explain_metric: "Looked up a definition",
};

export function toolLabel(tool: string): string {
  return TOOL_LABEL[tool] ?? tool;
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  Database,
  Info,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import type { InsightCandidate } from "@/lib/copilot/detectors";
import { CopilotChart, type ChartHint } from "@/app/components/copilot-chart";

/**
 * The AI Analyst, docked to the side of every dashboard page.
 *
 * A panel rather than its own page because the questions people ask are about
 * whatever they are currently looking at — "why is that share so high?" only makes
 * sense next to the chart that raised it. It therefore reads the live country
 * filter from the URL, so the panel is always scoped to the same slice as the page
 * behind it, and re-scopes when the filter changes.
 *
 * Everything it displays is produced the same way as on any other surface: figures
 * come from metric tools and are verified before they are shown. See
 * `lib/copilot/verify.ts`.
 */

type Figure = { id: string; label: string; value: string; unit: string; resultId?: string; field?: string };
type TraceStep = { step: number; tool: string; args: Record<string, unknown>; ok: boolean; ms: number; resultId: string };

type Answer = {
  ok: boolean;
  mode: "answered" | "repaired" | "abstained" | "blocked" | "salvaged" | "failed" | "cooldown";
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
  evidence?: { id: string; tool: string; args: Record<string, unknown>; ok: boolean; ms: number; result: unknown }[];
};

type Turn = { question: string; country: string; result: Answer };

type Config = { configured: boolean; model: string; endpointHost: string | null; message?: string };

const ISSUE_LABEL: Record<string, string> = {
  "unverified-figure": "a number no metric tool returned",
  "unknown-placeholder": "a reference to a figure never supplied",
  "figure-not-in-results": "a figure whose value no tool produced",
  "model-did-arithmetic": "a calculated comparison the tools did not compute",
  "unknown-result-id": "a citation to a tool call that was not made",
  "cross-country-supply": "a supply comparison across countries with different units",
  "presence-only-gap": "a gap figure for a source that publishes no weights",
  "cross-level-ranking": "a coverage ranking across qualification levels",
  "demand-mix-called-gap": "demand mix described as a gap",
};

const ABSTAIN_LABEL: Record<string, string> = {
  "not-measurable": "This dataset cannot measure that",
  "no-data-for-country": "There is no data for that country",
  "out-of-scope": "That is outside what this dataset covers",
  ambiguous: "The question needs narrowing first",
  "would-violate-comparison-rule": "That comparison would not be meaningful",
};

const SEVERITY_STYLE: Record<InsightCandidate["severity"], string> = {
  info: "border-slate-200 bg-slate-50",
  notable: "border-blue-200 bg-blue-50/70",
  caveat: "border-amber-200 bg-amber-50/70",
};

/** Suggestions that fit whichever page the panel is open beside. */
const PAGE_PROMPTS: Record<string, string[]> = {
  "/": ["What are the top skills?", "Which technologies are growing fastest?"],
  "/jobs": ["Show me some recent postings", "Which sources are these from?"],
  "/salary": ["How many postings disclose a salary?"],
  "/employers": ["How concentrated is hiring?", "Who posts the most?"],
  "/gaps": ["What is the curriculum coverage?", "Which skill has the biggest gap?"],
  "/tech": ["Which technologies are emerging?"],
};

export function CopilotPanel() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const country = searchParams.get("country") ?? "All Countries";

  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [candidates, setCandidates] = useState<InsightCandidate[] | null>(null);
  const [totalJobs, setTotalJobs] = useState<number | null>(null);
  const [showInsights, setShowInsights] = useState(true);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [openTrace, setOpenTrace] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Capability probe, once. Tells us the live model and whether chat is possible.
  useEffect(() => {
    if (!open || config) return;
    void fetch("/api/copilot")
      .then((r) => r.json())
      .then((data) => setConfig(data as Config))
      .catch(() => setConfig({ configured: false, model: "unknown", endpointHost: null }));
  }, [open, config]);

  // Insights are pure analytics — no model needed — so they load whenever the
  // panel opens or the country filter changes underneath it.
  const loadInsights = useCallback(async () => {
    setCandidates(null);
    try {
      const response = await fetch("/api/copilot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "insights", country }),
      });
      const data = await response.json();
      if (data.ok) {
        setCandidates(data.candidates as InsightCandidate[]);
        setTotalJobs(data.totalJobs as number);
      } else setCandidates([]);
    } catch {
      setCandidates([]);
    }
  }, [country]);

  useEffect(() => {
    if (open) void loadInsights();
  }, [open, loadInsights]);

  useEffect(() => {
    if (open && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [turns, open]);

  // Escape closes, matching every other overlay on the site.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function ask(text: string) {
    const asked = text.trim();
    if (!asked || busy) return;
    setBusy(true);
    setQuestion("");
    try {
      const response = await fetch("/api/copilot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: asked,
          country,
          // Only verified prose is carried forward, never raw tool output.
          history: turns.slice(-3).map((turn) => ({
            question: turn.question,
            answer: turn.result.answer?.summary ?? "",
            country: turn.country,
          })),
        }),
      });
      const result = (await response.json()) as Answer;
      setTurns((prior) => [...prior, { question: asked, country, result }]);
    } catch (error) {
      setTurns((prior) => [
        ...prior,
        {
          question: asked,
          country,
          result: { ok: false, mode: "failed", message: error instanceof Error ? error.message : "Request failed." },
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  const prompts = PAGE_PROMPTS[pathname] ?? PAGE_PROMPTS["/"];

  return (
    <>
      {/* Launcher. Sits above the content, out of the way of the header controls. */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg transition hover:bg-blue-700"
          aria-label="Open the AI Analyst panel"
        >
          <Bot className="h-4 w-4" />
          AI Analyst
        </button>
      )}

      {/* Backdrop only below xl: on a wide screen the dashboard stays usable
          beside the panel, which is the point of docking it. */}
      {open && (
        <button
          type="button"
          aria-label="Close the AI Analyst panel"
          className="fixed inset-0 z-40 bg-slate-900/30 xl:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-xl transition-transform duration-200 ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
        aria-hidden={!open}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Bot className="h-4 w-4 text-blue-600" />
              AI Analyst
            </p>
            <p className="truncate text-[11px] text-slate-500">
              Scoped to {country}
              {totalJobs !== null ? ` · ${totalJobs.toLocaleString()} postings` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
          <p className="flex items-start gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-2 text-[11px] leading-relaxed text-emerald-900">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Every figure comes from the same analytics functions that build these charts. The model
              picks the question; it never writes SQL, does arithmetic, or writes to the database.
              Unverifiable numbers are withheld.
            </span>
          </p>

          {config && !config.configured && (
            <p className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-2 text-[11px] leading-relaxed text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                <span className="block font-medium">Chat unavailable — no model configured.</span>
                {config.message ?? "Set an API key to ask questions."} The insights below are computed
                from the database and are unaffected.
              </span>
            </p>
          )}

          {/* Deterministic insights */}
          <section>
            <button
              type="button"
              onClick={() => setShowInsights(!showInsights)}
              className="flex w-full items-center gap-1.5 text-xs font-semibold text-slate-800"
              aria-expanded={showInsights}
            >
              <Sparkles className="h-3.5 w-3.5 text-blue-600" />
              What stands out
              <ChevronDown className={`h-3 w-3 text-slate-400 transition ${showInsights ? "rotate-180" : ""}`} />
            </button>

            {showInsights && (
              <div className="mt-2 space-y-1.5">
                {candidates === null ? (
                  <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
                    <Loader2 className="h-3 w-3 animate-spin" /> Computing…
                  </p>
                ) : candidates.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] leading-relaxed text-slate-600">
                    Nothing crossed a reporting threshold for {country}. That is a real result — no
                    finding has been manufactured to fill the space.
                  </p>
                ) : (
                  candidates.map((candidate) => (
                    <div
                      key={candidate.id}
                      className={`rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed ${SEVERITY_STYLE[candidate.severity]}`}
                    >
                      <p className="text-slate-700">{candidate.fallbackSentence}</p>
                      {candidate.figures.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {candidate.figures.map((figure) => (
                            <span
                              key={figure.id}
                              className="inline-flex items-baseline gap-1 rounded-full border border-slate-200 bg-white px-1.5 py-0.5 tabular-nums text-slate-700"
                              title={`${figure.label} — ${figure.unit} · from ${figure.from}`}
                            >
                              <span className="font-medium">{figure.valueText}</span>
                              <span className="text-slate-400">{figure.unit}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      <Link href={candidate.href} className="mt-1 inline-block font-medium text-blue-600 hover:underline">
                        See the page →
                      </Link>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>

          {/* Conversation */}
          {turns.length === 0 ? (
            <div className="space-y-1.5 pt-1">
              <p className="text-xs font-semibold text-slate-800">Ask about this page</p>
              {prompts.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => void ask(prompt)}
                  disabled={!config?.configured || busy}
                  className="block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-[11px] text-slate-600 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              {turns.map((turn, index) => (
                <TurnView
                  key={index}
                  turn={turn}
                  open={openTrace === index}
                  onToggle={() => setOpenTrace(openTrace === index ? null : index)}
                />
              ))}
              {busy && (
                <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Loader2 className="h-3 w-3 animate-spin" /> Calling metric tools…
                </p>
              )}
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 p-3">
          <div className="flex gap-2">
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void ask(question);
                }
              }}
              placeholder={`Ask about ${country}…`}
              aria-label="Ask a question about the data"
              maxLength={500}
              disabled={!config?.configured || busy}
              className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-slate-50"
            />
            <button
              onClick={() => void ask(question)}
              disabled={!config?.configured || busy || !question.trim()}
              className="inline-flex items-center rounded-lg bg-blue-600 px-2.5 py-1.5 text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              aria-label="Send question"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </div>
          {config?.configured && (
            <p className="mt-1.5 truncate text-[10px] text-slate-400">
              {config.model}
              {config.endpointHost ? ` · ${config.endpointHost}` : ""} · read-only
            </p>
          )}
        </div>
      </aside>
    </>
  );
}

function TurnView({ turn, open, onToggle }: { turn: Turn; open: boolean; onToggle: () => void }) {
  const { result } = turn;

  return (
    <div className="rounded-lg border border-slate-200">
      <p className="border-b border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-800">
        {turn.question}
      </p>
      <div className="px-2.5 py-2">
        {!result.ok && (
          <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-red-700">
            <XCircle className="mt-0.5 h-3 w-3 shrink-0" />
            {result.message ?? "That could not be answered."}
          </p>
        )}

        {result.ok && result.mode === "abstained" && result.abstention && (
          <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] leading-relaxed text-slate-700">
            <p className="font-medium text-slate-800">
              {ABSTAIN_LABEL[result.abstention.reason] ?? "This cannot be answered from this data"}
            </p>
            <p className="mt-0.5">{result.abstention.explanation}</p>
            {result.abstention.suggestion && (
              <p className="mt-0.5 text-slate-600">Try instead: {result.abstention.suggestion}</p>
            )}
          </div>
        )}

        {result.ok && result.answer && (
          <div className="space-y-1 text-xs leading-relaxed text-slate-700">
            <p>{result.answer.summary}</p>
            {result.answer.claims.length > 0 && (
              <ul className="ml-3.5 list-disc space-y-0.5 text-[11px] text-slate-600">
                {result.answer.claims.map((claim, index) => (
                  <li key={index}>{claim}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {result.ok && result.mode === "blocked" && (
          <div className="rounded border border-amber-200 bg-amber-50/80 px-2 py-1.5 text-[11px] leading-relaxed text-amber-900">
            <p className="font-medium">The wording could not be verified, so it is not shown.</p>
            <p className="mt-0.5">
              It contained{" "}
              {(result.issues ?? [])
                .map((issue) => ISSUE_LABEL[issue.kind] ?? issue.kind)
                .filter((label, index, all) => all.indexOf(label) === index)
                .join("; ")}
              . The measured figures below are unaffected.
            </p>
          </div>
        )}

        {result.ok && result.mode === "salvaged" && (
          <p className="rounded border border-amber-200 bg-amber-50/80 px-2 py-1.5 text-[11px] leading-relaxed text-amber-900">
            {result.caveats?.[0] ?? "No summary was produced; the figures below are from the tools."}
          </p>
        )}

        {(result.figures?.length ?? 0) > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {result.figures!.map((figure) => (
              <span
                key={figure.id}
                className="inline-flex items-baseline gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] tabular-nums text-emerald-800"
                title={`${figure.label}${figure.field ? ` · ${figure.field}` : ""}${figure.resultId ? ` · from ${figure.resultId}` : ""}`}
              >
                <CheckCircle2 className="h-2.5 w-2.5" />
                <span className="font-medium">{figure.value}</span>
                <span className="text-emerald-600">{figure.unit}</span>
              </span>
            ))}
          </div>
        )}

        {/* The model picked the shape; the series is read from the verified tool
            result, never from anything the model wrote. */}
        {result.ok && result.suggestedChart && (result.evidence?.length ?? 0) > 0 && (
          <CopilotChart
            hint={result.suggestedChart as ChartHint}
            evidence={result.evidence!}
          />
        )}

        {(result.caveats?.length ?? 0) > 0 && result.mode !== "salvaged" && (
          <ul className="mt-1.5 space-y-1">
            {result.caveats!.map((caveat, index) => (
              <li
                key={index}
                className="flex items-start gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[10px] leading-relaxed text-slate-600"
              >
                <Info className="mt-0.5 h-2.5 w-2.5 shrink-0 text-slate-400" />
                {caveat}
              </li>
            ))}
          </ul>
        )}

        {(result.trace?.length ?? 0) > 0 && (
          <div className="mt-1.5">
            <button
              onClick={onToggle}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 hover:text-blue-600"
              aria-expanded={open}
            >
              <ChevronDown className={`h-2.5 w-2.5 transition ${open ? "rotate-180" : ""}`} />
              How this was computed · {result.trace!.length} tool call(s)
              {result.repaired ? " · corrected once" : ""}
            </button>
            {open && (
              <div className="mt-1 space-y-0.5 rounded border border-slate-200 bg-slate-50 p-1.5">
                {result.trace!.map((step) => (
                  <p key={step.step} className="font-mono text-[10px] leading-relaxed text-slate-600">
                    {step.step}. {step.tool}
                    <span className="text-slate-400"> {JSON.stringify(step.args)}</span>{" "}
                    <span className={step.ok ? "text-emerald-700" : "text-red-700"}>
                      {step.ok ? "ok" : "error"}
                    </span>{" "}
                    <span className="text-slate-400">{step.ms}ms</span>
                  </p>
                ))}
                <p className="flex items-start gap-1 border-t border-slate-200 pt-1 text-[10px] text-slate-500">
                  <Database className="mt-0.5 h-2.5 w-2.5 shrink-0" />
                  Each call runs an analytics function used by the dashboard. No SQL was written by
                  the model.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

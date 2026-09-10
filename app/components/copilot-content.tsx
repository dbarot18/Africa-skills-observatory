"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ChevronDown,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { InsightCandidate } from "@/lib/copilot/detectors";
import { CopilotMessage, CopilotProgress } from "@/app/components/copilot-message";
import type { Answer, CopilotConfig, Turn } from "@/app/components/copilot-types";

/**
 * The conversation, shared by the docked panel and the `/copilot` page.
 *
 * One component for both so the two cannot diverge: the panel is this plus a
 * slide-over frame, and the page is this plus a wider column. Every mode, badge and
 * refusal state is therefore implemented exactly once.
 */

const SEVERITY_STYLE: Record<InsightCandidate["severity"], string> = {
  info: "border-slate-200 bg-slate-50",
  notable: "border-blue-200 bg-blue-50/70",
  caveat: "border-amber-200 bg-amber-50/70",
};

/** Starter prompts per page, so the suggestions match what is on screen. */
const PAGE_PROMPTS: Record<string, string[]> = {
  "/": ["What are the top skills?", "Which technologies are growing fastest?"],
  "/jobs": ["Show me some recent postings", "Which sources are these from?"],
  "/salary": ["How many postings disclose a salary?"],
  "/employers": ["How concentrated is hiring?", "Who posts the most?"],
  "/gaps": ["What is the curriculum coverage?", "Which skill has the biggest gap?"],
  "/tech": ["Which technologies are emerging?"],
  "/copilot": [
    "What are the top skills?",
    "What does gapIndex mean?",
    "Where does Rwanda's curriculum come from?",
    "Are there any renewable energy roles?",
  ],
};

export function CopilotContent({
  country,
  pathname,
  compact = false,
  autoFocus = false,
}: {
  country: string;
  pathname: string;
  /** Tighter type and spacing, for the docked panel. */
  compact?: boolean;
  autoFocus?: boolean;
}) {
  const [config, setConfig] = useState<CopilotConfig | null>(null);
  const [candidates, setCandidates] = useState<InsightCandidate[] | null>(null);
  const [totalJobs, setTotalJobs] = useState<number | null>(null);
  const [showInsights, setShowInsights] = useState(true);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [openTrace, setOpenTrace] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** So Stop actually stops the request rather than only hiding the spinner. */
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (config) return;
    void fetch("/api/copilot")
      .then((response) => response.json())
      .then((data) => setConfig(data as CopilotConfig))
      .catch(() => setConfig({ configured: false, model: "unknown", endpointHost: null }));
  }, [config]);

  // Insights are pure analytics — no model needed — so they reload whenever the
  // country filter changes underneath.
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
    void loadInsights();
  }, [loadInsights]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [turns, busy]);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const ask = useCallback(
    async (text: string) => {
      const asked = text.trim();
      if (!asked || busy) return;

      setBusy(true);
      setQuestion("");
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const response = await fetch("/api/copilot", {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            question: asked,
            country,
            // Only verified prose is carried forward, never raw tool output — a
            // forged figure in replayed evidence could otherwise be cited back.
            history: turns
              .slice(-3)
              .filter((turn) => turn.result.answer?.summary)
              .map((turn) => ({
                question: turn.question,
                answer: turn.result.answer?.summary ?? "",
                country: turn.country,
              })),
          }),
        });
        const result = (await response.json()) as Answer;
        setTurns((prior) => [...prior, { question: asked, country, result }]);
      } catch (error) {
        const aborted = error instanceof Error && error.name === "AbortError";
        setTurns((prior) => [
          ...prior,
          {
            question: asked,
            country,
            result: {
              ok: false,
              mode: "failed",
              message: aborted
                ? "Stopped before an answer arrived."
                : error instanceof Error
                  ? error.message
                  : "Request failed.",
            },
          },
        ]);
      } finally {
        abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, country, turns],
  );

  const prompts = PAGE_PROMPTS[pathname] ?? PAGE_PROMPTS["/"];
  const text = compact ? "text-xs" : "text-sm";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-2 text-[11px] leading-relaxed text-emerald-900">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            Every figure comes from the same analytics functions that build these charts. The model
            picks the question; it never writes SQL, does arithmetic, or writes to the database.
            Questions outside this dataset are refused rather than answered.
          </span>
        </p>

        {config && !config.configured && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-2 text-[11px] leading-relaxed text-amber-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              <span className="block font-medium">Chat unavailable — no model configured.</span>
              {config.message ?? "Set an API key to ask questions."} The insights below are computed
              from the database and are unaffected.
            </span>
          </p>
        )}

        {/* Deterministic insights — detected in code, never discovered by a model. */}
        <section>
          <button
            type="button"
            onClick={() => setShowInsights(!showInsights)}
            className="flex w-full items-center gap-1.5 text-xs font-semibold text-slate-800"
            aria-expanded={showInsights}
          >
            <Sparkles className="h-3.5 w-3.5 text-blue-600" aria-hidden />
            What stands out
            <ChevronDown
              className={`h-3 w-3 text-slate-400 transition ${showInsights ? "rotate-180" : ""}`}
              aria-hidden
            />
          </button>

          {showInsights && (
            <div className="mt-2 space-y-1.5">
              {candidates === null ? (
                <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Computing…
                </p>
              ) : candidates.length === 0 ? (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] leading-relaxed text-slate-600">
                  Nothing crossed a reporting threshold for {country}. That is a real result — no
                  finding has been manufactured to fill the space.
                </p>
              ) : (
                <div className={compact ? "space-y-1.5" : "grid gap-1.5 sm:grid-cols-2"}>
                  {candidates.map((candidate) => (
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
                      <Link
                        href={candidate.href}
                        className="mt-1 inline-block font-medium text-blue-600 hover:underline"
                      >
                        See the page →
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {turns.length === 0 ? (
          <div className="space-y-1.5 pt-1">
            <p className="text-xs font-semibold text-slate-800">Ask about this data</p>
            {prompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => void ask(prompt)}
                disabled={!config?.configured || busy}
                className={`block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-slate-600 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50 ${text}`}
              >
                {prompt}
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            {turns.map((turn, index) => (
              <CopilotMessage
                key={index}
                turn={turn}
                compact={compact}
                traceOpen={openTrace === index}
                onToggleTrace={() => setOpenTrace(openTrace === index ? null : index)}
                onAsk={(next) => void ask(next)}
              />
            ))}
            {busy && <CopilotProgress onStop={() => abortRef.current?.abort()} />}
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 p-3">
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void ask(question);
              }
            }}
            rows={compact ? 2 : 3}
            placeholder={`Ask about ${country}…  (Shift+Enter for a new line)`}
            aria-label="Ask a question about the data"
            maxLength={500}
            disabled={!config?.configured || busy}
            className={`flex-1 resize-none rounded-lg border border-slate-200 px-2.5 py-1.5 text-slate-800 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-slate-50 ${text}`}
          />
          <button
            type="button"
            onClick={() => void ask(question)}
            disabled={!config?.configured || busy || !question.trim()}
            className="inline-flex items-center rounded-lg bg-blue-600 px-3 py-2 text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            aria-label="Send question"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Send className="h-4 w-4" aria-hidden />
            )}
          </button>
        </div>
        {config?.configured && (
          <p className="mt-1.5 truncate text-[10px] text-slate-400">
            {config.model}
            {config.endpointHost ? ` · ${config.endpointHost}` : ""} · read-only ·{" "}
            {totalJobs !== null ? `${totalJobs.toLocaleString()} postings in scope` : "scoped"}
          </p>
        )}
      </div>
    </div>
  );
}

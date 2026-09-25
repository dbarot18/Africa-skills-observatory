"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Loader2,
  Send,
  ArrowUpRight,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { CopilotMessage, CopilotProgress } from "@/app/components/copilot-message";
import type { Answer, CopilotConfig, Turn } from "@/app/components/copilot-types";

/**
 * The conversation, shared by the docked panel and the `/copilot` page.
 *
 * One component for both so the two cannot diverge: the panel is this plus a
 * slide-over frame, and the page is this plus a wider column. Every mode, badge and
 * refusal state is therefore implemented exactly once.
 */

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
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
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
      setPendingQuestion(asked);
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
        setPendingQuestion(null);
      }
    },
    [busy, country, turns],
  );

  const prompts = PAGE_PROMPTS[pathname] ?? PAGE_PROMPTS["/"];
  const text = compact ? "text-xs" : "text-sm";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {turns.length > 0 && (
        <div className="flex justify-end px-4 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => { setTurns([]); setOpenTrace(null); inputRef.current?.focus(); }}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" aria-hidden /> New chat
          </button>
        </div>
      )}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {config && !config.configured && (
          <p className="mb-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            Chat is unavailable. Configure an AI provider to get started.
          </p>
        )}
        {turns.length === 0 && !busy && (
          <div className="flex h-full min-h-64 flex-col justify-center py-8">
            <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <Sparkles className="h-5 w-5" aria-hidden />
            </div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">What would you like to explore?</h2>
            <p className="mt-2 max-w-sm text-sm leading-relaxed text-slate-500">
              Ask about jobs, skills, or curriculum gaps across Africa.
            </p>
            <div className="mt-7 space-y-2">
              {prompts.slice(0, compact ? 2 : 3).map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void ask(prompt)}
                  disabled={!config?.configured || busy}
                  className="group flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-sm text-slate-600 transition hover:border-blue-200 hover:bg-blue-50/50 hover:text-blue-700 disabled:opacity-50"
                >
                  {prompt}
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-blue-600" aria-hidden />
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-6">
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
          {busy && (
            <div className="space-y-4" role="status">
              <div className="flex justify-end">
                <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-blue-50 px-4 py-3 text-sm text-slate-800">{pendingQuestion}</p>
              </div>
              <CopilotProgress onStop={() => abortRef.current?.abort()} />
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-slate-200 p-3">
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void ask(question);
              }
            }}
            rows={2}
            placeholder="Ask a question…"
            aria-label="Ask a question about the data"
            maxLength={500}
            disabled={!config?.configured || busy}
            className={`flex-1 resize-none rounded-lg border border-slate-200 px-2.5 py-1.5 text-slate-800 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-slate-50 ${text}`}
          />
          <button
            type="button"
            onClick={() => void ask(question)}
            disabled={!config?.configured || busy || !question.trim()}
            className="inline-flex items-center rounded-lg bg-blue-600 px-3 py-2 text-onaccent transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            aria-label="Send question"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Send className="h-4 w-4" aria-hidden />
            )}
          </button>
        </div>
        {/*
          Shown BEFORE the question is sent, not in a policy page nobody opens.
          What you type here leaves this site for a third-party model provider,
          and that is the one disclosure a reader cannot reasonably infer from
          the interface — the rest of the dashboard never sends anything
          anywhere. Both the docked panel and the full page render this, because
          both render CopilotContent.
        */}
        <p className="mt-2 text-center text-[11px] text-slate-500">
          Questions are sent to a third-party AI provider to generate an answer,
          and are not stored by this site. Please do not enter personal or
          confidential information.{" "}
          <Link href="/privacy" className="underline hover:text-slate-900">
            Privacy
          </Link>
        </p>
        <p className="mt-1 text-center text-[11px] text-slate-400">Shift + Enter for a new line</p>
      </div>
    </div>
  );
}

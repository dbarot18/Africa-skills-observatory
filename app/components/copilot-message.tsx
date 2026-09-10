"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  Ban,
  ChevronDown,
  Copy,
  Database,
  FileSearch,
  Info,
  Quote,
  Search,
  ShieldAlert,
  Wrench,
  XCircle,
} from "lucide-react";
import { CopilotChart, type ChartHint } from "@/app/components/copilot-chart";
import {
  ABSTAIN_LABEL,
  ISSUE_LABEL,
  RETRIEVAL_TOOLS,
  toolLabel,
  type EvidenceEntry,
  type Figure,
  type Turn,
} from "@/app/components/copilot-types";

/**
 * One question and its answer.
 *
 * Three things this does that the previous single-file panel did not:
 *
 *  1. FIGURES ARE INLINE. Verified numbers used to be listed in a chip row under
 *     the prose, so "10.3%" in a sentence and the chip asserting 10.3% were
 *     separate objects the reader had to marry up. Here every figure is rendered in
 *     place, and clicking it shows which tool produced it, from which field. That is
 *     the whole provenance claim made legible instead of merely available.
 *  2. OUT OF SCOPE IS ITS OWN STATE, visually distinct from abstention and from a
 *     blocked answer. Those three mean different things — "not ours", "ours but
 *     unmeasurable", "measured but the wording failed" — and collapsing them taught
 *     users that the copilot just says no sometimes.
 *  3. RETRIEVED EVIDENCE IS LABELLED AS EXAMPLES. Retrieval hits carry similarity
 *     scores and an explicit "not a count" note, because the one way this feature
 *     could put a wrong number on screen is a reader totting up search results.
 */

const MODE_BADGE: Record<
  string,
  { label: string; className: string; icon: typeof BadgeCheck } | undefined
> = {
  answered: {
    label: "Verified",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    icon: BadgeCheck,
  },
  repaired: {
    label: "Verified after one correction",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    icon: BadgeCheck,
  },
  blocked: {
    label: "Wording withheld",
    className: "border-amber-200 bg-amber-50 text-amber-900",
    icon: ShieldAlert,
  },
  salvaged: {
    label: "Figures only",
    className: "border-amber-200 bg-amber-50 text-amber-900",
    icon: AlertTriangle,
  },
  abstained: {
    label: "Cannot be measured",
    className: "border-slate-200 bg-slate-100 text-slate-700",
    icon: Info,
  },
  "out-of-scope": {
    label: "Out of scope",
    className: "border-violet-200 bg-violet-50 text-violet-800",
    icon: Ban,
  },
};

/**
 * Split prose on `{{fN}}`-substituted values so each figure can be a hoverable
 * element.
 *
 * The agent substitutes placeholders server-side before verification, so by the
 * time text arrives the numbers are literal. Matching them back to their figure
 * records is therefore a string search — done longest-value-first so "10.3" inside
 * "110.3" cannot claim the wrong span.
 */
function renderWithFigures(text: string, figures: Figure[]): React.ReactNode[] {
  const usable = figures
    .filter((figure) => figure.value && figure.value !== "—")
    .sort((a, b) => b.value.length - a.value.length);

  if (usable.length === 0) return [text];

  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(${usable.map((f) => escape(f.value)).join("|")})`, "g");

  return text.split(pattern).map((part, index) => {
    const figure = usable.find((candidate) => candidate.value === part);
    if (!figure) return part;
    return <FigureChip key={`${figure.id}-${index}`} figure={figure} />;
  });
}

function FigureChip({ figure }: { figure: Figure }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        // Tight padding on purpose: the chip sits mid-sentence, so generous
        // padding reads as a stray space after the opening bracket in
        // "Finance (477 mentions)".
        className="inline-flex items-baseline gap-0.5 rounded border border-emerald-300 bg-emerald-50 px-[3px] py-px font-medium tabular-nums text-emerald-900 transition hover:border-emerald-400 hover:bg-emerald-100"
        aria-expanded={open}
        title="Where this number came from"
      >
        {figure.value}
        <BadgeCheck className="h-3 w-3 text-emerald-600" aria-hidden />
      </button>
      {open && (
        <span className="absolute bottom-full left-0 z-20 mb-1 block w-64 rounded-lg border border-slate-300 bg-white p-2 text-xs font-normal leading-relaxed text-slate-700 shadow-lg">
          <span className="block font-medium text-slate-900">{figure.label}</span>
          <span className="mt-0.5 block">
            {figure.value} {figure.unit}
          </span>
          {figure.resultId && (
            <span className="mt-1 block font-mono text-[10px] text-slate-500">
              {figure.resultId}
              {figure.field ? ` · ${figure.field}` : ""}
            </span>
          )}
          <span className="mt-1 block text-[10px] text-slate-500">
            Copied verbatim from that tool result and checked against it before display.
          </span>
        </span>
      )}
    </span>
  );
}

/** Retrieval hits, rendered as examples with their similarity shown. */
function RetrievedEvidence({ evidence }: { evidence: EvidenceEntry[] }) {
  const retrieval = evidence.filter((entry) => RETRIEVAL_TOOLS.has(entry.tool) && entry.ok);
  if (retrieval.length === 0) return null;

  return (
    <div className="mt-2 space-y-2">
      {retrieval.map((entry) => {
        const result = entry.result as Record<string, unknown> | null;
        if (!result) return null;

        const postings = Array.isArray(result.postings)
          ? (result.postings as Record<string, unknown>[])
          : null;
        const passages = Array.isArray(result.passages)
          ? (result.passages as Record<string, unknown>[])
          : null;
        const entries = Array.isArray(result.entries)
          ? (result.entries as Record<string, unknown>[])
          : null;

        return (
          <div key={entry.id} className="rounded-lg border border-sky-200 bg-sky-50/50 p-2">
            <p className="flex items-center gap-1.5 text-xs font-medium text-sky-900">
              {entry.tool === "search_postings" ? (
                <Search className="h-3.5 w-3.5" aria-hidden />
              ) : entry.tool === "explain_metric" ? (
                <Quote className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <FileSearch className="h-3.5 w-3.5" aria-hidden />
              )}
              {toolLabel(entry.tool)}
              {typeof result.query === "string" && (
                <span className="font-normal text-sky-700">“{result.query}”</span>
              )}
            </p>

            {postings && (
              <>
                <ul className="mt-1.5 space-y-1">
                  {postings.slice(0, 6).map((posting, index) => (
                    <li key={index} className="flex items-start gap-2 text-xs text-slate-700">
                      <span className="mt-px shrink-0 rounded bg-white px-1 font-mono text-[10px] tabular-nums text-sky-700 ring-1 ring-sky-200">
                        {typeof posting.similarity === "number" ? posting.similarity.toFixed(2) : "—"}
                      </span>
                      <span>
                        {String(posting.title ?? "")}
                        <span className="text-slate-500">
                          {" · "}
                          {String(posting.company ?? "")} · {String(posting.country ?? "")}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                {/* The one number a reader could wrongly treat as a measurement. */}
                <p className="mt-1.5 flex items-start gap-1 text-[11px] leading-relaxed text-sky-900">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                  Ranked examples, not a count — the list is capped by a limit and a similarity
                  floor. Matching uses the job title and technology tags only, so it is approximate.
                </p>
              </>
            )}

            {passages && (
              <ul className="mt-1.5 space-y-1.5">
                {passages.slice(0, 5).map((passage, index) => (
                  <li key={index} className="rounded border border-sky-100 bg-white p-1.5 text-xs">
                    <p className="font-medium text-slate-800">
                      {String(passage.country ?? "")}
                      {passage.skill ? ` · ${String(passage.skill)}` : ""}
                    </p>
                    {Array.isArray(passage.evidence) && (
                      <p className="mt-0.5 italic leading-relaxed text-slate-600">
                        “{(passage.evidence as string[]).join(" ")}”
                      </p>
                    )}
                    {/* Invariants 6, 11 and 12: unit and level travel with the text. */}
                    <p className="mt-1 text-[10px] text-slate-500">
                      {String(passage.source ?? "")} · {String(passage.supplyUnit ?? "")} ·{" "}
                      {String(passage.weighting ?? "")} · {String(passage.qualificationLevel ?? "")}
                      {passage.supplyPct === null
                        ? " · supply share — (no weights published)"
                        : ` · ${String(passage.supplyPct)}% of supply`}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            {entries && (
              <dl className="mt-1.5 space-y-1">
                {entries.slice(0, 4).map((item, index) => (
                  <div key={index} className="text-xs">
                    <dt className="font-medium text-slate-800">{String(item.term ?? "")}</dt>
                    <dd className="leading-relaxed text-slate-600">
                      {String(item.definition ?? "")}
                      {typeof item.verifyUrl === "string" && item.verifyUrl.startsWith("http") && (
                        <>
                          {" "}
                          <a
                            href={item.verifyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium text-blue-600 hover:underline"
                          >
                            {String(item.verifyLabel ?? "Verify")} →
                          </a>
                        </>
                      )}
                      {typeof item.verifyUrl === "string" && item.verifyUrl.startsWith("/") && (
                        <>
                          {" "}
                          <Link
                            href={item.verifyUrl}
                            className="font-medium text-blue-600 hover:underline"
                          >
                            {String(item.verifyLabel ?? "See the page")} →
                          </Link>
                        </>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function CopilotMessage({
  turn,
  traceOpen,
  onToggleTrace,
  onAsk,
  compact,
}: {
  turn: Turn;
  traceOpen: boolean;
  onToggleTrace: () => void;
  onAsk?: (question: string) => void;
  /** True in the docked panel, where horizontal space is tight. */
  compact?: boolean;
}) {
  const { result } = turn;
  const figures = result.figures ?? [];
  const badge = MODE_BADGE[result.mode];
  const [copied, setCopied] = useState(false);

  async function copyAnswer() {
    const parts = [
      turn.question,
      result.answer?.summary ?? result.outOfScope?.explanation ?? result.abstention?.explanation ?? "",
      ...(result.answer?.claims ?? []),
      ...(result.caveats ?? []).map((caveat) => `Caveat: ${caveat}`),
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(parts.join("\n\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* Clipboard unavailable — nothing useful to say about it. */
    }
  }

  return (
    <div className="space-y-2">
      {/* The question, as the user's own turn. */}
      <div className="flex justify-end">
        <p
          className={`max-w-[85%] rounded-2xl rounded-br-sm bg-blue-600 px-3 py-2 text-white ${compact ? "text-xs" : "text-sm"}`}
        >
          {turn.question}
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-1.5">
          {badge ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
            >
              <badge.icon className="h-3 w-3" aria-hidden />
              {badge.label}
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">{result.mode}</span>
          )}
          <div className="flex items-center gap-1">
            <span className="truncate text-[10px] text-slate-400">{turn.country}</span>
            <button
              type="button"
              onClick={() => void copyAnswer()}
              className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              aria-label="Copy this answer"
            >
              <Copy className="h-3 w-3" aria-hidden />
            </button>
            {copied && <span className="text-[10px] text-emerald-600">copied</span>}
          </div>
        </div>

        <div className={`px-3 py-2.5 ${compact ? "text-xs" : "text-sm"}`} aria-live="polite">
          {/* ---- out of scope: its own state, with a way forward ---- */}
          {result.mode === "out-of-scope" && result.outOfScope && (
            <div className="space-y-2">
              <p className="leading-relaxed text-slate-700">{result.outOfScope.explanation}</p>

              {/* The boundary itself. Rendered here rather than baked into the
                  message so the full page, which lists it in a sidebar, does not
                  say the same thing twice — `compact` is true only in the dock. */}
              {compact && result.outOfScope.inScope.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5">
                  <p className="text-[11px] font-medium text-slate-700">What I do cover</p>
                  <ul className="mt-1 space-y-0.5">
                    {result.outOfScope.inScope.map((entry) => (
                      <li key={entry.id} className="text-[11px] leading-relaxed text-slate-600">
                        <span className="font-medium capitalize text-slate-700">{entry.id}</span> —{" "}
                        {entry.description}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {onAsk && result.outOfScope.suggestions.length > 0 && (
                <div>
                  <p className="text-[11px] font-medium text-slate-600">Try one of these instead</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {result.outOfScope.suggestions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => onAsk(suggestion)}
                        className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] text-blue-700 transition hover:border-blue-300 hover:bg-blue-100"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <p className="text-[10px] text-slate-400">
                Refused by the scope gate ({result.outOfScope.tier}
                {result.outOfScope.confidence !== null
                  ? `, similarity ${result.outOfScope.confidence}`
                  : ""}
                ) — no model call was made.
              </p>
            </div>
          )}

          {!result.ok && result.mode !== "out-of-scope" && (
            <p className="flex items-start gap-1.5 leading-relaxed text-red-700">
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {result.message ?? "That could not be answered."}
            </p>
          )}

          {result.ok && result.mode === "abstained" && result.abstention && (
            <div className="space-y-1 leading-relaxed text-slate-700">
              <p className="font-medium text-slate-900">
                {ABSTAIN_LABEL[result.abstention.reason] ??
                  "This cannot be answered from this data"}
              </p>
              <p>{result.abstention.explanation}</p>
              {result.abstention.suggestion && (
                <p className="text-slate-600">Try instead: {result.abstention.suggestion}</p>
              )}
            </div>
          )}

          {result.ok && result.answer && (
            <div className="space-y-1.5 leading-relaxed text-slate-800">
              <p>{renderWithFigures(result.answer.summary, figures)}</p>
              {result.answer.claims.length > 0 && (
                <ul className="ml-4 list-disc space-y-1 text-slate-700">
                  {result.answer.claims.map((claim, index) => (
                    <li key={index}>{renderWithFigures(claim, figures)}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {result.ok && result.mode === "blocked" && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-2 py-1.5 text-[11px] leading-relaxed text-amber-900">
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
            <p className="rounded-lg border border-amber-200 bg-amber-50/80 px-2 py-1.5 text-[11px] leading-relaxed text-amber-900">
              {result.caveats?.[0] ??
                "No summary was produced; the figures below come straight from the tools."}
            </p>
          )}

          {/* Figures not already inlined into the prose — the blocked and salvaged
              paths have no prose to inline them into. */}
          {figures.length > 0 && (result.mode === "blocked" || result.mode === "salvaged") && (
            <div className="mt-2 flex flex-wrap gap-1">
              {figures.map((figure) => (
                <span
                  key={figure.id}
                  className="inline-flex items-baseline gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] tabular-nums text-emerald-800"
                  title={`${figure.label}${figure.resultId ? ` · from ${figure.resultId}` : ""}`}
                >
                  <BadgeCheck className="h-3 w-3" aria-hidden />
                  <span className="font-medium">{figure.value}</span>
                  <span className="text-emerald-600">{figure.unit}</span>
                </span>
              ))}
            </div>
          )}

          {result.ok && result.suggestedChart && (result.evidence?.length ?? 0) > 0 && (
            <CopilotChart hint={result.suggestedChart as ChartHint} evidence={result.evidence!} />
          )}

          {result.evidence && <RetrievedEvidence evidence={result.evidence} />}

          {(result.caveats?.length ?? 0) > 0 && result.mode !== "salvaged" && (
            <ul className="mt-2 space-y-1">
              {result.caveats!.map((caveat, index) => (
                <li
                  key={index}
                  className="flex items-start gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] leading-relaxed text-slate-600"
                >
                  <Info className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                  {caveat}
                </li>
              ))}
            </ul>
          )}

          {result.scopeGate?.mode === "lexical-only" && (
            <p className="mt-2 flex items-start gap-1.5 rounded border border-amber-200 bg-amber-50/70 px-2 py-1 text-[10px] leading-relaxed text-amber-900">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
              Scope screening ran on keyword rules only — the semantic tier is unavailable
              {result.scopeGate.degradedReason ? `: ${result.scopeGate.degradedReason}` : "."}
            </p>
          )}

          {(result.trace?.length ?? 0) > 0 && (
            <div className="mt-2">
              <button
                type="button"
                onClick={onToggleTrace}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 transition hover:text-blue-600"
                aria-expanded={traceOpen}
              >
                <ChevronDown
                  className={`h-3 w-3 transition ${traceOpen ? "rotate-180" : ""}`}
                  aria-hidden
                />
                How this was computed · {result.trace!.length} step
                {result.trace!.length === 1 ? "" : "s"}
                {result.repaired ? " · corrected once" : ""}
              </button>
              {traceOpen && (
                <ol className="mt-1.5 space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2">
                  {result.trace!.map((step) => (
                    <li key={step.step} className="flex items-start gap-2 text-[11px]">
                      <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white text-[9px] font-medium text-slate-500 ring-1 ring-slate-200">
                        {step.step}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-slate-700">{toolLabel(step.tool)}</span>
                        {RETRIEVAL_TOOLS.has(step.tool) && (
                          <span className="ml-1 rounded bg-sky-100 px-1 text-[9px] text-sky-700">
                            retrieval
                          </span>
                        )}
                        <span className={step.ok ? "ml-1 text-emerald-700" : "ml-1 text-red-700"}>
                          {step.ok ? "ok" : "error"}
                        </span>
                        <span className="ml-1 text-slate-400">{step.ms}ms</span>
                        <span className="mt-0.5 block truncate font-mono text-[9px] text-slate-400">
                          {JSON.stringify(step.args)}
                        </span>
                      </span>
                    </li>
                  ))}
                  <li className="flex items-start gap-1.5 border-t border-slate-200 pt-1.5 text-[10px] text-slate-500">
                    <Database className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                    Metric steps run an analytics function that already builds a dashboard chart.
                    Retrieval steps search text and produce no figures. The model wrote no SQL.
                  </li>
                </ol>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The progress line shown while a run is in flight. */
export function CopilotProgress({ onStop }: { onStop?: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 shadow-sm">
      <Wrench className="h-3.5 w-3.5 animate-pulse text-blue-600" aria-hidden />
      <span className="flex-1">Calling metric tools and verifying every figure…</span>
      {onStop && (
        <button
          type="button"
          onClick={onStop}
          className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50"
        >
          Stop
        </button>
      )}
    </div>
  );
}

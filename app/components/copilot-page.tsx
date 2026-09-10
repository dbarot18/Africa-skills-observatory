"use client";

import { Bot, Ban, Database, ShieldCheck } from "lucide-react";
import { CopilotContent } from "@/app/components/copilot-content";
import { IN_SCOPE_CATEGORIES, OUT_OF_SCOPE_CATEGORIES } from "@/lib/copilot/vector/anchors";

/**
 * `/copilot` — the conversation with room to breathe, plus a plain statement of what
 * it will and will not answer.
 *
 * The scope panel is on the page rather than hidden behind a tooltip because the
 * refusal is a designed behaviour, not a failure. Someone who asks a maths question
 * and gets turned down should be able to see, without asking again, that the
 * boundary is deliberate and where it lies.
 *
 * The lists are read from `anchors.ts`, not retyped, for the same reason
 * `curriculum-countries.ts` exists: a hand-written copy of the scope boundary would
 * be a promise the gate stops keeping the moment either changes.
 */
export function CopilotPage({ country }: { country: string }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <section className="dashboard-card flex h-[calc(100vh-11rem)] min-h-[520px] flex-col overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Bot className="h-4 w-4 text-blue-600" aria-hidden />
              AI Copilot
            </h2>
            <p className="text-[11px] text-slate-500">
              {`Scoped to ${country} · figures come from the dashboard's own analytics functions`}
            </p>
          </div>
        </div>
        <CopilotContent country={country} pathname="/copilot" autoFocus />
      </section>

      <aside className="space-y-3">
        <div className="dashboard-card">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
            What it will answer
          </h3>
          <ul className="mt-2 space-y-1.5">
            {Object.entries(IN_SCOPE_CATEGORIES).map(([id, description]) => (
              <li key={id} className="text-[11px] leading-relaxed text-slate-600">
                <span className="font-medium capitalize text-slate-800">{id}</span> — {description}
              </li>
            ))}
          </ul>
        </div>

        <div className="dashboard-card">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Ban className="h-3.5 w-3.5 text-violet-600" aria-hidden />
            What it refuses
          </h3>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
            Screened before any model is called, so an out-of-scope question costs nothing and
            cannot be answered by accident.
          </p>
          <ul className="mt-2 space-y-1">
            {Object.keys(OUT_OF_SCOPE_CATEGORIES).map((category) => (
              <li key={category} className="text-[11px] capitalize text-slate-600">
                · {category.replace(/-/g, " ")}
              </li>
            ))}
          </ul>
        </div>

        <div className="dashboard-card">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Database className="h-3.5 w-3.5 text-slate-500" aria-hidden />
            How a number gets on screen
          </h3>
          <ol className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-slate-600">
            <li>
              <span className="font-medium text-slate-800">1.</span> The question is screened for
              scope — keyword rules first, then similarity against labelled examples.
            </li>
            <li>
              <span className="font-medium text-slate-800">2.</span> The model picks which metric
              tools to call. It writes no SQL and does no arithmetic.
            </li>
            <li>
              <span className="font-medium text-slate-800">3.</span> Each tool runs an analytics
              function that already powers a dashboard chart.
            </li>
            <li>
              <span className="font-medium text-slate-800">4.</span> Every figure is checked back
              against the tool results. Unverifiable wording is withheld, not shown with a warning.
            </li>
          </ol>
          <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
            Click any highlighted number in an answer to see which tool produced it.
          </p>
        </div>
      </aside>
    </div>
  );
}

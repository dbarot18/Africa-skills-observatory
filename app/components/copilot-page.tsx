"use client";

import { Bot } from "lucide-react";
import { CopilotContent } from "@/app/components/copilot-content";

export function CopilotPage({ country }: { country: string }) {
  return (
    <section className="mx-auto flex h-[calc(100dvh-11rem)] min-h-[480px] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
          <Bot className="h-5 w-5" aria-hidden />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-slate-900">AI Copilot</h2>
          <p className="text-xs text-slate-500">{country}</p>
        </div>
      </div>
      <CopilotContent country={country} pathname="/copilot" autoFocus />
    </section>
  );
}

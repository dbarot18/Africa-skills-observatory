"use client";

import Link from "next/link";
import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Link2,
  Loader2,
  Search,
  Sparkles,
  XCircle,
} from "lucide-react";
import { InfoTip } from "@/app/components/info-tip";
import { DataSourceButton } from "@/app/components/data-source-button";

type EndpointRow = {
  id: number;
  label: string;
  url: string;
  fallbackFor: string | null;
  recencyDays: number;
  enabled: boolean;
  lastRunAt: string | null;
  tier: number;
  hasHeaders: boolean;
};

type PreviewRecord = {
  title: string;
  company: string;
  country: string;
  city: string;
  url: string;
  postedAt: string;
  salaryMinUsd: number | null;
  salaryMaxUsd: number | null;
  skills: string[];
  provenance: Record<string, string>;
};

type ParseResponse = {
  ok: boolean;
  message?: string;
  error?: string;
  model?: string;
  iterations?: number;
  fetchedUrls?: string[];
  fieldMapping?: Record<string, unknown>;
  notes?: string;
  accepted?: PreviewRecord[];
  rejected?: { reason: string; detail: string | null; title: string | null }[];
  inserted?: number;
  updated?: number;
  saved?: boolean;
};

const WINDOWS = [
  { label: "Today", days: 1 },
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "Any", days: 0 },
];

/** Why a record was dropped, in words rather than a slug. */
const REJECT_LABEL: Record<string, string> = {
  "missing-title": "no title on the page",
  "missing-url": "no link to the posting",
  "unresolved-country": "location did not resolve to an African country",
  "unparseable-date": "no readable posting date (required by the date filter)",
  "outside-recency-window": "older than the selected window",
  "duplicate-in-batch": "same posting appeared twice on the page",
  "looks-like-navigation": "a navigation or category link, not a job",
};

export function ParserContent({
  configured,
  model,
  endpointHost,
  configProblem,
  endpoints,
}: {
  configured: boolean;
  model: string;
  endpointHost: string | null;
  configProblem: string | null;
  endpoints: EndpointRow[];
}) {
  const [url, setUrl] = useState("");
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState<"preview" | "ingest" | null>(null);
  const [result, setResult] = useState<ParseResponse | null>(null);
  const [ingested, setIngested] = useState<ParseResponse | null>(null);
  const [save, setSave] = useState(true);

  async function run(action: "preview" | "ingest") {
    setBusy(action);
    if (action === "preview") {
      setResult(null);
      setIngested(null);
    }
    try {
      const res = await fetch("/api/parser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, action, recencyDays: days, save }),
      });
      const data = (await res.json()) as ParseResponse;
      if (action === "preview") setResult(data);
      else setIngested(data);
    } catch (error) {
      const failure = {
        ok: false,
        message: error instanceof Error ? error.message : "Request failed.",
      };
      if (action === "preview") setResult(failure);
      else setIngested(failure);
    } finally {
      setBusy(null);
    }
  }

  const tier2 = endpoints.filter((e) => e.tier === 2);
  const tier3 = endpoints.filter((e) => e.tier === 3);

  return (
    <div className="space-y-4">
      {!configured && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs leading-relaxed text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            <span className="block font-medium">Model not configured.</span>
            {/* The reason is provider-specific — Bedrock wants AWS credentials,
                Vertex an OAuth token — so it is reported rather than guessed at. */}
            {configProblem ?? "The parser cannot run."} Set it in{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5">.env</code> and restart the dev
            server; see <code className="rounded bg-slate-100 px-1.5 py-0.5">.env.example</code> for
            every supported provider. The API sources below are unaffected.
          </span>
        </div>
      )}

      {/* How the three tiers relate — the whole point of the page. */}
      <section className="dashboard-card p-5">
        <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
          <Sparkles className="h-4 w-4 text-blue-600" />
          How ingestion is prioritised
          <InfoTip label="About ingestion priority">
            <span className="block font-medium text-slate-700">APIs first, always.</span>
            The 13 built-in sources run first and their results are never second-guessed. The AI
            parser only runs for a source that returned nothing at all, plus any URL added below.
            Rows it produces are labelled <em>AI Parser</em> so model-derived postings are never
            mistaken for API data.
          </InfoTip>
        </h2>
        <ol className="mt-3 space-y-2 text-sm text-slate-600">
          <li className="flex gap-2">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-[11px] font-semibold text-emerald-700">
              1
            </span>
            <span>
              <span className="font-medium text-slate-800">Official APIs and feeds</span> — 13
              sources. Cheaper, faster and deterministic, so they take priority.
            </span>
          </li>
          <li className="flex gap-2">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-50 text-[11px] font-semibold text-sky-700">
              2
            </span>
            <span>
              <span className="font-medium text-slate-800">AI parser fallback</span> — runs only
              where a source produced no rows, reading a public page instead.
            </span>
          </li>
          <li className="flex gap-2">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-50 text-[11px] font-semibold text-blue-700">
              3
            </span>
            <span>
              <span className="font-medium text-slate-800">Any URL you paste</span> — parsed below,
              previewed, and only saved when you confirm.
            </span>
          </li>
        </ol>
        <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Parsing runs on <code className="rounded bg-slate-100 px-1.5 py-0.5">{model}</code>
          {endpointHost ? (
            <>
              , served from{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5">{endpointHost}</code>
            </>
          ) : null}
          . It reads only what a page states: a field the page does not publish is stored as null,
          never estimated. <DataSourceButton sourceId="ai-parser" />
        </p>
      </section>

      {/* Tier 3 — the URL box. */}
      <section className="dashboard-card p-5">
        <h2 className="text-base font-semibold text-slate-900">Parse a job site</h2>
        <p className="mt-1 text-sm text-slate-500">
          Paste a job board listing page or a job API URL. Nothing is saved until you review it.
        </p>
        {/*
          Two things a reader cannot infer from a URL box: the page is fetched by
          our server (so the target site sees our request, not theirs), and its
          text is passed to a third-party model. The second sentence is a use
          condition rather than a disclosure — it is the same restriction the
          terms carry, put where the action is taken.
        */}
        <p className="mt-2 text-xs text-slate-500">
          The page is fetched by our server and its text sent to a third-party AI
          provider to be read. Use this only on public pages whose terms and{" "}
          <code>robots.txt</code> permit automated access — never on private or
          login-protected pages.{" "}
          <Link href="/terms" className="underline hover:text-slate-900">
            Terms
          </Link>
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-64 flex-1">
            <Link2 aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://www.brightermonday.co.ke/jobs"
              aria-label="Job site URL to parse"
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm text-slate-700 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {WINDOWS.map((w) => (
              <button
                key={w.days}
                type="button"
                onClick={() => setDays(w.days)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  days === w.days
                    ? "bg-white text-blue-600 shadow-sm"
                    : "text-slate-500 hover:text-slate-700"
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => run("preview")}
            disabled={!configured || !url.trim() || busy !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-onaccent transition hover:bg-blue-500 disabled:opacity-60"
          >
            {busy === "preview" ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Search aria-hidden="true" className="h-4 w-4" />
            )}
            Parse
          </button>
        </div>

        <p className="mt-2 text-xs text-slate-500">
          {days === 0
            ? "No date filter — postings of any age are kept."
            : `Only postings from the last ${days} day(s). Records with no readable date are skipped.`}
        </p>

        {result && !result.ok && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            <XCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {result.message}
              {result.error ? ` — ${result.error}` : ""}
            </span>
          </div>
        )}

        {result?.ok && <Preview result={result} />}

        {result?.ok && (result.accepted?.length ?? 0) > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => run("ingest")}
              disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-onaccent transition hover:bg-emerald-500 disabled:opacity-60"
            >
              {busy === "ingest" ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <Database aria-hidden="true" className="h-4 w-4" />
              )}
              Ingest {result.accepted?.length} posting(s)
            </button>
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={save}
                onChange={(event) => setSave(event.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300"
              />
              Also re-read this URL on every sync
            </label>
            <span className="text-xs text-slate-400">
              Re-parses the page on ingest, so the numbers may shift slightly.
            </span>
          </div>
        )}

        {ingested && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
              ingested.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-red-200 bg-red-50 text-red-800"
            }`}
          >
            {ingested.ok ? (
              <CheckCircle2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{ingested.message}</span>
          </div>
        )}
      </section>

      {/* Tier 2 + saved tier 3 endpoints. */}
      <section className="dashboard-card p-5">
        <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
          Endpoints the sync will read
          <InfoTip label="About saved endpoints" align="right">
            <span className="block font-medium text-slate-700">Tier 2 rows are conditional.</span>
            A fallback only runs when its source returns nothing, so a healthy API means its
            fallback stays idle — a blank “last run” there is the system working as intended.
          </InfoTip>
        </h2>

        <EndpointTable
          rows={tier2}
          caption="Fallbacks — run only when the named source returns nothing"
          emptyText="No fallbacks configured."
        />
        <EndpointTable
          rows={tier3}
          caption="Added by hand — run on every sync"
          emptyText="None yet. Parse a URL above and tick “re-read on every sync”."
        />
      </section>
    </div>
  );
}

function Preview({ result }: { result: ParseResponse }) {
  const accepted = result.accepted ?? [];
  const rejected = result.rejected ?? [];
  const mapping = Object.entries(result.fieldMapping ?? {});

  const rejectCounts = new Map<string, number>();
  for (const r of rejected) rejectCounts.set(r.reason, (rejectCounts.get(r.reason) ?? 0) + 1);

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
        <span>
          <strong className="text-slate-900">{accepted.length}</strong> ready to ingest
        </span>
        <span>
          <strong className="text-slate-900">{rejected.length}</strong> skipped
        </span>
        <span>{result.iterations} model step(s)</span>
        <span>{result.fetchedUrls?.length ?? 0} page(s) fetched</span>
      </div>

      {accepted.length === 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs leading-relaxed text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            <span className="block font-medium">No postings were extracted.</span>
            This is a valid result — the page may not be a job listing, may be rendered by
            JavaScript, or may serve a bot wall. Nothing has been invented to fill the gap.
          </span>
        </div>
      )}

      {mapping.length > 0 && (
        <div className="rounded-lg border border-slate-100 bg-slate-50/60 p-3 text-xs">
          <p className="font-semibold uppercase tracking-wide text-slate-400">
            Where each field came from
          </p>
          <dl className="mt-1.5 grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {mapping.map(([field, how]) => (
              <div key={field} className="flex gap-1.5">
                <dt className="shrink-0 font-medium text-slate-600">{field}:</dt>
                <dd className="truncate font-mono text-slate-500">{String(how)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {result.notes && (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
          <span className="font-medium text-slate-700">Parser notes: </span>
          {result.notes}
        </p>
      )}

      {accepted.length > 0 && (
        <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2">Title</th>
                <th className="px-3 py-2">Company</th>
                <th className="px-3 py-2">Location</th>
                <th className="px-3 py-2">Posted</th>
                <th className="px-3 py-2 text-right">Salary</th>
                <th className="px-3 py-2">Skills</th>
              </tr>
            </thead>
            <tbody>
              {accepted.map((job) => (
                <tr key={job.url} className="border-b border-slate-100 last:border-0">
                  <td className="max-w-56 px-3 py-2">
                    <a
                      href={job.url}
                      target="_blank"
                      rel="noreferrer"
                      className="line-clamp-2 text-blue-600 hover:text-blue-500"
                    >
                      {job.title}
                    </a>
                  </td>
                  <td className="px-3 py-2 text-slate-700">{job.company}</td>
                  <td className="px-3 py-2 text-slate-700">
                    {job.city === "Unknown" ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      job.city
                    )}
                    , {job.country}
                  </td>
                  <td className="px-3 py-2 text-slate-600" title={job.provenance.postedAt}>
                    {job.postedAt.slice(0, 10)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                    {job.salaryMinUsd === null ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      `$${job.salaryMinUsd.toLocaleString()}`
                    )}
                  </td>
                  <td className="max-w-48 px-3 py-2">
                    {job.skills.length === 0 ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        {job.skills.slice(0, 3).map((s) => (
                          <span
                            key={s}
                            className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] text-blue-700"
                          >
                            {s}
                          </span>
                        ))}
                        {job.skills.length > 3 && (
                          <span className="text-[11px] text-slate-400">
                            +{job.skills.length - 3}
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rejectCounts.size > 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <p className="font-medium text-slate-700">Skipped records</p>
          <ul className="mt-1 space-y-0.5">
            {[...rejectCounts.entries()].map(([reason, count]) => (
              <li key={reason}>
                {count} × {REJECT_LABEL[reason] ?? reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function EndpointTable({
  rows,
  caption,
  emptyText,
}: {
  rows: EndpointRow[];
  caption: string;
  emptyText: string;
}) {
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{caption}</p>
      {rows.length === 0 ? (
        <p className="mt-1.5 text-xs text-slate-500">{emptyText}</p>
      ) : (
        <div className="mt-1.5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="pb-2 pr-4">Endpoint</th>
                <th className="pb-2 pr-4">Stands in for</th>
                <th className="pb-2 pr-4">Window</th>
                <th className="pb-2 pr-4">Last run</th>
                <th className="pb-2">State</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="border-t border-slate-100">
                  <td className="py-2 pr-4">
                    <span className="block text-slate-800">{e.label}</span>
                    <a
                      href={e.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block max-w-md truncate font-mono text-[11px] text-slate-400 hover:text-blue-500"
                    >
                      {e.url}
                    </a>
                  </td>
                  <td className="py-2 pr-4 text-slate-600">
                    {e.fallbackFor ?? <span className="text-slate-400">—</span>}
                  </td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">
                    {e.recencyDays === 0 ? "any" : `${e.recencyDays}d`}
                  </td>
                  <td className="py-2 pr-4 text-slate-500">
                    {e.lastRunAt ? e.lastRunAt.slice(0, 10) : "never"}
                  </td>
                  <td className="py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        e.enabled
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {e.enabled ? "enabled" : "off"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

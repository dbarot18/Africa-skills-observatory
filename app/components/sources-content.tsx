import Link from "next/link";
import { DATA_SOURCES, METRIC_GLOSSARY } from "@/lib/data-sources";
import { ExternalVerifyLink } from "@/app/components/data-source-button";
import { COUNTRY_CURRICULA, totalSupplyWeight } from "@/lib/syllabus-data";
import {
  curriculumCountryNames,
  curriculumSupplyUnits,
  formatList,
} from "@/lib/curriculum-countries";

const KIND_LABEL: Record<(typeof DATA_SOURCES)[number]["kind"], string> = {
  jobs: "Job postings",
  labour: "Labour & population",
  education: "Education",
  geography: "Geography",
  derived: "Derived metric",
};

const FEEDS_LABEL = {
  demand: "Feeds: demand side",
  supply: "Feeds: curriculum supply side",
} as const;

export type ModelInfo = {
  configured: boolean;
  model: string;
  /** HTTP wire format, not a vendor. See the note where this is rendered. */
  wireFormat: string | null;
  host: string | null;
  problem: string | null;
};

/**
 * Which model is ACTUALLY answering, read from the environment at request time.
 *
 * Prose cannot carry this. The parser runs on whatever is configured, so a summary
 * naming one vendor is wrong for every other deployment — and the wire-format name
 * is the specific thing that misleads: "anthropic" is the Messages API shape,
 * which is what Tinker serves Inkling Small over, so seeing it alone reads as a
 * claim that Claude is being called. The host is what actually answers, so it is
 * given equal billing and the format is labelled as a protocol.
 */
function ModelProvenance({ info }: { info: ModelInfo }) {
  if (!info.configured) {
    return (
      <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs leading-relaxed text-amber-900">
        <span className="font-medium">No model is configured, so this source is inert.</span>{" "}
        {info.problem ?? "The AI parser cannot run."} The official API sources are unaffected.
      </p>
    );
  }

  return (
    <dl className="mt-4 grid gap-x-6 gap-y-2 rounded-lg border border-slate-100 bg-slate-50/60 p-3 text-xs sm:grid-cols-2">
      <div>
        <dt className="font-semibold uppercase tracking-wide text-slate-400">Model in use</dt>
        <dd className="mt-0.5 font-mono text-slate-700">{info.model}</dd>
      </div>
      <div>
        <dt className="font-semibold uppercase tracking-wide text-slate-400">Served from</dt>
        <dd className="mt-0.5 font-mono text-slate-700">{info.host ?? "unknown"}</dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="font-semibold uppercase tracking-wide text-slate-400">Wire format</dt>
        <dd className="mt-0.5 text-slate-700">
          <span className="font-mono">{info.wireFormat ?? "unknown"}</span> — an HTTP request shape,
          not the vendor. The host above is who answers.
        </dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="font-semibold uppercase tracking-wide text-slate-400">Swappable</dt>
        <dd className="mt-0.5 text-slate-700">
          Any tool-using model reachable over the Anthropic Messages, OpenAI Chat Completions, AWS
          Bedrock Converse, Google Gemini/Vertex or Ollama APIs. Tool use is the only hard
          requirement — the parser gets structured records by forcing a{" "}
          <span className="font-mono">submit_jobs</span> call rather than parsing prose.
        </dd>
      </div>
    </dl>
  );
}

/**
 * Provenance detail for a curriculum source, read live from COUNTRY_CURRICULA so
 * the unit, granularity and programme list on this page can never drift from the
 * numbers the gap is computed with. Renders nothing but an explicit note if the
 * curriculum has not been ingested yet — a registry entry without data is a
 * known-absent state, not a blank.
 */
function CurriculumProvenance({ country }: { country: string }) {
  const curriculum = COUNTRY_CURRICULA[country];
  if (!curriculum) {
    return (
      <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Registered as a source, but no curriculum entries are ingested for {country} yet, so no
        supply figures are computed and /gaps shows the coverage note for {country}.
      </p>
    );
  }
  const total = totalSupplyWeight(curriculum);
  return (
    <dl className="mt-4 grid gap-x-6 gap-y-2 rounded-lg border border-slate-100 bg-slate-50/60 p-3 text-xs sm:grid-cols-2">
      <div>
        <dt className="font-semibold uppercase tracking-wide text-slate-400">Country</dt>
        <dd className="mt-0.5 text-slate-700">{curriculum.country}</dd>
      </div>
      <div>
        <dt className="font-semibold uppercase tracking-wide text-slate-400">Granularity</dt>
        <dd className="mt-0.5 text-slate-700">{curriculum.granularity}-level evidence</dd>
      </div>
      <div>
        <dt className="font-semibold uppercase tracking-wide text-slate-400">Supply unit</dt>
        <dd className="mt-0.5 text-slate-700">
          {curriculum.supplyUnit} &middot; {total.toLocaleString()} total
          {curriculum.unmappedWeight > 0
            ? `, of which ${curriculum.unmappedWeight.toLocaleString()} unmatched by the taxonomy and kept in the denominator`
            : ""}
          {/* This is the whole ingested document. /gaps renormalises over the
              technology subset, so the two totals differ by design — stating it
              here stops the difference reading as a bug. */}
          <span className="mt-1 block text-slate-500">
            Whole document as ingested. The Skill Gap page is technology-only and renormalises
            over that subset, so its denominator is smaller.
          </span>
        </dd>
      </div>
      <div>
        <dt className="font-semibold uppercase tracking-wide text-slate-400">
          {curriculum.totalPrograms === 1 ? "Programme" : "Programmes"} covered
        </dt>
        <dd className="mt-0.5 text-slate-700">
          {curriculum.totalPrograms} &middot; {formatList([...curriculum.programNames])}
        </dd>
      </div>
      {curriculum.sourceFiles && curriculum.sourceFiles.length > 0 && (
        <div className="sm:col-span-2">
          <dt className="font-semibold uppercase tracking-wide text-slate-400">
            {curriculum.sourceFiles.length === 1 ? "Document" : "Documents"} in this repo
          </dt>
          <dd className="mt-0.5 font-mono text-slate-700">
            {curriculum.sourceFiles.join(" · ")}
          </dd>
        </div>
      )}
      <div className="sm:col-span-2">
        <dt className="font-semibold uppercase tracking-wide text-slate-400">Scope</dt>
        <dd className="mt-0.5 leading-relaxed text-slate-600">{curriculum.coverageNote}</dd>
      </div>
      {curriculum.statedButUnweighted && (
        <div className="sm:col-span-2">
          <dt className="font-semibold uppercase tracking-wide text-slate-400">
            Declared but unassessed
          </dt>
          <dd className="mt-0.5 leading-relaxed text-slate-600">
            {formatList([...curriculum.statedButUnweighted.skills])} &mdash;{" "}
            {curriculum.statedButUnweighted.note}
          </dd>
        </div>
      )}
    </dl>
  );
}

export function SourcesContent({ modelInfo }: { modelInfo?: ModelInfo }) {
  return (
    <div className="space-y-6">
      <article className="dashboard-card p-6">
        <h2 className="text-lg font-semibold text-slate-900">How to verify our numbers</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
          Every chart on Skills Observatory is built from either (1) job postings we ingested from
          public boards, or (2) official World Bank / ILOSTAT indicators we download into versioned
          JSON bundles. Nothing on Overview invents country statistics. Click any{" "}
          <strong className="font-medium text-slate-800">Data source</strong> button on a card to
          jump to the matching section below, then follow the external link to check the original
          publisher.
        </p>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-600">
          The two sides of a skill gap come from different places and are never interchangeable.{" "}
          <strong className="font-medium text-slate-800">Demand</strong> is measured from job
          postings and exists for every country with postings.{" "}
          <strong className="font-medium text-slate-800">Supply</strong> comes only from an ingested
          national curriculum, which exists for{" "}
          <strong className="font-medium text-slate-800">{formatList(curriculumCountryNames())}</strong>.
          Each curriculum source states weight in its own unit (
          {formatList(curriculumSupplyUnits())}), so supply shares are comparable with demand{" "}
          <em>within</em> a country and never comparable <em>between</em> countries. Elsewhere the
          gap is null &mdash; unknown, not zero &mdash; and the dashboard says so instead of showing
          a figure.
        </p>
        <p className="mt-3 text-sm text-slate-500">
          Job data refreshes with <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">Sync Data</code>.
          
        </p>
      </article>

      <article className="dashboard-card p-6">
        <h2 className="mb-3 text-base font-semibold text-slate-900">Metric glossary</h2>
        <p className="mb-4 text-sm text-slate-500">
          Gender rates are measured <em>within</em> each group (e.g. literacy among women vs
          literacy among men). They are not slices of one pie, so women&apos;s % + men&apos;s % will
          often exceed 100% and that is expected. Population shares (50.1% / 49.9%){" "}
          <em>do</em> add to ~100%.
        </p>
        <dl className="grid gap-4 sm:grid-cols-2">
          {Object.values(METRIC_GLOSSARY).map((item) => (
            <div key={item.term} className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
              <dt className="text-sm font-semibold text-slate-900">{item.term}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-slate-600">{item.meaning}</dd>
            </div>
          ))}
        </dl>
      </article>

      <div className="space-y-4">
        {DATA_SOURCES.map((source) => (
          <article
            key={source.id}
            id={source.id}
            className="dashboard-card scroll-mt-28 p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  {KIND_LABEL[source.kind]}
                  {source.feeds ? ` · ${FEEDS_LABEL[source.feeds]}` : ""}
                </p>
                <h2 className="mt-0.5 text-lg font-semibold text-slate-900">{source.title}</h2>
              </div>
              <ExternalVerifyLink href={source.verifyUrl} label={source.verifyLabel} />
            </div>

            <p className="mt-3 text-sm leading-relaxed text-slate-600">{source.summary}</p>

            {source.modelProvenance && modelInfo && <ModelProvenance info={modelInfo} />}

            {source.curriculumCountry && (
              <CurriculumProvenance country={source.curriculumCountry} />
            )}

            {source.caveat && (
              <p className="mt-3 rounded-lg border border-amber-100 bg-amber-50/80 px-3 py-2 text-xs leading-relaxed text-amber-900">
                {source.caveat}
              </p>
            )}

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Used for
                </p>
                <ul className="mt-2 space-y-1 text-sm text-slate-700">
                  {source.powers.map((p) => (
                    <li key={p} className="flex gap-2">
                      <span className="text-blue-500">•</span>
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Refresh
                </p>
                <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700">
                  {source.refresh}
                </p>
              </div>
            </div>
          </article>
        ))}
      </div>

      <p className="text-center text-sm text-slate-500">
        Back to{" "}
        <Link href="/" className="font-medium text-blue-600 hover:underline">
          Overview
        </Link>
      </p>
    </div>
  );
}

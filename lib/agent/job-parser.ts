/**
 * The AI Job Parser agent loop.
 *
 * The configured model — Inkling Small by default, any tool-using model via
 * `lib/agent/model-client.ts` — is given generic primitives (fetch, fetch many,
 * read JSON-LD, parse HTML, parse JSON) and no per-site scrapers, then drives the
 * whole read itself: fetch a listing page, inspect its structure, work out the
 * selectors, extract, paginate. That is what lets it handle a board nobody wrote
 * code for.
 *
 * Output is not parsed out of prose. The model must call `submit_jobs`, whose
 * input schema *is* the record shape, so what comes back is structurally
 * constrained. Everything it submits is still re-derived and re-checked in
 * `lib/agent/normalize.ts` — this file trusts the model to find records, not to
 * be right about them.
 */

import { ResponseStore } from "@/lib/agent/response-store";
import {
  callModel,
  coerceJsonObject,
  configurationProblem,
  isModelConfigured,
  modelName,
  type ContentBlock,
  type Message,
  type ToolSchema,
} from "@/lib/agent/model-client";
import { TOOL_SCHEMAS, executeTool } from "@/lib/agent/tools";
import {
  normalizeAgentRecords,
  type AgentJobRecord,
  type NormalizeOutcome,
} from "@/lib/agent/normalize";

/**
 * Step budget. The two-hop path (fetch listing → fetch_many details →
 * extract_job_postings → submit) needs four, and a run that has to fall back to
 * deriving selectors needs several more for sampling. 20 leaves room for one dead
 * end without the model running out before it can submit.
 */
const MAX_ITERATIONS = 20;

const SUBMIT_TOOL: ToolSchema = {
  name: "submit_jobs",
  description:
    "Submit the job postings you extracted, then stop. Call this exactly once, at " +
    "the end. If the page holds no job postings, call it with an empty jobs array " +
    "and say why in `notes` — do not invent records to fill it.",
  input_schema: {
    type: "object",
    properties: {
      jobs: {
        type: "array",
        description: "One entry per distinct job posting found on the page.",
        items: {
          type: "object",
          properties: {
            title: { type: "string", description: "Job title, verbatim." },
            url: { type: "string", description: "Link to the posting. Relative is fine." },
            company: { type: "string", description: "Hiring organisation, or null if absent." },
            location: { type: "string", description: "Location text, or null if absent." },
            posted_text: {
              type: "string",
              description:
                "The posted/published date exactly as printed ('3 days ago', " +
                "'16/06/2026'). Do not reformat it and do not substitute a closing " +
                "or deadline date. Null if the page shows none.",
            },
            salary_text: {
              type: "string",
              description: "Salary text verbatim, or null if the page states none.",
            },
            description: { type: "string", description: "Summary/snippet text, or null." },
            tags: { type: "array", items: { type: "string" }, description: "Listed skills/tags." },
          },
          required: ["title", "url"],
        },
      },
      field_mapping: {
        type: "object",
        description:
          "How you located each field — the selector or JSON path used, e.g. " +
          "{\"title\": \"h3.job-title\", \"company\": \"ld+json hiringOrganization.name\"}.",
      },
      notes: {
        type: "string",
        description:
          "What you did: pages fetched, whether JSON-LD was available, anything " +
          "the page does not publish, and why if you found nothing.",
      },
    },
    required: ["jobs", "notes"],
  },
};

const SYSTEM_PROMPT = `You are the AI Job Parser for a workforce-analytics dashboard. You read a job listing page or job API and return the postings on it as structured records.

You have three tools and no pre-written scrapers for any site. You work out how to read each page yourself.

HOW TO READ A PAGE

Start here — this path works on most job boards and costs the fewest steps:

1. http_request the listing URL with a store_key. You get back status, a short preview, and two things that decide your route: json_ld_has_job_postings and detail_links.
2. If json_ld_has_job_postings is true, call extract_job_postings on that store_key. Done — you have full records.
3. If it is false but detail_links is non-empty, the listing page is rendered by JavaScript and the job data lives on the individual job pages. Do this:
      fetch_many with those detail_links and a store_key_prefix
      extract_job_postings with the same prefix
   This is the normal case on a modern board, not an edge case. Use fetch_many — fetching detail pages one at a time will exhaust your step budget before you finish.
4. Only if both of those fail, fall back to reading the markup yourself: parse_html with just a selector and no fields to sample what matches, confirm you have found the repeating job-card container, then call it again with per-field selectors. If the body is JSON rather than HTML, explore it with parse_json — no path first to see the shape, then drill in.
5. Call submit_jobs exactly once when you have the records.

You have about 20 steps in total. Budget them:
- Never fetch detail pages one at a time. If you want N detail pages, that is ONE fetch_many call, not N http_request calls. Fetching them individually is the single most common way to run out of steps before submitting.
- Before spending steps on detail pages at all, check whether the listing page already has what you need: try parse_html on the listing with a plausible card selector first. If the cards carry title, company, location and a date, you are done — no detail fetch needed.
- Never re-fetch a URL you already stored; it returns the same bytes.
- If you are past roughly 12 steps, stop exploring and submit what you have.

Notes that save steps:
- A page can have JSON-LD that contains no jobs at all (just Organization or WebSite boilerplate). That is why you check json_ld_has_job_postings and not has_json_ld.
- Some sites have no JSON-LD anywhere. Then selectors are the only route: sample with parse_html (selector only, no fields), and look for a repeated container class such as .job-item, .job-list-li, li.job, article.
- If parse_html returns match_count 0 for several sensible selectors, the page is JS-rendered. Go to detail_links and fetch_many.
- Records from extract_job_postings can be passed to submit_jobs as they are.
- If the listing shows no date for its postings and the detail pages show none either, return posted_text null for those records and say so in notes. Do not substitute today's date.

RECENCY
Prefer the newest postings. If the site offers a date-sorted or date-filtered listing (a "Latest jobs" link, ?sort=date, &fromage=1, a date query parameter), fetch that rather than the default listing. Paginate only while the postings you are seeing still fall inside the requested window; stop as soon as they are older. Do not fetch every page and filter afterwards.

ACCURACY RULES — these matter more than completeness
- Report only what the page actually shows. If a field is not on the page, return null for it. Never infer, estimate, or fill in a plausible value. A null is correct and useful; a guess corrupts the dataset.
- Every field must be text copied from the page, nothing else. Do not annotate a value with your reasoning: "Lagos (inferred from context)", "Nigeria (likely)", "probably remote" are all wrong. Either the page says Lagos and you return "Lagos", or it does not and you return null.
- Copy the posted date exactly as printed. Do not convert it to another format. Do not use a deadline, closing date, or "N days left" as the posted date — if that is all the page shows, return null.
- Do not return navigation links, category pages, promoted-employer tiles, "Post a job" links, or search suggestions as jobs. Only real individual postings.
- Do not deduplicate creatively or merge similar postings; return what is there and let the caller dedupe.
- If the page is not a job listing at all, or is a bot wall or an error page, submit zero jobs and explain that in notes. That is a correct answer.
- Never fabricate a URL. Every record's url must come from the page.`;

/** Whatever the model passed to `submit_jobs`, before validation. */
type SubmitPayload = {
  jobs?: unknown;
  field_mapping?: Record<string, unknown>;
  notes?: string;
};

export type ParseRunResult = {
  ok: boolean;
  sourceLabel: string;
  sourceUrl: string;
  recencyDays: number;
  model: string;
  /** Records that survived normalisation, ready to ingest. */
  outcome: NormalizeOutcome;
  /**
   * True when the model never submitted and the records came from
   * `extract_job_postings` instead. Still page-derived data, but the model did not
   * confirm it, so callers surface it rather than hiding the difference.
   */
  salvaged?: boolean;
  fieldMapping: Record<string, unknown>;
  notes: string;
  fetchedUrls: string[];
  iterations: number;
  message?: string;
};

export async function parseJobsFromUrl(params: {
  url: string;
  sourceLabel: string;
  recencyDays: number;
  /** Extra request headers, e.g. an API key for a keyed endpoint. */
  headers?: Record<string, string>;
  maxRecords?: number;
  now?: Date;
}): Promise<ParseRunResult> {
  const { url, sourceLabel, recencyDays } = params;
  const base: Omit<ParseRunResult, "ok" | "outcome"> = {
    sourceLabel,
    sourceUrl: url,
    recencyDays,
    model: modelName(),
    fieldMapping: {},
    notes: "",
    fetchedUrls: [],
    iterations: 0,
  };
  const empty: NormalizeOutcome = { accepted: [], rejected: [] };

  if (!isModelConfigured()) {
    return {
      ...base,
      ok: false,
      outcome: empty,
      // The specific reason, which differs by provider: Bedrock wants AWS
      // credentials, Vertex an OAuth token, a local Ollama nothing at all.
      message: configurationProblem() ?? `${modelName()} is not configured.`,
    };
  }

  const store = new ResponseStore();
  const fetchedUrls: string[] = [];
  const tools = [...TOOL_SCHEMAS, SUBMIT_TOOL];

  const windowText =
    recencyDays > 0
      ? `Only postings from the last ${recencyDays} day(s) are wanted. Skip anything older.`
      : "Postings of any age are acceptable, newest first.";

  const messages: Message[] = [
    {
      role: "user",
      content:
        `Read the job postings from this page: ${url}\n\n${windowText}\n` +
        `Return at most ${params.maxRecords ?? 40} postings.` +
        (params.headers && Object.keys(params.headers).length
          ? `\nPass these headers on your requests to this host: ${JSON.stringify(params.headers)}`
          : ""),
    },
  ];

  let submitted: SubmitPayload | null = null;
  let iterations = 0;
  let emptyResponses = 0;
  /**
   * The most recent `extract_job_postings` output. Kept so a model failure late in
   * the run is not a total loss: those records come from the pages' own JSON-LD, in
   * the exact shape `submit_jobs` takes, so they can be submitted without the
   * model. See the salvage below — a real run lost ten iterations of completed
   * fetches to three consecutive model timeouts and returned nothing.
   */
  let lastExtracted: AgentJobRecord[] | null = null;
  let salvaged = false;

  try {
    while (iterations < MAX_ITERATIONS && !submitted) {
      iterations += 1;
      trimHistory(messages);

      const response = await callModel({
        system: SYSTEM_PROMPT,
        messages,
        tools,
        // Late in the budget, force the submit so a run cannot end with nothing.
        toolChoice:
          iterations >= MAX_ITERATIONS - 1 ? { type: "tool", name: "submit_jobs" } : { type: "auto" },
        maxTokens: 8192,
      });

      const toolUses = response.content.filter(
        (b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use",
      );

      // No tool call and no submission: nudge once rather than spin.
      if (toolUses.length === 0) {
        // Only record the turn if it actually said something. An empty assistant
        // turn is rejected by every provider — `normalizeConversation` strips it
        // anyway, but emitting one here would make the transcript claim the model
        // spoke when it did not.
        if (response.content.length > 0) {
          messages.push({ role: "assistant", content: response.content });
        }

        // A model that returns nothing repeatedly will do it for all 20 steps.
        emptyResponses = response.content.length === 0 ? emptyResponses + 1 : 0;
        if (emptyResponses >= 3) break;

        messages.push({
          role: "user",
          content:
            "You did not call a tool. Continue reading the page with the tools, or call " +
            "submit_jobs now with what you have (an empty jobs array is fine if the page has none).",
        });
        continue;
      }

      messages.push({ role: "assistant", content: response.content });

      const results: ContentBlock[] = [];
      for (const call of toolUses) {
        if (call.name === "submit_jobs") {
          submitted = call.input as SubmitPayload;
          results.push({
            type: "tool_result",
            tool_use_id: call.id,
            content: JSON.stringify({ received: true }),
          });
          continue;
        }

        const { result, isError } = await executeTool(call.name, call.input, {
          store,
          onFetch: (fetched) => fetchedUrls.push(fetched),
        });

        // Remember page-derived records for the salvage path.
        if (call.name === "extract_job_postings" && !isError) {
          const records = (result as { records?: unknown })?.records;
          if (Array.isArray(records) && records.length) {
            lastExtracted = records as AgentJobRecord[];
          }
        }

        results.push({
          type: "tool_result",
          tool_use_id: call.id,
          content: JSON.stringify(result).slice(0, 60_000),
          is_error: isError,
        });
      }

      // Tell the model where it is in the budget. Without this it cannot pace
      // itself and only discovers it has run out when the forced submit arrives.
      const remaining = MAX_ITERATIONS - iterations;
      if (remaining <= 6) {
        results.push({
          type: "text",
          text:
            `[${remaining} step(s) left] ` +
            (remaining <= 3
              ? "Call submit_jobs now with whatever you already have."
              : "Stop exploring and finish extracting, then call submit_jobs."),
        });
      }

      messages.push({ role: "user", content: results });
    }
  } catch (error) {
    // The model became unreachable mid-run. Everything already read off the pages
    // is still valid, so submit that rather than discarding the whole run: a real
    // BrighterMonday run lost ten iterations of completed fetches to three
    // consecutive 90s model timeouts and reported 0 records.
    if (lastExtracted) {
      submitted = {
        jobs: lastExtracted,
        notes:
          `Salvaged: ${modelName()} became unreachable mid-run (` +
          `${error instanceof Error ? error.message : String(error)}). These records were read ` +
          `directly from the pages' schema.org JobPosting data by extract_job_postings, not ` +
          `composed by the model.`,
      };
      salvaged = true;
    } else {
      return {
        ...base,
        ok: false,
        outcome: empty,
        fetchedUrls,
        iterations,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  } finally {
    store.clear();
  }

  // Out of steps without a submission, but pages were successfully read: same
  // reasoning as the salvage above.
  if (!submitted && lastExtracted) {
    submitted = {
      jobs: lastExtracted,
      notes:
        `Salvaged: no submit_jobs call arrived within ${MAX_ITERATIONS} steps. These records ` +
        `were read directly from the pages' schema.org JobPosting data by extract_job_postings.`,
    };
    salvaged = true;
  }

  if (!submitted) {
    return {
      ...base,
      ok: false,
      outcome: empty,
      fetchedUrls,
      iterations,
      message: `${modelName()} did not submit any result within ${MAX_ITERATIONS} steps.`,
    };
  }

  const rawJobs = Array.isArray(submitted.jobs) ? (submitted.jobs as AgentJobRecord[]) : [];
  const outcome = normalizeAgentRecords(rawJobs, {
    sourceLabel,
    sourceUrl: url,
    recencyDays,
    now: params.now,
  });

  return {
    ...base,
    ok: true,
    outcome,
    salvaged,
    fieldMapping: coerceJsonObject(submitted.field_mapping),
    notes: typeof submitted.notes === "string" ? submitted.notes : "",
    fetchedUrls,
    iterations,
  };
}

/**
 * Total conversation budget, in characters of tool-result text.
 *
 * Individual results were already capped at 60KB, but the total was not, so a run
 * that fetched 16 detail pages and kept exploring grew a prompt large enough that
 * prefill alone exceeded the 90s request timeout — then the client retried it
 * twice more, burning 4.5 minutes to fail. Older results are collapsed to a stub
 * once the budget is passed; the bodies are still in the ResponseStore, so the
 * agent can re-read any of them by key without another fetch.
 */
const HISTORY_BUDGET_CHARS = 240_000;
/** Recent turns always keep their full text — this is where the agent is working. */
const KEEP_RECENT_TURNS = 4;

function trimHistory(messages: Message[]): void {
  let total = 0;
  for (const message of messages) {
    if (typeof message.content === "string") total += message.content.length;
    else for (const block of message.content) {
      if (block.type === "tool_result") total += block.content.length;
      else if (block.type === "text") total += block.text.length;
    }
  }
  if (total <= HISTORY_BUDGET_CHARS) return;

  const cutoff = messages.length - KEEP_RECENT_TURNS;
  for (let index = 0; index < cutoff; index += 1) {
    const message = messages[index];
    if (typeof message.content === "string") continue;
    message.content = message.content.map((block) =>
      block.type === "tool_result" && block.content.length > 400
        ? {
            ...block,
            content:
              `[earlier result omitted to stay inside the context budget — ` +
              `${block.content.length} characters. The page is still stored; re-read it by ` +
              `store_key with parse_html or parse_json if you need it.]`,
          }
        : block,
    );
  }
}

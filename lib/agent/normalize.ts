/**
 * Turn the agent's raw output into `IngestJobInput`, or reject it.
 *
 * This is the trust boundary. Everything the model returns is treated as an
 * unverified claim about a page; every field that the app derives itself —
 * country, salary, skills — is re-derived here with the same helpers the API
 * adapters use, rather than taken from the model. So:
 *
 *   - country runs through `detectCountry` and the record is dropped if it does
 *     not resolve (the established convention across every adapter),
 *   - salary runs through `parseSalaryToUsd` with `requireLabel`, so a stray
 *     "$900 monthly allowance" in a description is not read as pay,
 *   - skills run through the ESCO taxonomy, so the model cannot invent a skill
 *     name that would become a new `Skill` row.
 *
 * The model's only real jobs are locating the records on the page and reporting
 * the text of each field. That, plus CLAUDE.md rule 1 — a field that is absent
 * must come back null, never guessed.
 */

import { createHash } from "node:crypto";
import { detectCountry } from "@/lib/city-country";
import {
  extractSkillsFromText,
  type IngestJobInput,
} from "@/lib/ingest/shared";
import { parseSalaryToUsd } from "@/lib/salary";
import { isWithinDays, parsePostedDate } from "@/lib/agent/parse-posted-date";

/** One record exactly as the agent submits it. Every field but title/url is nullable. */
export type AgentJobRecord = {
  title: string;
  url: string;
  company?: string | null;
  location?: string | null;
  posted_text?: string | null;
  salary_text?: string | null;
  description?: string | null;
  tags?: string[] | null;
};

export type RejectReason =
  | "missing-title"
  | "missing-url"
  | "unresolved-country"
  | "unparseable-date"
  | "outside-recency-window"
  | "duplicate-in-batch"
  | "looks-like-navigation";

export type NormalizedRecord = {
  job: IngestJobInput;
  /** Per-field note on where the value came from, shown in the preview. */
  provenance: Record<string, string>;
};

export type NormalizeOutcome = {
  accepted: NormalizedRecord[];
  rejected: { record: AgentJobRecord; reason: RejectReason; detail?: string }[];
};

/**
 * Titles that are navigation furniture rather than jobs. The reference
 * implementation's own history is the argument for this guard: loose link
 * scraping there captured "Post A Job" and category pages as job records, and the
 * fix was to stop trusting anchors. An LLM reading a listing page can make the
 * same mistake, so the same class of title is filtered on the way in.
 */
const NAVIGATION_TITLES =
  /^(post a job|browse jobs|all jobs|latest jobs|search jobs|jobs? (in|by|near)\b|create (an )?account|sign (in|up)|log ?in|register|home|next|previous|page \d+|view all|more jobs|categories|companies|employers|about( us)?|contact( us)?|privacy|terms|cookie|faq|help|blog|advertise|salary guide|career advice)$/i;

export function normalizeAgentRecords(
  records: AgentJobRecord[],
  options: {
    sourceLabel: string;
    sourceUrl: string;
    recencyDays: number;
    now?: Date;
  },
): NormalizeOutcome {
  const now = options.now ?? new Date();
  const accepted: NormalizedRecord[] = [];
  const rejected: NormalizeOutcome["rejected"] = [];

  // In-batch dedupe. The DB checks in `upsertIngestedJob` compare against rows
  // already committed, so two copies of the same posting inside one agent
  // response would both pass. Paginated scrapes re-list jobs across pages
  // routinely, so this is the common case rather than an edge case.
  const seenUrls = new Set<string>();
  const seenKeys = new Set<string>();

  for (const record of records) {
    const title = clean(record.title);
    if (!title) {
      rejected.push({ record, reason: "missing-title" });
      continue;
    }
    if (NAVIGATION_TITLES.test(title)) {
      rejected.push({ record, reason: "looks-like-navigation", detail: title });
      continue;
    }

    const url = absoluteUrl(record.url, options.sourceUrl);
    if (!url) {
      rejected.push({ record, reason: "missing-url" });
      continue;
    }

    const company = clean(record.company) || "Unknown";
    const location = clean(record.location) ?? "";
    const description = clean(record.description) ?? "";

    // Country is re-derived, never taken from the model. Structured location
    // first so it beats an incidental country name in the description.
    const country = detectCountry(location, title, description);
    if (!country) {
      rejected.push({
        record,
        reason: "unresolved-country",
        detail: location || "(no location text)",
      });
      continue;
    }

    const parsedDate = parsePostedDate(record.posted_text, { now, sourceUrl: url });

    // With a window in force an unknown date cannot be admitted: defaulting it to
    // now would fabricate a "posted today" and quietly break the filter.
    if (!parsedDate && options.recencyDays > 0) {
      rejected.push({
        record,
        reason: "unparseable-date",
        detail: record.posted_text ?? "(no date text)",
      });
      continue;
    }
    if (parsedDate && !isWithinDays(parsedDate.postedAt, options.recencyDays, now)) {
      rejected.push({
        record,
        reason: "outside-recency-window",
        detail: parsedDate.postedAt.toISOString().slice(0, 10),
      });
      continue;
    }

    const dedupeKey = batchKey(title, company, country);
    if (seenUrls.has(url) || seenKeys.has(dedupeKey)) {
      rejected.push({ record, reason: "duplicate-in-batch", detail: url });
      continue;
    }
    seenUrls.add(url);
    seenKeys.add(dedupeKey);

    // requireLabel: only count an amount that is actually labelled as pay.
    const salaryText = clean(record.salary_text);
    const salary = salaryText
      ? parseSalaryToUsd(salaryText, { requireLabel: false })
      : parseSalaryToUsd(description, { requireLabel: true });

    const tags = (record.tags ?? []).map((t) => clean(t)).filter((t): t is string => Boolean(t));
    const skills = extractSkillsFromText(title, description, tags);

    // `Job` has no description column, so `technologies` is the only durable
    // record of what the skills were derived from — and `remigrate-skills.ts`
    // rebuilds every job's skills from `title` + `technologies` alone. Writing
    // only the site's own tags here (which African boards almost never publish)
    // left it null on every parsed row, so a re-migration would have silently
    // dropped the description-derived skills with no way to recover them.
    // Store tags ∪ extracted skills, the same round-trippable form the scraper
    // adapters use (`african-boards.ts`, `apify.ts`, `fuzu.ts`).
    const technologies = [...new Set([...tags, ...skills])].join(", ");

    accepted.push({
      job: {
        externalId: `aiparser-${createHash("sha256").update(url).digest("hex").slice(0, 24)}`,
        title,
        company,
        country,
        city: safeCity(location, country),
        source: options.sourceLabel,
        url,
        technologies: technologies || undefined,
        salaryMinUsd: salary.min,
        salaryMaxUsd: salary.max,
        currency: salary.min !== undefined ? "USD" : undefined,
        postedAt: parsedDate?.postedAt ?? now,
        // No date on the page and no window in force, so postedAt is the ingest
        // time. Flagged so the row is not later read as "published today":
        // undated postings otherwise look permanently fresh.
        postedAtEstimated: !parsedDate,
        skills,
      },
      provenance: {
        title: "read from page",
        company: record.company ? "read from page" : "absent — recorded as Unknown",
        country: `derived from "${location || title}" via city/country taxonomy`,
        city: location ? "read from page" : "absent",
        postedAt: parsedDate
          ? `${parsedDate.basis} (${parsedDate.precision})`
          : "unknown — no window in force, stamped at ingest time",
        salary:
          salary.min !== undefined
            ? `parsed from ${salaryText ? "salary field" : "description"}`
            : "absent — left null",
        skills: skills.length
          ? `${skills.length} matched against ESCO taxonomy`
          : "none matched",
      },
    });
  }

  return { accepted, rejected };
}

/**
 * Hedging the model adds when it is guessing rather than reading: "Lagos
 * (inferred from context)", "Nigeria (likely)", "probably remote", "N/A".
 *
 * Observed in a real run against a board with no structured data. The prompt
 * forbids it, but the prompt is not the enforcement point — a hedged value is
 * discarded here so an inference can never reach the database as a fact.
 */
const HEDGED = [
  // A parenthetical aside about confidence: "Lagos (inferred from context)".
  /\((?:[^)]*\b)?(?:inferred|assumed|guessed|likely|probably|presumably|unclear|unspecified|not\s+(?:stated|specified|listed|provided|given))(?:\b[^)]*)?\)/i,
  // Or the whole value is a placeholder rather than a reading.
  /^(?:n\/a|na|none|none stated|unknown|unspecified|not specified|not stated|not listed|not provided|not disclosed|tbd|tba|-{1,3}|\?+)$/i,
  // Or it opens with a hedge: "probably Lagos", "likely remote".
  /^(?:inferred|assumed|probably|presumably|likely|possibly|maybe|approximately)\b/i,
];

function isHedged(value: string): boolean {
  return HEDGED.some((re) => re.test(value));
}

function clean(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  // A value the model hedged is an inference, not a reading — treat as absent.
  if (isHedged(trimmed)) return null;
  return trimmed;
}

/** Same normalisation the DB-level dedupe uses, so batch and table agree. */
export function batchKey(title: string, company: string, country: string): string {
  const n = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  return `${n(title)}||${n(company)}||${n(country)}`;
}

/** Job links are usually relative; resolve against the page they were found on. */
function absoluteUrl(raw: string | null | undefined, base: string): string | null {
  const value = clean(raw);
  if (!value) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Keep employment-type words out of the city column. Listing cards put
 * "Full Time" and "Remote" in the same visual slot as the location, and without
 * this they end up as city names — the Apify adapter learned the same lesson.
 */
const NON_CITY =
  /^(full[- ]?time|part[- ]?time|contract|temporary|permanent|internship|intern|remote|hybrid|on[- ]?site|freelance|volunteer|graduate|entry level|mid level|senior level|negotiable|confidential|n\/?a|various|multiple locations|anywhere)$/i;

function safeCity(location: string, country: string): string {
  const first = location.split(/[,|·•]/)[0]?.trim() ?? "";
  if (!first || NON_CITY.test(first) || first.length > 60) return "Unknown";
  // A country name is not a city. JSON-LD frequently gives
  // addressLocality === addressRegion === the country ("Kenya, Kenya"), and
  // storing that would claim a precision the posting does not have.
  if (first.toLowerCase() === country.toLowerCase()) return "Unknown";
  return first;
}

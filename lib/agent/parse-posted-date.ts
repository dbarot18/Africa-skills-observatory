/**
 * Normalise a scraped "posted" string into a real date.
 *
 * Every API-backed source hands over a machine-readable timestamp
 * (`new Date(job.publication_date)`). Scraped boards do not: the same field
 * arrives as "", "1 week ago", "16/06/2026", "17 Jun 2026", "12 June", or
 * "Posted: 19 May 2026 2 Days left" depending on the site. Without this, a
 * recency filter is decoration.
 *
 * Two rules this file exists to enforce:
 *
 *   1. Null means unknown (CLAUDE.md rule 5). Some existing adapters fall back to
 *      `new Date()` when a date is missing, which silently manufactures a "posted
 *      today" and would make any recency window a lie. Nothing here ever does that.
 *   2. Ambiguity is not guessed. "05/06/2026" is either 5 June or 6 May and the
 *      string alone cannot say, so it resolves only when the day is unmistakable
 *      (>12) or the site's locale is known.
 *
 * `now` is injected so behaviour is testable and a single run resolves all its
 * relative dates against one instant.
 */

export type Precision = "exact" | "day" | "approximate";

export type ParsedPostedDate = {
  postedAt: Date;
  precision: Precision;
  /** Which branch matched, surfaced in the parser preview so a bad read is visible. */
  basis: string;
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
  // Francophone boards (educarriere.ci and similar) publish French month names.
  janvier: 0, février: 1, fevrier: 1, mars: 2, avril: 3, mai: 4, juin: 5,
  juillet: 6, août: 7, aout: 7, septembre: 8, octobre: 9, novembre: 10, décembre: 11,
  decembre: 11,
};

/** Hosts that write dates day-first. Everything else stays ambiguous unless day > 12. */
const DAY_FIRST_HOSTS = [
  ".ci", ".sn", ".fr", ".ma", ".tn", ".dz", ".be",
  ".co.za", ".co.ke", ".co.tz", ".com.gh", ".ng", ".rw", ".ug", ".et",
  ".co.uk",
];

function isDayFirstHost(sourceUrl?: string): boolean {
  if (!sourceUrl) return false;
  try {
    const host = new URL(sourceUrl).hostname.toLowerCase();
    return DAY_FIRST_HOSTS.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

export function parsePostedDate(
  raw: string | null | undefined,
  options: { now?: Date; sourceUrl?: string } = {},
): ParsedPostedDate | null {
  if (!raw) return null;
  const now = options.now ?? new Date();

  // Strip label noise ("Posted:", "Date de publication :") and the deadline tail
  // that some boards append ("... 2 Days left") — a closing date is not a posting
  // date, and reading it as one would date the job into the future.
  const text = raw
    .toLowerCase()
    // "just posted" / "newly posted" are relative dates in their own right, so the
    // label strip below must not eat their "posted" and leave a bare "just".
    .replace(/\b(just|newly|recently)\s+posted\b/g, "today")
    .replace(/\b(posted|published|date de publication|date posted|posted on)\b\s*:?/g, " ")
    .replace(/\b\d+\s*(day|days|jour|jours)\s*(left|restants?)\b/g, " ")
    .replace(/\bdeadline\b.*$/g, " ")
    .replace(/\bdate limite\b.*$/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return null;

  return (
    tryIso(text, now) ??
    tryRelative(text, now) ??
    tryNamedMonth(text, now) ??
    tryNumericDate(text, now, options.sourceUrl) ??
    null
  );
}

/**
 * ISO 8601 / RFC — what JSON-LD `datePosted` gives, and the most trustworthy branch.
 *
 * The offset is the trap. Per the ECMAScript spec a date-*time* string with no
 * offset is interpreted as the RUNNING PROCESS'S LOCAL TIME, while a date-only
 * string is UTC. jobwebkenya.com publishes `"datePosted":"2026-08-14T13:52:00"`,
 * so the stored instant used to depend on the server's timezone: the same string
 * became 19:52Z here, 13:52Z on a UTC CI runner and 10:52Z in Nairobi. Local runs
 * and CI produced different data from identical input, and rows landed dated into
 * the future.
 *
 * Offset-less datetimes are therefore read as UTC — deterministic everywhere — and
 * marked `approximate`, because the true instant genuinely is unknown to within a
 * day. Nothing here guesses the board's timezone from its domain: that would
 * manufacture a precision the document does not state (CLAUDE.md rule 1).
 */
function tryIso(text: string, now: Date): ParsedPostedDate | null {
  const match = text.match(/\d{4}-\d{2}-\d{2}(?:[t ]\d{2}:\d{2}(?::\d{2})?(?:z|[+-]\d{2}:?\d{2})?)?/);
  if (!match) return null;

  const raw = match[0].replace(" ", "T");
  const hasTime = raw.length > 10;
  const hasOffset = /z$|[+-]\d{2}:?\d{2}$/i.test(raw);

  const date = new Date(hasTime && !hasOffset ? `${raw}Z` : raw);
  if (!isSane(date, now)) return null;

  // A posting cannot have been published after the moment we read it. Without the
  // offset we may be up to ~14h fast, so cap rather than store a future date.
  if (date.getTime() > now.getTime()) {
    return { postedAt: now, precision: "approximate", basis: "iso:no-offset-capped-to-now" };
  }

  return {
    postedAt: date,
    precision: !hasTime ? "day" : hasOffset ? "exact" : "approximate",
    basis: hasTime && !hasOffset ? "iso:no-offset-assumed-utc" : "iso",
  };
}

function tryRelative(text: string, now: Date): ParsedPostedDate | null {
  if (/\b(just posted|just now|today|aujourd'hui|moments? ago)\b/.test(text)) {
    return { postedAt: now, precision: "day", basis: "relative:today" };
  }
  // Grouped, and both words bounded on both sides. Ungrouped this read as
  // `(\byesterday)|(hier\b)`, so any word ENDING in "hier" matched — the French
  // "fichier" became a fabricated "yesterday", which admitted a record that
  // should have been rejected as undated (CLAUDE.md rule 1).
  if (/\b(yesterday|hier)\b/.test(text)) {
    return { postedAt: shiftDays(now, -1), precision: "day", basis: "relative:yesterday" };
  }

  const match = text.match(
    /\b(\d+)\+?\s*(minute|minutes|min|hour|hours|hr|hrs|day|days|jour|jours|week|weeks|semaine|semaines|month|months|mois)\b/,
  );
  if (!match) return null;

  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount < 0 || amount > 500) return null;
  const unit = match[2];

  let ms: number;
  if (/^(minute|minutes|min)$/.test(unit)) ms = amount * 60_000;
  else if (/^(hour|hours|hr|hrs)$/.test(unit)) ms = amount * 3_600_000;
  else if (/^(day|days|jour|jours)$/.test(unit)) ms = amount * 86_400_000;
  else if (/^(week|weeks|semaine|semaines)$/.test(unit)) ms = amount * 7 * 86_400_000;
  else ms = amount * 30 * 86_400_000; // month(s)/mois — nominal 30 days

  const date = new Date(now.getTime() - ms);
  if (!isSane(date, now)) return null;

  // "3 weeks ago" and "2 months ago" are inherently rounded by the site itself.
  const precision: Precision = /^(minute|minutes|min|hour|hours|hr|hrs)$/.test(unit)
    ? "exact"
    : /^(day|days|jour|jours)$/.test(unit)
      ? "day"
      : "approximate";

  return { postedAt: date, precision, basis: `relative:${amount} ${unit}` };
}

/** "17 Jun 2026", "June 17, 2026", and the yearless "12 June". */
function tryNamedMonth(text: string, now: Date): ParsedPostedDate | null {
  const monthNames = Object.keys(MONTHS).join("|");

  const dayFirst = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})\\b\\s*(\\d{4})?`));
  const monthFirst = text.match(new RegExp(`\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b,?\\s*(\\d{4})?`));

  let day: number;
  let month: number;
  let year: number | undefined;

  if (dayFirst) {
    day = Number(dayFirst[1]);
    month = MONTHS[dayFirst[2]];
    year = dayFirst[3] ? Number(dayFirst[3]) : undefined;
  } else if (monthFirst) {
    month = MONTHS[monthFirst[1]];
    day = Number(monthFirst[2]);
    year = monthFirst[3] ? Number(monthFirst[3]) : undefined;
  } else {
    return null;
  }

  if (month === undefined || day < 1 || day > 31) return null;

  let inferred = false;
  if (year === undefined) {
    // No year: assume the current one, but a date in the future means the board
    // is showing last year's posting, so step back rather than emit a future date.
    year = now.getUTCFullYear();
    inferred = true;
    if (Date.UTC(year, month, day) > now.getTime() + 86_400_000) year -= 1;
  }

  const date = new Date(Date.UTC(year, month, day));
  if (!isSane(date, now)) return null;

  return {
    postedAt: date,
    precision: "day",
    basis: inferred ? "named-month:year-inferred" : "named-month",
  };
}

/**
 * Numeric `d/m/Y` or `m/d/Y`.
 *
 * Genuinely ambiguous when both fields are <= 12, so it resolves only when one
 * field must be the day, or the host is known to write day-first. Otherwise null:
 * a 50/50 guess on a recency filter would silently include or exclude the wrong
 * month of postings.
 */
function tryNumericDate(text: string, now: Date, sourceUrl?: string): ParsedPostedDate | null {
  const match = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/);
  if (!match) return null;

  const first = Number(match[1]);
  const second = Number(match[2]);
  let year = Number(match[3]);
  if (year < 100) year += year < 70 ? 2000 : 1900;

  let day: number;
  let month: number;
  let basis: string;

  if (first > 12 && second <= 12) {
    day = first;
    month = second - 1;
    basis = "numeric:day-first-unambiguous";
  } else if (second > 12 && first <= 12) {
    month = first - 1;
    day = second;
    basis = "numeric:month-first-unambiguous";
  } else if (first <= 12 && second <= 12 && isDayFirstHost(sourceUrl)) {
    day = first;
    month = second - 1;
    basis = "numeric:day-first-by-host";
  } else {
    return null;
  }

  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month, day));
  if (!isSane(date, now)) return null;

  return { postedAt: date, precision: "day", basis };
}

/**
 * Reject dates that cannot be a posting date: invalid, more than a day in the
 * future (clock skew tolerance), or older than three years.
 */
function isSane(date: Date, now: Date): boolean {
  if (Number.isNaN(date.getTime())) return false;
  if (date.getTime() > now.getTime() + 86_400_000) return false;
  if (date.getTime() < now.getTime() - 3 * 365 * 86_400_000) return false;
  return true;
}

function shiftDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 86_400_000);
}

/** True when `date` falls inside the last `days` days. `days <= 0` means no window. */
export function isWithinDays(date: Date, days: number, now: Date = new Date()): boolean {
  if (days <= 0) return true;
  return date.getTime() >= now.getTime() - days * 86_400_000;
}

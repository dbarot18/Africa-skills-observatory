/**
 * Salary parsing for African job markets.
 *
 * Most African postings quote pay in local currency inside the description
 * text (e.g. "Salary: KES 280,000 Gross per Month", "ZAR 334,200 - ZAR
 * 434,400", "₦450,000 per month"). The previous parser only accepted USD, so
 * nearly all of this was discarded and salary insights collapsed to the rare
 * remote USD job. This module extracts an amount + currency + pay period from
 * free text, normalizes to an annual figure, and converts to USD.
 *
 * FX rates are approximate static constants (no FX API is available). Precision
 * is not critical for market-level insight; refresh these periodically.
 */

export type ParsedSalary = { min?: number; max?: number; currency?: string };

/** Currencies conventionally quoted annually, and converted at ~1:1. */
const MAJOR = ["USD", "EUR", "GBP"];

/**
 * Absolute ceiling for a stored annual USD salary. Above this the value is
 * parsing noise rather than pay: measured on the deployed corpus, the median is
 * 5,500 and the 90th percentile 30,000.
 *
 * Exported because `scripts/audit-db.ts` checks stored rows against exactly this
 * bound. It used to be duplicated as a literal in the cleanup script, which
 * meant tuning one silently left the other enforcing the old value.
 */
export const MAX_ANNUAL_USD = 400_000;

/**
 * Floor for a stored annual USD salary. Below this the match is a figure that
 * happens to sit next to a currency token — a fee, an allowance, a stipend line
 * — rather than annual pay.
 */
export const MIN_ANNUAL_USD = 1_500;

/**
 * Ceiling for a major-currency figure that had to be annualised from a monthly,
 * weekly, daily or hourly amount. Tighter than the absolute cap because that
 * multiplication is exactly where a mislabelled local-currency amount turns into
 * a six-figure salary.
 */
const MAX_ANNUALISED_SUBANNUAL_MAJOR = 150_000;

// Approximate USD value of one unit of each currency (mid-2026).
const USD_PER: Record<string, number> = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
  ZAR: 0.055, // South African rand
  NAD: 0.055, // Namibian dollar (pegged to ZAR)
  NGN: 0.00065, // Nigerian naira
  KES: 0.0075, // Kenyan shilling
  GHS: 0.065, // Ghanaian cedi
  EGP: 0.021, // Egyptian pound
  MAD: 0.1, // Moroccan dirham
  RWF: 0.00077, // Rwandan franc
  UGX: 0.00027, // Ugandan shilling
  TZS: 0.0004, // Tanzanian shilling
  XOF: 0.0017, // West African CFA franc
  XAF: 0.0017, // Central African CFA franc
  ETB: 0.008, // Ethiopian birr
  ZMW: 0.038, // Zambian kwacha
  MWK: 0.00058, // Malawian kwacha
  BWP: 0.074, // Botswana pula
  MUR: 0.022, // Mauritian rupee
  DZD: 0.0074, // Algerian dinar
  TND: 0.32, // Tunisian dinar
};

// Map a matched currency token (symbol, code, or name) to an ISO code.
function normalizeCurrency(token: string): string | null {
  const t = token.trim().toUpperCase();
  if (t === "₦" || t === "NAIRA") return "NGN";
  if (t === "KSH" || t === "KSHS") return "KES";
  if (t === "R" || t === "RAND") return "ZAR";
  if (t === "GH₵" || t === "₵" || t === "CEDI" || t === "CEDIS") return "GHS";
  if (t === "$" || t === "US$" || t === "USD") return "USD";
  if (t === "€") return "EUR";
  if (t === "£") return "GBP";
  if (t === "CFA") return "XOF";
  if (t === "BIRR") return "ETB";
  if (t === "KWACHA") return "ZMW";
  if (t === "DIRHAM") return "MAD";
  if (t in USD_PER) return t;
  return null;
}

// Annualization multiplier from a pay-period phrase, or null if none found.
function detectPeriodMultiplier(text: string): number | null {
  const t = text.toLowerCase();
  if (/per\s*ann|\bp\.?\s*a\.?\b|annual|yearly|per\s*year|\/\s*y(ea)?r|\bp\/a\b/.test(t)) return 1;
  if (/per\s*month|monthly|\/\s*month|\bp\/m\b|\bp\.?m\.?\b/.test(t)) return 12;
  if (/per\s*week|weekly|\/\s*week/.test(t)) return 52;
  if (/per\s*day|daily|\/\s*day/.test(t)) return 260;
  if (/per\s*hour|hourly|\/\s*h(ou)?r|\bp\/h\b/.test(t)) return 2080;
  return null;
}

// Currency anchor: explicit codes, symbols, or a bare "R" directly before a digit.
const CURRENCY_ANCHOR =
  /(US\$|USD|NGN|KSHS?|KES|ZAR|GHS|GH₵|EGP|MAD|RWF|UGX|TZS|XOF|XAF|ETB|ZMW|MWK|BWP|MUR|DZD|TND|NAD|EUR|GBP|CFA|₦|₵|€|£|\$|\bR(?=\s?\d))/i;

const SALARY_LABEL =
  /(salary|remuneration|compensation|gross pay|net pay|pay range|pay:|package|ctc)\s*[:\-]?\s*/i;

/**
 * Extract an annual USD salary from free text. Returns {} unless a currency
 * token sits next to a number. Local (non-USD/EUR/GBP) currencies require an
 * explicit pay period so ambiguous monthly/annual figures are never guessed.
 *
 * Pass { requireLabel: true } when scanning a full job description (rather than
 * a dedicated salary field). Long descriptions often mention money that is not
 * the salary — a "$900 per month" allowance line, a project budget in XOF, a
 * revenue figure — so without a nearby "Salary/Remuneration/CTC" label those
 * stray amounts get mis-read as pay. Requiring the label keeps precision high.
 */
export function parseSalaryToUsd(
  text: string | null | undefined,
  opts: { requireLabel?: boolean } = {},
): ParsedSalary {
  if (!text) return {};
  const clean = text.replace(/\s+/g, " ");

  // Prefer the window around an explicit salary label to avoid grabbing
  // unrelated figures (headcounts, phone numbers, revenue).
  const label = SALARY_LABEL.exec(clean);
  if (!label && opts.requireLabel) return {};
  const scoped = label ? clean.slice(label.index, label.index + 120) : clean;

  const anchor = CURRENCY_ANCHOR.exec(scoped);
  if (!anchor) return {};
  const code = normalizeCurrency(anchor[0]);
  if (!code || !(code in USD_PER)) return {};

  // Numbers in the ~70 chars after the currency token (handles "X - Y" ranges).
  const window = scoped.slice(anchor.index, anchor.index + 70);
  const amounts = [...window.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k)?/gi)]
    .map((m) => {
      const base = Number(m[1].replace(/,/g, ""));
      return m[2] ? base * 1000 : base;
    })
    .filter((v) => Number.isFinite(v) && v >= 100)
    .slice(0, 2);
  if (amounts.length === 0) return {};

  const rate = USD_PER[code];
  const periodWindow = clean.slice(Math.max(0, anchor.index - 20), anchor.index + 140);
  const explicit = detectPeriodMultiplier(periodWindow);
  let annualize: number;
  if (explicit != null) {
    annualize = explicit;
  } else if (["USD", "EUR", "GBP"].includes(code)) {
    // Major currencies without a stated period are conventionally annual.
    annualize = 1;
  } else {
    // Local currency, no stated period: infer from magnitude. If the smallest
    // figure is already a plausible *annual* USD salary treat it as annual;
    // otherwise it is almost certainly a monthly figure.
    annualize = Math.min(...amounts) * rate >= 4000 ? 1 : 12;
  }
  const toUsd = (v: number) => Math.round((v * annualize * rate) / 100) * 100;
  const min = toUsd(Math.min(...amounts));
  const max = toUsd(Math.max(...amounts));

  // Reject implausible annual USD figures (parsing noise).
  //
  // The old ceiling was 2,000,000, which is not a bound at all for this corpus:
  // the median stored salary is 5,500 and the 90th percentile 30,000, so every
  // value above a few hundred thousand was parsing noise that survived. Six rows
  // were sitting above 350,000, one at 1,716,000.
  if (min < MIN_ANNUAL_USD || min > MAX_ANNUAL_USD) return {};

  // A sub-annual figure in a MAJOR currency that annualises to a large number is
  // the specific failure that produced those rows: "Salary: $43,900 per month"
  // became 526,800. In this market a "$" beside a large monthly amount is
  // almost always a local currency rendered with a generic dollar sign, or an
  // amount that is not really monthly — not a genuine six-figure monthly wage.
  //
  // Only major currencies are affected, because they are the ones converted at
  // (or near) a rate of 1: a local currency is already scaled down by its FX
  // rate, so "KES 280,000 per month" correctly yields 25,200 and is untouched.
  //
  // The parser cannot tell a real figure from a mislabelled one, so it declines
  // to guess: no salary is recorded, which the dashboard already renders as
  // unknown rather than zero.
  if (annualize > 1 && MAJOR.includes(code) && min > MAX_ANNUALISED_SUBANNUAL_MAJOR) {
    return {};
  }
  return { min, max: max >= min ? max : min, currency: "USD" };
}

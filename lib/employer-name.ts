/**
 * Employer-name normalisation, shared by every place that counts employers.
 *
 * Job.company arrives from 13 independent feeds with no agreed spelling. One of
 * them (Freehire, ~98% of the corpus) emits lowercase slugs, so the same company
 * lands as both "Standard Bank Group" and "standardbankgroup", "Access bank" and
 * "access-bank", "M-KOPA" and "m-kopa". A plain SQL `distinct: ["company"]` is
 * case- and punctuation-sensitive and counts each spelling separately.
 *
 * 94 employers are affected. Left unnormalised the KPI over-counts by about 100
 * (~5%), and — worse — it disagreed with the Employer Insights page, which does
 * merge them, so the same site reported two different totals for one number.
 *
 * "Unknown" is not an employer. Sources use it as a placeholder when a posting
 * names none, so it is excluded from employer counts rather than ranked as the
 * organisation with the most vacancies.
 */

export const UNKNOWN_EMPLOYER = "Unknown";

/** Collapses spelling variants: case, spacing, punctuation. */
export function employerKey(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** True when the value is a real employer name rather than a placeholder. */
export function isNamedEmployer(name: string | null | undefined): boolean {
  const trimmed = (name ?? "").trim();
  return trimmed !== "" && trimmed !== UNKNOWN_EMPLOYER && employerKey(trimmed) !== "";
}

/**
 * Distinct employers in a list of raw company names, merging spelling variants
 * and excluding placeholders. Use this instead of the length of a
 * `distinct: ["company"]` query.
 */
export function countDistinctEmployers(names: (string | null | undefined)[]): number {
  const keys = new Set<string>();
  for (const name of names) {
    if (!isNamedEmployer(name)) continue;
    keys.add(employerKey(name));
  }
  return keys.size;
}

/**
 * Prefers the most human-readable spelling of a merged employer: one with
 * internal capitals or spaces ("Standard Bank Group") over a slug
 * ("standardbankgroup"), then the most frequent.
 */
export function bestDisplayName(variants: { name: string; postings: number }[]): string {
  return [...variants].sort((a, b) => {
    const score = (s: string) => (/[A-Z]/.test(s) ? 2 : 0) + (/[\s.]/.test(s) ? 1 : 0);
    const diff = score(b.name) - score(a.name);
    return diff !== 0 ? diff : b.postings - a.postings;
  })[0].name;
}

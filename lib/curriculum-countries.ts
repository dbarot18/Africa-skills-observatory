/**
 * Derived views over COUNTRY_CURRICULA.
 *
 * Every place that names the countries with curriculum supply reads from here.
 * Nothing in the app may hardcode that list: it was "Nigeria only", then
 * "Nigeria and Ethiopia", and each rename left stale copy behind that claimed
 * coverage the data did not have. Adding a country to lib/syllabus-data.ts must
 * be enough to make the UI, the PDF and the coverage notes tell the truth.
 */

import { COUNTRY_CURRICULA, type CountryCurriculum } from "@/lib/syllabus-data";

/** Curriculum sources, alphabetical by country so prose ordering is stable. */
export function curriculumCountries(): CountryCurriculum[] {
  return Object.values(COUNTRY_CURRICULA).sort((a, b) =>
    a.country.localeCompare(b.country),
  );
}

export function curriculumCountryNames(): string[] {
  return curriculumCountries().map((c) => c.country);
}

export function curriculumCountryCount(): number {
  return curriculumCountries().length;
}

/** "a", "a and b", "a, b and c" — never "a and b and c". */
export function formatList(items: string[], conjunction = "and"): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
}

/**
 * "Nigeria (NUC CCMAS 2022), Ethiopia (…) and Rwanda (…)" — for the coverage
 * note shown to a user whose country has no curriculum. Each country is named
 * with its own source because the sources are not interchangeable.
 */
export function curriculumCoverageList(): string {
  return formatList(curriculumCountries().map((c) => `${c.country} (${c.source})`));
}

/**
 * Every distinct supply unit currently in use, e.g. "programme slots",
 * "exit-exam items" and "curriculum learning hours". Rendered wherever we warn
 * that supply shares are not comparable across countries (invariant 6) so the
 * warning names the actual units rather than an assumed two.
 */
export function curriculumSupplyUnits(): string[] {
  return Array.from(new Set(curriculumCountries().map((c) => c.supplyUnit)));
}

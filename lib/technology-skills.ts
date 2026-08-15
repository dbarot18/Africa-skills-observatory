/**
 * Which skills count as TECHNOLOGY for the curriculum gap.
 *
 * The gap compares curriculum supply against posting demand. Restricting one
 * side without the other breaks it: strip Accounting from Ethiopia's curriculum
 * while accounting jobs stay in demand and the site reports that Ethiopia does
 * not teach accounting — contradicted by its own ministry exit exam, and the
 * exact error rule 15 warns about. So this classifier is applied to BOTH sides
 * or neither.
 *
 * Classification is by the taxonomy's own tier1 group, not a hand-listed set of
 * skill names, so new skills inherit a decision instead of silently defaulting
 * to "technology". Three groups needed overrides because ESCO files them by
 * business function rather than by what the work is.
 */

/**
 * tier1 groups that are NOT technology. Everything else is treated as
 * technology, including the many small ICT groups (query languages, protecting
 * ict devices, tools for software configuration management, and so on) that
 * would be tedious and fragile to enumerate positively.
 */
const NON_TECHNOLOGY_TIER1 = new Set([
  "finance",
  "transversal skills", // Leadership, Communication
  "customer support",
  "customer relationship management",
  "marketing",
  "marketing and advertising",
  "management and administration",
  "teacher training without subject specialisation",
  "earth sciences",
  "transport services",
  "medical diagnostic and treatment technology",
  "installing wooden and metal components",
  "audio-visual techniques and media production",
  "operating audio-visual equipment",
  "operating print and photographic production equipment",
  "using digital tools for processing sound and images",
  "installing and repairing electrical, electronic and precision equipment",
  "think critically",
]);

/**
 * Technology despite sitting in a non-technology tier1 group. ESCO files these
 * by the business function they serve rather than the work itself:
 *
 *   Agile                 "management and administration" — a software delivery
 *                         practice, and the 4th largest demand signal (965)
 *   Business intelligence "management and administration" — data tooling
 *   Salesforce            "customer relationship management" — a software
 *                         platform; Salesforce roles are engineering and admin
 *                         roles (1,205 mentions)
 *
 * Without these three, a technology-only view would discard 2,339 mentions of
 * work that is unambiguously technical.
 */
const TECHNOLOGY_OVERRIDES = new Set(["Agile", "Business intelligence", "Salesforce"]);

/**
 * Not technology despite sitting in a technology tier1 group. "Computer
 * Assisted Language Learning" is language teaching that happens to use a
 * computer, not an ICT skill.
 */
const NON_TECHNOLOGY_OVERRIDES = new Set(["Computer Assisted Language Learning"]);

/**
 * A skill with no tier1 is UNKNOWN, not technology. Counting unclassified
 * skills as technology would quietly pad the technology side of the gap with
 * whatever the extractor could not categorise.
 */
export function isTechnologySkill(name: string, tier1: string | null | undefined): boolean {
  if (TECHNOLOGY_OVERRIDES.has(name)) return true;
  if (NON_TECHNOLOGY_OVERRIDES.has(name)) return false;
  if (!tier1) return false;
  return !NON_TECHNOLOGY_TIER1.has(tier1.toLowerCase());
}

/** Human-readable summary of what the filter excludes, for the UI caveat. */
export const TECHNOLOGY_SCOPE_NOTE =
  "Technology only: finance, accounting, leadership, communication, customer " +
  "service, sales/CRM and marketing skills are excluded from BOTH the curriculum " +
  "and the job-posting demand it is measured against, so the two sides stay " +
  "like-for-like. Agile, Business intelligence and Salesforce are kept as " +
  "technology despite ESCO filing them under business functions.";

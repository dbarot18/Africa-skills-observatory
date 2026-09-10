/**
 * Turn a user's phrase into a canonical entity this database actually contains.
 *
 * "which skills are growing in SA" has to become `country: "South Africa"` and a
 * `Skill.name` that exists, or the question cannot be answered at all. Getting
 * this wrong is worse than failing: resolving "cloud" to some arbitrary
 * cloud-flavoured skill would answer a question nobody asked, with real numbers,
 * and the verifier could not tell.
 *
 * RESOLUTION IS STILL LEXICAL, AND SHOULD STAY THAT WAY. The answerable vocabulary
 * is small and already indexed: `lib/esco-taxonomy.json` ships a `lookup` map of
 * ~7,800 lowercase surface forms onto ~1,160 canonical skill names, of which only a
 * few hundred have any postings. A hash lookup already resolves "ml" to Machine
 * Learning and "excel" to Microsoft Excel, and `Job` still has no description
 * column, so the original precondition for revisiting this — "if free-text job
 * descriptions are ever ingested" — remains unmet. Embeddings were added to this
 * app for the scope gate and for retrieval over curriculum prose; they were
 * deliberately NOT put here, because nearest-neighbour matching on a skill name is
 * exactly where a confident wrong answer does most damage. "Cloud" resolving to
 * some arbitrary cloud-flavoured skill is worse than "cloud" resolving to nothing.
 *
 * The one place a vector does run is `unmeasurableReason()` below, and it runs only
 * to REFUSE, never to resolve — see `lib/copilot/guards.ts`.
 *
 * An unresolved phrase is returned as unresolved. It is never silently dropped
 * and never replaced with a guess (CLAUDE.md rule 1).
 */

import taxonomy from "@/lib/esco-taxonomy.json";
import { AFRICAN_COUNTRIES, ISO2_TO_COUNTRY, ISO3_TO_COUNTRY } from "@/lib/constants";

type TaxonomyShape = {
  entries: { uri: string; tier2: string; tier1: string; terms: string[] }[];
  lookup: Record<string, number>;
};

const TAXONOMY = taxonomy as unknown as TaxonomyShape;

export type ResolvedSkill = {
  query: string;
  /** Canonical `Skill.name`, matching the taxonomy's tier2 and the DB rows. */
  skill: string;
  tier1: string;
  /** How it matched, surfaced so a loose match is visible rather than implied. */
  match: "exact" | "surface-form" | "prefix" | "fuzzy";
};

export type ResolvedCountry = {
  query: string;
  country: string;
  match: "exact" | "alias" | "iso" | "fuzzy";
};

export type ResolveOutcome = {
  skills: ResolvedSkill[];
  countries: ResolvedCountry[];
  /**
   * Phrases naming something this corpus structurally cannot measure. Distinct
   * from `unresolved`: the answer is "that cannot be measured here and why", not
   * "I don't know that term" — and definitely not a zero.
   */
  unmeasurable: { query: string; reason: string }[];
  /** Phrases that matched nothing. The caller must not invent a substitute. */
  unresolved: string[];
};

/**
 * Skills the demand side cannot see, per CLAUDE.md "What the demand side cannot
 * see". Skills are extracted from `Job.title` and `Job.technologies` only — there
 * is no description column — so a soft skill's absence is a property of the
 * corpus, not a finding about employers or curricula. Answering "0 postings" here
 * would be actively misleading.
 */
const UNMEASURABLE: { pattern: RegExp; reason: string }[] = [
  {
    pattern: /^(teamwork|team work|collaboration|problem solving|critical thinking|time management|adaptability|work ethic|interpersonal skills?|soft skills?|emotional intelligence)$/,
    reason:
      "Soft skills are not measurable in this dataset. Skills are extracted from job titles and technology tags only — there is no job-description column — so soft skills essentially never appear. Their absence says nothing about employer demand.",
  },
  {
    pattern: /^(welding|plumbing|carpentry|masonry|food safety|automotive repair|tailoring|hairdressing)$/,
    reason:
      "Trade and vocational skills are effectively invisible in this posting sample (for example 'welding' appears in 1 posting of 8,408). A low count here is a sampling limit, not evidence of low demand.",
  },
];

function unmeasurableReason(key: string): string | null {
  for (const { pattern, reason } of UNMEASURABLE) if (pattern.test(key)) return reason;
  return null;
}

function normalise(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    // Strip accents so "Côte d'Ivoire" and "Cote dIvoire" both reach the same key.
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9+#. ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Country names people actually type. Kept short and explicit rather than
 * generated: the app's canonical label is "Ivory Coast", NOT "Côte d'Ivoire" —
 * that is what `Job.country` carries, so keying on the French name would match
 * nothing at all.
 */
const COUNTRY_ALIASES: Record<string, string> = {
  "cote divoire": "Ivory Coast",
  "cote d ivoire": "Ivory Coast",
  "ivory coast": "Ivory Coast",
  sa: "South Africa",
  rsa: "South Africa",
  "south africa": "South Africa",
  drc: "Democratic Republic of the Congo",
  "dr congo": "Democratic Republic of the Congo",
  congo: "Republic of the Congo",
  "cape verde": "Cabo Verde",
  swaziland: "Eswatini",
  "ivory": "Ivory Coast",
  tanzania: "Tanzania",
  "cabo verde": "Cabo Verde",
};

const COUNTRY_INDEX = new Map<string, string>();
for (const country of AFRICAN_COUNTRIES) COUNTRY_INDEX.set(normalise(country), country);
for (const [alias, country] of Object.entries(COUNTRY_ALIASES)) {
  COUNTRY_INDEX.set(normalise(alias), country);
}

const ISO_INDEX = new Map<string, string>();
for (const [code, country] of Object.entries(ISO3_TO_COUNTRY)) ISO_INDEX.set(code.toLowerCase(), country);
for (const [code, country] of Object.entries(ISO2_TO_COUNTRY)) ISO_INDEX.set(code.toLowerCase(), country);

/** Surface form -> canonical skill, built once from the shipped taxonomy. */
const SKILL_INDEX = new Map<string, { skill: string; tier1: string }>();
for (const [surface, index] of Object.entries(TAXONOMY.lookup)) {
  const entry = TAXONOMY.entries[index];
  if (!entry) continue;
  SKILL_INDEX.set(normalise(surface), { skill: entry.tier2, tier1: entry.tier1 });
}
// Canonical names themselves are not always present as surface forms.
for (const entry of TAXONOMY.entries) {
  const key = normalise(entry.tier2);
  if (!SKILL_INDEX.has(key)) SKILL_INDEX.set(key, { skill: entry.tier2, tier1: entry.tier1 });
}

const SKILL_KEYS = [...SKILL_INDEX.keys()];

/** Character trigrams, for the near-miss fallback. */
function trigrams(value: string): Set<string> {
  const padded = ` ${value} `;
  const out = new Set<string>();
  for (let i = 0; i < padded.length - 2; i += 1) out.add(padded.slice(i, i + 3));
  return out;
}

function similarity(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared += 1;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

/**
 * Minimum trigram overlap for a fuzzy skill match.
 *
 * Set high on purpose. A loose threshold turns "cloud" into some unrelated
 * cloud-adjacent skill and answers the wrong question with real-looking numbers;
 * returning it as unresolved lets the copilot ask instead of guess.
 */
const FUZZY_THRESHOLD = 0.62;

export function resolveSkill(query: string): ResolvedSkill | null {
  const key = normalise(query);
  if (!key) return null;

  const direct = SKILL_INDEX.get(key);
  if (direct) {
    return {
      query,
      skill: direct.skill,
      tier1: direct.tier1,
      match: normalise(direct.skill) === key ? "exact" : "surface-form",
    };
  }

  // A unique prefix is a safe match ("javascrip" -> "javascript"); an ambiguous
  // one is not, so it falls through rather than picking the first hit.
  const prefixHits = SKILL_KEYS.filter((candidate) => candidate.startsWith(key));
  if (prefixHits.length > 0) {
    const skills = new Set(prefixHits.map((hit) => SKILL_INDEX.get(hit)!.skill));
    if (skills.size === 1) {
      const hit = SKILL_INDEX.get(prefixHits[0])!;
      return { query, skill: hit.skill, tier1: hit.tier1, match: "prefix" };
    }
  }

  const queryGrams = trigrams(key);
  let best: { skill: string; tier1: string; score: number } | null = null;
  for (const candidate of SKILL_KEYS) {
    // Cheap length gate before the set comparison.
    if (Math.abs(candidate.length - key.length) > Math.max(4, key.length * 0.5)) continue;
    const score = similarity(queryGrams, trigrams(candidate));
    if (score >= FUZZY_THRESHOLD && (!best || score > best.score)) {
      const hit = SKILL_INDEX.get(candidate)!;
      best = { skill: hit.skill, tier1: hit.tier1, score };
    }
  }

  return best ? { query, skill: best.skill, tier1: best.tier1, match: "fuzzy" } : null;
}

export function resolveCountry(query: string): ResolvedCountry | null {
  const key = normalise(query);
  if (!key) return null;

  const direct = COUNTRY_INDEX.get(key);
  if (direct) {
    return { query, country: direct, match: normalise(direct) === key ? "exact" : "alias" };
  }

  // ISO codes only when the token looks like one — otherwise "mali" would be
  // tested as a code before its own name.
  if (/^[a-z]{2,3}$/.test(key)) {
    const iso = ISO_INDEX.get(key);
    if (iso) return { query, country: iso, match: "iso" };
  }

  const queryGrams = trigrams(key);
  let best: { country: string; score: number } | null = null;
  for (const [candidate, country] of COUNTRY_INDEX) {
    const score = similarity(queryGrams, trigrams(candidate));
    if (score >= FUZZY_THRESHOLD && (!best || score > best.score)) best = { country, score };
  }

  return best ? { query, country: best.country, match: "fuzzy" } : null;
}

/**
 * Resolve a batch, strongest signal first.
 *
 * The ordering is load-bearing. Trying countries wholesale before skills made
 * "ml" resolve to Mali, because ML is Mali's ISO-3166 alpha-2 code — so a
 * question about machine learning would have been answered about a country. A
 * two-letter ISO code is a weak signal; an explicit surface form in the ESCO
 * taxonomy is a strong one. So: exact country names and aliases win first, then
 * strong skill matches, and only then ISO codes and loose matches.
 */
/**
 * The async form, which adds the semantic soft-skill guard.
 *
 * Split from `resolveEntities` rather than replacing it because the synchronous
 * version is used in places where an await would be invasive, and because the
 * lexical result must remain independently testable. This calls the sync version
 * first and only asks the guard about phrases that resolved to a REAL SKILL —
 * "stakeholder management" is the case that matters, and it resolves fine. There is
 * no point embedding a phrase that already came back unresolved.
 *
 * A skill moved to `unmeasurable` is removed from `skills`, so no tool is called
 * for it and no count is produced. Reporting "stakeholder management: 34 mentions"
 * alongside a caveat would not be enough — the number would be quoted anyway.
 */
export async function resolveEntitiesSemantic(
  phrases: string[],
  options: { embed?: (text: string) => Promise<number[]> } = {},
): Promise<ResolveOutcome & { guardSkipped?: string }> {
  const lexical = resolveEntities(phrases);
  const { checkUnmeasurable } = await import("@/lib/copilot/guards");

  const keptSkills: ResolvedSkill[] = [];
  const unmeasurable = [...lexical.unmeasurable];
  let guardSkipped: string | undefined;

  for (const skill of lexical.skills) {
    // Test the user's phrase AND the canonical name: someone may type "team
    // working" (guarded) and land on a canonical row that is itself innocuous.
    const verdict = await checkUnmeasurable(skill.query, options);
    const canonical =
      verdict.unmeasurable ? verdict : await checkUnmeasurable(skill.skill, options);

    if (canonical.unmeasurable) {
      unmeasurable.push({ query: skill.query, reason: canonical.reason });
      continue;
    }
    if (canonical.skipped) guardSkipped = canonical.skipped;
    keptSkills.push(skill);
  }

  return { ...lexical, skills: keptSkills, unmeasurable, guardSkipped };
}

export function resolveEntities(phrases: string[]): ResolveOutcome {
  const skills: ResolvedSkill[] = [];
  const countries: ResolvedCountry[] = [];
  const unmeasurable: { query: string; reason: string }[] = [];
  const unresolved: string[] = [];

  const addSkill = (skill: ResolvedSkill) => {
    if (!skills.some((s) => s.skill === skill.skill)) skills.push(skill);
  };
  const addCountry = (country: ResolvedCountry) => {
    if (!countries.some((c) => c.country === country.country)) countries.push(country);
  };

  for (const phrase of phrases) {
    const trimmed = typeof phrase === "string" ? phrase.trim() : "";
    if (!trimmed) continue;

    const reason = unmeasurableReason(normalise(trimmed));
    if (reason) {
      unmeasurable.push({ query: trimmed, reason });
      continue;
    }

    const country = resolveCountry(trimmed);
    const skill = resolveSkill(trimmed);

    // 1. An exact or aliased country name is unambiguous.
    if (country && (country.match === "exact" || country.match === "alias")) {
      addCountry(country);
      continue;
    }
    // 2. A skill named outright, or by a catalogued surface form, beats an ISO code.
    if (skill && (skill.match === "exact" || skill.match === "surface-form")) {
      addSkill(skill);
      continue;
    }
    // 3. Then ISO codes.
    if (country && country.match === "iso") {
      addCountry(country);
      continue;
    }
    // 4. Then loose skill matches, then loose country matches.
    if (skill) {
      addSkill(skill);
      continue;
    }
    if (country) {
      addCountry(country);
      continue;
    }

    unresolved.push(trimmed);
  }

  return { skills, countries, unmeasurable, unresolved };
}

/** Counts for the semantic layer, so it can state the real vocabulary size. */
export function vocabularySize(): { skills: number; surfaceForms: number; countries: number } {
  return {
    skills: TAXONOMY.entries.length,
    surfaceForms: Object.keys(TAXONOMY.lookup).length,
    countries: AFRICAN_COUNTRIES.length,
  };
}

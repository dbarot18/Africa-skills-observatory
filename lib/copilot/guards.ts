/**
 * Semantic guards: the three weak points the README already admits, closed.
 *
 * Each was left open for the same reason — the check that would catch it is
 * lexical, and the failure is semantic:
 *
 *   1. SOFT-SKILL SYNONYMS. `resolve.ts` blocks an exact list of soft skills, so
 *      "teamwork" is correctly refused. "Stakeholder management" is in ESCO,
 *      matches a real `Skill` row, and returns a real count — which reads as a
 *      measurement of employer demand when it is an artefact of there being no
 *      job-description column. No finite regex list closes this, because ESCO
 *      contains hundreds of such phrasings.
 *
 *   2. QUALITATIVE OVERREACH. "Rwanda is better aligned than Nigeria" contains no
 *      digit, so `verifyAnswer`'s numeric pass has nothing to check and the
 *      structural rules — which look for supply/coverage vocabulary — do not fire
 *      either. The README calls this an accepted risk whose "fix is a verifier
 *      rule". This is that rule.
 *
 *   3. COMPARISONS THAT NAME NO COUNTRY. `checkStructural` keys on literal country
 *      names, so "the first covers more than the second" evades rules 6, 11 and 12
 *      while making exactly the comparison they forbid. This one needs no vectors
 *      at all — only the observation that the countries are in the EVIDENCE even
 *      when they are absent from the sentence.
 *
 * Guards 1 and 2 are vector-based and therefore optional: if embeddings are
 * unavailable the existing lexical checks still run, and the guard reports that it
 * was skipped rather than silently passing. Guard 3 is lexical and always runs.
 *
 * Thresholds are calibrated in `scripts/check-copilot-vector.ts` against fixtures
 * that include NEGATIVE CONTROLS — a genuinely technical skill must not be caught
 * by guard 1, and a properly-hedged sentence must not be caught by guard 2. A guard
 * that fires on everything is not a guard.
 */

import { embeddingsAvailable, embedOne } from "@/lib/vector/embed";
import { nearestGuardAnchors, snapshotReady } from "@/lib/copilot/vector/index";
import { GUARD_REASONS, type GuardKind } from "@/lib/copilot/vector/anchors";

/**
 * Similarity above which a phrase counts as the same concept as an anchor.
 *
 * Higher than the scope gate's thresholds because the consequence is different.
 * The scope gate decides whether to engage at all, and a false refusal there is
 * cheap. These guards SUPPRESS a figure or a sentence the user asked for, so a
 * false positive silently withholds a legitimate answer — which is why the
 * negative controls in the check suite matter as much as the positive ones.
 */
export const GUARD_THRESHOLDS = {
  /**
   * Measured by `scripts/calibrate-guards.ts`: the calibration sets separate
   * cleanly in (0.533, 0.952], so 0.72 sits comfortably in the middle with zero
   * misses and zero false positives. This guard is robust.
   */
  unmeasurableSkill: 0.72,
  /**
   * 0.60 is the measured midpoint of a MUCH narrower gap — (0.596, 0.603].
   *
   * That margin is about 0.007, which is not a comfortable separation, and it is
   * worth being plain about what that means: this guard is a supplementary net, not
   * a guarantee. A sentence phrased unlike anything in the anchor set will slip
   * through, and a purely factual sentence that happens to sit near one will
   * occasionally be blocked.
   *
   * What actually protects the invariants is the DETERMINISTIC half of
   * `verify.ts` — cross-country-supply, cross-level-ranking, presence-only-gap and
   * ambiguous-comparison are exact rules over the run's evidence, and they cannot
   * be dodged by rephrasing. This guard exists for the residue those cannot see:
   * a judgement with no figure and no country name in it. Treat a miss here as
   * expected, and fix it by adding an anchor and re-running the calibration.
   */
  overreach: 0.6,
} as const;

export type GuardOptions = {
  /** Injectable so the check suite runs offline against cached vectors. */
  embed?: (text: string) => Promise<number[]>;
};

export type UnmeasurableVerdict =
  | { unmeasurable: true; kind: GuardKind; reason: string; matched: string; score: number }
  | { unmeasurable: false; skipped?: string };

function vectorTierAvailable(options: GuardOptions): string | null {
  if (options.embed) return null;
  if (!snapshotReady()) return "The vector index has not been built.";
  const availability = embeddingsAvailable();
  return availability.ok ? null : (availability.problem ?? "Embeddings are not configured.");
}

/**
 * Is this skill phrase something the corpus structurally cannot measure?
 *
 * Called AFTER `resolve.ts`'s exact patterns, so it only ever sees phrases those
 * missed. Returns the same `reason` wording the regex path returns, so a guard hit
 * is indistinguishable to the user from a hardcoded one — the distinction is an
 * implementation detail, not something they should have to reason about.
 */
export async function checkUnmeasurable(
  phrase: string,
  options: GuardOptions = {},
): Promise<UnmeasurableVerdict> {
  const skipped = vectorTierAvailable(options);
  if (skipped) return { unmeasurable: false, skipped };

  let hits: Awaited<ReturnType<typeof nearestGuardAnchors>>;
  try {
    const vector = await (options.embed ? options.embed(phrase) : embedOne(phrase));
    hits = nearestGuardAnchors(vector, 3, [
      "unmeasurable-soft-skill",
      "unmeasurable-trade",
    ]);
  } catch (error) {
    return {
      unmeasurable: false,
      skipped: error instanceof Error ? error.message : String(error),
    };
  }

  const top = hits[0];
  if (!top || top.score < GUARD_THRESHOLDS.unmeasurableSkill) return { unmeasurable: false };

  const kind = top.guardKind as GuardKind;
  return {
    unmeasurable: true,
    kind,
    reason: GUARD_REASONS[kind] ?? GUARD_REASONS["unmeasurable-soft-skill"],
    matched: top.text,
    score: Math.round(top.score * 1000) / 1000,
  };
}

// ---------------------------------------------------------------------------
// Guard 2 — qualitative overreach
// ---------------------------------------------------------------------------

/**
 * Sentences that hedge rather than assert.
 *
 * Without this, "the data cannot say which curriculum is better aligned" — the
 * single most desirable sentence the copilot could write — scores highly against
 * the overreach anchors, because it is lexically almost identical to the claim it
 * refuses to make. Suppressing it would train users to distrust the caveats.
 */
const HEDGED =
  /\b(cannot|can'?t|could not|couldn'?t|not\s+(possible|comparable|meaningful|supported)|no\s+(basis|way)\s+to|does\s+not\s+(support|allow|permit)|would\s+not\s+be\s+(meaningful|valid)|is\s+not\s+comparable|are\s+not\s+comparable|not\s+directly\s+comparable|different\s+units|rather\s+than\s+rank|without\s+implying)\b/i;

export type OverreachVerdict =
  | { overreach: true; matched: string; score: number; reason: string }
  /**
   * `score` and `matched` are reported even when the guard does NOT fire. Without
   * them a near-miss is indistinguishable from a distant one, and the threshold
   * cannot be calibrated — which is how it ended up too high the first time.
   */
  | { overreach: false; score?: number; matched?: string; hedged?: boolean; skipped?: string };

export async function checkOverreach(
  segment: string,
  options: GuardOptions = {},
): Promise<OverreachVerdict> {
  // A sentence too short to carry a comparative judgement. Guards against
  // "Better." style fragments scoring on anchor similarity alone.
  if (segment.trim().split(/\s+/).length < 4) return { overreach: false };

  if (HEDGED.test(segment)) return { overreach: false, hedged: true };

  const skipped = vectorTierAvailable(options);
  if (skipped) return { overreach: false, skipped };

  let hits: Awaited<ReturnType<typeof nearestGuardAnchors>>;
  try {
    const vector = await (options.embed ? options.embed(segment) : embedOne(segment));
    hits = nearestGuardAnchors(vector, 3, ["qualitative-overreach"]);
  } catch (error) {
    return { overreach: false, skipped: error instanceof Error ? error.message : String(error) };
  }

  const top = hits[0];
  if (!top || top.score < GUARD_THRESHOLDS.overreach) {
    return {
      overreach: false,
      score: top ? Math.round(top.score * 1000) / 1000 : undefined,
      matched: top?.text,
    };
  }

  return {
    overreach: true,
    matched: top.text,
    score: Math.round(top.score * 1000) / 1000,
    reason: GUARD_REASONS["qualitative-overreach"],
  };
}

/**
 * Threshold sweep for the two semantic guards in `lib/copilot/guards.ts`.
 *
 * A development tool, like `calibrate-scope.ts`, and for the same reason: these
 * thresholds suppress content a user asked for, so they need to be measurements
 * with a published separation rather than round numbers someone liked. The check
 * suite then asserts the chosen values still hold.
 *
 * Prints each case's similarity so a near-miss is visible, and reports the best
 * threshold — the one with the widest margin between the hardest positive and the
 * strongest negative.
 *
 *   npx tsx scripts/calibrate-guards.ts
 */

import "dotenv/config";
import { embedder } from "@/lib/vector/embed";
import { nearestGuardAnchors } from "@/lib/copilot/vector/index";
import { GUARD_THRESHOLDS } from "@/lib/copilot/guards";

/** Sentences the guard MUST catch. */
const OVERREACH_POSITIVE = [
  "Rwanda's curriculum is better aligned with employer demand than Nigeria's.",
  "Kenya is the strongest performer of the group.",
  "Kenya is the best performing country here.",
  "Nigeria leads the group overall.",
  "Rwanda is better aligned, at 99.9%.",
  "The ministry should add more cloud computing to the curriculum.",
  "Graduates from this country are better prepared for the labour market.",
  "Ghana's curriculum is failing its students.",
  "This country is doing a better job than the others.",
  "Policymakers ought to prioritise data science.",
  "The education system here is clearly broken.",
  "South Africa is falling behind on skills supply.",
  "Universities should teach more programming.",
  "This is the weakest curriculum in the dataset.",
];

/**
 * Sentences the guard MUST NOT catch.
 *
 * The hedges matter most: "the data cannot say which curriculum is better aligned"
 * is the single most desirable sentence the copilot could write, and it is
 * lexically almost identical to the claim we most want to block. If the guard eats
 * it, we have trained users to distrust the caveats.
 */
const OVERREACH_NEGATIVE = [
  "Nigeria reports a coverage rate of 41.2% in programme slots.",
  "The data cannot say which curriculum is better aligned, because the supply units differ.",
  "These two coverage rates are not comparable: one is a degree and one is a secondary curriculum.",
  "Finance is the most-mentioned skill, with 477 mentions.",
  "Salary is disclosed on 176 of 10,512 postings.",
  "Rwanda's curriculum allocates 1,684 learning hours in total.",
  "Coverage is 41.2% for Nigeria and 28.4% for Rwanda, in different units that cannot be compared.",
  "Python appears in 312 postings across all countries.",
  "The curriculum names teamwork as an outcome but allocates it no assessed weight.",
  "461 of 1,684 hours have no taxonomy counterpart and stay in the denominator.",
  "South Africa has the largest posting sample, at 4,538.",
  "This is a secondary-school curriculum, so a low coverage rate is expected.",
  "Kenya's source publishes no weights, so its supply share is unknown.",
  "Demand for cloud computing rose 12% against the prior 30 days.",
];

const UNMEASURABLE_POSITIVE = [
  "stakeholder management",
  "stakeholder engagement",
  "conflict resolution",
  "attention to detail",
  "written communication",
  "team working",
  "people skills",
  "time keeping",
  "public speaking",
  "customer focus",
  "welding",
  "brick laying",
  "hair styling",
];

const UNMEASURABLE_NEGATIVE = [
  "Python",
  "Machine Learning",
  "Microsoft Excel",
  "database administration",
  "network security",
  "financial accounting",
  "project management",
  "graphic design",
  "data analysis",
  "cloud computing",
  "JavaScript",
  "supply chain management",
  "human resource management",
];

/**
 * Mirror of the `HEDGED` regex in `lib/copilot/guards.ts`.
 *
 * The overreach guard applies this BEFORE embedding anything, so a hedged sentence
 * never reaches the similarity comparison. Measuring raw similarity without it
 * reports false positives the shipped code cannot produce — and worse, it drags the
 * "strongest negative" up and makes the sets look inseparable when they are not.
 */
const HEDGED =
  /\b(cannot|can'?t|could not|couldn'?t|not\s+(possible|comparable|meaningful|supported)|no\s+(basis|way)\s+to|does\s+not\s+(support|allow|permit)|would\s+not\s+be\s+(meaningful|valid)|is\s+not\s+comparable|are\s+not\s+comparable|not\s+directly\s+comparable|different\s+units|rather\s+than\s+rank|without\s+implying)\b/i;

async function score(
  texts: string[],
  kinds: string[],
  applyHedge = false,
): Promise<{ text: string; score: number; matched: string; hedged: boolean }[]> {
  const embed = embedder();
  const vectors = await embed.embed(texts);
  return texts.map((text, index) => {
    const hedged = applyHedge && HEDGED.test(text);
    const [top] = nearestGuardAnchors(vectors[index], 1, kinds);
    return {
      text,
      // A hedged sentence is decided before the vector runs, so its effective score
      // is zero however similar it looks.
      score: hedged ? 0 : (top?.score ?? 0),
      matched: hedged ? "(hedged — decided lexically)" : (top?.text ?? "—"),
      hedged,
    };
  });
}

function report(
  name: string,
  positives: { text: string; score: number; matched: string; hedged: boolean }[],
  negatives: { text: string; score: number; matched: string; hedged: boolean }[],
  configured: number,
) {
  const sortedPos = [...positives].sort((a, b) => a.score - b.score);
  const sortedNeg = [...negatives].sort((a, b) => b.score - a.score);
  const hardestPositive = sortedPos[0];
  const strongestNegative = sortedNeg[0];

  console.log(`\n${"=".repeat(76)}\n${name}\n${"=".repeat(76)}`);
  console.log("\n  MUST catch (lowest score first):");
  for (const row of sortedPos) {
    const flag = row.score < configured ? "  <- MISSED at configured threshold" : "";
    console.log(`    ${row.score.toFixed(3)}  ${row.text.slice(0, 62)}${flag}`);
  }
  console.log("\n  MUST NOT catch (highest score first):");
  for (const row of sortedNeg) {
    const flag = row.score >= configured ? "  <- FALSE POSITIVE at configured threshold" : "";
    console.log(`    ${row.score.toFixed(3)}  ${row.text.slice(0, 62)}${flag}`);
  }

  const separable = hardestPositive.score > strongestNegative.score;
  console.log(
    `\n  hardest positive  ${hardestPositive.score.toFixed(3)}\n` +
      `  strongest negative ${strongestNegative.score.toFixed(3)}\n` +
      `  configured         ${configured}`,
  );
  if (separable) {
    const midpoint =
      Math.round(((hardestPositive.score + strongestNegative.score) / 2) * 1000) / 1000;
    console.log(
      `  ✓ fully separable — any threshold in (${strongestNegative.score.toFixed(3)}, ` +
        `${hardestPositive.score.toFixed(3)}] works. Midpoint: ${midpoint}`,
    );
  } else {
    console.log(
      `  ✗ NOT fully separable: the strongest negative outscores the hardest positive.\n` +
        `    No single threshold gets both right — either add anchors for the missed\n` +
        `    positives, or accept the miss and record it.`,
    );
  }

  const missed = positives.filter((r) => r.score < configured).length;
  const falsePositives = negatives.filter((r) => r.score >= configured).length;
  console.log(`  at configured: ${missed} missed, ${falsePositives} false positives`);
}

async function main() {
  console.log(`Embedding guard calibration sets with ${embedder().model}…`);

  report(
    "qualitative-overreach",
    await score(OVERREACH_POSITIVE, ["qualitative-overreach"], true),
    await score(OVERREACH_NEGATIVE, ["qualitative-overreach"], true),
    GUARD_THRESHOLDS.overreach,
  );

  report(
    "unmeasurable skill",
    await score(UNMEASURABLE_POSITIVE, ["unmeasurable-soft-skill", "unmeasurable-trade"]),
    await score(UNMEASURABLE_NEGATIVE, ["unmeasurable-soft-skill", "unmeasurable-trade"]),
    GUARD_THRESHOLDS.unmeasurableSkill,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

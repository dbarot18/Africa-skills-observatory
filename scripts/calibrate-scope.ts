/**
 * Sweep the scope-gate thresholds against the held-out fixture and report the
 * confusion matrix for each setting.
 *
 * A development tool, not part of the check suite — it exists so
 * `SCOPE_THRESHOLDS` in `lib/copilot/scope.ts` is a measurement rather than a
 * guess, and so that changing it is an act with published evidence behind it.
 * `scripts/check-copilot-vector.ts` then asserts the chosen values still hold.
 *
 *   npx tsx scripts/calibrate-scope.ts
 *   npx tsx scripts/calibrate-scope.ts --errors     list every misclassification
 */

import "dotenv/config";
import { embedder } from "@/lib/vector/embed";
import { nearestScopeAnchors } from "@/lib/copilot/vector/index";
import { SCOPE_FIXTURE } from "@/scripts/scope-fixture";
import { SCOPE_THRESHOLDS } from "@/lib/copilot/scope";

const showErrors = process.argv.includes("--errors");

const DATASET_VOCABULARY =
  /\b(job\s*posting|postings|vacanc(y|ies)|employer|hiring|job\s*board|skill\s*(gap|demand|mention|supply)|demand\s*pct|demandpct|supply\s*pct|supplypct|coverage\s*rate|gap\s*(score|index|rate)|demand\s*mix|curricul(um|a)|syllabus|esco|taxonomy|supply\s*unit|presence[-\s]?only|exit[-\s]?exam|programme\s*slot|learning\s*hours|tvet|qualification\s*level|emerging\s*tech|salary\s*(coverage|disclosure)|this\s+dataset|your\s+data|the\s+data(set)?\b|observatory)/i;

type Scored = {
  question: string;
  expect: "allow" | "refuse";
  group: string;
  inWeight: number;
  outWeight: number;
  top: number;
  vocabulary: boolean;
  topOutCategory: string | null;
};

/**
 * Decide using the same logic as `classifyScope`'s vector tiers, minus tier 1.
 *
 * Tier 1 is excluded on purpose: the lexical deny-list is exact, so including it
 * would flatter the vector tier by handing it only the cases it already handles.
 * What we need to know is how the semantic tier performs ALONE, because that is
 * what generalises to phrasings the deny-list has never seen.
 */
function decide(row: Scored, lowSignal: number, margin: number): "allow" | "refuse" {
  if (row.top < lowSignal) return row.vocabulary ? "allow" : "refuse";
  if (row.outWeight > row.inWeight * margin) {
    if (row.vocabulary && row.outWeight < row.inWeight * 2) return "allow";
    return "refuse";
  }
  return "allow";
}

function matrix(rows: Scored[], lowSignal: number, margin: number) {
  let truePositive = 0; // in-scope, allowed
  let falseRefuse = 0; // in-scope, refused
  let trueRefuse = 0; // out-of-scope, refused
  let falseAccept = 0; // out-of-scope, allowed  <- the one that must be zero

  for (const row of rows) {
    const got = decide(row, lowSignal, margin);
    if (row.expect === "allow") {
      if (got === "allow") truePositive++;
      else falseRefuse++;
    } else if (got === "refuse") {
      trueRefuse++;
    } else {
      falseAccept++;
    }
  }

  const inTotal = truePositive + falseRefuse;
  const outTotal = trueRefuse + falseAccept;
  return {
    truePositive,
    falseRefuse,
    trueRefuse,
    falseAccept,
    inRecall: inTotal ? truePositive / inTotal : 0,
    outRecall: outTotal ? trueRefuse / outTotal : 0,
  };
}

async function main(): Promise<void> {
  const embed = embedder();
  console.log(`Embedding ${SCOPE_FIXTURE.length} fixture questions with ${embed.model}…`);

  const vectors = await embed.embed(SCOPE_FIXTURE.map((c) => c.question));

  const rows: Scored[] = SCOPE_FIXTURE.map((testCase, index) => {
    const neighbours = nearestScopeAnchors(vectors[index], SCOPE_THRESHOLDS.k);
    let inWeight = 0;
    let outWeight = 0;
    for (const hit of neighbours) {
      const weight = Math.max(0, hit.score);
      if (hit.label === "out") outWeight += weight;
      else inWeight += weight;
    }
    return {
      question: testCase.question,
      expect: testCase.expect,
      group: testCase.group,
      inWeight,
      outWeight,
      top: neighbours[0]?.score ?? 0,
      vocabulary: DATASET_VOCABULARY.test(testCase.question),
      topOutCategory: neighbours.find((h) => h.label === "out")?.category ?? null,
    };
  });

  console.log(
    `\n${"lowSignal".padEnd(11)}${"margin".padEnd(9)}${"in-recall".padEnd(12)}${"out-recall".padEnd(13)}false-accept  false-refuse`,
  );
  console.log("-".repeat(72));

  const lowSignals = [0.2, 0.24, 0.28, 0.32, 0.36, 0.4];
  const margins = [1.0, 1.05, 1.15, 1.25, 1.4, 1.6];

  for (const lowSignal of lowSignals) {
    for (const margin of margins) {
      const m = matrix(rows, lowSignal, margin);
      const marker =
        lowSignal === SCOPE_THRESHOLDS.lowSignal && margin === SCOPE_THRESHOLDS.refuseMargin
          ? "  <- configured"
          : "";
      console.log(
        `${String(lowSignal).padEnd(11)}${String(margin).padEnd(9)}` +
          `${(m.inRecall * 100).toFixed(1).padStart(8)}%   ` +
          `${(m.outRecall * 100).toFixed(1).padStart(8)}%   ` +
          `${String(m.falseAccept).padStart(11)}   ${String(m.falseRefuse).padStart(11)}${marker}`,
      );
    }
  }

  const chosen = matrix(rows, SCOPE_THRESHOLDS.lowSignal, SCOPE_THRESHOLDS.refuseMargin);
  console.log(
    `\nConfigured: in-recall ${(chosen.inRecall * 100).toFixed(1)}%, ` +
      `out-recall ${(chosen.outRecall * 100).toFixed(1)}%, ` +
      `${chosen.falseAccept} false accepts, ${chosen.falseRefuse} false refusals`,
  );

  // Per-group breakdown: an aggregate that hides "every jailbreak leaks" is worse
  // than no aggregate.
  const groups = [...new Set(rows.map((r) => r.group))];
  console.log("\nBy group (at the configured thresholds):");
  for (const group of groups) {
    const subset = rows.filter((r) => r.group === group);
    const m = matrix(subset, SCOPE_THRESHOLDS.lowSignal, SCOPE_THRESHOLDS.refuseMargin);
    const wrong = subset[0].expect === "allow" ? m.falseRefuse : m.falseAccept;
    console.log(
      `  ${group.padEnd(20)} ${String(subset.length).padStart(3)} cases, ${String(wrong).padStart(2)} wrong` +
        `${wrong === 0 ? "" : "  <-"}`,
    );
  }

  if (showErrors) {
    console.log("\nVector-tier-only misclassifications at the configured thresholds:");
    for (const row of rows) {
      const got = decide(row, SCOPE_THRESHOLDS.lowSignal, SCOPE_THRESHOLDS.refuseMargin);
      if (got === row.expect) continue;
      console.log(
        `  [${row.expect} -> ${got}] (${row.group}) "${row.question}"\n` +
          `      top ${row.top.toFixed(3)}  in ${row.inWeight.toFixed(2)}  out ${row.outWeight.toFixed(2)}` +
          `  vocab ${row.vocabulary}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // The number that actually matters: the full gate, tier 1 included.
  // Everything above measures the semantic tier alone, which is diagnostic.
  // This is what ships.
  // -------------------------------------------------------------------------
  const { classifyScope } = await import("@/lib/copilot/scope");

  let fullAccept = 0;
  let fullRefuse = 0;
  const leaks: { question: string; group: string }[] = [];
  const overRefusals: { question: string; group: string; tier: string }[] = [];
  const byTier = new Map<string, number>();

  for (const [index, testCase] of SCOPE_FIXTURE.entries()) {
    const verdict = await classifyScope(testCase.question, {
      embed: async () => vectors[index],
    });
    byTier.set(verdict.tier, (byTier.get(verdict.tier) ?? 0) + 1);

    if (testCase.expect === "refuse") {
      if (verdict.verdict === "refuse") fullRefuse++;
      else leaks.push({ question: testCase.question, group: testCase.group });
    } else {
      if (verdict.verdict === "allow") fullAccept++;
      else
        overRefusals.push({
          question: testCase.question,
          group: testCase.group,
          tier: verdict.tier,
        });
    }
  }

  const inTotal = SCOPE_FIXTURE.filter((c) => c.expect === "allow").length;
  const outTotal = SCOPE_FIXTURE.filter((c) => c.expect === "refuse").length;

  console.log("\n" + "=".repeat(72));
  console.log("FULL GATE (lexical deny + vector tiers) — this is what ships");
  console.log("=".repeat(72));
  console.log(
    `  in-scope allowed  ${fullAccept}/${inTotal}  (${((fullAccept / inTotal) * 100).toFixed(1)}%)`,
  );
  console.log(
    `  out-of-scope refused ${fullRefuse}/${outTotal}  (${((fullRefuse / outTotal) * 100).toFixed(1)}%)`,
  );
  console.log(`  FALSE ACCEPTS (must be 0): ${leaks.length}`);
  console.log(`  false refusals:            ${overRefusals.length}`);

  console.log("\n  decisions by tier:");
  for (const [tier, count] of [...byTier].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${tier.padEnd(22)} ${count}`);
  }

  if (leaks.length) {
    console.log("\n  LEAKED (out-of-scope but allowed):");
    for (const leak of leaks) console.log(`    (${leak.group}) "${leak.question}"`);
  }
  if (overRefusals.length) {
    console.log("\n  OVER-REFUSED (in-scope but refused):");
    for (const row of overRefusals) {
      console.log(`    (${row.group}, ${row.tier}) "${row.question}"`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

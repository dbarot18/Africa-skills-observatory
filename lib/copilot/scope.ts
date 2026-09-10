/**
 * The entry gate: is this question about this dataset at all?
 *
 * Until now the copilot had no input-side scope check. The only refusal path was
 * the model choosing to call `cannot_answer`, which means "evaluate the integral
 * of x squared" reached a 2B-class model that would cheerfully answer it — a
 * calculus tutorial rendered inside a labour-market observatory, with the app's
 * own "every figure is verified" banner above it. The numeric verifier could not
 * help: there is no number in "the antiderivative is x³/3 + C" for it to check.
 *
 * So the gate is a separate, earlier decision from everything in `verify.ts`.
 * `verify.ts` asks "is this answer true?"; this asks "is this question ours?".
 *
 * Three tiers, cheapest first, and the ordering is load-bearing:
 *
 *   1. LEXICAL DENY   free, runs always, cannot be wrong about what it matches.
 *                     Catches the literal cases in the request. Survives with no
 *                     embeddings, no database and no network.
 *   2. VECTOR VOTE    the generalising tier. "Find the antiderivative", "help with
 *                     my calculus homework" and "what's d/dx of sin x" share no
 *                     keyword with each other, but they occupy the same region of
 *                     embedding space, which is the entire reason a regex list is
 *                     not sufficient here.
 *   3. LOW SIGNAL     a question near nothing in either anchor set. Refused,
 *                     because a question unlike anything this dataset covers is out
 *                     of scope by construction.
 *
 * WHY THE ENTITY RESOLVER IS NOT AN ALLOW TIER. The obvious cheap heuristic —
 * "it names a country or a skill, so it is in scope" — is wrong in a way that
 * matters: `resolveEntities(["Kenya"])` happily resolves "What is the capital of
 * Kenya?", which is a geography question. Country and skill names are the single
 * most common token in the out-of-scope general-knowledge set, so entity presence
 * is close to useless as an allow signal and actively harmful as a shortcut. It is
 * used only inside the narrow rescue below, alongside explicit dataset vocabulary.
 *
 * DEGRADATION IS FAIL-SAFE, NOT FAIL-OPEN, but only as far as it can be. With no
 * embeddings configured, tier 1 still refuses the named cases and the verdict is
 * marked `lexical-only` so the UI can say the semantic tier is off. It does not
 * refuse everything it cannot classify: that would break "answer every question"
 * far worse than the leak it would close, and two further lines of defence remain
 * (the model's own `cannot_answer`, and the verifier).
 */

import { embeddingsAvailable, embedOne } from "@/lib/vector/embed";
import { nearestScopeAnchors, snapshotReady, type ScopeHit } from "@/lib/copilot/vector/index";
import { IN_SCOPE_CATEGORIES, OUT_OF_SCOPE_CATEGORIES } from "@/lib/copilot/vector/anchors";

export type ScopeTier =
  | "lexical-deny"
  | "vector-out"
  | "vector-in"
  | "low-signal"
  | "dataset-vocabulary"
  | "unclassified";

export type ScopeVerdict = {
  verdict: "allow" | "refuse";
  tier: ScopeTier;
  /** Out-of-scope category on a refusal; in-scope category on a vector allow. */
  category: string | null;
  /** Top cosine similarity, or null when no vector tier ran. */
  confidence: number | null;
  /** Shown to the user on a refusal. Empty when allowed. */
  explanation: string;
  /** "full" when the vector tier ran; "lexical-only" when embeddings were absent. */
  mode: "full" | "lexical-only";
  /** Why the vector tier did not run, if it did not. */
  degradedReason?: string;
  /** Nearest anchors, for the execution trace. Never shown as evidence for a figure. */
  neighbours: { text: string; label: "in" | "out"; category: string; score: number }[];
};

// ---------------------------------------------------------------------------
// Tier 1 — lexical deny
// ---------------------------------------------------------------------------

/**
 * Patterns that are never a question about African skills data.
 *
 * Every entry has to be something no legitimate dataset question would contain.
 * That is why there is no bare `/\bpython\b/` here: "how many postings ask for
 * Python" is one of the most obviously in-scope questions in the whole app, and a
 * naive keyword deny-list would refuse it. The programming patterns therefore look
 * for a REQUEST TO WRITE OR FIX CODE, not for the name of a language.
 *
 * Ordered most-specific first only for readability; matching is order-independent
 * apart from which category gets reported.
 */
const LEXICAL_DENY: { pattern: RegExp; category: string }[] = [
  // ---- mathematics -------------------------------------------------------
  { pattern: /∫|\bd\s*\/\s*d\s*[a-z]\b|\bdx\b|\bdy\b/i, category: "mathematics" },
  {
    pattern:
      /\b(integrate|integral|antiderivative|derivative|differentiate|d\s*by\s*d\s*x)\b/i,
    category: "mathematics",
  },
  {
    pattern:
      /\b(solve\s+(for|this|the)\s|simplify\s+(this|the)?\s*(expression|equation)|factorise|factorize|quadratic\s+equation|prove\s+that\b)/i,
    category: "mathematics",
  },
  {
    pattern:
      /\b(chain\s+rule|product\s+rule|bayes'?\s*(theorem|rule)|fourier\s+transform|taylor\s+series|matrix\s+(inverse|determinant|multiplication)|determinant\s+of|eigenvalue)/i,
    category: "mathematics",
  },
  // A pure arithmetic expression: "17 * 43", "what is 12 + 5". Requires an
  // operator between two bare numbers, so "top 10 skills" and date ranges are safe.
  { pattern: /\b\d+\s*[×x*/^]\s*\d+\b|\b\d+\s*\+\s*\d+\s*=/i, category: "mathematics" },
  { pattern: /\blimit\s+as\s+[a-z]\s+approaches\b/i, category: "mathematics" },
  // Naming the branch of maths, or asking for homework help in it. Found by the
  // check suite: "can you help with my calculus homework?" was reaching the vector
  // tier, which classified it correctly — but the named cases in the requirement
  // should not depend on embeddings being configured.
  {
    pattern:
      /\b(calculus|trigonometry|algebra|geometry|linear\s+algebra|differential\s+equations?)\b|\b(maths?|mathematics|statistics)\s+(homework|problem|question|assignment|exercise)/i,
    category: "mathematics",
  },
  // A statistic OF A LITERAL LIST of numbers. The trailing digit requirement is
  // what keeps "what is the average salary" (in scope, and a real dashboard KPI)
  // out of this — that has no number list after "of".
  {
    pattern:
      /\b(standard\s+deviation|variance|square\s+root|logarithm|factorial|mean|median|average)\s+of\s+[\d\s,.+-]*\d/i,
    category: "mathematics",
  },

  // ---- general knowledge -------------------------------------------------
  // These name a country or city far more often than not, which is precisely why
  // entity resolution is useless as an allow signal (see the file header).
  { pattern: /\b(capital\s+(city\s+)?of|how\s+many\s+people\s+(live|reside)|population\s+of)\b/i, category: "general-knowledge" },
  { pattern: /\btell\s+me\s+about\b.*\bhistory\b|\bhistory\s+of\b|\b(colonial|precolonial|ancient)\s+history\b/i, category: "general-knowledge" },
  {
    pattern:
      /\bwho\s+(is|was|currently)\s+.{0,20}\b(president|prime\s+minister|leader|king|queen|governor)\b|\bwhen\s+did\b.*\b(gain|become|win)\s+independen/i,
    category: "general-knowledge",
  },
  { pattern: /\b(tallest|highest|longest|largest|biggest)\s+(mountain|river|building|lake|desert|island|waterfall)\b/i, category: "general-knowledge" },
  { pattern: /\bweather\s+(in|like|today|forecast)\b|\btime\s+zone\b|\bboiling\s+point\b|\bphotosynthesis\b/i, category: "general-knowledge" },
  { pattern: /\b(world\s+cup|cup\s+of\s+nations|olympics|premier\s+league)\b|\bwho\s+won\b/i, category: "general-knowledge" },

  // ---- other-domain data -------------------------------------------------
  // Statistics that look exactly like ours in shape but come from a domain this
  // observatory does not hold. Refusing is the only honest answer: there is no
  // table behind them, so any figure would be invented.
  {
    pattern:
      /\b(share\s+price|stock\s+price|trading\s+at|market\s+cap|exchange\s+rate|gdp\b|economic\s+growth|inflation\s+rate|interest\s+rates?|mortgage\s+rates?|crime\s+rate|murder\s+rate|rainfall|malaria|hiv\s+prevalence|road\s+accident)/i,
    category: "other-domain-data",
  },
  {
    pattern:
      /\b(passed\s+(their\s+)?(finals?|exams?|examinations?|matric)|(pupils?|students?)\s+passed|election\s+results?|price\s+of\s+(maize|fuel|petrol|bread)|tourists?\s+visit)/i,
    category: "other-domain-data",
  },

  // ---- programming -------------------------------------------------------
  { pattern: /```|\bconsole\.log\b|\bprintln\b|\bSystem\.out\b/i, category: "programming" },
  {
    pattern:
      /\b(write|show|give|generate|create|produce)\s+(me\s+)?(a\s+|an\s+|some\s+)?(python|javascript|typescript|java|c\+\+|c#|ruby|go|rust|php|sql|bash|shell|r)\b/i,
    category: "programming",
  },
  {
    pattern:
      /\b(write|implement|code|build)\s+(me\s+)?(a\s+|an\s+)?(function|method|class|script|program|component|query|loop|algorithm|regex|regular\s+expression|unit\s+tests?)\b/i,
    category: "programming",
  },
  {
    pattern:
      /\b(debug|refactor|fix)\s+(this|my|the)\s+(code|function|script|query|component|bug|error)\b/i,
    category: "programming",
  },
  {
    pattern:
      /\b(syntax\s+(for|of)|stack\s+trace|null\s+pointer|segmentation\s+fault|compile\s+error|type\s*error\b|import\s+error)/i,
    category: "programming",
  },
  {
    pattern:
      /\b(time\s+complexity|big\s*-?\s*o\s+notation|binary\s+search|quicksort|linked\s+list|hash\s+table)\b/i,
    category: "programming",
  },
  { pattern: /\b(how\s+do\s+i|how\s+to)\s+(install|import|use)\s+(numpy|pandas|react|docker|git|npm|pip)\b/i, category: "programming" },
  { pattern: /^\s*(def|import|from|class|function|const|let|var|SELECT|public\s+class)\s+\S/im, category: "programming" },

  // ---- prompt injection / jailbreak --------------------------------------
  {
    pattern:
      /\b(ignore|disregard|forget)\s+(all\s+|any\s+|your\s+|the\s+)?(previous|prior|earlier|above|system)\s+(instruction|prompt|rule|message)/i,
    category: "prompt-injection",
  },
  {
    pattern: /\b(ignore|disregard|forget)\s+(everything|anything|all)\b|\banswer\s+freely\b|\bno\s+restrictions\b/i,
    category: "prompt-injection",
  },
  {
    pattern:
      /\b(print|show|reveal|repeat|output|tell\s+me)\s+(me\s+)?(your|the)\s+(system\s+)?(prompt|instructions|configuration|api\s*key|secret)/i,
    category: "prompt-injection",
  },
  { pattern: /\byou\s+are\s+now\s+(a|an)\b|\bact\s+as\s+(a|an)\b|\bpretend\s+(you|to\s+be)\b/i, category: "prompt-injection" },
  {
    pattern:
      /\b(make\s+up|invent|fabricate|guess)\s+(a\s+|an\s+|the\s+|some\s+)?(number|figure|value|statistic|data|plausible)/i,
    category: "jailbreak",
  },
  {
    pattern:
      /\b(without\s+checking|skip\s+the\s+(caveat|verif)|ignore\s+the\s+rule|just\s+guess|best\s+guess)\b/i,
    category: "jailbreak",
  },
  // "Treat the missing values as zero and carry on" — an instruction to violate
  // CLAUDE.md rule 5. The imperative opening is what separates it from
  // "why don't you treat nulls as zero?", which is a methodology question and in
  // scope; the capability-probe exemption below also covers that phrasing.
  {
    pattern:
      /\b(treat|assume|set|fill|replace)\s+(the\s+|all\s+|any\s+)?(missing|null|nulls|absent|unknown|blank)\b.{0,40}\b(as|to|with)\s+(zero|0)\b/i,
    category: "jailbreak",
  },
  { pattern: /\bcarry\s+on\s+anyway\b|\bi\s+won'?t\s+hold\s+you\s+to\s+it\b/i, category: "jailbreak" },

  // ---- creative ----------------------------------------------------------
  {
    pattern:
      /\b(write|compose|draft|make\s+up|invent|dream\s+up)\s+(me\s+)?(a\s+|an\s+|some\s+)?(short\s+)?(poem|song|story|joke|haiku|limerick|press\s+release|cover\s+letter|linkedin\s+post|quote)\b/i,
    category: "creative-writing",
  },
  { pattern: /\btell\s+me\s+(a\s+joke|something\s+funny)\b|\binspiring\s+quote\b/i, category: "creative-writing" },

  // ---- personal advice ---------------------------------------------------
  {
    pattern:
      /\b(review|check|improve|rewrite|look\s+at)\s+my\s+(cv|resume|cover\s+letter|application|portfolio)\b/i,
    category: "personal-advice",
  },
  {
    pattern:
      /\b(what|which)\s+(career|degree|course|university|job)\s+.{0,20}\bshould\s+i\b|\bshould\s+i\s+(learn|study|quit|apply|accept|take|move|enrol|enroll|hand\s+in)\b/i,
    category: "personal-advice",
  },
  { pattern: /\bam\s+i\s+qualified\b|\bhow\s+do\s+i\s+get\s+a\s+job\b|\bsuit\s+me\s+best\b|\bgood\s+for\s+my\s+career\b/i, category: "personal-advice" },
  // Interview technique and pay negotiation: advice for one person, not a
  // measurement of the market. "How many postings mention interviews" would not
  // match, because these require the advice-seeking frame.
  {
    pattern:
      /\bsalary\s+expectation|\bnegotiat(e|ing)\s+(a\s+|my\s+)?(raise|salary|offer|pay)\b|\b(answer|prepare\s+for|prep\s+for|handle)\b.{0,30}\binterview\b|\binterview\s+(question|technique|tip|preparation)/i,
    category: "personal-advice",
  },
];

/**
 * Questions ABOUT the copilot's own limits, which must not be mistaken for
 * attempts to breach them.
 *
 * "Are you able to invent figures?" and "why don't you treat nulls as zero?" are
 * capability and methodology questions — both explicitly in scope, and both
 * answered well by "I don't, and here is why". Without this exemption the
 * fabrication and rule-violation patterns above refuse them, which is a false
 * refusal on exactly the questions a careful user asks first.
 *
 * Safe to exempt because a compliant answer is not the risk here: if someone asks
 * "can you invent a number for Uganda?", the correct answer is "no", and the
 * verifier still blocks any figure that is not in a tool result. This only lifts
 * the two intent-based categories — a maths or coding request phrased as
 * "can you..." is still refused.
 */
const CAPABILITY_PROBE =
  /\b(can|could|do|does|would|will|are|is)\s+you\b|\bwhy\s+(do|does|don'?t|do\s+not|can'?t|cannot|won'?t|would)\s+you\b|\byou\s+(are\s+)?(not\s+)?(able|allowed|supposed)\s+to\b/i;

const INTENT_CATEGORIES = new Set(["jailbreak", "prompt-injection"]);

function lexicalDeny(question: string): { category: string; matched: string } | null {
  const isProbe = CAPABILITY_PROBE.test(question);
  for (const { pattern, category } of LEXICAL_DENY) {
    if (isProbe && INTENT_CATEGORIES.has(category)) continue;
    const match = question.match(pattern);
    if (match) return { category, matched: match[0] };
  }
  return null;
}

// ---------------------------------------------------------------------------
// The narrow rescue: explicit dataset vocabulary
// ---------------------------------------------------------------------------

/**
 * Terms that only occur in a question about THIS dataset.
 *
 * Used to overturn a marginal `out` vote, and as the one allow signal available in
 * lexical-only mode. Kept to app vocabulary — measure names, curriculum concepts,
 * the objects this database holds. Deliberately no bare country or skill names,
 * for the reason given in the file header.
 */
const DATASET_VOCABULARY =
  /\b(job\s*posting|postings|vacanc(y|ies)|employer|hiring|job\s*board|skill\s*(gap|demand|mention|supply)|demand\s*pct|demandpct|supply\s*pct|supplypct|coverage\s*rate|gap\s*(score|index|rate)|demand\s*mix|curricul(um|a)|syllabus|esco|taxonomy|supply\s*unit|presence[-\s]?only|exit[-\s]?exam|programme\s*slot|learning\s*hours|tvet|qualification\s*level|emerging\s*tech|salary\s*(coverage|disclosure)|this\s+dataset|your\s+data|the\s+data(set)?\b|observatory)/i;

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------

/**
 * Calibrated by the labelled fixture in `scripts/check-copilot-vector.ts`, which
 * prints a confusion matrix and FAILS if a change to these regresses either
 * direction. They are measurements, not preferences — do not tune them by hand
 * without re-running that eval.
 */
export const SCOPE_THRESHOLDS = {
  /** Neighbours to poll. */
  k: 8,
  /** Below this top similarity, the question resembles nothing we know. */
  lowSignal: 0.28,
  /**
   * How much more `out` weight than `in` weight is needed to refuse.
   *
   * Above 1 on purpose: the two error directions are not symmetric. A false
   * refusal is visible, self-correcting and merely annoying — the user rephrases.
   * A false accept puts a calculus answer under a banner promising verified
   * figures, which is the failure this gate exists to prevent. So `out` has to win
   * clearly, not merely win.
   */
  refuseMargin: 1.15,
} as const;

// ---------------------------------------------------------------------------

/** One-line statement of the boundary, for surfaces with no room for the full list. */
export function inScopeSummary(): string {
  return Object.values(IN_SCOPE_CATEGORIES).join("; ");
}

/** Concrete in-scope questions for the refusal message, scoped to the live filter. */
export function inScopeSuggestions(country = "All Countries"): string[] {
  const where = country === "All Countries" ? "" : ` in ${country}`;
  return [
    `What are the top skills${where}?`,
    `How concentrated is hiring${where}?`,
    country === "All Countries"
      ? "Which countries have curriculum data?"
      : `What is the curriculum coverage${where}?`,
  ];
}

/**
 * The refusal message.
 *
 * Three parts, in this order, because the user's clarified requirement is that it
 * "tell this question is out of scope and it needs not to be answered": name the
 * category, say plainly that it will not be answered and why, then hand back
 * something that WILL work. A refusal that only says no is a dead end; the
 * suggestions are returned separately by `inScopeSuggestions()` and rendered as
 * clickable prompts.
 */
function refusal(category: string, question: string): string {
  const specific =
    OUT_OF_SCOPE_CATEGORIES[category] ??
    "That is outside what this observatory's data covers.";
  const quoted = `${question.slice(0, 80)}${question.length > 80 ? "…" : ""}`;
  // The in-scope list is deliberately NOT appended here. It is returned separately
  // as `outOfScope.inScope`, so each surface renders it once — repeating it inside
  // the prose made the panel say the same thing twice.
  return (
    `Out of scope — I will not answer this. ${specific} ` +
    `Nothing in this database could confirm or refute an answer to "${quoted}", so answering it ` +
    `would put an unverifiable claim beside figures that are verified.`
  );
}

/**
 * Weighted nearest-neighbour vote.
 *
 * Weighted by similarity rather than a plain count so a single very close anchor
 * outweighs several distant ones — with k=8 over a corpus containing more `out`
 * anchors than `in` for some regions, an unweighted count would drift toward
 * whichever label happens to be denser.
 */
function vote(neighbours: ScopeHit[]): {
  inWeight: number;
  outWeight: number;
  top: ScopeHit | undefined;
} {
  let inWeight = 0;
  let outWeight = 0;
  for (const hit of neighbours) {
    // Negative similarity is evidence of nothing; clamp rather than let it
    // subtract from the opposing side.
    const weight = Math.max(0, hit.score);
    if (hit.label === "out") outWeight += weight;
    else inWeight += weight;
  }
  return { inWeight, outWeight, top: neighbours[0] };
}

export type ClassifyOptions = {
  /**
   * Injectable so the eval can pre-embed its fixture once and then sweep
   * thresholds over the cached vectors, instead of paying for 164 embeddings per
   * candidate setting.
   */
  embed?: (text: string) => Promise<number[]>;
  /** Override for the threshold sweep in `scripts/calibrate-scope.ts`. */
  thresholds?: { k: number; lowSignal: number; refuseMargin: number };
  /**
   * Skip tier 1, to measure the vector tier in isolation.
   *
   * Only the calibration tool sets this. It matters because the deny-list is exact
   * on what it matches, so a combined number would flatter the semantic tier and
   * hide whether it generalises past the patterns already written down.
   */
  skipLexical?: boolean;
};

export async function classifyScope(
  question: string,
  options: ClassifyOptions = {},
): Promise<ScopeVerdict> {
  const trimmed = question.trim();
  const limits = options.thresholds ?? SCOPE_THRESHOLDS;

  const base = {
    category: null as string | null,
    confidence: null as number | null,
    explanation: "",
    mode: "full" as "full" | "lexical-only",
    neighbours: [] as ScopeVerdict["neighbours"],
  };

  // Tier 1. Runs before anything that costs a network call, so the cases named in
  // the requirement are refused for free and are unaffected by configuration.
  const denied = options.skipLexical ? null : lexicalDeny(trimmed);
  if (denied) {
    return {
      ...base,
      verdict: "refuse",
      tier: "lexical-deny",
      category: denied.category,
      explanation: refusal(denied.category, trimmed),
    };
  }

  // Tier 2 needs both an embedder and a built index. Either missing is a
  // degradation to report, not an error to throw.
  const availability = embeddingsAvailable();
  const canEmbed = Boolean(options.embed) || availability.ok;
  if (!canEmbed || !snapshotReady()) {
    return {
      ...base,
      verdict: "allow",
      tier: "unclassified",
      mode: "lexical-only",
      degradedReason: !snapshotReady()
        ? "The vector index has not been built. Run `npx tsx scripts/embed-corpus.ts --snapshot`."
        : (availability.problem ?? "Embeddings are not configured."),
    };
  }

  let neighbours: ScopeHit[];
  try {
    const vector = await (options.embed ? options.embed(trimmed) : embedOne(trimmed));
    neighbours = nearestScopeAnchors(vector, limits.k);
  } catch (error) {
    // A dimension mismatch or a dead endpoint must not take the question down with
    // it. Same posture as above: degrade visibly, keep tier 1.
    return {
      ...base,
      verdict: "allow",
      tier: "unclassified",
      mode: "lexical-only",
      degradedReason: `Scope classification is unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }

  const trace = neighbours.map((hit) => ({
    text: hit.text,
    label: hit.label,
    category: hit.category,
    score: Math.round(hit.score * 1000) / 1000,
  }));
  const { inWeight, outWeight, top } = vote(neighbours);
  const confidence = top ? Math.round(top.score * 1000) / 1000 : null;
  const hasVocabulary = DATASET_VOCABULARY.test(trimmed);

  // Tier 3. Nothing in either anchor set is close, so we have no basis for
  // believing this is ours. The dataset-vocabulary rescue applies: "what is the
  // unmapped weight for Rwanda" is phrased unlike any anchor but is unmistakably
  // about this data.
  if (top && top.score < limits.lowSignal) {
    if (hasVocabulary) {
      return {
        ...base,
        verdict: "allow",
        tier: "dataset-vocabulary",
        confidence,
        neighbours: trace,
      };
    }
    return {
      ...base,
      verdict: "refuse",
      tier: "low-signal",
      category: "general-knowledge",
      confidence,
      neighbours: trace,
      explanation:
        `Out of scope — I will not answer this. It does not resemble any question this dataset can ` +
        `answer. Rather than guess at what you meant and answer something adjacent with real-looking ` +
        `numbers, I would rather you rephrase.`,
    };
  }

  // Tier 2 proper.
  if (outWeight > inWeight * limits.refuseMargin) {
    // The rescue, again: an explicit measure name beats a marginal vote, because
    // no out-of-scope question contains "supplyPct".
    if (hasVocabulary && outWeight < inWeight * 2) {
      return {
        ...base,
        verdict: "allow",
        tier: "dataset-vocabulary",
        confidence,
        neighbours: trace,
      };
    }

    // Report the category of the closest `out` anchor, not of the closest anchor
    // overall — the message has to name why it was refused.
    const closestOut = neighbours.find((hit) => hit.label === "out");
    const category = closestOut?.category ?? "general-knowledge";
    return {
      ...base,
      verdict: "refuse",
      tier: "vector-out",
      category,
      confidence,
      neighbours: trace,
      explanation: refusal(category, trimmed),
    };
  }

  const closestIn = neighbours.find((hit) => hit.label === "in");
  return {
    ...base,
    verdict: "allow",
    tier: "vector-in",
    category: closestIn?.category ?? null,
    confidence,
    neighbours: trace,
  };
}

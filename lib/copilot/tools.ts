/**
 * The copilot's tool surface: governed metrics, not SQL.
 *
 * Every tool wraps a function that already powers a dashboard page. The model
 * chooses WHICH question to ask and over what slice; it never writes a query and
 * never does arithmetic. That split is the whole reliability argument:
 *
 *   - Free-form text-to-SQL is not accurate enough for numbers people will act
 *     on. On BIRD (NeurIPS 2023) the best system reaches ~82% execution accuracy
 *     against 93% for humans, and on enterprise-scale Spider 2.0 GPT-4o falls
 *     from 86.6% to 10.1%. One answer in five being wrong is not a reporting tool.
 *   - Mapping intent onto governed analytics functions instead is the approach
 *     argued in arXiv 2605.21027 (KDD 2026): the business logic stays in audited
 *     code, and handing "aggregation logic to an LLM introduces reliability and
 *     compliance risks".
 *
 * So a figure in an answer is a figure `lib/analytics.ts` computed, which is the
 * same figure the corresponding chart shows. There is no second implementation to
 * drift.
 *
 * The tool set is deliberately small. Spider 2.0-AIFunc (arXiv 2607.06229) found
 * "a minimal agent setup consistently matches or outperforms more elaborate
 * alternatives", and every extra tool is another thing to choose wrongly.
 *
 * Dispatch follows `lib/agent/tools.ts`: errors are RETURNED, never thrown, with
 * text written for the model — including the valid values, so a bad argument is
 * recoverable in one turn instead of ending the run.
 */

import type { ToolSchema } from "@/lib/agent/model-client";
import { prisma } from "@/lib/prisma";
import { COUNTRIES, getJobsList, getTopSkills, type CountryFilter } from "@/lib/dashboard-data";
import {
  getDemandMix,
  getEmergingTechnologies,
  getEmployerInsights,
  getSkillMentionsInPeriod,
  getSyllabusGap,
  getWeeklySkillTrend,
  growthPct,
} from "@/lib/analytics";
import { COUNTRY_CURRICULA } from "@/lib/syllabus-data";
import { curriculumCountryNames } from "@/lib/curriculum-countries";
import { resolveEntities } from "@/lib/copilot/resolve";
import { getDatasetScope } from "@/lib/copilot/semantics";

/** Terminal tool names — the loop intercepts these rather than dispatching them. */
export const SUBMIT_TOOL_NAME = "submit_answer";
export const ABSTAIN_TOOL_NAME = "cannot_answer";

/**
 * Qualification level per curriculum country.
 *
 * Carried on every gap result because CLAUDE.md rule 12 makes level part of the
 * comparison, not a footnote: a secondary-school curriculum and a B.Sc. cannot be
 * ranked against each other, and the model can only respect that if it is told.
 */
const QUALIFICATION_LEVEL: Record<string, string> = {
  Nigeria: "degree (B.Sc.)",
  Ethiopia: "degree (BSc exit exam)",
  Rwanda: "vocational / technician (TVET RQF Level 5)",
  Kenya: "vocational / technician (KNQF Level 6)",
  Senegal: "vocational / technician (BTS / C2i)",
  "Ivory Coast": "vocational / technician (CQP / BT / BTS)",
  Ghana: "SECONDARY school (senior high)",
  "South Africa": "SECONDARY school (CAPS / NCS Grades R-12)",
};

function countryWhere(country: string | undefined): Record<string, unknown> {
  return !country || country === "All Countries" ? {} : { country };
}

/** Reject an unknown country loudly, listing what is valid. */
function assertCountry(country: unknown): string | undefined {
  if (country === undefined || country === null || country === "") return undefined;
  const value = String(country);
  if (value === "All Countries") return undefined;
  if (!(COUNTRIES as readonly string[]).includes(value)) {
    throw new Error(
      `Unknown country "${value}". Call resolve_entities first to get a canonical name. ` +
        `Note this app uses "Ivory Coast", not "Côte d'Ivoire".`,
    );
  }
  return value;
}

function clampLimit(raw: unknown, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const COUNTRY_PROP = {
  type: "string",
  description:
    'Canonical country name, or "All Countries" for the whole dataset. Resolve user phrasing with resolve_entities first.',
};

export const TOOL_SCHEMAS: ToolSchema[] = [
  {
    name: "resolve_entities",
    description:
      "Turn the user's words into canonical skill and country names that exist in this database. " +
      "Call this FIRST for anything the user named. Returns skills, countries, an `unmeasurable` " +
      "list for things this corpus structurally cannot measure (with the reason), and `unresolved` " +
      "for phrases that matched nothing. If a phrase is unresolved, ask the user — never substitute " +
      "a similar skill.",
    input_schema: {
      type: "object",
      properties: {
        phrases: {
          type: "array",
          items: { type: "string" },
          description: 'Words to resolve, e.g. ["ml", "SA", "teamwork"].',
        },
      },
      required: ["phrases"],
    },
  },
  {
    name: "get_scope",
    description:
      "Dataset shape: total postings, per-country volumes, date range, salary coverage, how many " +
      "skills actually occur. Call this before any claim about totals, coverage or 'overall' " +
      "figures, and to check a country has postings at all.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_top_skills",
    description:
      "Most-requested skills, ranked by mentions, with each skill's share of all skill mentions " +
      "(demandPct). Use for 'what skills are in demand'.",
    input_schema: {
      type: "object",
      properties: {
        country: COUNTRY_PROP,
        limit: { type: "number", description: "How many skills to return (default 15, max 50)." },
      },
    },
  },
  {
    name: "get_skill_trend",
    description:
      "Whether named skills are rising or falling: mentions in the last N days versus the N days " +
      "before, plus growthPct. growthPct is NULL when the prior period was zero or the swing " +
      "exceeds 300% — report that as 'not comparable', never as a number. Also returns a weekly " +
      "series for context.",
    input_schema: {
      type: "object",
      properties: {
        skills: {
          type: "array",
          items: { type: "string" },
          description: "Canonical skill names from resolve_entities.",
        },
        country: COUNTRY_PROP,
        days: { type: "number", description: "Window length in days (default 30, max 180)." },
      },
      required: ["skills"],
    },
  },
  {
    name: "get_emerging_tech",
    description:
      "Fastest-growing technologies, last 30 days versus the prior 30. Use for 'what is emerging'.",
    input_schema: { type: "object", properties: { country: COUNTRY_PROP } },
  },
  {
    name: "get_demand_mix",
    description:
      "Share of skill mentions by category (technical / digital / soft / business). This is DEMAND " +
      "MIX, not a gap — never describe it as a gap or as supply. Soft-skill share is unreliable " +
      "here because soft skills are barely visible in this corpus.",
    input_schema: { type: "object", properties: { country: COUNTRY_PROP } },
  },
  {
    name: "get_employers",
    description:
      "Who is hiring: top employers by postings, concentration, how many employers posted once, " +
      "and salary-disclosure coverage. Employer names are merged, so counts are not raw distinct " +
      "company strings. There is no pay-by-employer figure.",
    input_schema: {
      type: "object",
      properties: {
        country: COUNTRY_PROP,
        limit: { type: "number", description: "How many employers to return (default 10, max 30)." },
      },
    },
  },
  {
    name: "get_jobs",
    description:
      "Actual postings behind a figure — the evidence for a claim. Use when the user asks to see " +
      "examples, or to show what produced a count.",
    input_schema: {
      type: "object",
      properties: {
        country: COUNTRY_PROP,
        limit: { type: "number", description: "How many postings (default 10, max 25)." },
        source: { type: "string", description: "Optional ingestion source filter." },
      },
    },
  },
  {
    name: "get_curriculum_gap",
    description:
      "Curriculum-versus-demand gap for ONE country. Returns the headline coverage rate plus " +
      "per-skill rows, and always states supplyUnit, weighting, granularity, qualificationLevel " +
      "and the scope caveat. Only some countries have curriculum data; the rest return " +
      "hasCurriculum false, which means UNKNOWN, not a gap of zero. Never compare supply shares " +
      "or gap scores across countries: the units differ.",
    input_schema: {
      type: "object",
      properties: {
        country: {
          type: "string",
          description: `Country with an ingested curriculum. Currently: ${curriculumCountryNames().join(", ")}.`,
        },
        limit: { type: "number", description: "How many skill rows (default 12, max 40)." },
      },
      required: ["country"],
    },
  },
];

/** The abstain tool. Separate because a run ending here is a success, not a failure. */
export const ABSTAIN_TOOL: ToolSchema = {
  name: ABSTAIN_TOOL_NAME,
  description:
    "Declare that this question cannot be answered from this data, and stop. Use when the data " +
    "structurally cannot measure it (soft skills), when no data exists for the country asked " +
    "about, when the question is too ambiguous to answer without guessing, or when answering " +
    "would require a comparison the rules forbid. This is a correct outcome — prefer it over a " +
    "hedged or partial number.",
  input_schema: {
    type: "object",
    properties: {
      reason: {
        type: "string",
        enum: [
          "not-measurable",
          "no-data-for-country",
          "out-of-scope",
          "ambiguous",
          "would-violate-comparison-rule",
        ],
        description: "Which category of unanswerable this is.",
      },
      explanation: {
        type: "string",
        description:
          "Plain explanation for the user of why, and what they could ask instead. Do not include invented figures.",
      },
      suggestion: { type: "string", description: "Optional: a question this data CAN answer." },
    },
    required: ["reason", "explanation"],
  },
};

/**
 * The terminal answer tool. Its `input_schema` IS the answer shape, so the output
 * is structurally constrained rather than parsed out of prose — the same device
 * `submit_jobs` uses in the job parser.
 *
 * `claims` is split from `summary` on purpose: each claim carries the figures it
 * asserts and the id of the tool result it came from, which is what makes
 * per-claim provenance and deterministic verification possible.
 */
export const SUBMIT_TOOL: ToolSchema = {
  name: SUBMIT_TOOL_NAME,
  description:
    "Give the final answer and stop. Call exactly once. Every number you write must appear in a " +
    "tool result — figures are checked mechanically and an unverifiable one fails the answer. " +
    "Attach the limitations that apply; an answer without its caveat is wrong even when the " +
    "number is right.",
  input_schema: {
    type: "object",
    properties: {
      summary: {
        type: "string",
        description:
          "One or two sentences answering the question. Write every number as a placeholder token " +
          "{{f1}}, {{f2}} matching the figures array — do NOT type digits yourself.",
      },
      figures: {
        type: "array",
        description:
          "One entry per number you want to show. `value` must be COPIED VERBATIM from a tool " +
          'result — never computed, never rounded by you. Use "—" when the tool returned null.',
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "f1, f2, … matching the placeholders." },
            label: { type: "string", description: "What this number is." },
            value: {
              type: "string",
              description: 'The value, exactly as the tool returned it, or "—" for null.',
            },
            unit: {
              type: "string",
              description: 'e.g. "postings", "% of skill mentions", "programme slots".',
            },
            resultId: { type: "string", description: "The result_id it came from." },
            field: { type: "string", description: 'Which field, e.g. "skills[0].mentions".' },
          },
          required: ["id", "label", "value", "unit", "resultId"],
        },
      },
      claims: {
        type: "array",
        description: "The individual factual statements, each tied to its evidence.",
        items: {
          type: "object",
          properties: {
            text: {
              type: "string",
              description: "The statement, using {{fN}} placeholders for any number.",
            },
            resultId: {
              type: "string",
              description: "The result_id of the tool call this claim came from.",
            },
          },
          required: ["text", "resultId"],
        },
      },
      caveats: {
        type: "array",
        items: { type: "string" },
        description:
          "Limitations that apply: sample skew, salary coverage, scope sensitivity, units not comparable.",
      },
      suggestedChart: {
        type: "string",
        enum: ["none", "bar-skills", "line-trend", "bar-employers", "bar-countries"],
        description: "Which existing chart shape would show this best, if any.",
      },
    },
    required: ["summary", "figures", "claims"],
  },
};

/** Everything the model may call. */
export function copilotTools(): ToolSchema[] {
  return [...TOOL_SCHEMAS, ABSTAIN_TOOL, SUBMIT_TOOL];
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

export type CopilotToolResult = { result: unknown; isError: boolean };

export async function executeCopilotTool(
  name: string,
  input: Record<string, unknown>,
): Promise<CopilotToolResult> {
  try {
    switch (name) {
      case "resolve_entities": {
        const phrases = Array.isArray(input.phrases) ? input.phrases.map(String) : [];
        if (phrases.length === 0) throw new Error("phrases must be a non-empty array of strings.");
        return { result: resolveEntities(phrases), isError: false };
      }

      case "get_scope": {
        const scope = await getDatasetScope();
        return {
          result: {
            ...scope,
            note:
              scope.topCountries[0] && scope.totalJobs > 0
                ? `${scope.topCountries[0].country} is ${Math.round((scope.topCountries[0].jobs / scope.totalJobs) * 100)}% of all postings — any all-country figure is weighted towards it.`
                : undefined,
          },
          isError: false,
        };
      }

      case "get_top_skills": {
        const country = assertCountry(input.country);
        const where = countryWhere(country);
        const totalJobs = await prisma.job.count({ where });
        if (totalJobs === 0) {
          return {
            result: { country: country ?? "All Countries", totalJobs: 0, skills: [], note: "No postings for this country, so no skills can be ranked. This is absence of data, not zero demand." },
            isError: false,
          };
        }
        const skills = await getTopSkills(where, totalJobs);
        return {
          result: {
            country: country ?? "All Countries",
            totalJobs,
            returned: Math.min(skills.length, clampLimit(input.limit, 15, 50)),
            of: skills.length,
            skills: skills.slice(0, clampLimit(input.limit, 15, 50)),
            unit: "mentions; demandPct is share of all skill mentions in scope",
          },
          isError: false,
        };
      }

      case "get_skill_trend": {
        const names = Array.isArray(input.skills) ? input.skills.map(String) : [];
        if (names.length === 0) {
          throw new Error("skills must be a non-empty array of canonical skill names.");
        }
        const country = assertCountry(input.country);
        const where = countryWhere(country);
        const days = clampLimit(input.days, 30, 180);

        const now = new Date();
        const recentFrom = new Date(now.getTime() - days * 86_400_000);
        const priorFrom = new Date(now.getTime() - 2 * days * 86_400_000);

        // Rows whose posting date was assumed at ingest time (postedAtEstimated)
        // are excluded from anything time-based: their date is the moment we read
        // the page, so including them would make undated postings look like a
        // spike in whichever week the sync happened to run.
        const dated = { ...where, postedAtEstimated: false };

        const [recent, prior, weekly] = await Promise.all([
          getSkillMentionsInPeriod(dated, recentFrom, now),
          getSkillMentionsInPeriod(dated, priorFrom, recentFrom),
          getWeeklySkillTrend(dated, 8),
        ]);

        const rows = names.map((skill) => {
          const recentCount = recent.get(skill) ?? 0;
          const priorCount = prior.get(skill) ?? 0;
          return {
            skill,
            recentCount,
            priorCount,
            growthPct: growthPct(recentCount, priorCount),
            growthComparable: growthPct(recentCount, priorCount) !== null,
          };
        });

        return {
          result: {
            country: country ?? "All Countries",
            windowDays: days,
            rows,
            weeklyDistinctSkills: weekly,
            note: "growthPct is null when the prior window was zero or the swing exceeds 300%. Report null as 'not comparable', never as a number.",
          },
          isError: false,
        };
      }

      case "get_emerging_tech": {
        const country = assertCountry(input.country);
        const emerging = await getEmergingTechnologies(countryWhere(country));
        return {
          result: {
            country: country ?? "All Countries",
            window: "last 30 days vs prior 30 days",
            technologies: emerging,
          },
          isError: false,
        };
      }

      case "get_demand_mix": {
        const country = assertCountry(input.country);
        const where = countryWhere(country);
        const totalJobs = await prisma.job.count({ where });
        const mix = await getDemandMix(where, totalJobs);
        return {
          result: {
            country: country ?? "All Countries",
            ...mix,
            label: "DEMAND MIX — share of categorised skill mentions. This is not a gap and not supply.",
            caveat:
              "The soft-skill share is unreliable: soft skills are barely visible in this corpus because skills come from job titles and technology tags only.",
          },
          isError: false,
        };
      }

      case "get_employers": {
        const country = assertCountry(input.country);
        const where = countryWhere(country);
        const totalJobs = await prisma.job.count({ where });
        const insights = await getEmployerInsights(where, totalJobs);
        const limit = clampLimit(input.limit, 10, 30);
        return {
          result: {
            country: country ?? "All Countries",
            namedEmployers: insights.namedEmployers,
            namedPostings: insights.namedPostings,
            unknownPostings: insights.unknownPostings,
            unknownPct: insights.unknownPct,
            top10SharePct: insights.top10SharePct,
            singlePostingEmployers: insights.singlePostingEmployers,
            mergedNameCount: insights.mergedNameCount,
            salaryDisclosure: insights.salaryDisclosure,
            returned: Math.min(insights.rows.length, limit),
            of: insights.rows.length,
            employers: insights.rows.slice(0, limit),
            caveat: "Employer names are merged across spelling variants, so this is not a raw distinct-company count. No pay-by-employer figure exists.",
          },
          isError: false,
        };
      }

      case "get_jobs": {
        const country = assertCountry(input.country);
        const limit = clampLimit(input.limit, 10, 25);
        const source = typeof input.source === "string" ? input.source.slice(0, 100) : undefined;
        const list = await getJobsList(
          (country ?? "All Countries") as CountryFilter,
          1,
          limit,
          source,
        );
        return {
          result: {
            country: country ?? "All Countries",
            total: list.total,
            showing: list.jobs.length,
            postings: list.jobs.map((job) => ({
              title: job.title,
              company: job.company,
              country: job.country,
              city: job.city,
              postedAt: job.postedAt,
              url: job.url,
              source: job.source,
              skills: job.skills,
            })),
          },
          isError: false,
        };
      }

      case "get_curriculum_gap": {
        const country = assertCountry(input.country);
        if (!country) {
          throw new Error(
            `A specific country is required. Countries with curriculum data: ${curriculumCountryNames().join(", ")}.`,
          );
        }

        const curriculum = COUNTRY_CURRICULA[country];
        if (!curriculum) {
          return {
            result: {
              country,
              hasCurriculum: false,
              coverageRate: null,
              gapIndex: null,
              note: `No curriculum has been ingested for ${country}. This is UNKNOWN, not a gap of zero — do not estimate it, and do not substitute another country's figures. Countries with curriculum data: ${curriculumCountryNames().join(", ")}.`,
            },
            isError: false,
          };
        }

        const gap = await getSyllabusGap(country, countryWhere(country));
        if (!gap) {
          return {
            result: {
              country,
              hasCurriculum: true,
              coverageRate: null,
              note: `A curriculum exists for ${country} but there are no postings to compare it against, so no gap can be computed. UNKNOWN, not zero.`,
              supplyUnit: curriculum.supplyUnit,
              weighting: curriculum.weighting,
              qualificationLevel: QUALIFICATION_LEVEL[country] ?? "unstated",
            },
            isError: false,
          };
        }

        const limit = clampLimit(input.limit, 12, 40);
        const presenceOnly = gap.weighting === "presence-only";

        return {
          result: {
            country,
            hasCurriculum: true,
            source: gap.source,
            // Rules 6 and 12: unit and level travel with every number.
            supplyUnit: gap.supplyUnit,
            weighting: gap.weighting,
            granularity: gap.granularity,
            qualificationLevel: QUALIFICATION_LEVEL[country] ?? "unstated",
            programmes: { count: gap.totalPrograms, unit: gap.programUnit, names: gap.programNames },
            coverageRate: gap.coverageRate,
            gapRate: gap.gapRate,
            // Rule 11: presence-only sources have no supply share and no gap index.
            gapIndex: presenceOnly ? null : gap.gapIndex,
            totalMentions: gap.totalMentions,
            unmappedWeight: gap.unmappedWeight,
            unmappedSupplyPct: presenceOnly ? null : gap.unmappedSupplyPct,
            statedButUnweighted: gap.statedButUnweighted ?? null,
            coverageNote: gap.coverageNote,
            returned: Math.min(gap.allSkills.length, limit),
            of: gap.allSkills.length,
            skills: gap.allSkills.slice(0, limit).map((row) => ({
              skill: row.skill,
              mentions: row.mentions,
              demandPct: row.demandPct,
              supplyPct: presenceOnly ? null : row.supplyPct,
              gapScore: presenceOnly ? null : row.gapScore,
              presentInCurriculum: row.present,
            })),
            rules: [
              `supplyUnit is "${gap.supplyUnit}" and is specific to ${country}. Never compare it, supplyPct or gapScore with another country.`,
              presenceOnly
                ? "This source publishes NO weights, so supplyPct, gapScore and gapIndex are null and must be shown as '—'. Coverage rate is the only supply-side number this source supports."
                : "gapScore is demandPct minus supplyPct. Subtraction, not a ratio.",
              `Qualification level is ${QUALIFICATION_LEVEL[country] ?? "unstated"}. Never rank coverage against a country at a different level.`,
              "Coverage rate is scope-sensitive: a narrow curriculum measured against all-sector postings reads low for scope reasons as much as any shortfall. State this.",
            ],
          },
          isError: false,
        };
      }

      default:
        return {
          result: {
            error: `Unknown tool "${name}". Available: ${[...TOOL_SCHEMAS.map((t) => t.name), ABSTAIN_TOOL_NAME, SUBMIT_TOOL_NAME].join(", ")}.`,
          },
          isError: true,
        };
    }
  } catch (error) {
    return {
      result: { error: error instanceof Error ? error.message : String(error) },
      isError: true,
    };
  }
}

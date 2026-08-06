# Africa Skills Observatory

Workforce analytics measuring skill demand from African job postings against
national curricula to identify skill gaps.

- Live site: https://africa-skills-observatory.netlify.app/
- Countries: all 54 African countries are selectable (`lib/constants.ts`); most
  currently have postings, weighted heavily toward South Africa, Nigeria, Kenya
  and Ethiopia.
- Taxonomy: `lib/esco-taxonomy.json` — 1,175 canonical `tier2` skill names and
  ~7,800 surface forms, built by `scripts/build-esco-taxonomy.ts` from the ESCO
  v1.2.1 CSVs. The raw CSVs live in `public/data/ESCO dataset - v1.2.1 -
  classification - en - csv` and are not part of a fresh checkout.
- Curriculum supply data: **Nigeria, Ethiopia and Rwanda only** (see below). Every
  other country resolves to `null` and renders a coverage note. Nothing in the app
  hardcodes that list — UI, PDF and coverage notes derive it from
  `COUNTRY_CURRICULA` via `lib/curriculum-countries.ts`. Keep it that way; the
  literal "Nigeria only" copy went stale twice.

## Curriculum sources

Defined in `lib/syllabus-data.ts`. Each source declares its own `supplyUnit` and
`granularity`; a skill's `supplyPct` is its weight over that country's total.

| Country | Source | Programmes | Unit | Total weight |
|---|---|---|---|---|
| Nigeria | NUC CCMAS 2022 | 7 B.Sc. computing programmes | programme slots | 67 |
| Ethiopia | MoE National Exit Exam Test Blueprint, BSc CS, 2015 E.C. (2023) — `public/data/blueprint.pdf` | 1 (BSc Computer Science) | exit-exam items | 100 (12 unmapped) |
| Rwanda | Rwanda TVET Board (RTB) RQF Level 5 curricula, ICT & Multimedia — `public/data/Rwanda.pdf` | 2 (Software Development FHO · Networking & Internet Technologies BDC) | curriculum learning hours | 1,684 (461 unmapped) |
| Kenya | TVET CDACC occupational standards & curricula, ICT/CS KNQF Level 6 | 1 | **none published** | — (presence-only) |
| Ghana | NaCCA **Senior High School** curriculum, all subjects | 8 subject groups | **none published** | — (presence-only) |
| Senegal | MFPA/METFP APC framework — BTS & C2i ‡ | 2 | **none published** | — (presence-only) |
| Ivory Coast | METFPA/DPFC APC framework & Programme TICE ‡ | 3 | **none published** | — (presence-only) |
| South Africa | DBE **CAPS / NCS Grades R–12** ‡ | 9 subject groups | **none published** | — (presence-only) |

‡ Parsed from a **secondary summary** ("Integrated African Curriculum Skills
Manifest"), not the primary ministry document. The summary names the authority
and qualification but reproduces no module list, hours or coefficients, so
`evidence` holds the summary's wording rather than ministry text. Replace with
the primary référentiel / CAPS subject statements when they can be obtained.
Note the app's canonical label is **"Ivory Coast"**, not "Côte d'Ivoire" — that
is what `Job.country` carries, and keying the curriculum on the French name
would silently match nothing.

Ethiopia's weights are the Ministry's own per-course item counts from Table 6-1,
not an estimate. The blueprint is an *examination* specification, not a full
curriculum: content taught but not examined is out of scope.

Rwanda is a **TVET Certificate at RQF Level 5** — a vocational qualification, not
a university degree, so it is not the Rwandan analogue of Nigeria's B.Sc. minimum
standards or Ethiopia's BSc exit exam. Weights are the RTB's own timetabled
learning-outcome hours. 461 of 1,684 hours are unmapped (invariant 7) and the
Complementary modules are `statedButUnweighted` because the document publishes no
hour breakdown for them. Rwanda's posting sample is small, so `/gaps` renders a
small-sample warning alongside the figures; the numbers are shown as measured and
nothing is smoothed.

Kenya, Ghana, Senegal, Ivory Coast and South Africa are **presence-only**: their
sources name skills but publish no hours, credits or exam items. They yield a
real coverage rate and nothing else — `supplyPct`, `gapScore` and `gapIndex` are
null and render as "—". Ghana and South Africa are also **secondary** education,
a level below the rest, so their coverage rates answer a different question and
low numbers there are expected. South Africa has the largest posting sample in
the dataset (4,538), so its low rate looks dramatic; it is a statement about
school leavers, not about South African universities or TVET colleges.

## What the demand side cannot see

Skills are extracted from `Job.title` and `Job.technologies` only — **there is no
job-description column**. Consequences that keep being rediscovered:

- **Soft skills are unmeasurable.** Across 8,408 postings, "teamwork" and
  "problem solving" appear 0 times, "time management" and "critical thinking" 0.
  A curriculum's teamwork module can never be scored. Record it in
  `unmappedNote` and say why; do not read its absence as a curriculum finding.
- **"Communication" demand is the communications *profession*, not the soft
  skill.** Every posting producing it is titled "Communication Officer",
  "Marketing and Communication Officer", "Internal Communication Manager". A
  curriculum asserting workplace communication is being credited against demand
  for PR and comms roles — a granularity mix (rule 4) that must stay labelled.
- **Trade subjects are invisible too.** "welding" appears in 1 posting of 8,408,
  "food safety" in 0. South Africa's CAPS mechanical/civil strands and Ghana's
  automotive and building strands are real supply that this posting sample simply
  cannot price.
- `Data Analysis` currently absorbs the surface form **"data entry"**, which is
  clerical work, not analysis. It is the single most-counted skill (732), so this
  inflates it. Known, unfixed.

Not every document is a curriculum. Tanzania's NACTVET "Admission Guidebook
2025/2026" lists institutions, programme titles, entry requirements, intake
capacity and fees — no courses, no learning outcomes, no skills. It cannot
produce a skill gap and was not ingested. Check a document has per-skill content
before promising a gap from it.

## Removed — do not reintroduce

`getDemandVsSupply()` and `getWeeklyGapTrend()` used **job postings older than 30
days as "supply"**. That is not supply of anything; it is the same demand signal
shifted in time. The charts they fed ("Skills Demand vs Supply", "Demand vs
Supply Gap", the gap-KPI sparkline) are gone, and `kpis.overallGapPct` no longer
falls back to a demand-side proxy — it is `curriculumGapPct`, null where no
curriculum exists.

Category shares (Technical / Digital / Soft / Business) are **demand mix**, not a
gap. They live in `demandMix` with `topCategoryShare`; the old `skillGap.overall`
name is what made them read as a gap. Label them as demand wherever shown.

## Non-negotiable rules

1. NEVER fabricate data. No supply data for a country means null + a coverage
   note. Not zero, not an estimate, not a placeholder.
2. NEVER invent API endpoints or document URLs. There are NO public curriculum
   APIs for any target country. If you find yourself constructing a plausible
   curriculum API URL, that is a hallucination — stop and report absence.
3. Gap formula uses SUBTRACTION, not division. Division breaks on zero
   curriculum coverage, which is the most important case.
4. NEVER mix granularities in one comparison without an explicit label.
   course_level ≠ qualification_level ≠ programme_title_level.
5. Null means "unknown". Zero means "curriculum matches demand". Never conflate.

## Curriculum supply invariants

Learned from ingesting the second country; violating any of these silently
distorts the gap.

6. Supply units are per-country and NOT comparable across countries. Nigeria's
   "programme slots", Ethiopia's "exit-exam items" and Rwanda's "curriculum
   learning hours" measure three different things, and the totals (67 / 100 /
   1,684) are on unrelated scales. Always render `supplyUnit`; never rank
   countries by `supplyPct` or raw weight. Qualification level differs too:
   Nigeria and Ethiopia are degree-level, Rwanda is a TVET Level 5 certificate.
7. Curriculum weight with no taxonomy counterpart stays in the denominator
   (`unmappedWeight`). Dropping it inflates every mapped skill's supply share and
   understates the gap index.
8. "Declared but not assessed" is its own state (`statedButUnweighted`), not
   zero and not absent. Ethiopia's blueprint names Teamwork, Communication and
   ethics as graduate attitudes while allocating 0 of 100 items to the affective
   and psychomotor domains.
9. Attribute each curriculum entry's weight EXACTLY ONCE. The taxonomy contains
   ~20 duplicate/case-variant `tier2` names ("Machine Learning" / "Machine
   learning"), which become distinct `Skill` rows and each match the same entry
   case-insensitively. Un-deduplicated, Nigeria's supply summed to 103.3%.
10. Only assert a skill the source document actually evidences. "Client-side
    interactivity" is not JavaScript; a vendor-neutral Operating Systems course
    is not Linux; a Computer Programming course that names no language does not
    supply one. Record the supporting text in `evidence`.
11. A source that publishes no weights gets `weighting: "presence-only"` and
    null `supplyPct`/`gapScore`/`gapIndex`. NEVER split evenly across skills,
    across sections, or by counting how many clusters a skill appears in — that
    manufactures an emphasis distribution the document does not state. Null here
    means "taught, emphasis unknown", which is a third state distinct from both
    "absent" (`present: false`) and "zero weight". Coverage rate is still real
    and is the only number such a source supports.
12. Qualification level is part of the comparison, not a footnote. The eight
    sources sit at three levels: degree (Nigeria, Ethiopia), vocational /
    technician (Rwanda TVET L5, Kenya KNQF L6, Senegal BTS-C2i, Ivory Coast
    CQP/BT/BTS) and SECONDARY school (Ghana, South Africa). Never rank coverage
    rates across them as if they measured the same thing.
13. Provenance is a property of the record, not a footnote either. A source
    parsed from a third-party summary is marked "[secondary summary]" in
    `source` and in its `lib/data-sources.ts` caveat. Never let a summary's
    wording be quoted as if it were ministry text, and never write a
    `sourceFile` path for a document that is not actually in the repo — an
    unreadable path is a false provenance claim, same class of error as an
    invented URL (rule 2).
14. Coverage rate is scope-sensitive. A one-programme source compared against
    all-sector postings reads low for scope reasons as much as any curriculum
    shortfall — Ethiopia's 6% coverage is mostly that its postings are dominated
    by finance, accounting and NGO roles. Always show the scope caveat next to
    the headline rate, and prefer the per-skill rows for conclusions.

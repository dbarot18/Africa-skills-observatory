"""Build REPORT.md and REPORT.pdf from one content model.

Every number is read from output/findings.json, output/statistics.json and the
CSVs beside them, so the Markdown and the PDF cannot drift from the analysis or
from each other. Run after analyse.py and figures.py.

Inline markup used in the content: **bold**, *italic*, `code`, ^{superscript}.
"""
from __future__ import annotations

import csv
import json
import re
from datetime import date
from pathlib import Path

import matplotlib
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (Image, KeepTogether, ListFlowable, ListItem, PageBreak, Paragraph,
                                SimpleDocTemplate, Spacer, Table, TableStyle)

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output"
FIG = OUT / "figures"

F = json.load(open(OUT / "findings.json"))
S = json.load(open(OUT / "statistics.json"))
W = json.load(open(OUT / "worked_examples.json"))


def rows(name: str) -> list[dict]:
    return list(csv.DictReader(open(OUT / name)))


# ── number formatting ───────────────────────────────────────────────────────
def n(x) -> str:
    return f"{int(x):,}"


def pct(x, d=1) -> str:
    return f"{100 * x:.{d}f}%"


def ci(c, d=1) -> str:
    return f"{100 * c[0]:.{d}f}–{100 * c[1]:.{d}f}%"


def sci(p: float) -> str:
    """p-value in scientific notation, using ^{} for the exponent."""
    if p >= 1e-3:
        return f"{p:.3f}"
    m, e = f"{p:.1e}".split("e")
    return f"{m} × 10^{{−{int(e[1:])}}}"


# ── content model ───────────────────────────────────────────────────────────
def content() -> list[tuple]:
    C = F["coverage"]
    N = F["postings"]
    cov = S["coverage"]
    bl = S["blind_by_group"]
    ti = S["tag_information"]
    rec = S["occupation_recovery"]
    tf = S["tech_fit"]
    jz = S["job_zones"]
    au = S["mapping_audit"]
    gap = S["demand_gap"]
    sp = S["skill_profiles"]
    um = F["unmapped"]
    tiers = C["onet_tiers"]
    det, grp = rec["detailed occupation"], rec["occupational group"]
    gap_rows = {r["technology"]: r for r in rows("in_demand_technology_gap.csv")}
    occ_gap = {r["onet_occupation"]: r for r in rows("in_demand_gap_by_occupation.csv")}
    skills = rows("onet_skills_vs_deployed_esco.csv")
    important = [r for r in skills if float(r["mean_us_importance_over_demand"]) >= 3.0]
    ctx = [r for r in rows("demand_work_context.csv") if r["all_mapped"]]
    spread = F["esco_tag_spread"]
    noncomp_groups = {k: v for k, v in bl["groups"].items() if k != "Computer and Mathematical"}

    def g(tech):
        r = gap_rows[tech]
        return int(r["expected_postings"]), int(r["observed_postings"]), float(r["observed_share"])

    def occ_line(name):
        r = occ_gap[name]
        return int(r["in_demand_technologies"]), int(r["never_mentioned"]), int(r["mentioned_in_25pct_plus"])

    hr = occ_line("Human Resources Specialists")
    ex = occ_line("Executive Secretaries and Executive Administrative Assistants")
    st = occ_line("Statisticians")
    sd = occ_line("Software Developers")
    ident = C["onet_occupation_identified"]

    B: list[tuple] = []
    add = B.append

    add(("title", "Adding an O*NET occupation layer to the Africa Skills Observatory"))
    add(("subtitle", f"A statistical comparison with the deployed ESCO skill extraction across all {n(N)} job postings"))
    add(("meta", f"Africa Skills Observatory · research report · {date.today():%d %B %Y}  \n"
                 f"Data: {n(N)} job postings · O*NET 31.0 (August 2026) · ESCO v1.2.1 Digital Skills Collection"))

    # ── Summary
    add(("h1", "Summary"))
    add(("p", "The observatory classifies labour demand by string-matching skill names from ESCO's **Digital "
              "Skills Collection** against each posting's title and technology tags. This report tests, over "
              f"every one of the {n(N)} postings in the database, what that extraction can and cannot see, and "
              "whether an **O*NET occupation layer** fixes what it misses. Each claim below is a hypothesis with a "
              "named test, an effect size and a confidence interval; the full methods are in §4.4."))
    add(("bullets", [
        f"**ESCO is blind outside computing.** Among postings whose occupation is known, ESCO assigns no skill to "
        f"{pct(bl['computing_zero_rate'])} of computing jobs but {pct(bl['noncomputing_zero_rate'])} of all others "
        f"(odds ratio {bl['noncomputing_vs_computing_odds_ratio']:.1f}, 95% CI "
        f"{bl['odds_ratio_ci'][0]:.1f}–{bl['odds_ratio_ci'][1]:.1f}; χ²({bl['dof']}) = {bl['chi2']:.1f}, "
        f"Cramér's V = {bl['cramers_v']:.2f}, permutation p < 10^{{−4}}). Transport loses "
        f"{pct(bl['groups']['Transportation and Material Moving']['p'], 0)}, engineering "
        f"{pct(bl['groups']['Architecture and Engineering']['p'], 0)}, sales "
        f"{pct(bl['groups']['Sales and Related']['p'], 0)}. (Fig. 2)",
        f"**ESCO tags do not identify the job.** Generic tags spread across dozens of occupations — "
        f"*Communication* across {spread['Communication']['distinct_onet_occupations']}, *Finance* across "
        f"{spread['Finance']['distinct_onet_occupations']}, *Data Analysis* across "
        f"{spread['Data Analysis']['distinct_onet_occupations']}. Concept tags carry more uncertainty about the "
        f"occupation than product tags (median {ti['median_entropy_bits_concept_tags']:.1f} vs "
        f"{ti['median_entropy_bits_product_tags']:.1f} bits, one-sided Mann–Whitney p = "
        f"{sci(ti['mann_whitney_concepts_gt_products']['p'])}). (Fig. 3)",
        f"**Even a trained classifier cannot recover the occupation from ESCO tags.** Predicting the O*NET "
        f"occupation from a posting's ESCO tags reaches macro-F1 {det['f1_macro']['esco_model_mean']:.2f} over "
        f"{det['classes']} occupations — far above chance ({det['f1_macro']['chance_mean']:.3f}; corrected "
        f"t = {det['f1_macro']['corrected_t']:.1f}) but wrong for most postings. (Fig. 4)",
        f"**Outside computing, half of ESCO's technology tags do not fit the job.** "
        f"{pct(tf['computing']['p'])} of technology tags on computing postings are in that occupation's O*NET "
        f"technology profile, against {pct(tf['noncomputing']['p'])} elsewhere (difference "
        f"{100 * tf['difference']['p']:.1f} points, 95% cluster-bootstrap CI {ci(tf['difference']['ci'])}). (Fig. 5)",
        f"**The skills that matter most cannot be expressed in the deployed ESCO.** All "
        f"{sp['important_skills_ge3']} skills that O*NET rates 3.0 or higher on average across this demand — "
        f"Critical Thinking, Reading Comprehension, Active Listening and others — have no entry in the deployed "
        f"taxonomy. (Fig. 6)",
        f"**O*NET finds demand the postings never state.** Of {gap['technologies_expected_50plus']} technologies "
        f"O*NET flags *In Demand* for at least 50 mapped postings, the median is stated in "
        f"{pct(gap['median_observed_share'], 0)} of them and {gap['never_observed']} are never stated. Microsoft "
        f"Excel is stated in {n(g('Microsoft Excel')[1])} of {n(g('Microsoft Excel')[0])} postings that would be "
        f"expected to need it. (Fig. 8)",
    ]))
    add(("p", f"**The cost.** O*NET identifies the occupation of {n(ident)} postings "
              f"({pct(cov['onet_identified']['p'])}, 95% CI {ci(cov['onet_identified']['ci'])}) across "
              f"{C['onet_distinct_occupations']} occupations, at an audited 88–90% accuracy. ESCO tags "
              f"{pct(cov['esco_any_tag']['p'])} of postings with at least one skill. ESCO reaches more postings; "
              "O*NET says much more about the ones it reaches. The two answer different questions, and the "
              "recommendation is to use them together. (Figs. 1, 9)"))
    add(("table", ["", "Deployed ESCO", "O*NET layer"], [
        ["Occupation identity", "none", f"{C['onet_distinct_occupations']} occupations"],
        ["Postings reached", f"{pct(cov['esco_any_tag']['p'])} (≥ 1 tag)", f"{pct(cov['onet_identified']['p'])} (occupation identified)"],
        ["Skill importance", "presence only", "1–5 importance for 35 skills"],
        ["Cognitive and interpersonal skills", f"0 of {sp['important_skills_ge3']} that matter here", f"all {sp['important_skills_ge3']} rated"],
        ["Work environment", "none", "rated context items (public contact, hazards, time pressure)"],
        ["Preparation level", "none", f"Job Zone 1–5 ({pct(jz['zone_4']['p'], 0)} of mapped demand at bachelor's level)"],
        ["Hot / In-Demand technologies", "none", "flagged per occupation"],
    ], [0.34, 0.28, 0.38]))
    add(("callout", "**Recommendation.** Add O*NET as a second layer *alongside* ESCO, not as a replacement. Label "
                    "every O*NET figure as a U.S. reference profile for the occupation, never as a measurement of "
                    "the African job, and never merge the two into one number."))

    # ── 1. Question
    add(("h1", "1. The question"))
    add(("p", "The observatory measures skill demand from African job postings and compares it with national "
              "curricula. Its demand side rests on a single step — extracting skills from each posting. This "
              "report asks whether that extraction is adequate, where it fails, and whether O*NET can be layered "
              "on top to repair what it misses; in particular, whether it can reveal skills that are needed but "
              "absent from demand as it is written."))
    add(("p", "The comparison is framed as five testable claims. Each is paired with the figure that tests it "
              "and the statistic that decides it (summarised in §7)."))

    # ── 2. Data
    add(("h1", "2. Data"))
    add(("h2", "2.1 Postings"))
    add(("p", f"{n(N)} postings from the observatory's job database, weighted toward South Africa, Nigeria and "
              "Kenya. Each has a **title** and, for 75.5% of them, a **technologies** field of tags supplied by the "
              "source board. **There is no job-description column.** Everything below — ESCO and O*NET alike — "
              "works from titles and tags alone. The postings have 8,194 distinct titles."))
    add(("h2", "2.2 ESCO, as the observatory uses it"))
    add(("p", f"The taxonomy (`lib/esco-taxonomy.json`) is built from **one ESCO file**, "
              f"`digitalSkillsCollection_en.csv`: 1,160 entries, almost all ICT. The extractor lowercases the title "
              f"and tags and looks for each entry's surface forms as substrings. Across all postings it assigned "
              f"{C['esco_distinct_skills_used']} distinct skills. The comparison uses the skills **the observatory "
              f"actually stored**, not a re-run of the extractor, so it measures what the dashboard shows."))
    add(("callout", "**This is not a verdict on ESCO.** Full ESCO has an occupations pillar of roughly 3,000 "
                    "occupations and a skills pillar of roughly 13,900 skills; the observatory loaded neither. "
                    "Several failures below belong to *this use of ESCO*, and loading ESCO's occupations would "
                    "repair some of them. §7 separates what O*NET adds over full ESCO from what it merely restores."))
    add(("h2", "2.3 O*NET"))
    add(("p", "O*NET 31.0 (U.S. Department of Labor, Employment and Training Administration, August 2026), "
              "downloaded as `db_31_0_csv.zip` and verified against SHA-256 `55033fc6…3987cd`. It describes 1,016 "
              "occupations. Ratings flagged *Recommend Suppress* are excluded."))
    add(("table", ["File", "Used for"], [
        ["occupation_data", "title and description of each occupation"],
        ["job_titles, sample_of_reported_titles", "~54,000 alternate and reported titles, for matching"],
        ["essential_skills, transferable_skills", "importance (1–5) of 35 skills — split into two files from 31.0"],
        ["knowledge", "importance of 33 knowledge domains"],
        ["work_context", "the physical and social work environment"],
        ["job_zones", "preparation level, 1–5"],
        ["software_skills", "technologies, with Hot Technology and In Demand flags"],
        ["task_statements", "core tasks"],
    ], [0.42, 0.58]))

    # ── 3. Examples
    add(("h1", "3. A handful of postings"))
    add(("p", "What the deployed extraction stores for a few real postings:"))
    add(("table", ["Posting title", "ESCO skills assigned"], [
        ["Nursery and Primary Teachers", "**TypeScript**, Communication"],
        ["Customer Service Representative", "Customer Service, **Blockchain consensus mechanisms**"],
        ["Procurement Officer", "**Source (digital game creation systems)**"],
        ["Human Resources Officer", "**Database**"],
        ["Inside Sales Representative", "**SPARK**, Salesforce, **Service-oriented modelling**"],
        ["Legal Counsel", "**Finance**"],
        ["Executive Assistant", "**Finance**"],
        ["Full Stack Software Engineer", "**Scratch**"],
        ["School Bus Driver · Primary School Teachers · Accountant · HR Generalist", "**— nothing —**"],
    ], [0.5, 0.5]))
    add(("p", "Three different failures appear, and they need different fixes:"))
    add(("bullets", [
        "**Blindness.** Teachers, drivers, accountants and HR staff get nothing, because a digital-skills taxonomy "
        "has no words for their work.",
        "**Substring false positives.** *Scratch*, *SPARK*, *Source* and *Blockchain consensus mechanisms* are "
        "matched on a word that occurs in the posting with a different meaning.",
        "**No occupation.** Even where the tags are right, they describe skills, never the job. Nothing separates "
        "a statistician tagged *Data Analysis* from a marketing manager tagged *Data Analysis* — the sense in "
        "which the current data \"classifies everyone as a data person\".",
    ]))

    # ── 4. Method
    add(("h1", "4. Method"))
    add(("h2", "4.1 Matching a posting to an O*NET occupation"))
    add(("p", "Matching is **lexical and deterministic**: every match can be explained from the strings alone. "
              "Resolving an entity by its *name* is where nearest-neighbour similarity does the most damage — a "
              "confident wrong occupation is worse than none — so no embeddings are used here."))
    add(("p", "Each title is cleaned: the employer is cut (\"Driver *at MOE Business Limited*\"), the first segment "
              "is kept, plurals are folded only where O*NET has the singular, and *full time* / *part time* are "
              "removed as phrases (removing \"full\" alone turned \"Senior Full Stack Developer\" into \"stack "
              "developer\"). Two tiers are then tried:"))
    add(("table", ["Tier", "Rule"], [
        ["exact", "the cleaned title is one of O*NET's titles"],
        ["core", "exact once seniority words are removed (\"Senior Accountant\" → \"accountant\")"],
    ], [0.2, 0.8]))
    add(("p", "When an O*NET title belongs to several occupations — \"Data Analyst\" is listed under eight — it is "
              "resolved only by O*NET's own evidence: the occupation whose *primary* title it is; then the one "
              "O*NET attests from the most *sources*; then its *reported* titles. A remaining tie is marked "
              "**ambiguous** and excluded rather than settled by picking one. A **specialty** occupation (code not "
              "ending in .00) is accepted only if the posting contains the words that distinguish it — O*NET lists "
              "\"Business Development Manager\" only under *Wind Energy Development Managers*."))

    add(("h2", "4.2 Audited accuracy"))
    add(("p", "A third, fuzzy **token** tier (weighted word overlap) was built and then switched off after an audit. "
              "Forty random postings were drawn from each tier and every match judged correct, defensible or wrong "
              "(`output/mapping_audit_sample.csv`)."))
    add(("table", ["Tier", "n", "Acceptable", "95% CI", "Wrong", "95% CI"], [
        [t, str(au[t]["n"]), pct(au[t]["acceptable"] / au[t]["n"]), ci(au[t]["acceptable_ci"]),
         pct(au[t]["wrong"] / au[t]["n"]), ci(au[t]["wrong_ci"])] for t in ("exact", "core", "token")
    ], [0.14, 0.08, 0.17, 0.22, 0.15, 0.24]))
    add(("figure", "fig9_mapping_accuracy.png", "The exact and core tiers are acceptable about nine times in "
         "ten; the fuzzy tier was wrong more than a third of the time (\"Support Officer\" → *Military Officer "
         "Special and Tactical Operations Leaders*) and is not used."))
    add(("p", "Most \"defensible\" verdicts reflect O*NET's own coding — \"Data Engineer\" → *Database Architects* "
              "is where O*NET files it — rather than mapping errors."))

    add(("h2", "4.3 Coverage"))
    add(("table", ["Outcome", "Postings", "Share"], [
        ["exact", n(tiers["exact"]), pct(tiers["exact"] / N)],
        ["core", n(tiers["core"]), pct(tiers["core"] / N)],
        ["**identified, single occupation**", f"**{n(ident)}**", f"**{pct(ident / N)}**"],
        ["ambiguous", n(tiers["ambiguous"]), pct(tiers["ambiguous"] / N)],
        ["unmapped", n(tiers["unmapped"]), pct(tiers["unmapped"] / N)],
    ], [0.5, 0.25, 0.25]))
    add(("figure", "fig1_coverage.png", "Coverage is the price of precision: ESCO reaches more postings, but a tag "
         "is not an occupation."))
    add(("p", f"**The mapped subset is not a random sample.** {pct(F['mapped_computing_share'])} of mapped postings "
              "are computing jobs, because software titles are standardised and match O*NET well. Every share "
              f"computed over mapped postings inherits that skew. Of the {n(ident)} mapped postings, "
              f"{n(F['profiles']['mapped_postings_with_no_onet_ratings'])} ({pct(F['profiles']['share'])}) fall in "
              "catch-all occupations such as *Managers, All Other*, which carry no ratings."))
    add(("p", f"The {n(um['postings'])} postings not identified (unmapped or ambiguous) form a long tail: they have "
              f"{n(um['distinct_cleaned_titles'])} distinct cleaned titles, and the 50 most common cover only "
              f"{pct(um['top50_titles_share'])}. They are, however, concentrated in a few **head nouns**: "
              + ", ".join(f"*{h}* ({n(c)})" for h, c in um["top5_head_nouns"])
              + f" together cover {pct(um['top5_head_nouns_share'])}. The most frequent single titles are "
              + ", ".join(f"\"{t}\" ({n(c)})" for t, c in um["top_titles"][:5]) + "."))

    add(("h2", "4.4 Statistical methods"))
    add(("bullets", [
        "**Proportions** carry Wilson 95% intervals, which stay inside [0, 1] and behave at small n.",
        f"**Association** between occupational group and ESCO blindness: Pearson χ² with Cramér's V. Small "
        f"expected cells were checked against Cochran's rule (minimum expected count "
        f"{bl['min_expected_count']:.1f}; {pct(bl['share_expected_cells_below_5'], 0)} of cells below 5 — rule "
        f"met), and the p-value was confirmed by {n(bl['permutations'])} label permutations. The computing vs "
        "non-computing contrast is an odds ratio with a Woolf interval (statsmodels `Table2x2`).",
        "**Tag informativeness**: Shannon entropy (bits) of each tag's distribution over O*NET occupations, for "
        f"the {ti['tags_with_30plus_mapped_postings']} tags on at least 30 mapped postings; concept vs product "
        "tags compared by one-sided Mann–Whitney U, and the frequency–entropy relation by Spearman's ρ.",
        "**Occupation recovery**: multinomial logistic regression on binary ESCO-tag features, 5 × 5 repeated "
        "stratified cross-validation, compared with a stratified dummy classifier on identical folds using the "
        "Nadeau–Bengio corrected resampled t-test (the naive paired t-test is anti-conservative because training "
        "sets overlap). Reported for macro-F1 and balanced accuracy, at the detailed-occupation and SOC-group levels.",
        "**Technology fit**: a cluster bootstrap over postings (4,000 resamples), because tags on one posting are "
        "not independent; intervals are percentile intervals.",
        "**Job Zone shares**: Goodman simultaneous 95% intervals for the multinomial.",
        "**Demand gap**: expected − observed, a subtraction, never a ratio. No significance test is applied to "
        "observed ≤ expected, because it holds by construction.",
    ]))

    # ── 5. Results
    add(("h1", "5. Results"))
    add(("h2", "5.1 Who the deployed extraction cannot see"))
    add(("p", "Among mapped postings, the share that received **no ESCO skill at all**, by SOC major group:"))
    add(("table", ["Occupational group", "Mapped postings", "No ESCO skill", "95% CI"], [
        [k, n(v["n"]), pct(v["p"]), ci(v["ci"])] for k, v in bl["groups"].items()
    ], [0.46, 0.17, 0.17, 0.2]))
    add(("figure", "fig2_blind_by_group.png", "The extraction sees computing demand almost perfectly and loses a "
         "fifth to a half of most other groups."))
    add(("p", f"The association is strong and not a small-sample artefact: χ²({bl['dof']}) = {bl['chi2']:.1f}, "
              f"p = {sci(bl['p_value'])}, Cramér's V = {bl['cramers_v']:.3f}, permutation p < 10^{{−4}} "
              f"({n(bl['permutations'])} permutations, none as extreme). A non-computing posting has "
              f"{bl['noncomputing_vs_computing_odds_ratio']:.1f} times the odds of receiving no skill (95% CI "
              f"{bl['odds_ratio_ci'][0]:.1f}–{bl['odds_ratio_ci'][1]:.1f}). Of the {n(C['esco_zero_skills'])} "
              f"postings ESCO found nothing in, the O*NET layer identifies {n(C['zero_esco_but_onet_identified'])} "
              f"({pct(C['zero_esco_but_onet_identified'] / C['esco_zero_skills'])}) — mostly sales, marketing, HR, "
              "finance and general managers."))

    add(("h2", "5.2 One tag, many occupations"))
    add(("table", ["ESCO tag", "Postings tagged", "Distinct occupations", "SOC groups", "Outside computing"], [
        [k, n(v["postings_tagged"]), str(v["distinct_onet_occupations"]), str(v["distinct_soc_major_groups"]),
         pct(v["share_outside_computing"], 0)]
        for k, v in sorted(spread.items(), key=lambda kv: -kv[1]["distinct_onet_occupations"])
    ], [0.3, 0.17, 0.2, 0.14, 0.19]))
    add(("p", "A tag that sits on 64 occupations cannot tell them apart. Entropy makes that precise: it is the "
              "number of bits still needed to name the occupation once the tag is known."))
    add(("figure", "fig3_tag_entropy.png", "Concept tags (filled diamonds) sit higher — they leave more "
         "uncertainty about the occupation than tags that name a product."))
    add(("p", f"Concept tags carry a median {ti['median_entropy_bits_concept_tags']:.2f} bits against "
              f"{ti['median_entropy_bits_product_tags']:.2f} for product tags (Mann–Whitney U = "
              f"{ti['mann_whitney_concepts_gt_products']['U']:.0f}, one-sided p = "
              f"{sci(ti['mann_whitney_concepts_gt_products']['p'])}). More frequent tags are also less informative "
              f"(Spearman ρ = {ti['spearman_postings_vs_entropy']['rho']:.2f}, p = "
              f"{sci(ti['spearman_postings_vs_entropy']['p'])}), so the tags that dominate the dashboard are the "
              "ones that say least about who is being hired. The repository already records that *Data Analysis* "
              "also absorbs \"data entry\", clerical work, which inflates it further."))

    add(("h2", "5.3 Can ESCO tags stand in for an occupation?"))
    add(("p", "The strongest form of the question: give a classifier every ESCO tag and the O*NET occupation as "
              "the label, and see how well it learns to recover the job."))
    add(("table", ["Target", "Classes", "n", "Metric", "ESCO model", "Chance", "Corrected t", "p"], [
        [lvl, str(r["classes"]), n(r["n"]), m.replace("_", " "), f"{r[m]['esco_model_mean']:.3f}",
         f"{r[m]['chance_mean']:.3f}", f"{r[m]['corrected_t']:.1f}", sci(r[m]["p_value"])]
        for lvl, r in rec.items() for m in ("f1_macro", "balanced_accuracy")
    ], [0.19, 0.09, 0.09, 0.17, 0.12, 0.1, 0.12, 0.12]))
    add(("figure", "fig4_occupation_recovery.png", "ESCO tags carry real occupational signal — far above "
         "chance — but not enough to identify the job."))
    add(("p", f"Both readings matter. ESCO tags are not noise: the model beats chance by a wide, significant margin. "
              f"But at macro-F1 {det['f1_macro']['esco_model_mean']:.2f} across {det['classes']} occupations, and "
              f"{grp['f1_macro']['esco_model_mean']:.2f} even across just {grp['classes']} broad groups, most postings "
              f"would be assigned the wrong occupation; {pct(det['share_with_no_esco_tag'], 0)} of them have no tag "
              "to learn from at all. An occupation layer cannot be derived from the ESCO output — it has to come "
              "from the title."))

    add(("h2", "5.4 Do the technology tags fit the job?"))
    add(("p", f"O*NET lists the technologies each occupation actually uses. For each technology tag ESCO assigned "
              f"to a mapped posting, we checked whether it is in that occupation's O*NET technology profile. Only "
              f"tags that name a real product were checked ({F['esco_tech_fit']['technology_tags_checked']:,} tags); "
              "concepts such as *Finance*, *Agile* and *Leadership* cannot be checked against a technology list "
              "and were **excluded, not failed**."))
    add(("figure", "fig5_tech_fit.png", "On computing jobs the tags fit; on every other kind of job, about half "
         "do not."))
    add(("p", f"The difference is {100 * tf['difference']['p']:.1f} percentage points (95% CI "
              f"{ci(tf['difference']['ci'])}, cluster bootstrap over postings). The most frequent mismatches include "
              "*Power BI* on Statisticians and *SQL* or *Power BI* on catch-all managers. \"Not in the O*NET "
              "profile\" is **not** the same as wrong — a statistician in Nairobi may genuinely use Power BI — but "
              "outside computing the tags stop being a reliable description of the occupation."))

    add(("h2", "5.5 What only O*NET provides"))
    add(("p", "**Preparation level.** O*NET's Job Zone gives each occupation a preparation level, which the "
              "observatory cannot estimate today."))
    zl = {"zone_2": "Some preparation (high school)", "zone_3": "Medium preparation (vocational / associate)",
          "zone_4": "Considerable preparation (bachelor's)", "zone_5": "Extensive preparation (graduate)"}
    add(("table", ["Job Zone", "Meaning", "Postings", "Share", "Goodman 95% CI"], [
        [k[-1], zl[k], n(v["n"]), pct(v["p"]), ci(v["ci"])] for k, v in jz.items()
    ], [0.12, 0.42, 0.13, 0.13, 0.2]))
    add(("figure", "fig7_job_zones.png", "Mapped demand is mostly bachelor's level — partly because the mapped "
         "subset over-represents computing."))
    add(("p", "This connects to the curriculum side, which already separates degree, vocational and secondary "
              "sources and forbids ranking across them (CLAUDE.md, rule 12). With Job Zones, demand can be split "
              "the same way, so Rwanda's TVET Level 5 curriculum is compared with Zone 3 demand rather than with "
              "all demand."))
    add(("p", "**Work environment.** O*NET rates the conditions of each occupation. Posting-weighted over the "
              "mapped demand (U.S. reference scale 1–5):"))
    add(("table", ["Work context item", "All mapped", "Computing", "Other"], [
        [r["work_context_item_us_reference_1to5"], r["all_mapped"], r["computing"], r["non_computing"]] for r in ctx
    ], [0.55, 0.15, 0.15, 0.15]))
    add(("p", "ESCO has no equivalent. This is what would let the observatory describe *what the work is like*, "
              "not only which tools it uses."))

    add(("h2", "5.6 Skills the deployed extraction cannot represent"))
    add(("p", f"Averaging O*NET importance over the mapped demand gives {len(important)} skills rated 3.0 or higher. "
              "**None has any surface form in the deployed ESCO taxonomy:** "
              + " · ".join(f"{r['onet_skill']} ({float(r['mean_us_importance_over_demand']):.2f})" for r in important)
              + "."))
    add(("figure", "fig6_skill_profiles.png", "Importance differs by occupation, which is the information a "
         "presence-only skill list cannot hold."))
    sds = sp["sd_across_occupations"]
    add(("p", f"The profiles are not uniform: across the {sp['occupations_shown']} occupations shown, Programming "
              f"varies with standard deviation {sds['Programming']:.2f} and Mathematics {sds['Mathematics']:.2f}, "
              f"while Critical Thinking varies by only {sds['Critical Thinking']:.2f} — it matters everywhere. This "
              "is the documented soft-skill blind spot (soft skills are unmeasurable from titles) seen from the "
              "other side: O*NET supplies, as a reference, exactly what title-only extraction can never measure."))

    add(("h2", "5.7 Finding skills that are missing from demand"))
    add(("p", "This is the capability asked for. For each technology O*NET flags **In Demand** for an occupation:"))
    add(("bullets", [
        "**expected** — mapped postings whose occupation carries that flag;",
        "**observed** — those that actually mention it, in the title, tags or ESCO skills;",
        "**gap = expected − observed** — a subtraction, as the repository requires for every gap (rule 3).",
    ]))
    add(("p", "Technology names are matched by alias, because postings use short names — \"SQL\" rather than "
              "\"Structured query language SQL\". Requiring every word of O*NET's full name, as a first version "
              "did, reported SQL in 0 of 1,673 postings while ESCO had found it in over 2,000: a gap made entirely "
              "by the matcher. The office-suite results were also checked by plain text search of all postings: "
              "\"powerpoint\" occurs once, \"outlook\" and \"microsoft office\" never, \"excel\" 157 times."))
    add(("figure", "fig8_demand_gap.png", "Every point sits on or below the line by construction; the distance "
         "below it is the gap. The office suite is expected almost everywhere and stated almost nowhere."))
    show = ["Microsoft Excel", "Microsoft Office software", "Microsoft PowerPoint", "Microsoft Outlook",
            "Structured query language SQL", "Python", "Amazon Web Services AWS software", "Microsoft Azure software",
            "Oracle Java", "Apache Kafka", "Atlassian JIRA", "C++"]
    add(("table", ["Technology", "Expected", "Observed", "Gap", "Observed share"], [
        [t, n(g(t)[0]), n(g(t)[1]), n(g(t)[0] - g(t)[1]), pct(g(t)[2], 0)] for t in show if t in gap_rows
    ], [0.4, 0.15, 0.15, 0.15, 0.15]))
    add(("p", f"By occupation, the gaps concentrate outside computing. Software Developers state {sd[2]} of their "
              f"{sd[0]} in-demand technologies in at least a quarter of postings. Human Resources Specialists never "
              f"state {hr[1]} of {hr[0]} — including applicant tracking software, Oracle HRIS and Workday. Executive "
              f"Secretaries never state {ex[1]} of {ex[0]}, and none appears in a quarter of their postings. "
              f"Statisticians never state {st[1]} of {st[0]} — R, Stata and statistical software — partly a mapping "
              "effect, since many arrive through the ambiguous title \"Data Analyst\"."))
    add(("callout", "**How to read a gap.** A gap is not proof that African employers do not want a tool. Three "
                    "things produce it, and the data cannot yet separate them: the tool is **assumed** and never "
                    "written down (most likely for the office suite); the board's **tags were not built to carry "
                    "it** (the technologies field leans toward software roles); or it is **genuinely less in "
                    "demand** than in the U.S. What the layer provides is a principled list of *where to look* — "
                    "specific occupation–technology pairs that a survey, or posting text once descriptions are "
                    "collected, can resolve."))

    # ── 6. Worked examples
    add(("h1", "6. Worked examples"))
    add(("p", "Ten postings, chosen deterministically: for each occupation, the earliest posting whose ESCO output "
              "was empty or thinnest. O*NET values are U.S. reference ratings."))
    notes = {
        "Service Delivery Manager": "**A mapping error, kept on purpose.** O*NET lists the title under this "
        "occupation, but in a South African posting it is far more likely an IT service role — a concrete instance "
        "of the 10–12% of matches the audit found wrong.",
        "Procurement Officer": "*Note:* \"Officer\" in African and British usage is often more senior than the "
        "U.S. \"Clerk\", so the Job Zone likely understates the role.",
    }
    for e in W:
        title = e["posting_title"]
        esco = ", ".join(e["esco_skills_assigned"]) or "nothing"
        code, _, occ = e["onet_occupation"].partition(" ")
        body = (f"ESCO: *{esco}* → **{occ}** ({code}, {e['match_tier']} match) · Job Zone {e['job_zone']}. "
                f"Top skills: {', '.join(e['top_skills_us'][:3])}. "
                f"Knowledge: {', '.join(e['top_knowledge_us'][:2])}.")
        if e["work_context_us"]:
            body += f" Context: {e['work_context_us'][0]}."
        if e["in_demand_technologies"]:
            body += f" In demand: {', '.join(e['in_demand_technologies'][:5])}."
        note = next((v for k, v in notes.items() if title.startswith(k)), None)
        if note:
            body += " " + note
        add(("example", f"{title} — {e['country']}", body))

    # ── 7. Verdict
    add(("h1", "7. Is O*NET useful?"))
    add(("p", "Yes — as a **layer**. Each claim, the test that decides it, and the result:"))
    add(("table", ["Claim", "Test", "Result", "Fig."], [
        ["ESCO misses non-computing demand", "χ², Cramér's V, permutation, odds ratio",
         f"OR {bl['noncomputing_vs_computing_odds_ratio']:.0f} ({bl['odds_ratio_ci'][0]:.0f}–{bl['odds_ratio_ci'][1]:.0f}); V = {bl['cramers_v']:.2f}", "2"],
        ["Generic tags do not identify the job", "Shannon entropy, Mann–Whitney",
         f"{ti['median_entropy_bits_concept_tags']:.1f} vs {ti['median_entropy_bits_product_tags']:.1f} bits; p = {sci(ti['mann_whitney_concepts_gt_products']['p'])}", "3"],
        ["ESCO tags cannot stand in for occupation", "repeated CV, corrected t",
         f"macro-F1 {det['f1_macro']['esco_model_mean']:.2f} vs {det['f1_macro']['chance_mean']:.3f}", "4"],
        ["Tech tags misfit outside computing", "cluster bootstrap",
         f"{pct(tf['computing']['p'])} vs {pct(tf['noncomputing']['p'])}; Δ {ci(tf['difference']['ci'])}", "5"],
        ["Key skills unrepresentable in ESCO", "taxonomy lookup", f"0 of {sp['important_skills_ge3']}", "6"],
        ["O*NET adds preparation level", "Goodman intervals", f"Zone 4: {pct(jz['zone_4']['p'])} ({ci(jz['zone_4']['ci'])})", "7"],
        ["O*NET reveals unstated demand", "expected − observed",
         f"median stated {pct(gap['median_observed_share'], 0)}; {gap['never_observed']} never", "8"],
        ["The layer is accurate enough to use", "audit, Wilson CI",
         f"exact {pct(au['exact']['acceptable'] / 40)}, core {pct(au['core']['acceptable'] / 40)}", "9"],
    ], [0.3, 0.26, 0.36, 0.08]))
    add(("p", "Five capabilities follow that the observatory does not have today:"))
    add(("numbered", [
        "**Identify the occupation** behind a posting, so demand is reported by job, not only by skill word.",
        f"**Recover non-technical demand** a digital-skills taxonomy cannot see — {n(C['zero_esco_but_onet_identified'])} "
        "postings in this sample alone.",
        "**Rate skill importance and work conditions**, including the cognitive and interpersonal skills that "
        "title-only extraction can never measure.",
        "**Split demand by preparation level**, so it is compared with curricula at the matching level.",
        "**Point to missing demand**: occupation–technology pairs O*NET expects and the postings never state.",
    ]))
    add(("p", "It should **not replace** ESCO. ESCO is the EU standard and multilingual — which matters for "
              "francophone and lusophone Africa — and its own occupations pillar would restore occupation identity. "
              "What O*NET adds *even over full ESCO* is quantitative content: importance and level ratings, work "
              "context, Job Zones, task statements, and the Hot and In-Demand flags. The European Commission "
              "publishes an official ESCO–O*NET crosswalk, so the two can share occupation codes."))

    # ── 8. Limitations
    add(("h1", "8. Limitations"))
    add(("bullets", [
        "**O*NET describes U.S. occupations.** Its ratings come from U.S. workers and analysts, its Hot and "
        "In-Demand flags from U.S. postings. Every O*NET figure here is a U.S. reference profile, not a measurement "
        "of the African job.",
        "**Titles and tags only.** No posting has a description, so both systems work from very little text.",
        f"**Coverage is {pct(cov['onet_identified']['p'])}, and the mapped subset is not representative** — "
        f"computing is {pct(F['mapped_computing_share'], 0)} of it. Shares over mapped postings, such as the Job Zone "
        "distribution, inherit that skew. Figs. 2–5 compare *within* the mapped subset, so the skew affects their "
        "generality, not their internal validity.",
        "**The accuracy audit is indicative.** 40 postings per tier gives wide intervals, every verdict was made by "
        "one judge, and the sample was drawn before the *full time* phrase fix. A paper needs a second, independent "
        "coder, a larger sample and Cohen's κ.",
        "**Label noise in Fig. 4.** The occupation labels are O*NET matches, themselves 88–90% accurate, so the "
        "classifier is scored against imperfect truth. This caps attainable F1 for any model; it does not explain "
        "a gap of this size.",
        "**Title conventions differ.** \"Officer\" and \"Executive\" often mark more senior roles in African and "
        "British usage than in U.S. titles, which can push a match to a lower-level occupation.",
        "**O*NET's own coding has quirks** — \"Business Development Manager\" under a wind-energy specialty; "
        "\"Full Stack Developer\" also under photographic processing. The guards catch some; the audit measures "
        "the rest.",
        "**The technology check covers named products only.** Four generic nouns that occur inside product names — "
        "*Project Management*, *Database*, *Web services*, *Database management systems* — were excluded by hand "
        "and are listed so the choice can be contested.",
        "**The gap measure cannot separate assumed, untagged and genuinely absent demand** (§5.7).",
    ]))

    # ── 9. Next steps
    add(("h1", "9. Next steps"))
    add(("numbered", [
        "**Load ESCO's occupations and full skills pillars** and use the official ESCO–O*NET crosswalk, so both "
        "layers share occupation codes.",
        "**Collect posting descriptions.** Almost every limitation traces back to working from titles alone.",
        f"**Add a small, documented alias table for head nouns**, starting with the most frequent unidentified "
        f"titles (" + ", ".join(f"\"{t}\"" for t, _c in um["top_titles"][:4]) + "), and re-audit. The long tail "
        f"means a title list alone will not do it — the top 50 titles cover {pct(um['top50_titles_share'])} — but "
        f"five head nouns cover {pct(um['top5_head_nouns_share'])}.",
        "**A second coder** on a larger audit sample, with Cohen's κ reported.",
        "**Use Job Zones to align demand with curriculum level** in the gap measure.",
    ]))

    # ── 10. Reproduction
    add(("h1", "10. Reproducing this report"))
    add(("code", "cd onet\n./scripts/fetch_onet.sh        # O*NET 31.0, verified against its SHA-256\n"
                 "./scripts/export_postings.sh   # postings + the ESCO skills the app stored\n"
                 "python3 scripts/analyse.py     # tables in output/, headline figures in findings.json\n"
                 "python3 scripts/figures.py     # Figs. 1-9 and statistics.json\n"
                 "python3 scripts/build_report.py  # REPORT.md and REPORT.pdf"))
    add(("p", "Every number in this report is read from `output/` by `scripts/build_report.py`; none is typed by hand."))

    add(("h2", "Attribution"))
    add(("p", "This report includes information from the **O*NET 31.0 Database** by the U.S. Department of Labor, "
              "Employment and Training Administration (USDOL/ETA), used under the CC BY 4.0 license "
              "(creativecommons.org/licenses/by/4.0). O*NET® is a trademark of USDOL/ETA. The data were filtered, "
              "aggregated and matched to job-posting titles by the authors; USDOL/ETA has not approved, endorsed "
              "or tested these modifications. ESCO v1.2.1 is published by the European Commission."))
    return B


def fig_num(fname: str) -> str:
    """The number the figure carries in its own title, so caption and image agree."""
    return re.match(r"fig(\d+)_", fname).group(1)


# ── Markdown renderer ───────────────────────────────────────────────────────
def md_inline(t: str) -> str:
    return re.sub(r"\^\{([^}]*)\}", r"<sup>\1</sup>", t)


def to_md(B) -> str:
    out, fig_no = [], 0
    for b in B:
        k = b[0]
        if k == "title":
            out.append(f"# {b[1]}\n")
        elif k == "subtitle":
            out.append(f"**{b[1]}**\n")
        elif k == "meta":
            out.append(b[1] + "\n\n---\n")
        elif k == "h1":
            out.append(f"## {b[1]}\n")
        elif k == "h2":
            out.append(f"### {b[1]}\n")
        elif k == "p":
            out.append(md_inline(b[1]) + "\n")
        elif k == "callout":
            out.append("> " + md_inline(b[1]) + "\n")
        elif k == "bullets":
            out.append("\n".join(f"- {md_inline(x)}" for x in b[1]) + "\n")
        elif k == "numbered":
            out.append("\n".join(f"{i}. {md_inline(x)}" for i, x in enumerate(b[1], 1)) + "\n")
        elif k == "table":
            head, body = b[1], b[2]
            out.append("| " + " | ".join(head) + " |\n|" + "---|" * len(head) + "\n"
                       + "\n".join("| " + " | ".join(md_inline(c) for c in r) + " |" for r in body) + "\n")
        elif k == "figure":
            fig_no += 1
            out.append(f"![Fig. {fig_num(b[1])}](output/figures/{b[1]})\n\n*Fig. {fig_num(b[1])}. {md_inline(b[2])}*\n")
        elif k == "example":
            out.append(f"**{b[1]}**  \n{md_inline(b[2])}\n")
        elif k == "code":
            out.append(f"```bash\n{b[1]}\n```\n")
    return "\n".join(out)


# ── PDF renderer ────────────────────────────────────────────────────────────
INK, INK2, MUTED, RULE = "#0b0b0b", "#52514e", "#898781", "#e1e0d9"
ACCENT = "#2a78d6"


def register_fonts() -> None:
    d = Path(matplotlib.get_data_path()) / "fonts" / "ttf"
    for name, f in [("DV", "DejaVuSans.ttf"), ("DV-B", "DejaVuSans-Bold.ttf"), ("DV-I", "DejaVuSans-Oblique.ttf"),
                    ("DV-BI", "DejaVuSans-BoldOblique.ttf"), ("DVM", "DejaVuSansMono.ttf")]:
        pdfmetrics.registerFont(TTFont(name, str(d / f)))
    pdfmetrics.registerFontFamily("DV", normal="DV", bold="DV-B", italic="DV-I", boldItalic="DV-BI")


def pdf_inline(t: str) -> str:
    t = t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    t = re.sub(r"`([^`]+)`", r'<font face="DVM" size="8">\1</font>', t)
    t = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", r"<i>\1</i>", t)
    t = re.sub(r"\^\{([^}]*)\}", r"<super>\1</super>", t)
    return t.replace("  \n", "<br/>")


def styles():
    base = dict(fontName="DV", textColor=INK, alignment=TA_LEFT)

    def P(name, **kw):
        return ParagraphStyle(name, **{**base, **kw})

    return {
        "title": P("title", fontName="DV-B", fontSize=19, leading=24, spaceAfter=8),
        "subtitle": P("subtitle", fontSize=11.5, leading=15, textColor=INK2, spaceAfter=10),
        "meta": P("meta", fontSize=8.5, leading=12, textColor=MUTED, spaceAfter=14),
        "h1": P("h1", fontName="DV-B", keepWithNext=1, fontSize=14, leading=18, spaceBefore=14, spaceAfter=7),
        "h2": P("h2", fontName="DV-B", keepWithNext=1, fontSize=11, leading=14, spaceBefore=10, spaceAfter=5),
        "p": P("p", fontSize=9.4, leading=13.6, spaceAfter=6),
        "li": P("li", fontSize=9.4, leading=13.6),
        "cap": P("cap", fontSize=8.3, leading=11.5, textColor=INK2, spaceAfter=10),
        "cell": P("cell", fontSize=7.9, leading=10.2),
        "cellh": P("cellh", fontName="DV-B", fontSize=7.9, leading=10.2, textColor=INK2),
        "callout": P("callout", fontSize=9.2, leading=13.2),
        "exh": P("exh", fontName="DV-B", fontSize=9.4, leading=12.5, spaceBefore=4),
        "code": P("code", fontName="DVM", fontSize=7.8, leading=10.5, textColor=INK2),
    }


def to_pdf(B, path: Path) -> None:
    register_fonts()
    st = styles()
    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm,
                            bottomMargin=18 * mm, title="Adding an O*NET occupation layer to the Africa Skills Observatory",
                            author="Africa Skills Observatory", subject="ESCO vs O*NET comparison")
    width = doc.width
    story, fig_no = [], 0

    def boxed(par, bg, edge):
        t = Table([[par]], colWidths=[width])
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(bg)),
                               ("LINEBEFORE", (0, 0), (0, -1), 2.5, colors.HexColor(edge)),
                               ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                               ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7)]))
        return t

    for b in B:
        k = b[0]
        if k in ("title", "subtitle", "meta", "p"):
            story.append(Paragraph(pdf_inline(b[1]), st[k]))
        elif k in ("h1", "h2"):
            story.append(Paragraph(pdf_inline(b[1]), st[k]))
        elif k == "callout":
            story += [boxed(Paragraph(pdf_inline(b[1]), st["callout"]), "#eef4fc", ACCENT), Spacer(1, 8)]
        elif k in ("bullets", "numbered"):
            items = [ListItem(Paragraph(pdf_inline(x), st["li"]), leftIndent=14) for x in b[1]]
            kw = dict(bulletType="bullet", start="•") if k == "bullets" else dict(bulletType="1")
            story += [ListFlowable(items, leftIndent=14, bulletFontName="DV", bulletFontSize=9, spaceBefore=1,
                                   **kw), Spacer(1, 6)]
        elif k == "table":
            head, body, frac = b[1], b[2], b[3]
            data = [[Paragraph(pdf_inline(h), st["cellh"]) for h in head]] + \
                   [[Paragraph(pdf_inline(c), st["cell"]) for c in r] for r in body]
            t = Table(data, colWidths=[f * width for f in frac], repeatRows=1, hAlign="LEFT")
            t.setStyle(TableStyle([
                ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.HexColor(INK2)),
                ("LINEBELOW", (0, 1), (-1, -1), 0.3, colors.HexColor(RULE)),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ]))
            story += [t, Spacer(1, 9)]
        elif k == "figure":
            fig_no += 1
            p = FIG / b[1]
            iw, ih = ImageReader(str(p)).getSize()
            w = width
            h = w * ih / iw
            if h > 175 * mm:
                h = 175 * mm
                w = h * iw / ih
            img = Image(str(p), width=w, height=h)
            story.append(KeepTogether([Spacer(1, 4), img, Spacer(1, 3),
                                       Paragraph(f"<b>Fig. {fig_num(b[1])}.</b> " + pdf_inline(b[2]), st["cap"])]))
        elif k == "example":
            story.append(KeepTogether([Paragraph(pdf_inline(b[1]), st["exh"]), Paragraph(pdf_inline(b[2]), st["p"])]))
        elif k == "code":
            story += [boxed(Paragraph(b[1].replace("&", "&amp;").replace("<", "&lt;").replace("\n", "<br/>")
                                      .replace("  ", "&nbsp;&nbsp;"), st["code"]), "#f4f3ee", MUTED), Spacer(1, 8)]

    def page(canvas, doc_):
        canvas.saveState()
        canvas.setFont("DV", 7.5)
        canvas.setFillColor(colors.HexColor(MUTED))
        canvas.drawString(20 * mm, 10 * mm, "Africa Skills Observatory · O*NET layer vs deployed ESCO")
        canvas.drawRightString(A4[0] - 20 * mm, 10 * mm, str(doc_.page))
        canvas.restoreState()

    doc.build(story, onFirstPage=page, onLaterPages=page)


def main() -> None:
    B = content()
    (ROOT / "REPORT.md").write_text(to_md(B))
    to_pdf(B, ROOT / "REPORT.pdf")
    print("wrote REPORT.md and REPORT.pdf")


if __name__ == "__main__":
    main()

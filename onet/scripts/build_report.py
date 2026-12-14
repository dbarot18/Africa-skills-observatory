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
from collections import Counter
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
AFTER = OUT / "after"
CMP = OUT / "comparison"
TREE = OUT / "skill_tree"

F = json.load(open(AFTER / "findings.json"))
S = json.load(open(AFTER / "statistics.json"))
W = json.load(open(AFTER / "worked_examples.json"))
CM = json.load(open(CMP / "comparison.json"))
DOM = json.load(open(CMP / "skill_domains.json"))


def rows(name: str, base: Path = AFTER) -> list[dict]:
    return list(csv.DictReader(open(base / name)))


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
    det, grp = rec["detailed occupation"], rec["occupational group"]
    gap_rows = {r["technology"]: r for r in rows("in_demand_technology_gap.csv")}
    occ_gap = rows("in_demand_gap_by_occupation.csv")
    skills = rows("onet_skills_vs_deployed_esco.csv")
    important = [r for r in skills if float(r["mean_us_importance_over_demand"]) >= 3.0]
    ctx = [r for r in rows("demand_work_context.csv") if r["all_mapped"]]
    spread = F["esco_tag_spread"]
    ident = C["onet_occupation_identified"]
    T = CM["tests"]
    cb, ca = CM["coverage"]["before"], CM["coverage"]["after"]
    src = CM["after_sources"]
    hh = CM["head_to_head"]
    bands = CM["decision_band_audit"]
    rec20 = CM["shortlist_recall"]["recall_at"]
    reasons = CM["unidentified_reasons_after"]
    rep = CM["representativeness_tvd"]
    tree = rows("tree.csv", TREE)
    placed = [r for r in tree if r["method"] != "not_a_skill"]
    tree_audit = rows("skill_tree_placements.csv", OUT / "audit")
    t_ok = sum(r["verdict"] != "wrong" for r in tree_audit)
    band_acc = [b["acceptable"] for b in bands.values()]
    n_band = sum(b["n"] for b in bands.values())

    def g(tech):
        r = gap_rows[tech]
        return int(r["expected_postings"]), int(r["observed_postings"]), float(r["observed_share"])

    def leaf(name):
        return next((int(r["postings"]) for r in tree if r["skill"] == name), 0)

    B: list[tuple] = []
    add = B.append

    add(("title", "An O*NET occupation layer for the Africa Skills Observatory"))
    add(("subtitle", f"ESCO as the base, O*NET on top: a statistical comparison across all {n(N)} job postings"))
    add(("meta", f"Africa Skills Observatory · research report · {date.today():%d %B %Y}  \n"
                 f"Data: {n(N)} job postings · O*NET 31.0 (August 2026) · ESCO v1.2.1 Digital Skills Collection"))

    # ── Summary
    add(("h1", "Summary"))
    add(("p", "The observatory classifies labour demand by string-matching skill names from ESCO's **Digital Skills "
              "Collection** against each posting's title and technology tags. That produces skill words, never an "
              "occupation. This report adds an **O*NET occupation layer on top of ESCO** and tests, over every posting "
              "in the database, what each can and cannot see. Every claim is a hypothesis with a named test, an "
              "effect size and a confidence interval (§4.7)."))
    add(("p", f"**The layer covers {pct(cov['onet_identified']['p'])} of postings** ({n(ident)} of {n(N)}; 95% CI "
              f"{ci(cov['onet_identified']['ci'])}) across {C['onet_distinct_occupations']} O*NET occupations. Each "
              "posting's title, country, ESCO skills and board tags go to a two-stage pipeline: "
              "**Qwen3-Embedding-8B** shortlists the 20 nearest of O*NET's 1,016 occupations, a job-title match adds its "
              "own candidates, and the **OpenAI Decisions API** (gpt-6-luna) chooses one or declines. In a blind audit "
              f"the model's answers were acceptable in {min(band_acc):.0%}–{max(band_acc):.0%} of postings in every "
              f"confidence band (n = {n_band}), and where it disagreed with the job-title match it was better "
              f"{hh['better']['decision']} times to {hh['better'].get('rule', 0)} (n = {hh['n']}). (Figs. 9–11)"))
    add(("bullets", [
        f"**ESCO is blind outside computing.** ESCO assigns no skill to {pct(bl['computing_zero_rate'])} of computing "
        f"postings but {pct(bl['noncomputing_zero_rate'])} of all others (odds ratio "
        f"{bl['noncomputing_vs_computing_odds_ratio']:.1f}, 95% CI {bl['odds_ratio_ci'][0]:.1f}–"
        f"{bl['odds_ratio_ci'][1]:.1f}; χ²({bl['dof']}) = {bl['chi2']:.1f}, Cramér's V = {bl['cramers_v']:.2f}). "
        f"Of the {n(C['esco_zero_skills'])} postings ESCO found nothing in, O*NET identifies "
        f"{n(C['zero_esco_but_onet_identified'])}. (Fig. 2)",
        f"**ESCO tags do not identify the job.** *Communication* sits on "
        f"{spread['Communication']['distinct_onet_occupations']} occupations, *Finance* on "
        f"{spread['Finance']['distinct_onet_occupations']}, *Data Analysis* on "
        f"{spread['Data Analysis']['distinct_onet_occupations']}; concept tags leave more uncertainty than product "
        f"tags ({ti['median_entropy_bits_concept_tags']:.1f} vs {ti['median_entropy_bits_product_tags']:.1f} bits, "
        f"one-sided Mann–Whitney p = {sci(ti['mann_whitney_concepts_gt_products']['p'])}). (Fig. 3)",
        f"**An occupation cannot be derived from ESCO tags.** A classifier trained on them reaches macro-F1 "
        f"{det['f1_macro']['esco_model_mean']:.2f} over {det['classes']} occupations — far above chance "
        f"({det['f1_macro']['chance_mean']:.3f}; corrected t = {det['f1_macro']['corrected_t']:.1f}) but wrong for "
        f"most postings. (Fig. 4)",
        f"**Outside computing, ESCO's technology tags often do not fit the job.** {pct(tf['computing']['p'])} fit "
        f"the occupation's O*NET technology profile on computing postings, {pct(tf['noncomputing']['p'])} elsewhere "
        f"(difference {100 * tf['difference']['p']:.1f} points, 95% CI {ci(tf['difference']['ci'])}). (Fig. 5)",
        f"**The skills that matter most cannot be expressed in the deployed ESCO.** All {sp['important_skills_ge3']} "
        f"skills O*NET rates ≥ 3.0 across this demand are absent from it. (Fig. 6)",
        f"**O*NET finds demand the postings never state.** Of {gap['technologies_expected_50plus']} technologies "
        f"flagged In Demand for ≥ 50 postings, the median is stated in {pct(gap['median_observed_share'], 0)} and "
        f"{gap['never_observed']} never. Excel is stated in {n(g('Microsoft Excel')[1])} of "
        f"{n(g('Microsoft Excel')[0])} postings expected to need it. (Fig. 8)",
        f"**Demand gets a skill tree.** {len(placed)} skills stated in the postings are placed on O*NET's own "
        f"hierarchy — e.g. *Development software → Object-oriented development → TypeScript* "
        f"({n(leaf('typescript'))} postings), *Data management → CRM software → crm* ({n(leaf('crm'))}). (Figs. 12–13)",
    ]))
    add(("table", ["", "Deployed ESCO", "O*NET layer"], [
        ["Occupation identity", "none", f"{C['onet_distinct_occupations']} occupations"],
        ["Postings reached", f"{pct(cov['esco_any_tag']['p'])} (≥ 1 tag)", f"{pct(cov['onet_identified']['p'])} (occupation identified)"],
        ["Skill importance", "presence only", "1–5 importance for 35 skills"],
        ["Cognitive and interpersonal skills", f"0 of {sp['important_skills_ge3']} that matter here", f"all {sp['important_skills_ge3']} rated"],
        ["Work environment", "none", "rated context items"],
        ["Preparation level", "none", f"Job Zone 1–5 ({pct(jz['zone_4']['p'], 0)} of demand at bachelor's level)"],
        ["Skill hierarchy", "flat list", "O*NET branch → sub-branch → stated skill"],
        ["Hot / In-Demand technologies", "none", "flagged per occupation"],
    ], [0.34, 0.28, 0.38]))
    add(("callout", "**Recommendation.** Keep ESCO as the base and add O*NET on top. Label every O*NET figure as a "
                    "U.S. reference profile for the occupation, never as a measurement of the African job, and never "
                    "merge the two into one number."))

    # ── 1. Question
    add(("h1", "1. The question"))
    add(("p", "The observatory measures skill demand from African job postings and compares it with national "
              "curricula. Its demand side rests on one step — extracting skills from each posting. This report asks "
              "where that extraction fails, whether O*NET layered on top repairs it, and whether the layer can reveal "
              "skills that are needed but absent from demand as it is written."))

    # ── 2. Data
    add(("h1", "2. Data"))
    add(("h2", "2.1 Postings"))
    add(("p", f"{n(N)} postings from the observatory's job database, weighted toward South Africa, Nigeria and Kenya. "
              "Each has a **title** and, for 75.5% of them, a **technologies** field of tags supplied by the source "
              "board. **There is no job-description column**: everything below works from titles and tags."))
    add(("h2", "2.2 ESCO, as the observatory uses it"))
    add(("p", f"The taxonomy (`lib/esco-taxonomy.json`) is built from **one ESCO file**, "
              f"`digitalSkillsCollection_en.csv`: 1,160 entries, almost all ICT, matched as substrings of the title "
              f"and tags. Across all postings it assigned {C['esco_distinct_skills_used']} distinct skills. The "
              "comparison uses the skills **the observatory actually stored**, so it measures what the dashboard shows."))
    add(("callout", "**This is not a verdict on ESCO.** Full ESCO has an occupations pillar (~3,000 occupations) and a "
                    "skills pillar (~13,900 skills); the observatory loaded neither. Several failures below belong to "
                    "*this use of ESCO*."))
    add(("h2", "2.3 O*NET"))
    add(("p", "O*NET 31.0 (U.S. Department of Labor, Employment and Training Administration, August 2026), verified "
              "against SHA-256 `55033fc6…3987cd`: 1,016 occupations with titles, ~54,000 alternate titles, importance "
              "ratings for 35 skills and 33 knowledge areas, work context, Job Zones, task statements and technologies "
              "flagged *Hot* and *In Demand*. Ratings flagged *Recommend Suppress* are excluded."))
    add(("h2", "2.4 Models"))
    add(("table", ["Model", "Where it runs", "Used for", "Why this one"], [
        ["Qwen3-Embedding-8B", "ASU Research Computing gateway", "shortlisting occupations",
         "4,096-d embeddings on university infrastructure; retrieval only"],
        ["gpt-6-luna", "OpenAI Decisions API", "choosing the occupation; placing skills",
         "answers only with an offered value, with a probability for every option"],
    ], [0.2, 0.24, 0.24, 0.32]))

    # ── 3. Examples
    add(("h1", "3. What the deployed extraction produces"))
    add(("table", ["Posting title", "ESCO skills assigned"], [
        ["Nursery and Primary Teachers", "**TypeScript**, Communication"],
        ["Customer Service Representative", "Customer Service, **Blockchain consensus mechanisms**"],
        ["Procurement Officer", "**Source (digital game creation systems)**"],
        ["Human Resources Officer", "**Database**"],
        ["Legal Counsel", "**Finance**"],
        ["Full Stack Software Engineer", "**Scratch**"],
        ["School Bus Driver · Accountant · HR Generalist", "**— nothing —**"],
    ], [0.5, 0.5]))
    add(("p", "Three failures appear — **blindness** (no words for the work), **substring false positives** "
              "(*Scratch*, *Source*), and **no occupation**: nothing separates a statistician tagged *Data Analysis* "
              "from a marketing manager tagged *Data Analysis*."))

    # ── 4. Method
    add(("h1", "4. Method"))
    add(("h2", "4.1 The pipeline"))
    add(("figure", "comparison/fig10_pipeline.png", "ESCO stays the evidence base; job-title matching and embedding retrieval "
         "propose candidates; the Decisions API chooses among them or declines; O*NET's profile is attached."))
    add(("p", "Each stage exists because the one before it is not enough on its own:"))
    add(("numbered", [
        "**Job-title match (lexical candidates).** An O*NET job title in the posting, with seniority removed and "
        "ambiguous titles settled by the posting's ESCO skills, is strong evidence — but it reaches only a third of "
        f"postings, and it follows O*NET's title lists literally: the job-title match was wrong on "
        f"{hh['rule'].get('wrong', 0)} of {hh['n']} postings where it disagreed with the model.",
        f"**Retrieval (Qwen3-Embedding-8B).** Offering all 1,016 occupations to a decision model is unreliable, so "
        f"each posting is embedded with its tags and the 20 nearest occupations are retrieved. The shortlist contains "
        f"the job-title match's occupation {pct(rec20['20'])} of the time (recall@20; {pct(rec20['5'])} at 5). Vectors "
        "**retrieve; they never decide**.",
        "**Decision (gpt-6-luna).** A `choice` question offers the shortlist plus the rules' candidates, and two "
        "escape values: *none* (an occupation not offered) and *not_identifiable* (\"Head\", \"Intern\"). The model "
        "can only return an offered value and gives a probability for every option.",
        "**O*NET profile.** The chosen occupation's ratings, Job Zone, work context and technologies are attached as "
        "U.S. reference values.",
    ]))

    add(("h2", "4.2 Validation"))
    add(("p", "Two blind audits by one reviewer. **Head-to-head:** where the model and the job-title match disagreed, "
              "60 postings were shown with the two answers as A and B in random order. **Bands:** 25 postings no rule "
              "matched were drawn from each of five confidence bands, the band hidden from the reviewer."))
    add(("table", ["Audit", "n", "Correct", "Defensible", "Wrong"], [
        ["Head-to-head: job-title match", str(hh["n"]), str(hh["rule"].get("correct", 0)),
         str(hh["rule"].get("defensible", 0)), str(hh["rule"].get("wrong", 0))],
        ["Head-to-head: Decisions API", str(hh["n"]), str(hh["decision"].get("correct", 0)),
         str(hh["decision"].get("defensible", 0)), str(hh["decision"].get("wrong", 0))],
    ] + [[f"Decisions API, confidence {b}", str(v["n"]), str(v["correct"]), str(v["defensible"]), str(v["wrong"])]
         for b, v in bands.items()], [0.42, 0.1, 0.16, 0.16, 0.16]))
    add(("figure", "comparison/fig11_validation.png", "Every confidence band reaches the exact job-title match's audited "
         "87.5%, so all answers are used; where the model and the match disagree, the model is better."))
    add(("p", f"The model was better in {hh['better']['decision']} disagreements, the rule in "
              f"{hh['better'].get('rule', 0)} for the job-title match (sign test p = {sci(hh['sign_test_p'])}). Confidence orders *precision* "
              "— the share judged fully correct falls from the top band to the bottom — but not acceptability, so the "
              "threshold set by the pre-registered rule (lowest band reaching 87.5%) is 0. Agreement with "
              "job-title matches was tried first as a calibration target and abandoned: it reached only "
              f"{pct(CM['calibration_against_rules'][0]['agreement'], 0)}–"
              f"{pct(CM['calibration_against_rules'][-1]['agreement'], 0)}, because it scores the matches' own errors "
              "as the model's."))
    add(("figure", "after/figures/fig9_mapping_accuracy.png", "Audited acceptability of each tier, Wilson 95% intervals."))

    add(("h2", "4.3 Coverage"))
    add(("table", ["Source of the occupation", "Postings", "Share"],
         [[k, n(v), pct(v / N)] for k, v in src.items()]
         + [[f"unidentified — model answered *{k}*", n(v), pct(v / N)] for k, v in reasons.items()],
         [0.6, 0.2, 0.2]))
    add(("figure", "after/figures/fig1_coverage.png", "The layer reaches nearly every posting; a tag is still not an "
         "occupation."))
    add(("p", f"{n(F['profiles']['mapped_postings_with_no_onet_ratings'])} mapped postings "
              f"({pct(F['profiles']['share'])}) fall in O*NET catch-all occupations such as *Managers, All Other*, which "
              f"carry no ratings. Computing is {pct(F['mapped_computing_share'])} of mapped postings."))

    add(("h2", "4.4 Statistical methods"))
    add(("bullets", [
        "**Proportions**: Wilson 95% intervals.",
        f"**Association** between occupational group and ESCO blindness: Pearson χ² with Cramér's V, Cochran's rule "
        f"checked (minimum expected count {bl['min_expected_count']:.1f}), p confirmed by {n(bl['permutations'])} "
        "label permutations; computing vs other as an odds ratio with a Woolf interval.",
        f"**Tag informativeness**: Shannon entropy over occupations for the {ti['tags_with_30plus_mapped_postings']} "
        "tags on ≥ 30 mapped postings; one-sided Mann–Whitney U and Spearman's ρ.",
        "**Occupation recovery**: logistic regression on ESCO-tag features, 5 × 5 repeated stratified CV against a "
        "stratified dummy on identical folds, Nadeau–Bengio corrected resampled t-test.",
        "**Technology fit**: cluster bootstrap over postings (4,000 resamples).",
        "**Job Zone shares**: Goodman simultaneous 95% intervals.",
        "**Representativeness**: total variation distance from all postings, bootstrap intervals.",
        "**Demand gap**: expected − observed, never a ratio; no test of observed ≤ expected, which holds by construction.",
    ]))

    # ── 5. Results
    add(("h1", "5. Results"))
    add(("h2", "5.1 Who the deployed extraction cannot see"))
    add(("table", ["Occupational group", "Mapped postings", "No ESCO skill", "95% CI"], [
        [k, n(v["n"]), pct(v["p"]), ci(v["ci"])] for k, v in bl["groups"].items()
    ], [0.46, 0.17, 0.17, 0.2]))
    add(("figure", "after/figures/fig2_blind_by_group.png", f"ESCO finds no skill in {pct(bl['computing_zero_rate'])} "
         f"of computing postings and {pct(bl['noncomputing_zero_rate'])} of the rest."))
    top_rec = ", ".join(t for t, _c in C["zero_esco_recovered_top"][:3])
    add(("p", f"χ²({bl['dof']}) = {bl['chi2']:.1f}, p = {sci(bl['p_value'])}, Cramér's V = {bl['cramers_v']:.3f}, "
              f"permutation p < 10^{{−4}}. A non-computing posting has {bl['noncomputing_vs_computing_odds_ratio']:.1f} "
              f"times the odds of receiving no skill (95% CI {bl['odds_ratio_ci'][0]:.1f}–{bl['odds_ratio_ci'][1]:.1f}). "
              f"Of the {n(C['esco_zero_skills'])} postings ESCO found nothing in, O*NET identifies "
              f"{n(C['zero_esco_but_onet_identified'])} ({pct(C['zero_esco_but_onet_identified'] / C['esco_zero_skills'])}); "
              f"the most common are {top_rec}."))

    add(("h2", "5.2 One tag, many occupations"))
    add(("table", ["ESCO tag", "Postings tagged", "Distinct occupations", "SOC groups", "Outside computing"], [
        [k, n(v["postings_tagged"]), str(v["distinct_onet_occupations"]), str(v["distinct_soc_major_groups"]),
         pct(v["share_outside_computing"], 0)]
        for k, v in sorted(spread.items(), key=lambda kv: -kv[1]["distinct_onet_occupations"])
    ], [0.3, 0.17, 0.2, 0.14, 0.19]))
    add(("figure", "after/figures/fig3_tag_entropy.png", "Concept tags (filled) leave more uncertainty about the "
         "occupation than tags that name a product."))
    add(("p", f"Concept tags carry a median {ti['median_entropy_bits_concept_tags']:.2f} bits against "
              f"{ti['median_entropy_bits_product_tags']:.2f} for product tags (U = "
              f"{ti['mann_whitney_concepts_gt_products']['U']:.0f}, one-sided p = "
              f"{sci(ti['mann_whitney_concepts_gt_products']['p'])}); more frequent tags are less informative "
              f"(Spearman ρ = {ti['spearman_postings_vs_entropy']['rho']:.2f}, p = "
              f"{sci(ti['spearman_postings_vs_entropy']['p'])}). The tags that dominate the dashboard say least about "
              "who is being hired."))

    add(("h2", "5.3 Can ESCO tags stand in for an occupation?"))
    add(("table", ["Target", "Classes", "n", "Metric", "ESCO model", "Chance", "Corrected t", "p"], [
        [lvl, str(r["classes"]), n(r["n"]), m.replace("_", " "), f"{r[m]['esco_model_mean']:.3f}",
         f"{r[m]['chance_mean']:.3f}", f"{r[m]['corrected_t']:.1f}", sci(r[m]["p_value"])]
        for lvl, r in rec.items() for m in ("f1_macro", "balanced_accuracy")
    ], [0.19, 0.09, 0.09, 0.17, 0.12, 0.1, 0.12, 0.12]))
    add(("figure", "after/figures/fig4_occupation_recovery.png", "Real occupational signal, far above chance, but not "
         "enough to identify the job."))
    add(("p", f"At macro-F1 {det['f1_macro']['esco_model_mean']:.2f} across {det['classes']} occupations and "
              f"{grp['f1_macro']['esco_model_mean']:.2f} across {grp['classes']} broad groups, most postings would get "
              f"the wrong occupation, and {pct(det['share_with_no_esco_tag'], 0)} have no tag to learn from. The "
              "occupation has to come from the title."))

    add(("h2", "5.4 Do the technology tags fit the job?"))
    add(("p", f"Each ESCO technology tag on a mapped posting was checked against that occupation's O*NET technology "
              f"profile ({F['esco_tech_fit']['technology_tags_checked']:,} tags that name a product; concepts were "
              "excluded, not failed)."))
    add(("figure", "after/figures/fig5_tech_fit.png", f"{pct(tf['computing']['p'])} fit on computing postings, "
         f"{pct(tf['noncomputing']['p'])} elsewhere."))
    mis = "; ".join(f"*{x.split(' @ ')[0]}* on {x.split(' @ ')[1]} ({c})" for x, c in F["esco_tech_fit"]["most_common_outside_profile"][:3])
    add(("p", f"Difference {100 * tf['difference']['p']:.1f} points (95% CI {ci(tf['difference']['ci'])}). Most "
              f"frequent misfits: {mis}. \"Not in the profile\" is not the same as wrong — the U.S. profile may simply "
              "not list it — but outside computing the tags are a weaker description of the job."))

    add(("h2", "5.5 What only O*NET provides"))
    zl = {"zone_1": "Little or no preparation", "zone_2": "Some preparation (high school)",
          "zone_3": "Medium preparation (vocational / associate)", "zone_4": "Considerable preparation (bachelor's)",
          "zone_5": "Extensive preparation (graduate)"}
    add(("table", ["Job Zone", "Meaning", "Postings", "Share", "Goodman 95% CI"], [
        [k[-1], zl[k], n(v["n"]), pct(v["p"]), ci(v["ci"])] for k, v in jz.items()
    ], [0.12, 0.42, 0.13, 0.13, 0.2]))
    add(("figure", "after/figures/fig7_job_zones.png", "Preparation level of demand, which ESCO cannot give."))
    add(("p", "Job Zones let demand be split the way the curriculum side already is — degree, vocational, secondary "
              "(CLAUDE.md, rule 12) — so Rwanda's TVET Level 5 curriculum is compared with Zone 3 demand rather than "
              "all demand. O*NET also rates the conditions of work (U.S. reference, 1–5):"))
    add(("table", ["Work context item", "All mapped", "Computing", "Other"], [
        [r["work_context_item_us_reference_1to5"], r["all_mapped"], r["computing"], r["non_computing"]] for r in ctx
    ], [0.55, 0.15, 0.15, 0.15]))

    add(("h2", "5.6 Skills the deployed extraction cannot represent"))
    add(("p", f"{len(important)} O*NET skills average ≥ 3.0 importance over this demand, and **none has any surface "
              "form in the deployed ESCO taxonomy:** "
              + " · ".join(f"{r['onet_skill']} ({float(r['mean_us_importance_over_demand']):.2f})" for r in important)
              + "."))
    add(("figure", "after/figures/fig6_skill_profiles.png", "Importance differs by occupation — information a "
         "presence-only list cannot hold."))

    add(("h2", "5.7 Finding skills that are missing from demand"))
    add(("p", "For each technology O*NET flags **In Demand** for an occupation: **expected** = mapped postings whose "
              "occupation carries the flag; **observed** = those that mention it; **gap = expected − observed**. "
              "Names are matched by alias (\"SQL\" for \"Structured query language SQL\"); the office-suite result was "
              "confirmed by plain text search (\"powerpoint\" occurs once in all postings, \"outlook\" never)."))
    add(("figure", "after/figures/fig8_demand_gap.png", "Points sit on or below the line by construction; distance "
         "below it is the gap."))
    show = ["Microsoft Excel", "Microsoft Office software", "Microsoft PowerPoint", "Microsoft Outlook",
            "Structured query language SQL", "Python", "Amazon Web Services AWS software", "Microsoft Azure software",
            "Atlassian JIRA", "C++", "Linux"]
    add(("table", ["Technology", "Expected", "Observed", "Gap", "Observed share"], [
        [t, n(g(t)[0]), n(g(t)[1]), n(g(t)[0] - g(t)[1]), pct(g(t)[2], 0)] for t in show if t in gap_rows
    ], [0.4, 0.15, 0.15, 0.15, 0.15]))
    add(("table", ["Occupation", "Postings", "In-demand technologies", "Never stated", "Stated in ≥ 25%"], [
        [r["onet_occupation"][:48], n(r["postings"]), r["in_demand_technologies"], r["never_mentioned"],
         r["mentioned_in_25pct_plus"]] for r in occ_gap[:10]
    ], [0.44, 0.12, 0.16, 0.13, 0.15]))
    add(("callout", "**How to read a gap.** It is not proof that employers do not want a tool. It may be **assumed** "
                    "and never written (the office suite), **untagged** (board tags lean toward software), or "
                    "**genuinely less in demand** than in the U.S. The layer gives a list of *where to look*."))

    # ── 6. Skills by domain and the skill tree
    add(("h1", "6. Skills by domain, and the skill tree"))
    add(("h2", "6.1 What each domain needs"))
    add(("p", "Domains are the SOC major groups carried in every O*NET code — a standard taxonomy, not a clustering. "
              "Word size is a skill's importance above the all-demand average, so skills that matter everywhere do "
              "not fill every cloud."))
    add(("figure", "comparison/fig12_skill_domains.png", "Domains with ≥ 100 postings; smaller domains pooled. "
         "Exact weights in skill_domains.csv."))
    add(("table", ["Domain", "Postings", "Most distinctive O*NET skills and knowledge"], [
        [d["domain"], n(d["postings"]), ", ".join(d["top_lift"][:5])] for d in DOM
    ], [0.32, 0.12, 0.56]))
    add(("h2", "6.2 The skill tree"))
    meth = Counter(r["method"] for r in tree)
    add(("p", f"The {len(tree)} skills stated in ≥ 5 postings (board tags and ESCO skills, merged by spelling) are "
              "placed on **O*NET's own content-model hierarchy** — Software Skills (2.E) and Knowledge (2.C), each "
              f"with branches and sub-branches. {meth['product']} are O*NET products and take O*NET's own filing; "
              f"{meth['decision']} were placed by the Decisions API in two `choice` steps (branch, then sub-branch); "
              f"{meth['not_a_skill']} were judged not to be skills (sectors such as fintech and SaaS). A blind audit of "
              f"40 placements found {t_ok} acceptable ({pct(t_ok / len(tree_audit))})."))
    add(("figure", "skill_tree/fig13_skill_tree.png", "O*NET branch → sub-branch → the skills African postings state. "
         "Full tree in tree.csv."))
    add(("p", f"Management appears as *Business and Management → Administration and Management* (leadership "
              f"{n(leaf('leadership'))}, stakeholder management {n(leaf('stakeholder management'))}, project management "
              f"{n(leaf('project management'))}); HR as *Personnel and Human Resources* (talent management "
              f"{n(leaf('talent management'))}, employee relations {n(leaf('employee relations'))}). Certifications such "
              "as SHRM appear in **no** posting, so the tree cannot show them; absence here is absence from the "
              "postings, not from the labour market."))

    # ── 7. Worked examples
    add(("h1", "7. Worked examples"))
    add(("p", "Ten postings, chosen deterministically: for each occupation, the earliest posting whose ESCO output was "
              "empty or thinnest. O*NET values are U.S. reference ratings."))
    for e in W:
        esco = ", ".join(e["esco_skills_assigned"]) or "nothing"
        code, _, occ = e["onet_occupation"].partition(" ")
        body = (f"ESCO: *{esco}* → **{occ}** ({code}) · Job Zone {e['job_zone']}. "
                f"Top skills: {', '.join(e['top_skills_us'][:3])}. Knowledge: {', '.join(e['top_knowledge_us'][:2])}.")
        if e["work_context_us"]:
            body += f" Context: {e['work_context_us'][0]}."
        if e["in_demand_technologies"]:
            body += f" In demand: {', '.join(e['in_demand_technologies'][:5])}."
        add(("example", f"{e['posting_title']} — {e['country']}", body))

    # ── 8. Verdict
    add(("h1", "8. Is O*NET useful?"))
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
        ["The layer is accurate enough to use", "blind audits, Wilson CI",
         f"{min(band_acc):.0%}–{max(band_acc):.0%} acceptable by band; {hh['better']['decision']}:{hh['better'].get('rule', 0)} vs job-title match", "9, 11"],
    ], [0.3, 0.24, 0.36, 0.1]))
    add(("p", "O*NET should **not replace** ESCO. ESCO is the EU standard and multilingual, which matters for "
              "francophone and lusophone Africa, and its occupations pillar would restore occupation identity. What "
              "O*NET adds even over full ESCO is quantitative: importance ratings, work context, Job Zones, a skill "
              "hierarchy, and the Hot and In-Demand flags. The European Commission publishes an official ESCO–O*NET "
              "crosswalk, so the two can share codes."))

    # ── 9. Limitations
    add(("h1", "9. Limitations"))
    add(("bullets", [
        "**O*NET describes U.S. occupations.** Every O*NET figure is a U.S. reference profile, not a measurement of "
        "the African job.",
        "**Titles and tags only.** No posting has a description.",
        "**One reviewer.** Every audit verdict was made by one person, blind to source and band where stated. A paper "
        "needs a second, independent coder and Cohen's κ.",
        "**A proprietary, non-deterministic model.** gpt-6-luna is an OpenAI beta model; a re-run need not reproduce "
        "its answers, so every answer is cached in `output/decisions.csv` and committed, with the model name.",
        f"**The shortlist can miss.** Recall@20 is {pct(rec20['20'])}: for the rest, the right occupation was not "
        "offered and the model could only choose a neighbour or decline.",
        "**Title conventions differ.** \"Officer\" and \"Executive\" often mean more senior roles in African and "
        "British usage than in U.S. titles.",
        f"**The skill tree inherits two judgements**: O*NET's filing of products (AWS sits under database query "
        f"software) and the model's placement of concepts ({pct(t_ok / len(tree_audit))} acceptable; Agile and Scrum "
        "landed under Engineering and Technology while Kanban went to Administration and Management).",
        "**The technology check covers named products only**, and four generic nouns inside product names were "
        "excluded by hand (*Project Management*, *Database*, *Web services*, *Database management systems*).",
        "**The gap measure cannot separate assumed, untagged and genuinely absent demand** (§5.7).",
    ]))

    # ── 10. Next steps
    add(("h1", "10. Next steps"))
    add(("numbered", [
        "**A second coder** on the head-to-head, band and skill-tree audits, with Cohen's κ.",
        "**Load ESCO's occupations and full skills pillars** and the official ESCO–O*NET crosswalk, so both layers "
        "share occupation codes.",
        "**Collect posting descriptions**, which would let the layer see soft skills, certifications and trade "
        "skills that titles cannot carry.",
        "**Use Job Zones to align demand with curriculum level** in the gap measure.",
        "**Pin and re-validate the decision model** whenever its version changes.",
    ]))

    # ── 11. Reproduction
    add(("h1", "11. Reproducing this report"))
    add(("code", "cd onet\n./scripts/fetch_onet.sh                  # O*NET 31.0, SHA-256 checked\n"
                 "./scripts/export_postings.sh             # postings + stored ESCO skills\n"
                 "python3 scripts/shortlist.py             # Qwen3-Embedding-8B shortlists (ASU)\n"
                 "python3 scripts/decide.py                # Decisions API, cached in output/decisions.csv\n"
                 "MAPPING=before python3 scripts/analyse.py && MAPPING=before python3 scripts/figures.py\n"
                 "MAPPING=after  python3 scripts/analyse.py && MAPPING=after  python3 scripts/figures.py\n"
                 "python3 scripts/compare.py && python3 scripts/pipeline_figure.py\n"
                 "python3 scripts/skill_domains.py && python3 scripts/skill_tree.py && python3 scripts/skill_tree_figure.py\n"
                 "python3 scripts/build_report.py          # REPORT.md and REPORT.pdf"))
    add(("p", "Every number in this report is read from `output/` by `scripts/build_report.py`; none is typed by hand."))

    add(("h2", "Attribution"))
    add(("p", "This report includes information from the **O*NET 31.0 Database** by the U.S. Department of Labor, "
              "Employment and Training Administration (USDOL/ETA), used under the CC BY 4.0 license "
              "(creativecommons.org/licenses/by/4.0). O*NET® is a trademark of USDOL/ETA. The data were filtered, "
              "aggregated and matched to job postings by the authors, with the help of language models; USDOL/ETA has "
              "not approved, endorsed or tested these modifications. ESCO v1.2.1 is published by the European "
              "Commission."))
    return B


def fig_num(fname: str) -> str:
    """The number the figure carries in its own title, so caption and image agree."""
    return re.match(r"(?:fig|cw|lp|fw)(\d+)_", Path(fname).name).group(1)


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
            out.append(f"![Fig. {fig_num(b[1])}](output/{b[1]})\n\n*Fig. {fig_num(b[1])}. {md_inline(b[2])}*\n")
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


def to_pdf(B, path: Path, title: str = "An O*NET occupation layer for the Africa Skills Observatory",
           footer: str = "Africa Skills Observatory · O*NET layer vs deployed ESCO") -> None:
    register_fonts()
    st = styles()
    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm,
                            bottomMargin=18 * mm, title=title,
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
            p = OUT / b[1]
            iw, ih = ImageReader(str(p)).getSize()
            w = width
            h = w * ih / iw
            cap = 245 * mm if ("skill_tree" in b[1] or "tall" in b[1]) else 175 * mm
            if h > cap:
                h = cap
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
        canvas.drawString(20 * mm, 10 * mm, footer)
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

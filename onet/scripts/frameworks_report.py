"""FRAMEWORKS.pdf / FRAMEWORKS.md: ESCO, O*NET and SFIA compared on the same 10,512
African job postings — which framework is good at what, from the jobs' perspective,
and whether SFIA should be added.

Structured as a data analyst's report: 1 data overview, 2 key statistics, 3 insights
ranked by business impact, 4 recommendations, then methods. Every number is read from
output/frameworks/frameworks_stats.json (frameworks_analyse.py) and audit_results.json
(frameworks_audit.py analyse); nothing is typed by hand. Reuses the REPORT.pdf renderer.

SFIA is the SFIA Foundation's intellectual property, used under the user's licence:
the report names SFIA skills by code and name only and reproduces no SFIA descriptions.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_report as br  # noqa: E402

FS = json.load(open(ROOT / "output" / "frameworks" / "frameworks_stats.json"))
AU_PATH = ROOT / "output" / "frameworks" / "audit_results.json"
AU = json.load(open(AU_PATH)) if AU_PATH.exists() else None   # None until the blind audit is complete
KM = json.load(open(ROOT / "output" / "learning_paths" / "kmeans_stats.json"))
OV = KM["overview"]


def f(n) -> str:
    return f"{n:,}"


def pc(x, d=1) -> str:
    return f"{100 * x:.{d}f}%"


def ci(c, d=1) -> str:
    return f"{100 * c[0]:.{d}f}–{100 * c[1]:.{d}f}%"


def pv(p: float) -> str:
    return "p < 0.001" if p < 0.001 else f"p = {p:.3f}"


def acc(fw: str, key: str = "acceptable") -> str:
    e = AU[fw][key]
    return f"{pc(e['weighted'])} (95% CI {ci(e['weighted_ci'])}; n = {e['n']})"


def content() -> list[tuple]:
    C, G, X, L, R = FS["coverage"], FS["granularity"], FS["complementarity"], FS["levels"], FS["sfia_reliability"]
    sc = FS["sfia_scope"]
    by = C["by_area"]
    soc15 = OV["soc15_postings"]
    n_cls = OV["classified"]
    pair = {x["pair"]: x for x in C["pairwise_mcnemar"]}
    eo, es_, os_ = pair["ESCO vs O*NET"], pair["ESCO vs SFIA"], pair["O*NET vs SFIA"]
    sw_dev = L["software_developers"]
    out_of_scope = by["engineering"]["postings"] + by["public"]["postings"]
    jk = lambda d: f"{d['estimate']:.3f} (95% CI {d['ci'][0]:.3f}–{d['ci'][1]:.3f})"
    B = [
        ("title", "ESCO, O*NET and SFIA on 10,512 African job postings"),
        ("subtitle", "Which framework describes jobs best, what each is good at, and whether SFIA should be added"),
        ("meta", f"Africa Skills Observatory · research report · draft of 25 November 2026  \nData: {f(FS['postings'])} job postings · "
                 "ESCO v1.2.1 Digital Skills Collection (as deployed) · O*NET 31.0 · SFIA 9 (SFIA Foundation, used under licence)"),
        ("callout", f"**Summary.** The three frameworks answer different questions about a job, and each is strongest at a different one. "
                    f"**O*NET** says what the job is: it describes {pc(C['O*NET']['share'])} of postings (95% CI {ci(C['O*NET']['ci'])}). "
                    f"**SFIA** says which professional skill a digital or business job centres on and at what level of responsibility: it describes "
                    f"{pc(sc['soc15']['sfia_share'])} of computing postings but {pc(sc['other']['sfia_share'])} of the others, and its levels follow the seniority "
                    f"in job titles (Spearman ρ = {L['spearman_level_seniority']['rho']:.2f}) where O*NET's Job Zones barely do (ρ = {L['spearman_jobzone_seniority']['rho']:.2f}). "
                    f"**ESCO, as the observatory deploys it,** names specific tools and technologies but describes {pc(C['ESCO']['share'])} of postings, and only "
                    f"{pc(by['engineering']['ESCO']['share'], 0)} of engineering and {pc(by['public']['ESCO']['share'], 0)} of public-service postings. "
                    f"**Recommendation:** keep O*NET as the occupation layer and ESCO for named technologies, and add SFIA as a skill-and-level layer for "
                    f"digital and business-technology postings ({pc(soc15 / n_cls)} of classified demand are in computing occupations), not as a general "
                    f"occupation framework. **Draft:** the blind accuracy audit (§2.3) is not complete, so this version reports no accuracy figures and "
                    f"rates the recommendation's confidence as medium."),
        ("table", ["Question about a job", "ESCO (as deployed)", "O*NET", "SFIA"],
         [["What is the job? (occupation)", "Not provided (occupations pillar not loaded)", f"**Best**: one of {f(G['O*NET']['categories_in_framework'])} occupations; covers {pc(C['O*NET']['share'])}", "Not an occupation; a skill"],
          ["Which tools and technologies does it name?", f"**Yes**: {G['ESCO']['categories_used']} named skills in use", "Implied by occupation (U.S. profile)", "Tool-neutral"],
          ["Which professional skill is central?", "Lists skills; no ranking", "Generic skill ratings per occupation", f"**Yes for digital work**: covers {pc(sc['soc15']['sfia_share'])} of computing postings"],
          ["At what level of responsibility?", "Not provided", f"Job Zone, set per occupation (ρ with title seniority = {L['spearman_jobzone_seniority']['rho']:.2f})", f"**Yes**: 7 levels (ρ = {L['spearman_level_seniority']['rho']:.2f})"],
          ["Non-digital jobs (engineering, public service)", f"Weak: coverage {pc(by['engineering']['ESCO']['share'], 0)}–{pc(by['public']['ESCO']['share'], 0)}",
           "**Strong**: occupational categories for every job family", f"Weak by design: coverage {pc(by['engineering']['SFIA']['share'], 0)}–{pc(by['public']['SFIA']['share'], 0)}"]],
         [.28, .22, .25, .25]),

        ("h1", "1. Data overview"),
        ("h2", "1.1 The postings"),
        ("bullets", [
            f"**Dimensions.** {f(OV['postings'])} job postings with seven fields (identifier, title, company, country, source, board technology tags, stored ESCO skills); {f(OV['distinct_items'])} are distinct, and {f(OV['duplicate_postings'])} ({pc(OV['duplicate_share'])}) repeat another posting's title, tags and skills. The two classifiers work on the {f(FS['items'])} distinct postings and every duplicate inherits its answer.",
            "**Time period.** The export carries no posting date: the data is one snapshot (October 2026), so no trend can be measured.",
            f"**Missing values.** {pc(OV['missing_tags_share'])} of postings have no board tags and {pc(OV['missing_esco_share'])} no ESCO skill; {f(OV['no_skill_at_all'])} carry no skill information. There is **no job-description field**: every framework works from titles and tags only.",
            f"**Sampling.** {pc(OV['top_sources'][0][1] / OV['postings'])} of postings come from one aggregator ({OV['top_sources'][0][0]}); {pc(dict(OV['top_countries'])['South Africa'] / OV['postings'])} are from South Africa and {pc(dict(OV['top_countries'])['Nigeria'] / OV['postings'])} from Nigeria, across {OV['countries']} countries. Online, English-language, formal-sector postings are over-represented, and so are digital jobs.",
            f"**Completeness.** All {f(OV['postings'])} postings can be scored by every framework; what differs is whether the framework has a category for them (§2.1). {f(C['all_three'])} postings ({pc(C['all_three'] / FS['postings'])}) are described by all three and {C['none_of_three']} by none.",
        ]),
        ("h2", "1.2 The three frameworks, as compared here"),
        ("table", ["", "ESCO (as deployed)", "O*NET 31.0", "SFIA 9"],
         [["What it assigns", "Skills from the Digital Skills Collection", "One occupation", "One professional skill and a level of responsibility (1–7)"],
          ["Categories", f"{f(G['ESCO']['categories_in_framework'])} skills", f"{f(G['O*NET']['categories_in_framework'])} occupations", f"{G['SFIA']['categories_in_framework']} skills × 7 levels"],
          ["How postings are labelled", "String matching on title and tags (the observatory's stored output)", "Embedding shortlist of 20 + OpenAI Decisions API (gpt-6-luna)", "Same method as O*NET: shortlist of 20 + Decisions API"],
          ["Scope", "ICT skills", "All occupations (U.S. classification)", "Digital, data, technology and related business skills"],
          ["Licence", "© European Union, free reuse", "CC BY 4.0 (U.S. Department of Labor)", "© SFIA Foundation; free for internal use under licence; no redistribution"]],
         [.18, .27, .27, .28]),
        ("p", "O*NET and SFIA are labelled by the same method, so differences between them reflect the frameworks rather than the method. ESCO is "
              "evaluated as the observatory actually uses it — its Digital Skills Collection matched against titles and tags — not as the full ESCO "
              "classification, whose occupations pillar the observatory has not loaded; conclusions about ESCO below apply to this deployment."),
        ("h2", "1.3 Data-quality concerns"),
        ("bullets", [
            f"**SFIA forced fits.** In a pilot the classifier assigned a generic SFIA skill to non-digital jobs (a school head to *Performance management*). The instruction was tightened so that a skill must describe the job's main work; {f(FS['sfia_outcomes'].get('none', 0))} postings are now judged outside SFIA and {FS['sfia_outcomes'].get('not_identifiable', 0)} name no identifiable job.",
            f"**O*NET catch-alls.** {f(X['catch_all']['postings'])} postings fall in O*NET 'All Other' occupations, which carry no profile.",
            "**ESCO false positives.** Short skill names match unrelated words in titles (e.g. *Scratch* in a software title, *Source* in procurement), and the surface form 'data entry' is counted as *Data Analysis*.",
            "**Model judgement.** The O*NET and SFIA labels are language-model judgements. Their accuracy is measured by a blind audit (§2.3), which is not complete in this draft.",
        ]),

        ("h1", "2. Key statistics"),
        ("h2", "2.1 Coverage: how many postings each framework can describe"),
        ("table", ["Framework", "Postings described", "Share (95% CI)"],
         [[fw, f(C[fw]["covered"]), f"{pc(C[fw]['share'])} ({ci(C[fw]['ci'])})"] for fw in ("ESCO", "O*NET", "SFIA")]
         + [["All three", f(C["all_three"]), pc(C["all_three"] / FS["postings"])], ["None of the three", f(C["none_of_three"]), pc(C["none_of_three"] / FS["postings"])]],
         [.3, .3, .4]),
        ("p", f"Coverage differs between the frameworks (Cochran's Q = {C['cochran_q']['Q']:,.1f}, df = 2, {pv(C['cochran_q']['p'])}), and every pair differs "
              f"(exact McNemar tests, Holm-corrected, all {pv(max(x['p_holm'] for x in C['pairwise_mcnemar']))}): O*NET describes {f(eo['only_second'])} postings ESCO does not "
              f"and ESCO {f(eo['only_first'])} that O*NET does not; SFIA describes {f(es_['only_second'])} that ESCO does not and ESCO {f(es_['only_first'])} that SFIA does not; "
              f"O*NET describes {f(os_['only_first'])} that SFIA does not and SFIA {f(os_['only_second'])} that O*NET does not. SFIA describes {pc(sc['soc15']['sfia_share'])} of "
              f"computing postings (SOC 15; 95% CI {ci(sc['soc15']['ci'])}) but {pc(sc['other']['sfia_share'])} of the others ({ci(sc['other']['ci'])}; odds ratio "
              f"{sc['odds_ratio']:.0f}, 95% CI {sc['or_ci'][0]:.0f}–{sc['or_ci'][1]:.0f}); its gaps are concentrated in engineering, construction and operations "
              f"({pc(by['engineering']['SFIA']['share'], 0)} covered) and public service ({pc(by['public']['SFIA']['share'], 0)}). The career areas are defined from "
              f"O*NET occupations, so O*NET's coverage within an area is complete by construction; its overall coverage is the comparable figure."),
        ("figure", "frameworks/fw1_coverage.png", "Share of postings each framework can describe, by career area, with Wilson 95% intervals. O*NET's unclassified column is empty by definition."),
        ("h2", "2.2 Granularity: how finely each framework separates jobs"),
        ("table", ["Framework", "Categories used", "Entropy, bits (95% CI)", "Effective categories", "Top 10 share"],
         [["ESCO", f"{G['ESCO']['categories_used']} of {f(G['ESCO']['categories_in_framework'])}", f"{G['ESCO']['entropy_bits']:.2f} (skill mentions)", f"{G['ESCO']['effective_categories']:.0f}", pc(G['ESCO']['top10_share'])],
          ["O*NET", f"{G['O*NET']['categories_used']} of {f(G['O*NET']['categories_in_framework'])}", f"{G['O*NET']['entropy_jackknife']['estimate']:.2f} ({G['O*NET']['entropy_jackknife']['ci'][0]:.2f}–{G['O*NET']['entropy_jackknife']['ci'][1]:.2f})", f"{G['O*NET']['effective_categories']:.0f}", pc(G['O*NET']['top10_share'])],
          ["SFIA", f"{G['SFIA']['categories_used']} of {G['SFIA']['categories_in_framework']}", f"{G['SFIA']['entropy_jackknife']['estimate']:.2f} ({G['SFIA']['entropy_jackknife']['ci'][0]:.2f}–{G['SFIA']['entropy_jackknife']['ci'][1]:.2f})", f"{G['SFIA']['effective_categories']:.0f}", pc(G['SFIA']['top10_share'])]],
         [.16, .2, .26, .19, .19]),
        ("p", f"Effective categories (2 to the power of the entropy) is the number of equally used categories that would carry the same information. SFIA "
              f"separates postings into about half as many effective groups as O*NET: it is a coarser lens on what a job is, by design, since it describes "
              f"skills rather than occupations. ESCO's figure is computed over its {f(G['ESCO']['assignments'])} skill mentions (a median of "
              f"{G['ESCO']['skills_per_posting_median']:.0f} per posting) rather than one label per posting, so it is not directly comparable with the other two."),
        ("figure", "frameworks/fw2_granularity.png", "Cumulative share of assignments against categories ranked by use: the steeper the curve, the more concentrated the framework."),
        ("h2", "2.3 Accuracy: blind audit (in progress)"),
        ("p", "A stratified random sample of 360 postings (36 from each career area and 36 without an O*NET occupation) is being rated by two independent "
              "model judges (Claude Opus and Claude Sonnet, from a different vendor than the classifier) against a fixed rubric: *correct*, *defensible* or "
              "*wrong* for the O*NET occupation and the SFIA skill, plausibility for the SFIA level, and relevance for every ESCO skill. Deliberately wrong "
              "labels are mixed in to check that the judges catch errors. The audit is not complete, so this draft reports no accuracy figures: the "
              "statistics in this section say whether a framework has a category for a posting and how its categories behave, not whether each label is right."),
        ("h2", "2.4 How the frameworks relate"),
        ("p", f"On the {f(X['postings_with_both'])} postings with both an O*NET occupation and an SFIA skill, normalised mutual information is "
              f"{jk(X['nmi'])} (grouped jackknife). Knowing the occupation leaves {X['H_sfia_given_onet']['estimate']:.2f} bits of uncertainty about the SFIA skill "
              f"(95% CI {X['H_sfia_given_onet']['ci'][0]:.2f}–{X['H_sfia_given_onet']['ci'][1]:.2f}), equivalent to choosing among about "
              f"{2 ** X['H_sfia_given_onet']['estimate']:.1f} equally likely skills; knowing the SFIA skill leaves {X['H_onet_given_sfia']['estimate']:.2f} bits about the "
              f"occupation (about {2 ** X['H_onet_given_sfia']['estimate']:.1f} occupations). The frameworks overlap strongly but are not interchangeable: a median "
              f"O*NET occupation needs {X['sfia_skills_per_occupation_80pct']['median']:.0f} SFIA skills to cover 80% of its postings, and a median SFIA skill spans "
              f"{X['occupations_per_sfia_skill_80pct']['median']:.0f} occupations. Postings in O*NET's 'All Other' catch-alls ({f(X['catch_all']['postings'])}) spread "
              f"over {X['catch_all']['sfia_distinct']} SFIA skills, so SFIA describes work that O*NET leaves as a residual."),
        ("figure", "frameworks/fw4_crosswalk.png", "The twelve largest O*NET occupations by the SFIA skill assigned to their postings (counts; shading is the share of the occupation)."),
        ("h2", "2.5 Levels of responsibility"),
        ("p", f"SFIA's levels follow the seniority words in the title (Spearman ρ = {L['spearman_level_seniority']['rho']:.3f}, 95% CI {L['spearman_level_seniority']['ci'][0]:.3f}–{L['spearman_level_seniority']['ci'][1]:.3f}; "
              f"Kruskal–Wallis across four seniority groups H = {L['kruskal']['H']:,.0f}, {pv(L['kruskal']['p'])}, ε² = {L['kruskal']['epsilon2']:.2f}). O*NET's Job Zone, set per "
              f"occupation, follows them weakly (ρ = {L['spearman_jobzone_seniority']['rho']:.3f}). {pc(L['within_occupation_share_of_level_variance'], 0)} of the variation in SFIA level lies "
              f"*within* occupations — information an occupation-level framework cannot carry. Among O*NET Software Developers, the {f(sw_dev['n_senior'])} senior titles sit at a median "
              f"level {sw_dev['median_senior']:.0f} and the {sw_dev['n_entry']} entry titles at {sw_dev['median_entry']:.0f}. "
              f"**Caution:** the classifier was told to judge level from the title's seniority, so this correlation shows consistency, not independent validity; "
              f"the audit's plausibility rating (§2.3) will be the accuracy evidence."),
        ("figure", "frameworks/fw3_levels.png", "Share of postings at each SFIA level (left) and each O*NET Job Zone (right), by the seniority words in the title."),
        ("h2", "2.6 Reliability of the SFIA classification"),
        ("bullets", [
            f"**Test–retest:** {R['retest']['same_skill']} of {R['retest']['n']} re-asked postings received the same skill and {R['retest']['same_level']} the same level (95% CI for skill agreement {ci(R['retest']['ci'])}). The API is deterministic for identical requests; this rules out random variation, not systematic error.",
            f"**Cost of the shortlist:** offered all 147 skills instead of 20, the classifier gave the same answer for {R['full_list']['same_as_shortlist']} of {R['full_list']['n']} postings ({ci(R['full_list']['ci'])}), and its unconstrained choice was inside the shortlist for {R['full_list']['unconstrained_choice_in_shortlist']} ({ci(R['full_list']['ci_inside'])}).",
            f"**Cost:** {R['input_tokens'] / 1e6:.1f} million input tokens for all {f(R['items'])} distinct postings, about USD {R['input_tokens'] / 1e6 * 0.10:.2f} at the Decisions API's published rate.",
        ]),

        ("h1", "3. Insights, ranked by business impact"),
        ("p", "Insights are ranked by how directly they bear on the decision to add SFIA, then by the share of demand they affect. Coverage counts use all "
              "postings, so their intervals are narrow; none of the insights depends on the unfinished accuracy audit except where stated."),
        ("numbered", [
            f"**SFIA adds the one dimension the other two lack for digital work: the level of responsibility.** Levels track title seniority (ρ = {L['spearman_level_seniority']['rho']:.2f}, 95% CI {L['spearman_level_seniority']['ci'][0]:.2f}–{L['spearman_level_seniority']['ci'][1]:.2f}; ε² = {L['kruskal']['epsilon2']:.2f}, a large effect) where Job Zones do not (ρ = {L['spearman_jobzone_seniority']['rho']:.2f}), and {pc(L['within_occupation_share_of_level_variance'], 0)} of level variation lies within O*NET occupations. This separates entry from senior demand inside the {pc(soc15 / n_cls)} of classified postings in computing occupations. *Confidence: medium — consistency with titles is partly built in, and accuracy awaits the audit.*",
            f"**SFIA is a digital-and-business framework, not a general one.** It describes {pc(sc['soc15']['sfia_share'])} of computing postings and {pc(sc['other']['sfia_share'])} of the rest (odds ratio {sc['odds_ratio']:.0f}, 95% CI {sc['or_ci'][0]:.0f}–{sc['or_ci'][1]:.0f}), and it declares {pc(sc['none_by_area']['engineering'], 0)} of engineering, construction and operations postings and {pc(sc['none_by_area']['public'], 0)} of public-service postings outside its scope. *Confidence: high for coverage (all postings, Wilson intervals); coverage is not correctness.*",
            f"**O*NET is the only framework that names the job for nearly every posting.** It covers {pc(C['O*NET']['share'])} ({ci(C['O*NET']['ci'])}) and describes {f(eo['only_second'])} postings that ESCO cannot and {f(os_['only_first'])} that SFIA cannot, against {f(eo['only_first'])} and {f(os_['only_second'])} the other way. *Confidence: high for coverage.*",
            f"**ESCO, as deployed, is the most specific about named tools and the least complete.** It uses {G['ESCO']['categories_used']} distinct skills over {f(G['ESCO']['assignments'])} mentions, but reaches {pc(C['ESCO']['share'])} of postings ({ci(C['ESCO']['ci'])}) and {pc(by['engineering']['ESCO']['share'], 0)}–{pc(by['public']['ESCO']['share'], 0)} in engineering and public service. *Confidence: high for coverage; its granularity is measured on mentions and is not directly comparable.*",
            f"**The frameworks overlap but cannot be converted into one another.** NMI = {X['nmi']['estimate']:.2f} ({X['nmi']['ci'][0]:.2f}–{X['nmi']['ci'][1]:.2f}); an occupation leaves about {2 ** X['H_sfia_given_onet']['estimate']:.1f} equally likely SFIA skills, and {f(X['catch_all']['postings'])} catch-all postings spread over {X['catch_all']['sfia_distinct']} SFIA skills. SFIA therefore has to be classified posting by posting, not derived from O*NET by a lookup table — which is already done, for about USD {R['input_tokens'] / 1e6 * 0.10:.2f}. *Confidence: high (grouped-jackknife intervals).*",
        ]),

        ("h1", "4. Recommendations"),
        ("numbered", [
            f"**Add SFIA as a skill-and-level layer for digital and business-technology postings.** *Evidence and confidence:* insights 1, 2 and 5; medium until the audit is complete. *Expected impact:* a level of responsibility and a central professional skill for the {f(soc15)} postings in computing occupations ({pc(soc15 / n_cls)} of classified demand) and for business-technology postings where SFIA is in scope; the labels already exist for all {f(R['items'])} distinct postings. *Timeline and validation:* one to two weeks to integrate after the audit; validate with the audit's acceptability rates and a human review of 100 levels.",
            f"**Keep O*NET as the occupation layer for every posting.** *Evidence and confidence:* insight 3; high. *Expected impact:* an occupation for {pc(C['O*NET']['share'])} of postings. *Timeline and validation:* no change (immediate); validate with the audit's O*NET acceptability.",
            f"**Keep ESCO for named tools and technologies, and filter its known false positives.** *Evidence and confidence:* insight 4 and §1.3; high. *Expected impact:* cleaner skill lists for the {pc(C['ESCO']['share'])} of postings where ESCO finds skills. *Timeline and validation:* two to four weeks for a false-positive filter (*Scratch*, *Source*, 'data entry'); validate with the audit's ESCO precision.",
            f"**Do not apply SFIA to engineering, construction, operations or public-service jobs; use O*NET there.** *Evidence and confidence:* insight 2; high. *Expected impact:* avoids forced fits on {f(out_of_scope)} postings ({pc(out_of_scope / n_cls)} of classified demand). *Timeline and validation:* immediate, as a rule in the pipeline; validate with the audit's 'outside scope' judgements.",
            "**Collect better evidence.** Job descriptions (to measure responsibilities and interpersonal skills, and to check SFIA levels independently of titles), posting dates (for trends), and a human-labelled reference sample of about 300 postings (to replace model judges). *Timeline:* one to three months. *Validation:* re-run this comparison on the enriched data.",
        ]),
        ("p", f"**Expected return.** A monetary return cannot be estimated: the dataset has no cost, enrolment or outcome data. The SFIA layer cost about USD "
              f"{R['input_tokens'] / 1e6 * 0.10:.2f} in API usage for all postings, so its running cost is negligible; the main cost is staff time to review it."),
        ("h2", "Limitations and assumptions"),
        ("bullets", [
            "**Titles and tags only.** No posting has a job description; every framework sees the same thin evidence, which favours frameworks that can work from titles.",
            "**Model labelling.** O*NET and SFIA labels come from a language model; their accuracy is not established until the blind audit is complete.",
            "**Level circularity.** SFIA levels were judged from title seniority, so their agreement with seniority is partly by design.",
            "**One snapshot, one main source.** No dates; most postings are South African and from one aggregator, so shares describe this sample, not the continent.",
            "**ESCO as deployed.** ESCO is assessed as the observatory uses it (Digital Skills Collection, string matching), not as the full classification.",
            "**Duplicates.** Repeated postings inherit their original's labels and are counted as separate vacancies.",
        ]),

        ("h1", "5. Methods and attribution"),
        ("bullets", [
            f"**SFIA classification.** SFIA 9 has {G['SFIA']['categories_in_framework']} skills and seven levels of responsibility. For each distinct posting, Qwen3-Embedding-8B shortlists the 20 SFIA skills nearest to its title and tags; the OpenAI Decisions API (gpt-6-luna) then answers one *choice* question (a shortlisted skill, 'none' or 'not identifiable') and one *score* question (the level). The O*NET layer uses the same two-stage method.",
            "**Statistics.** Wilson 95% intervals for proportions; Cochran's Q with exact McNemar tests, Holm-corrected; Miller–Madow entropy, normalised mutual information and conditional entropy with grouped-jackknife intervals (20 groups, because duplicate postings bias the bootstrap); Spearman's ρ; Kruskal–Wallis with ε². p-values below 0.001 are reported as p < 0.001.",
            "**SFIA.** SFIA 9 © SFIA Foundation, used under licence. This report names SFIA skills by code and name only and reproduces no SFIA descriptions; the SFIA workbook is kept out of the repository.",
            "**O*NET.** O*NET 31.0 Database, U.S. Department of Labor, Employment and Training Administration, used under the CC BY 4.0 licence.",
            "**ESCO.** ESCO v1.2.1 © European Union, reused under the European Commission's reuse policy.",
        ]),
    ]
    return B


def main() -> None:
    B = content()
    (ROOT / "FRAMEWORKS.md").write_text(br.to_md(B))
    br.to_pdf(B, ROOT / "FRAMEWORKS.pdf", title="ESCO, O*NET and SFIA on 10,512 African job postings",
              footer="Africa Skills Observatory · ESCO vs O*NET vs SFIA")
    print("wrote FRAMEWORKS.md and FRAMEWORKS.pdf")


if __name__ == "__main__":
    main()

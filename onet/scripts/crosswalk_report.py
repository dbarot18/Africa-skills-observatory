"""CROSSWALK.pdf / CROSSWALK.md — our pipeline, presented the way the ESCO team
presented the ESCO–O*NET crosswalk (same sections, same figures and table).

Reuses build_report.py's renderers; every number is read from output/.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_report as br  # noqa: E402

CW = ROOT / "output" / "crosswalk"
T = json.load(open(CW / "topk.json"))
CM = br.CM
F = br.F
SR = json.load(open(ROOT / "output" / "shortlist_recall.json"))


def p(x):
    return f"{100 * x:.1f}%"


def content():
    ex, bn = T["exact"], T["exact_broad_narrow_close"]
    hh, bands = CM["head_to_head"], CM["decision_band_audit"]
    acc = [b["acceptable"] for b in bands.values()]
    cov = br.S["coverage"]
    B = []
    add = B.append
    add(("title", "The crosswalk between African job postings and O*NET"))
    add(("subtitle", "Our pipeline, evaluated the way the ESCO data-science team evaluated the ESCO–O*NET crosswalk"))
    add(("meta", "Africa Skills Observatory · companion to REPORT.pdf · after "
                 "esco.ec.europa.eu/en/about-esco/data-science-and-esco/crosswalk-between-esco-and-onet"))
    add(("p", "The European Commission built a crosswalk between **ESCO** and **O*NET** by combining language models with "
              "human validation: a model proposes the ten most similar occupations, and people decide the relation of "
              "each pair. This note applies the same design to a different problem — connecting **African job "
              f"postings**, already tagged with ESCO skills, to O*NET occupations — over all {F['postings']:,} postings "
              "in the observatory's database. It follows the structure of the ESCO page: the pipeline, the models and "
              "how they were compared, and the result."))

    add(("h1", "Methodology: combining algorithms and human expertise in one pipeline"))
    add(("figure", "crosswalk/cw1_pipeline.png", "The two lanes of the ESCO design, with our components."))
    add(("numbered", [
        f"**Retrieval.** Each posting — title, country, ESCO skills and board tags — is embedded with "
        f"**Qwen3-Embedding-8B** on the ASU Research Computing gateway, and the 20 most similar of O*NET's 1,016 "
        f"occupations are proposed (ESCO proposed ten). The shortlist contains the job-title match's occupation "
        f"{p(SR['recall_at']['20'])} of the time.",
        "**Decision.** The OpenAI **Decisions API** (gpt-6-luna) receives the posting and the shortlist as a `choice` "
        "question and returns a probability for every option — so it ranks the candidates, and may also answer "
        "*none* or *not identifiable*.",
        f"**Human validation.** Where the model and a plain job-title match disagreed, {hh['n']} postings were shown "
        "to a reviewer with the two answers as A and B in random order. Separately, 25 postings were audited in each "
        "of five confidence bands, the band hidden.",
        "**Model comparison.** A stratified sample of postings was labelled with ESCO's relation types (below) and "
        "used to compare three candidate models by top-K accuracy, as the ESCO team compared its three BERT models.",
    ]))

    add(("h1", "The AI algorithms: comparing performances"))
    add(("p", "The task is to rank, for each posting, the O*NET occupations most likely to describe it. Semantic "
              "similarity is computed between the posting and each occupation's title, alternate titles and "
              "description; the third model adds a decision model on top of the second."))
    add(("figure", "crosswalk/cw2_models_table.png", "Details on the three models compared."))
    add(("p", f"**Evaluation set.** {T['n_items']} posting items drawn by stratified random sampling on the SOC group "
              "of their mapped occupation, in three batches. Relations follow the ESCO mapping guidelines: **exact** — "
              "the O*NET occupation covers the same scope as the posting; **broad** / **narrow** — one contains the "
              "other; **close** — they overlap. Relations were judged on the *pool* of the three models' top-10 "
              f"suggestions, so no model is scored only on its own list. {ex['n_items_with_a_match']} postings have an "
              f"exact match in the pool and {bn['n_items_with_a_match']} have at least a close one; the rest are vague "
              "titles (\"Head of Business Support & Development\", \"Country Manager\") for which no single O*NET "
              "occupation has the same scope."))
    add(("figure", "crosswalk/cw3_topk.png", "Share of postings whose exact (left) or exact/broad/narrow/close (right) "
         "match appears among a model's top K suggestions."))
    rows = []
    for k in (1, 2, 3, 5, 10):
        rows.append([str(k)] + [p(ex[m][k - 1]) for m in ("model1", "model2", "model3")]
                    + [p(bn[m][k - 1]) for m in ("model1", "model2", "model3")])
    add(("table", ["K", "Exact: M1", "M2", "M3", "Exact/broad/narrow/close: M1", "M2", "M3"], rows,
         [0.08, 0.13, 0.12, 0.12, 0.27, 0.14, 0.14]))
    add(("p", f"**Model 3 is the best-performing model**, suggesting the exact match first for "
              f"{p(ex['model3'][0])} of postings, and an exact, broad, narrow or close match first for "
              f"{p(bn['model3'][0])}. Embedding similarity alone puts the exact match first only "
              f"{p(ex['model1'][0])} of the time from the title (Model 1) and {p(ex['model2'][0])} with the ESCO "
              f"skills and tags added (Model 2) — but places it in the top three {p(ex['model2'][2])} of the time, "
              "which is why the pipeline retrieves with embeddings and decides with a model. For reference, the ESCO "
              "team's best model placed 85% of exact matches first, rising to 90% with narrow, broad and close "
              "matches; the tasks and labellers differ, so the numbers are not directly comparable."))
    add(("p", f"The full pipeline was then validated on the postings themselves: where it disagreed with a plain "
              f"job-title match it was better in {hh['better']['decision']} of {hh['n']} cases and worse in "
              f"{hh['better'].get('rule', 0)}, and {min(acc):.0%}–{max(acc):.0%} of its answers were acceptable in "
              "every confidence band (REPORT.pdf, Fig. 11)."))

    add(("h1", "How this differs from the ESCO exercise"))
    add(("bullets", [
        "**Different direction.** ESCO mapped *occupations to occupations* (O*NET → ESCO). We map *postings to "
        "occupations* (African job ad → O*NET), with ESCO as the skill layer underneath. We do not reproduce the "
        "ESCO–O*NET table itself; ESCO's occupations file is not in this repository.",
        "**Different validation.** ESCO used a team of validators, a second validator for quality assurance, a third "
        "for disagreements, and review by the U.S. Department of Labor. Every judgement here was made by **one "
        "reviewer**. The labels are in `output/crosswalk/labels.csv` so they can be re-judged.",
        f"**Smaller evaluation set**: {T['n_items']} postings, so each point on the curves moves by "
        f"{100 / ex['n_items_with_a_match']:.1f} points per posting.",
        "**Off-the-shelf models.** ESCO fine-tuned BERT on expert feedback; we fine-tuned nothing. Model 3's "
        "decision model is a proprietary beta, so its answers are cached rather than assumed reproducible.",
        "**Axis labels.** The source page labels its x-axis \"Accuracy\" and its y-axis \"Top K Occupation "
        "Suggestions\"; ours are labelled the other way round, which is what the plotted values are.",
    ]))
    add(("h1", "Learn more"))
    add(("bullets", [
        "`REPORT.pdf` — the full ESCO vs O*NET comparison, statistical tests and skill tree.",
        "`output/crosswalk/` — evaluation items, model rankings, labels, top-K results and these figures.",
        "`output/decisions.csv` — every posting's Decisions API answer, with confidence.",
        "ESCO–O*NET crosswalk (European Commission): esco.ec.europa.eu, *The crosswalk between ESCO and O*NET*, "
        "Technical Report, September 2022.",
    ]))
    add(("h2", "Attribution"))
    add(("p", "Includes information from the O*NET 31.0 Database by USDOL/ETA, used under CC BY 4.0; USDOL/ETA has not "
              "approved, endorsed or tested these modifications. ESCO is published by the European Commission. The "
              "structure and figure types follow the European Commission's page on the ESCO–O*NET crosswalk; all "
              "content and data here are our own."))
    return B


if __name__ == "__main__":
    B = content()
    (ROOT / "CROSSWALK.md").write_text(br.to_md(B))
    br.to_pdf(B, ROOT / "CROSSWALK.pdf")
    print("wrote CROSSWALK.md and CROSSWALK.pdf")

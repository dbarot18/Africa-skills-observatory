# The crosswalk between African job postings and O*NET

**Our pipeline, evaluated the way the ESCO data-science team evaluated the ESCO–O*NET crosswalk**

Africa Skills Observatory · companion to REPORT.pdf · after esco.ec.europa.eu/en/about-esco/data-science-and-esco/crosswalk-between-esco-and-onet

---

The European Commission built a crosswalk between **ESCO** and **O*NET** by combining language models with human validation: a model proposes the ten most similar occupations, and people decide the relation of each pair. This note applies the same design to a different problem — connecting **African job postings**, already tagged with ESCO skills, to O*NET occupations — over all 10,512 postings in the observatory's database. It follows the structure of the ESCO page: the pipeline, the models and how they were compared, and the result.

## Methodology: combining algorithms and human expertise in one pipeline

![Fig. 1](output/crosswalk/cw1_pipeline.png)

*Fig. 1. The two lanes of the ESCO design, with our components.*

1. **Retrieval.** Each posting — title, country, ESCO skills and board tags — is embedded with **Qwen3-Embedding-8B** on the ASU Research Computing gateway, and the 20 most similar of O*NET's 1,016 occupations are proposed (ESCO proposed ten). The shortlist contains the job-title match's occupation 91.9% of the time.
2. **Decision.** The OpenAI **Decisions API** (gpt-6-luna) receives the posting and the shortlist as a `choice` question and returns a probability for every option — so it ranks the candidates, and may also answer *none* or *not identifiable*.
3. **Human validation.** Where the model and a plain job-title match disagreed, 60 postings were shown to a reviewer with the two answers as A and B in random order. Separately, 25 postings were audited in each of five confidence bands, the band hidden.
4. **Model comparison.** A stratified sample of postings was labelled with ESCO's relation types (below) and used to compare three candidate models by top-K accuracy, as the ESCO team compared its three BERT models.

## The AI algorithms: comparing performances

The task is to rank, for each posting, the O*NET occupations most likely to describe it. Semantic similarity is computed between the posting and each occupation's title, alternate titles and description; the third model adds a decision model on top of the second.

![Fig. 2](output/crosswalk/cw2_models_table.png)

*Fig. 2. Details on the three models compared.*

**Evaluation set.** 60 posting items drawn by stratified random sampling on the SOC group of their mapped occupation, in three batches. Relations follow the ESCO mapping guidelines: **exact** — the O*NET occupation covers the same scope as the posting; **broad** / **narrow** — one contains the other; **close** — they overlap. Relations were judged on the *pool* of the three models' top-10 suggestions, so no model is scored only on its own list. 41 postings have an exact match in the pool and 59 have at least a close one; the rest are vague titles ("Head of Business Support & Development", "Country Manager") for which no single O*NET occupation has the same scope.

![Fig. 3](output/crosswalk/cw3_topk.png)

*Fig. 3. Share of postings whose exact (left) or exact/broad/narrow/close (right) match appears among a model's top K suggestions.*

| K | Exact: M1 | M2 | M3 | Exact/broad/narrow/close: M1 | M2 | M3 |
|---|---|---|---|---|---|---|
| 1 | 58.5% | 58.5% | 92.7% | 74.6% | 76.3% | 89.8% |
| 2 | 85.4% | 87.8% | 97.6% | 84.8% | 89.8% | 100.0% |
| 3 | 95.1% | 100.0% | 100.0% | 93.2% | 94.9% | 100.0% |
| 5 | 97.6% | 100.0% | 100.0% | 98.3% | 96.6% | 100.0% |
| 10 | 100.0% | 100.0% | 100.0% | 98.3% | 100.0% | 100.0% |

**Model 3 is the best-performing model**, suggesting the exact match first for 92.7% of postings, and an exact, broad, narrow or close match first for 89.8%. Embedding similarity alone puts the exact match first only 58.5% of the time from the title (Model 1) and 58.5% with the ESCO skills and tags added (Model 2) — but places it in the top three 100.0% of the time, which is why the pipeline retrieves with embeddings and decides with a model. For reference, the ESCO team's best model placed 85% of exact matches first, rising to 90% with narrow, broad and close matches; the tasks and labellers differ, so the numbers are not directly comparable.

The full pipeline was then validated on the postings themselves: where it disagreed with a plain job-title match it was better in 44 of 60 cases and worse in 1, and 92%–100% of its answers were acceptable in every confidence band (REPORT.pdf, Fig. 11).

## How this differs from the ESCO exercise

- **Different direction.** ESCO mapped *occupations to occupations* (O*NET → ESCO). We map *postings to occupations* (African job ad → O*NET), with ESCO as the skill layer underneath. We do not reproduce the ESCO–O*NET table itself; ESCO's occupations file is not in this repository.
- **Different validation.** ESCO used a team of validators, a second validator for quality assurance, a third for disagreements, and review by the U.S. Department of Labor. Every judgement here was made by **one reviewer**. The labels are in `output/crosswalk/labels.csv` so they can be re-judged.
- **Smaller evaluation set**: 60 postings, so each point on the curves moves by 2.4 points per posting.
- **Off-the-shelf models.** ESCO fine-tuned BERT on expert feedback; we fine-tuned nothing. Model 3's decision model is a proprietary beta, so its answers are cached rather than assumed reproducible.
- **Axis labels.** The source page labels its x-axis "Accuracy" and its y-axis "Top K Occupation Suggestions"; ours are labelled the other way round, which is what the plotted values are.

## Learn more

- `REPORT.pdf` — the full ESCO vs O*NET comparison, statistical tests and skill tree.
- `output/crosswalk/` — evaluation items, model rankings, labels, top-K results and these figures.
- `output/decisions.csv` — every posting's Decisions API answer, with confidence.
- ESCO–O*NET crosswalk (European Commission): esco.ec.europa.eu, *The crosswalk between ESCO and O*NET*, Technical Report, September 2022.

### Attribution

Includes information from the O*NET 31.0 Database by USDOL/ETA, used under CC BY 4.0; USDOL/ETA has not approved, endorsed or tested these modifications. ESCO is published by the European Commission. The structure and figure types follow the European Commission's page on the ESCO–O*NET crosswalk; all content and data here are our own.

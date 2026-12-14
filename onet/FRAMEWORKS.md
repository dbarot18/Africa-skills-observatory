# ESCO, O*NET and SFIA on 10,512 African job postings

**Which framework describes jobs best, what each is good at, and whether SFIA should be added**

Africa Skills Observatory · research report · draft of 25 November 2026  
Data: 10,512 job postings · ESCO v1.2.1 Digital Skills Collection (as deployed) · O*NET 31.0 · SFIA 9 (SFIA Foundation, used under licence)

---

> **Summary.** The three frameworks answer different questions about a job, and each is strongest at a different one. **O*NET** says what the job is: it describes 97.6% of postings (95% CI 97.3–97.9%). **SFIA** says which professional skill a digital or business job centres on and at what level of responsibility: it describes 99.9% of computing postings but 87.8% of the others, and its levels follow the seniority in job titles (Spearman ρ = 0.79) where O*NET's Job Zones barely do (ρ = 0.22). **ESCO, as the observatory deploys it,** names specific tools and technologies but describes 85.5% of postings, and only 60% of engineering and 62% of public-service postings. **Recommendation:** keep O*NET as the occupation layer and ESCO for named technologies, and add SFIA as a skill-and-level layer for digital and business-technology postings (42.4% of classified demand are in computing occupations), not as a general occupation framework. **Draft:** the blind accuracy audit (§2.3) is not complete, so this version reports no accuracy figures and rates the recommendation's confidence as medium.

| Question about a job | ESCO (as deployed) | O*NET | SFIA |
|---|---|---|---|
| What is the job? (occupation) | Not provided (occupations pillar not loaded) | **Best**: one of 1,016 occupations; covers 97.6% | Not an occupation; a skill |
| Which tools and technologies does it name? | **Yes**: 272 named skills in use | Implied by occupation (U.S. profile) | Tool-neutral |
| Which professional skill is central? | Lists skills; no ranking | Generic skill ratings per occupation | **Yes for digital work**: covers 99.9% of computing postings |
| At what level of responsibility? | Not provided | Job Zone, set per occupation (ρ with title seniority = 0.22) | **Yes**: 7 levels (ρ = 0.79) |
| Non-digital jobs (engineering, public service) | Weak: coverage 60%–62% | **Strong**: occupational categories for every job family | Weak by design: coverage 45%–54% |

## 1. Data overview

### 1.1 The postings

- **Dimensions.** 10,512 job postings with seven fields (identifier, title, company, country, source, board technology tags, stored ESCO skills); 10,134 are distinct, and 378 (3.6%) repeat another posting's title, tags and skills. The two classifiers work on the 10,134 distinct postings and every duplicate inherits its answer.
- **Time period.** The export carries no posting date: the data is one snapshot (October 2026), so no trend can be measured.
- **Missing values.** 24.5% of postings have no board tags and 14.5% no ESCO skill; 928 carry no skill information. There is **no job-description field**: every framework works from titles and tags only.
- **Sampling.** 97.6% of postings come from one aggregator (Freehire); 62.6% are from South Africa and 20.2% from Nigeria, across 49 countries. Online, English-language, formal-sector postings are over-represented, and so are digital jobs.
- **Completeness.** All 10,512 postings can be scored by every framework; what differs is whether the framework has a category for them (§2.1). 8,383 postings (79.7%) are described by all three and 35 by none.

### 1.2 The three frameworks, as compared here

|  | ESCO (as deployed) | O*NET 31.0 | SFIA 9 |
|---|---|---|---|
| What it assigns | Skills from the Digital Skills Collection | One occupation | One professional skill and a level of responsibility (1–7) |
| Categories | 1,160 skills | 1,016 occupations | 147 skills × 7 levels |
| How postings are labelled | String matching on title and tags (the observatory's stored output) | Embedding shortlist of 20 + OpenAI Decisions API (gpt-6-luna) | Same method as O*NET: shortlist of 20 + Decisions API |
| Scope | ICT skills | All occupations (U.S. classification) | Digital, data, technology and related business skills |
| Licence | © European Union, free reuse | CC BY 4.0 (U.S. Department of Labor) | © SFIA Foundation; free for internal use under licence; no redistribution |

O*NET and SFIA are labelled by the same method, so differences between them reflect the frameworks rather than the method. ESCO is evaluated as the observatory actually uses it — its Digital Skills Collection matched against titles and tags — not as the full ESCO classification, whose occupations pillar the observatory has not loaded; conclusions about ESCO below apply to this deployment.

### 1.3 Data-quality concerns

- **SFIA forced fits.** In a pilot the classifier assigned a generic SFIA skill to non-digital jobs (a school head to *Performance management*). The instruction was tightened so that a skill must describe the job's main work; 771 postings are now judged outside SFIA and 20 name no identifiable job.
- **O*NET catch-alls.** 435 postings fall in O*NET 'All Other' occupations, which carry no profile.
- **ESCO false positives.** Short skill names match unrelated words in titles (e.g. *Scratch* in a software title, *Source* in procurement), and the surface form 'data entry' is counted as *Data Analysis*.
- **Model judgement.** The O*NET and SFIA labels are language-model judgements. Their accuracy is measured by a blind audit (§2.3), which is not complete in this draft.

## 2. Key statistics

### 2.1 Coverage: how many postings each framework can describe

| Framework | Postings described | Share (95% CI) |
|---|---|---|
| ESCO | 8,985 | 85.5% (84.8–86.1%) |
| O*NET | 10,257 | 97.6% (97.3–97.9%) |
| SFIA | 9,721 | 92.5% (92.0–93.0%) |
| All three | 8,383 | 79.7% |
| None of the three | 35 | 0.3% |

Coverage differs between the frameworks (Cochran's Q = 1,168.6, df = 2, p < 0.001), and every pair differs (exact McNemar tests, Holm-corrected, all p < 0.001): O*NET describes 1,438 postings ESCO does not and ESCO 166 that O*NET does not; SFIA describes 1,203 that ESCO does not and ESCO 467 that SFIA does not; O*NET describes 725 that SFIA does not and SFIA 189 that O*NET does not. SFIA describes 99.9% of computing postings (SOC 15; 95% CI 99.8–100.0%) but 87.8% of the others (86.9–88.6%; odds ratio 134, 95% CI 53–340); its gaps are concentrated in engineering, construction and operations (45% covered) and public service (54%). The career areas are defined from O*NET occupations, so O*NET's coverage within an area is complete by construction; its overall coverage is the comparable figure.

![Fig. 1](output/frameworks/fw1_coverage.png)

*Fig. 1. Share of postings each framework can describe, by career area, with Wilson 95% intervals. O*NET's unclassified column is empty by definition.*

### 2.2 Granularity: how finely each framework separates jobs

| Framework | Categories used | Entropy, bits (95% CI) | Effective categories | Top 10 share |
|---|---|---|---|---|
| ESCO | 272 of 1,160 | 6.10 (skill mentions) | 69 | 35.6% |
| O*NET | 326 of 1,016 | 5.95 (5.90–6.00) | 61 | 47.1% |
| SFIA | 127 of 147 | 5.16 (5.12–5.20) | 36 | 56.9% |

Effective categories (2 to the power of the entropy) is the number of equally used categories that would carry the same information. SFIA separates postings into about half as many effective groups as O*NET: it is a coarser lens on what a job is, by design, since it describes skills rather than occupations. ESCO's figure is computed over its 41,039 skill mentions (a median of 3 per posting) rather than one label per posting, so it is not directly comparable with the other two.

![Fig. 2](output/frameworks/fw2_granularity.png)

*Fig. 2. Cumulative share of assignments against categories ranked by use: the steeper the curve, the more concentrated the framework.*

### 2.3 Accuracy: blind audit (in progress)

A stratified random sample of 360 postings (36 from each career area and 36 without an O*NET occupation) is being rated by two independent model judges (Claude Opus and Claude Sonnet, from a different vendor than the classifier) against a fixed rubric: *correct*, *defensible* or *wrong* for the O*NET occupation and the SFIA skill, plausibility for the SFIA level, and relevance for every ESCO skill. Deliberately wrong labels are mixed in to check that the judges catch errors. The audit is not complete, so this draft reports no accuracy figures: the statistics in this section say whether a framework has a category for a posting and how its categories behave, not whether each label is right.

### 2.4 How the frameworks relate

On the 9,532 postings with both an O*NET occupation and an SFIA skill, normalised mutual information is 0.645 (95% CI 0.640–0.650) (grouped jackknife). Knowing the occupation leaves 1.64 bits of uncertainty about the SFIA skill (95% CI 1.60–1.69), equivalent to choosing among about 3.1 equally likely skills; knowing the SFIA skill leaves 2.18 bits about the occupation (about 4.5 occupations). The frameworks overlap strongly but are not interchangeable: a median O*NET occupation needs 2 SFIA skills to cover 80% of its postings, and a median SFIA skill spans 3 occupations. Postings in O*NET's 'All Other' catch-alls (435) spread over 62 SFIA skills, so SFIA describes work that O*NET leaves as a residual.

![Fig. 4](output/frameworks/fw4_crosswalk.png)

*Fig. 4. The twelve largest O*NET occupations by the SFIA skill assigned to their postings (counts; shading is the share of the occupation).*

### 2.5 Levels of responsibility

SFIA's levels follow the seniority words in the title (Spearman ρ = 0.793, 95% CI 0.785–0.801; Kruskal–Wallis across four seniority groups H = 6,998, p < 0.001, ε² = 0.67). O*NET's Job Zone, set per occupation, follows them weakly (ρ = 0.223). 56% of the variation in SFIA level lies *within* occupations — information an occupation-level framework cannot carry. Among O*NET Software Developers, the 749 senior titles sit at a median level 5 and the 66 entry titles at 2. **Caution:** the classifier was told to judge level from the title's seniority, so this correlation shows consistency, not independent validity; the audit's plausibility rating (§2.3) will be the accuracy evidence.

![Fig. 3](output/frameworks/fw3_levels.png)

*Fig. 3. Share of postings at each SFIA level (left) and each O*NET Job Zone (right), by the seniority words in the title.*

### 2.6 Reliability of the SFIA classification

- **Test–retest:** 300 of 300 re-asked postings received the same skill and 300 the same level (95% CI for skill agreement 98.7–100.0%). The API is deterministic for identical requests; this rules out random variation, not systematic error.
- **Cost of the shortlist:** offered all 147 skills instead of 20, the classifier gave the same answer for 166 of 200 postings (77.2–87.6%), and its unconstrained choice was inside the shortlist for 190 (91.0–97.3%).
- **Cost:** 13.3 million input tokens for all 10,134 distinct postings, about USD 1.33 at the Decisions API's published rate.

## 3. Insights, ranked by business impact

Insights are ranked by how directly they bear on the decision to add SFIA, then by the share of demand they affect. Coverage counts use all postings, so their intervals are narrow; none of the insights depends on the unfinished accuracy audit except where stated.

1. **SFIA adds the one dimension the other two lack for digital work: the level of responsibility.** Levels track title seniority (ρ = 0.79, 95% CI 0.79–0.80; ε² = 0.67, a large effect) where Job Zones do not (ρ = 0.22), and 56% of level variation lies within O*NET occupations. This separates entry from senior demand inside the 42.4% of classified postings in computing occupations. *Confidence: medium — consistency with titles is partly built in, and accuracy awaits the audit.*
2. **SFIA is a digital-and-business framework, not a general one.** It describes 99.9% of computing postings and 87.8% of the rest (odds ratio 134, 95% CI 53–340), and it declares 55% of engineering, construction and operations postings and 46% of public-service postings outside its scope. *Confidence: high for coverage (all postings, Wilson intervals); coverage is not correctness.*
3. **O*NET is the only framework that names the job for nearly every posting.** It covers 97.6% (97.3–97.9%) and describes 1,438 postings that ESCO cannot and 725 that SFIA cannot, against 166 and 189 the other way. *Confidence: high for coverage.*
4. **ESCO, as deployed, is the most specific about named tools and the least complete.** It uses 272 distinct skills over 41,039 mentions, but reaches 85.5% of postings (84.8–86.1%) and 60%–62% in engineering and public service. *Confidence: high for coverage; its granularity is measured on mentions and is not directly comparable.*
5. **The frameworks overlap but cannot be converted into one another.** NMI = 0.65 (0.64–0.65); an occupation leaves about 3.1 equally likely SFIA skills, and 435 catch-all postings spread over 62 SFIA skills. SFIA therefore has to be classified posting by posting, not derived from O*NET by a lookup table — which is already done, for about USD 1.33. *Confidence: high (grouped-jackknife intervals).*

## 4. Recommendations

1. **Add SFIA as a skill-and-level layer for digital and business-technology postings.** *Evidence and confidence:* insights 1, 2 and 5; medium until the audit is complete. *Expected impact:* a level of responsibility and a central professional skill for the 4,351 postings in computing occupations (42.4% of classified demand) and for business-technology postings where SFIA is in scope; the labels already exist for all 10,134 distinct postings. *Timeline and validation:* one to two weeks to integrate after the audit; validate with the audit's acceptability rates and a human review of 100 levels.
2. **Keep O*NET as the occupation layer for every posting.** *Evidence and confidence:* insight 3; high. *Expected impact:* an occupation for 97.6% of postings. *Timeline and validation:* no change (immediate); validate with the audit's O*NET acceptability.
3. **Keep ESCO for named tools and technologies, and filter its known false positives.** *Evidence and confidence:* insight 4 and §1.3; high. *Expected impact:* cleaner skill lists for the 85.5% of postings where ESCO finds skills. *Timeline and validation:* two to four weeks for a false-positive filter (*Scratch*, *Source*, 'data entry'); validate with the audit's ESCO precision.
4. **Do not apply SFIA to engineering, construction, operations or public-service jobs; use O*NET there.** *Evidence and confidence:* insight 2; high. *Expected impact:* avoids forced fits on 839 postings (8.2% of classified demand). *Timeline and validation:* immediate, as a rule in the pipeline; validate with the audit's 'outside scope' judgements.
5. **Collect better evidence.** Job descriptions (to measure responsibilities and interpersonal skills, and to check SFIA levels independently of titles), posting dates (for trends), and a human-labelled reference sample of about 300 postings (to replace model judges). *Timeline:* one to three months. *Validation:* re-run this comparison on the enriched data.

**Expected return.** A monetary return cannot be estimated: the dataset has no cost, enrolment or outcome data. The SFIA layer cost about USD 1.33 in API usage for all postings, so its running cost is negligible; the main cost is staff time to review it.

### Limitations and assumptions

- **Titles and tags only.** No posting has a job description; every framework sees the same thin evidence, which favours frameworks that can work from titles.
- **Model labelling.** O*NET and SFIA labels come from a language model; their accuracy is not established until the blind audit is complete.
- **Level circularity.** SFIA levels were judged from title seniority, so their agreement with seniority is partly by design.
- **One snapshot, one main source.** No dates; most postings are South African and from one aggregator, so shares describe this sample, not the continent.
- **ESCO as deployed.** ESCO is assessed as the observatory uses it (Digital Skills Collection, string matching), not as the full classification.
- **Duplicates.** Repeated postings inherit their original's labels and are counted as separate vacancies.

## 5. Methods and attribution

- **SFIA classification.** SFIA 9 has 147 skills and seven levels of responsibility. For each distinct posting, Qwen3-Embedding-8B shortlists the 20 SFIA skills nearest to its title and tags; the OpenAI Decisions API (gpt-6-luna) then answers one *choice* question (a shortlisted skill, 'none' or 'not identifiable') and one *score* question (the level). The O*NET layer uses the same two-stage method.
- **Statistics.** Wilson 95% intervals for proportions; Cochran's Q with exact McNemar tests, Holm-corrected; Miller–Madow entropy, normalised mutual information and conditional entropy with grouped-jackknife intervals (20 groups, because duplicate postings bias the bootstrap); Spearman's ρ; Kruskal–Wallis with ε². p-values below 0.001 are reported as p < 0.001.
- **SFIA.** SFIA 9 © SFIA Foundation, used under licence. This report names SFIA skills by code and name only and reproduces no SFIA descriptions; the SFIA workbook is kept out of the repository.
- **O*NET.** O*NET 31.0 Database, U.S. Department of Labor, Employment and Training Administration, used under the CC BY 4.0 licence.
- **ESCO.** ESCO v1.2.1 © European Union, reused under the European Commission's reuse policy.

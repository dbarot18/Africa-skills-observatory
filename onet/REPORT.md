# An O*NET occupation layer for the Africa Skills Observatory

**ESCO as the base, O*NET on top: a statistical comparison across all 10,512 job postings**

Africa Skills Observatory · research report · 19 October 2026  
Data: 10,512 job postings · O*NET 31.0 (August 2026) · ESCO v1.2.1 Digital Skills Collection

---

## Summary

The observatory classifies labour demand by string-matching skill names from ESCO's **Digital Skills Collection** against each posting's title and technology tags. That produces skill words, never an occupation. This report adds an **O*NET occupation layer on top of ESCO** and tests, over every posting in the database, what each can and cannot see. Every claim is a hypothesis with a named test, an effect size and a confidence interval (§4.7).

**The layer covers 97.6% of postings** (10,257 of 10,512; 95% CI 97.3–97.9%) across 326 O*NET occupations. Each posting's title, country, ESCO skills and board tags go to a two-stage pipeline: **Qwen3-Embedding-8B** shortlists the 20 nearest of O*NET's 1,016 occupations, a job-title match adds its own candidates, and the **OpenAI Decisions API** (gpt-6-luna) chooses one or declines. In a blind audit the model's answers were acceptable in 92%–100% of postings in every confidence band (n = 125), and where it disagreed with the job-title match it was better 44 times to 1 (n = 60). (Figs. 9–11)

- **ESCO is blind outside computing.** ESCO assigns no skill to 1.2% of computing postings but 23.5% of all others (odds ratio 24.8, 95% CI 18.8–32.8; χ²(18) = 1292.7, Cramér's V = 0.36). Of the 1,527 postings ESCO found nothing in, O*NET identifies 1,438. (Fig. 2)
- **ESCO tags do not identify the job.** *Communication* sits on 142 occupations, *Finance* on 125, *Data Analysis* on 108; concept tags leave more uncertainty than product tags (3.6 vs 2.4 bits, one-sided Mann–Whitney p = 2.0 × 10<sup>−5</sup>). (Fig. 3)
- **An occupation cannot be derived from ESCO tags.** A classifier trained on them reaches macro-F1 0.19 over 72 occupations — far above chance (0.013; corrected t = 43.0) but wrong for most postings. (Fig. 4)
- **Outside computing, ESCO's technology tags often do not fit the job.** 96.8% fit the occupation's O*NET technology profile on computing postings, 62.3% elsewhere (difference 34.5 points, 95% CI 31.9–37.0%). (Fig. 5)
- **The skills that matter most cannot be expressed in the deployed ESCO.** All 16 skills O*NET rates ≥ 3.0 across this demand are absent from it. (Fig. 6)
- **O*NET finds demand the postings never state.** Of 115 technologies flagged In Demand for ≥ 50 postings, the median is stated in 7% and 23 never. Excel is stated in 133 of 6,741 postings expected to need it. (Fig. 8)
- **Demand gets a skill tree.** 686 skills stated in the postings are placed on O*NET's own hierarchy — e.g. *Development software → Object-oriented development → TypeScript* (444 postings), *Data management → CRM software → crm* (709). (Figs. 12–13)

|  | Deployed ESCO | O*NET layer |
|---|---|---|
| Occupation identity | none | 326 occupations |
| Postings reached | 85.5% (≥ 1 tag) | 97.6% (occupation identified) |
| Skill importance | presence only | 1–5 importance for 35 skills |
| Cognitive and interpersonal skills | 0 of 16 that matter here | all 16 rated |
| Work environment | none | rated context items |
| Preparation level | none | Job Zone 1–5 (73% of demand at bachelor's level) |
| Skill hierarchy | flat list | O*NET branch → sub-branch → stated skill |
| Hot / In-Demand technologies | none | flagged per occupation |

> **Recommendation.** Keep ESCO as the base and add O*NET on top. Label every O*NET figure as a U.S. reference profile for the occupation, never as a measurement of the African job, and never merge the two into one number.

## 1. The question

The observatory measures skill demand from African job postings and compares it with national curricula. Its demand side rests on one step — extracting skills from each posting. This report asks where that extraction fails, whether O*NET layered on top repairs it, and whether the layer can reveal skills that are needed but absent from demand as it is written.

## 2. Data

### 2.1 Postings

10,512 postings from the observatory's job database, weighted toward South Africa, Nigeria and Kenya. Each has a **title** and, for 75.5% of them, a **technologies** field of tags supplied by the source board. **There is no job-description column**: everything below works from titles and tags.

### 2.2 ESCO, as the observatory uses it

The taxonomy (`lib/esco-taxonomy.json`) is built from **one ESCO file**, `digitalSkillsCollection_en.csv`: 1,160 entries, almost all ICT, matched as substrings of the title and tags. Across all postings it assigned 272 distinct skills. The comparison uses the skills **the observatory actually stored**, so it measures what the dashboard shows.

> **This is not a verdict on ESCO.** Full ESCO has an occupations pillar (~3,000 occupations) and a skills pillar (~13,900 skills); the observatory loaded neither. Several failures below belong to *this use of ESCO*.

### 2.3 O*NET

O*NET 31.0 (U.S. Department of Labor, Employment and Training Administration, August 2026), verified against SHA-256 `55033fc6…3987cd`: 1,016 occupations with titles, ~54,000 alternate titles, importance ratings for 35 skills and 33 knowledge areas, work context, Job Zones, task statements and technologies flagged *Hot* and *In Demand*. Ratings flagged *Recommend Suppress* are excluded.

### 2.4 Models

| Model | Where it runs | Used for | Why this one |
|---|---|---|---|
| Qwen3-Embedding-8B | ASU Research Computing gateway | shortlisting occupations | 4,096-d embeddings on university infrastructure; retrieval only |
| gpt-6-luna | OpenAI Decisions API | choosing the occupation; placing skills | answers only with an offered value, with a probability for every option |

## 3. What the deployed extraction produces

| Posting title | ESCO skills assigned |
|---|---|
| Nursery and Primary Teachers | **TypeScript**, Communication |
| Customer Service Representative | Customer Service, **Blockchain consensus mechanisms** |
| Procurement Officer | **Source (digital game creation systems)** |
| Human Resources Officer | **Database** |
| Legal Counsel | **Finance** |
| Full Stack Software Engineer | **Scratch** |
| School Bus Driver · Accountant · HR Generalist | **— nothing —** |

Three failures appear — **blindness** (no words for the work), **substring false positives** (*Scratch*, *Source*), and **no occupation**: nothing separates a statistician tagged *Data Analysis* from a marketing manager tagged *Data Analysis*.

## 4. Method

### 4.1 The pipeline

![Fig. 10](output/comparison/fig10_pipeline.png)

*Fig. 10. ESCO stays the evidence base; job-title matching and embedding retrieval propose candidates; the Decisions API chooses among them or declines; O*NET's profile is attached.*

Each stage exists because the one before it is not enough on its own:

1. **Job-title match (lexical candidates).** An O*NET job title in the posting, with seniority removed and ambiguous titles settled by the posting's ESCO skills, is strong evidence — but it reaches only a third of postings, and it follows O*NET's title lists literally: the job-title match was wrong on 20 of 60 postings where it disagreed with the model.
2. **Retrieval (Qwen3-Embedding-8B).** Offering all 1,016 occupations to a decision model is unreliable, so each posting is embedded with its tags and the 20 nearest occupations are retrieved. The shortlist contains the job-title match's occupation 91.9% of the time (recall@20; 76.8% at 5). Vectors **retrieve; they never decide**.
3. **Decision (gpt-6-luna).** A `choice` question offers the shortlist plus the rules' candidates, and two escape values: *none* (an occupation not offered) and *not_identifiable* ("Head", "Intern"). The model can only return an offered value and gives a probability for every option.
4. **O*NET profile.** The chosen occupation's ratings, Job Zone, work context and technologies are attached as U.S. reference values.

### 4.2 Validation

Two blind audits by one reviewer. **Head-to-head:** where the model and the job-title match disagreed, 60 postings were shown with the two answers as A and B in random order. **Bands:** 25 postings no rule matched were drawn from each of five confidence bands, the band hidden from the reviewer.

| Audit | n | Correct | Defensible | Wrong |
|---|---|---|---|---|
| Head-to-head: job-title match | 60 | 1 | 39 | 20 |
| Head-to-head: Decisions API | 60 | 41 | 19 | 0 |
| Decisions API, confidence 0.95+ | 25 | 15 | 9 | 1 |
| Decisions API, confidence 0.80-0.95 | 25 | 13 | 11 | 1 |
| Decisions API, confidence 0.60-0.80 | 25 | 17 | 7 | 1 |
| Decisions API, confidence 0.40-0.60 | 25 | 10 | 15 | 0 |
| Decisions API, confidence <0.40 | 25 | 9 | 14 | 2 |

![Fig. 11](output/comparison/fig11_validation.png)

*Fig. 11. Every confidence band reaches the exact job-title match's audited 87.5%, so all answers are used; where the model and the match disagree, the model is better.*

The model was better in 44 disagreements, the rule in 1 for the job-title match (sign test p = 2.6 × 10<sup>−12</sup>). Confidence orders *precision* — the share judged fully correct falls from the top band to the bottom — but not acceptability, so the threshold set by the pre-registered rule (lowest band reaching 87.5%) is 0. Agreement with job-title matches was tried first as a calibration target and abandoned: it reached only 53%–73%, because it scores the matches' own errors as the model's.

![Fig. 9](output/after/figures/fig9_mapping_accuracy.png)

*Fig. 9. Audited acceptability of each tier, Wilson 95% intervals.*

### 4.3 Coverage

| Source of the occupation | Postings | Share |
|---|---|---|
| Decisions API, agrees with job-title match | 3,052 | 29.0% |
| Decisions API, overrides job-title match | 2,591 | 24.6% |
| Decisions API, no job-title match | 4,486 | 42.7% |
| job-title match only (model declined) | 128 | 1.2% |
| unidentified — model answered *none* | 155 | 1.5% |
| unidentified — model answered *not_identifiable* | 100 | 1.0% |

![Fig. 1](output/after/figures/fig1_coverage.png)

*Fig. 1. The layer reaches nearly every posting; a tag is still not an occupation.*

531 mapped postings (5.2%) fall in O*NET catch-all occupations such as *Managers, All Other*, which carry no ratings. Computing is 42.4% of mapped postings.

### 4.4 Statistical methods

- **Proportions**: Wilson 95% intervals.
- **Association** between occupational group and ESCO blindness: Pearson χ² with Cramér's V, Cochran's rule checked (minimum expected count 2.2), p confirmed by 10,000 label permutations; computing vs other as an odds ratio with a Woolf interval.
- **Tag informativeness**: Shannon entropy over occupations for the 96 tags on ≥ 30 mapped postings; one-sided Mann–Whitney U and Spearman's ρ.
- **Occupation recovery**: logistic regression on ESCO-tag features, 5 × 5 repeated stratified CV against a stratified dummy on identical folds, Nadeau–Bengio corrected resampled t-test.
- **Technology fit**: cluster bootstrap over postings (4,000 resamples).
- **Job Zone shares**: Goodman simultaneous 95% intervals.
- **Representativeness**: total variation distance from all postings, bootstrap intervals.
- **Demand gap**: expected − observed, never a ratio; no test of observed ≤ expected, which holds by construction.

## 5. Results

### 5.1 Who the deployed extraction cannot see

| Occupational group | Mapped postings | No ESCO skill | 95% CI |
|---|---|---|---|
| Computer and Mathematical | 4,351 | 1.2% | 0.9–1.6% |
| Arts, Design, Entertainment, Sports, and Media | 298 | 12.1% | 8.9–16.3% |
| Office and Administrative Support | 549 | 13.1% | 10.5–16.2% |
| Business and Financial Operations | 1,338 | 20.3% | 18.2–22.5% |
| Management | 2,249 | 23.8% | 22.1–25.6% |
| Personal Care and Service | 16 | 25.0% | 10.2–49.5% |
| Sales and Related | 979 | 27.5% | 24.8–30.4% |
| Healthcare Practitioners and Technical | 19 | 31.6% | 15.4–54.0% |
| Architecture and Engineering | 131 | 35.9% | 28.2–44.4% |
| Protective Service | 44 | 36.4% | 23.8–51.1% |
| Other groups (n<15 each, pooled) | 24 | 37.5% | 21.2–57.3% |
| Life, Physical, and Social Science | 60 | 40.0% | 28.6–52.6% |
| Installation, Maintenance, and Repair | 22 | 40.9% | 23.3–61.3% |
| Legal | 61 | 41.0% | 29.5–53.5% |
| Educational Instruction and Library | 32 | 43.8% | 28.2–60.7% |
| Production | 19 | 47.4% | 27.3–68.3% |
| Community and Social Service | 25 | 48.0% | 30.0–66.5% |
| Transportation and Material Moving | 22 | 63.6% | 43.0–80.3% |
| Food Preparation and Serving | 18 | 72.2% | 49.1–87.5% |

![Fig. 2](output/after/figures/fig2_blind_by_group.png)

*Fig. 2. ESCO finds no skill in 1.2% of computing postings and 23.5% of the rest.*

χ²(18) = 1292.7, p = 1.5 × 10<sup>−263</sup>, Cramér's V = 0.355, permutation p < 10<sup>−4</sup>. A non-computing posting has 24.8 times the odds of receiving no skill (95% CI 18.8–32.8). Of the 1,527 postings ESCO found nothing in, O*NET identifies 1,438 (94.2%); the most common are Sales Managers, Sales Representatives of Services, Except Advertising, Insurance, Financial Services, and Travel, General and Operations Managers.

### 5.2 One tag, many occupations

| ESCO tag | Postings tagged | Distinct occupations | SOC groups | Outside computing |
|---|---|---|---|---|
| Communication | 1,001 | 142 | 19 | 77% |
| Leadership | 1,127 | 130 | 20 | 70% |
| Computer technology | 1,398 | 126 | 18 | 41% |
| Finance | 1,758 | 125 | 13 | 63% |
| Data Analysis | 1,613 | 108 | 13 | 39% |
| Agile | 1,356 | 74 | 9 | 18% |
| SQL | 2,038 | 63 | 8 | 9% |
| Python | 1,458 | 50 | 8 | 6% |
| Git | 1,017 | 39 | 9 | 3% |
| Amazon Web Services | 1,289 | 36 | 8 | 4% |
| DevOps | 1,282 | 35 | 7 | 4% |
| Microsoft Azure | 1,292 | 32 | 6 | 3% |

![Fig. 3](output/after/figures/fig3_tag_entropy.png)

*Fig. 3. Concept tags (filled) leave more uncertainty about the occupation than tags that name a product.*

Concept tags carry a median 3.62 bits against 2.45 for product tags (U = 1607, one-sided p = 2.0 × 10<sup>−5</sup>); more frequent tags are less informative (Spearman ρ = 0.16, p = 0.108). The tags that dominate the dashboard say least about who is being hired.

### 5.3 Can ESCO tags stand in for an occupation?

| Target | Classes | n | Metric | ESCO model | Chance | Corrected t | p |
|---|---|---|---|---|---|---|---|
| detailed occupation | 72 | 9,194 | f1 macro | 0.186 | 0.013 | 43.0 | 3.1 × 10<sup>−24</sup> |
| detailed occupation | 72 | 9,194 | balanced accuracy | 0.239 | 0.013 | 44.4 | 1.5 × 10<sup>−24</sup> |
| occupational group | 14 | 10,161 | f1 macro | 0.216 | 0.071 | 30.1 | 1.4 × 10<sup>−20</sup> |
| occupational group | 14 | 10,161 | balanced accuracy | 0.304 | 0.071 | 14.3 | 3.2 × 10<sup>−13</sup> |

![Fig. 4](output/after/figures/fig4_occupation_recovery.png)

*Fig. 4. Real occupational signal, far above chance, but not enough to identify the job.*

At macro-F1 0.19 across 72 occupations and 0.22 across 14 broad groups, most postings would get the wrong occupation, and 12% have no tag to learn from. The occupation has to come from the title.

### 5.4 Do the technology tags fit the job?

Each ESCO technology tag on a mapped posting was checked against that occupation's O*NET technology profile (17,346 tags that name a product; concepts were excluded, not failed).

![Fig. 5](output/after/figures/fig5_tech_fit.png)

*Fig. 5. 96.8% fit on computing postings, 62.3% elsewhere.*

Difference 34.5 points (95% CI 31.9–37.0%). Most frequent misfits: *Kubernetes* on Network and Computer Systems Administrators (50); *Git* on Data Warehousing Specialists (49); *Salesforce* on Business Operations Specialists, All Other (24). "Not in the profile" is not the same as wrong — the U.S. profile may simply not list it — but outside computing the tags are a weaker description of the job.

### 5.5 What only O*NET provides

| Job Zone | Meaning | Postings | Share | Goodman 95% CI |
|---|---|---|---|---|
| 2 | Some preparation (high school) | 1,097 | 11.2% | 10.4–12.0% |
| 3 | Medium preparation (vocational / associate) | 1,270 | 12.9% | 12.1–13.8% |
| 4 | Considerable preparation (bachelor's) | 7,200 | 73.3% | 72.2–74.4% |
| 5 | Extensive preparation (graduate) | 254 | 2.6% | 2.2–3.0% |

![Fig. 7](output/after/figures/fig7_job_zones.png)

*Fig. 7. Preparation level of demand, which ESCO cannot give.*

Job Zones let demand be split the way the curriculum side already is — degree, vocational, secondary (CLAUDE.md, rule 12) — so Rwanda's TVET Level 5 curriculum is compared with Zone 3 demand rather than all demand. O*NET also rates the conditions of work (U.S. reference, 1–5):

| Work context item | All mapped | Computing | Other |
|---|---|---|---|
| Face-to-Face Discussions with Individuals and Within Teams | 4.19 | 3.78 | 4.51 |
| Work With or Contribute to a Work Group or Team | 4.4 | 4.31 | 4.46 |
| Spend Time Sitting | 4.35 | 4.69 | 4.07 |
| Spend Time Standing | 2.1 | 1.77 | 2.37 |
| Outdoors, Exposed to All Weather Conditions | 1.54 | 1.16 | 1.84 |
| Exposed to Hazardous Conditions | 1.19 | 1.09 | 1.27 |
| Exposed to Hazardous Equipment | 1.2 | 1.08 | 1.3 |
| Time Pressure | 3.81 | 3.61 | 3.96 |
| Deal With External Customers or the Public in General | 3.14 | 2.24 | 3.86 |
| Importance of Being Exact or Accurate | 4.22 | 4.25 | 4.2 |
| Freedom to Make Decisions | 4.18 | 4.19 | 4.18 |
| Physical Proximity | 2.64 | 2.3 | 2.91 |

### 5.6 Skills the deployed extraction cannot represent

16 O*NET skills average ≥ 3.0 importance over this demand, and **none has any surface form in the deployed ESCO taxonomy:** Critical Thinking (3.81) · Active Listening (3.79) · Reading Comprehension (3.78) · Speaking (3.68) · Judgment and Decision Making (3.53) · Complex Problem Solving (3.50) · Writing (3.49) · Active Learning (3.45) · Monitoring (3.34) · Time Management (3.26) · Social Perceptiveness (3.25) · Coordination (3.24) · Systems Analysis (3.22) · Systems Evaluation (3.17) · Persuasion (3.10) · Service Orientation (3.10).

![Fig. 6](output/after/figures/fig6_skill_profiles.png)

*Fig. 6. Importance differs by occupation — information a presence-only list cannot hold.*

### 5.7 Finding skills that are missing from demand

For each technology O*NET flags **In Demand** for an occupation: **expected** = mapped postings whose occupation carries the flag; **observed** = those that mention it; **gap = expected − observed**. Names are matched by alias ("SQL" for "Structured query language SQL"); the office-suite result was confirmed by plain text search ("powerpoint" occurs once in all postings, "outlook" never).

![Fig. 8](output/after/figures/fig8_demand_gap.png)

*Fig. 8. Points sit on or below the line by construction; distance below it is the gap.*

| Technology | Expected | Observed | Gap | Observed share |
|---|---|---|---|---|
| Microsoft Excel | 6,741 | 133 | 6,608 | 2% |
| Microsoft Office software | 6,571 | 0 | 6,571 | 0% |
| Microsoft PowerPoint | 5,216 | 1 | 5,215 | 0% |
| Microsoft Outlook | 3,728 | 0 | 3,728 | 0% |
| Structured query language SQL | 4,667 | 1,893 | 2,774 | 41% |
| Python | 4,286 | 1,355 | 2,931 | 32% |
| Amazon Web Services AWS software | 3,852 | 1,096 | 2,756 | 28% |
| Microsoft Azure software | 3,997 | 1,132 | 2,865 | 28% |
| Atlassian JIRA | 3,378 | 188 | 3,190 | 6% |
| C++ | 2,744 | 62 | 2,682 | 2% |
| Linux | 2,927 | 413 | 2,514 | 14% |

| Occupation | Postings | In-demand technologies | Never stated | Stated in ≥ 25% |
|---|---|---|---|---|
| Software Developers | 1,743 | 30 | 1 | 11 |
| Sales Representatives of Services, Except Advert | 492 | 3 | 1 | 1 |
| Data Scientists | 422 | 21 | 1 | 5 |
| Computer Systems Engineers/Architects | 416 | 22 | 0 | 10 |
| Sales Managers | 409 | 5 | 3 | 0 |
| Marketing Managers | 322 | 6 | 2 | 0 |
| Data Warehousing Specialists | 284 | 10 | 5 | 2 |
| Customer Service Representatives | 255 | 3 | 2 | 0 |
| General and Operations Managers | 252 | 3 | 2 | 0 |
| Project Management Specialists | 239 | 6 | 3 | 0 |

> **How to read a gap.** It is not proof that employers do not want a tool. It may be **assumed** and never written (the office suite), **untagged** (board tags lean toward software), or **genuinely less in demand** than in the U.S. The layer gives a list of *where to look*.

## 6. Skills by domain, and the skill tree

### 6.1 What each domain needs

Domains are the SOC major groups carried in every O*NET code — a standard taxonomy, not a clustering. Word size is a skill's importance above the all-demand average, so skills that matter everywhere do not fill every cloud.

![Fig. 12](output/comparison/fig12_skill_domains.png)

*Fig. 12. Domains with ≥ 100 postings; smaller domains pooled. Exact weights in skill_domains.csv.*

| Domain | Postings | Most distinctive O*NET skills and knowledge |
|---|---|---|
| Computer and Mathematical | 4,351 | Programming, Computers and Electronics, Technology Design, Troubleshooting, Engineering and Technology |
| Management | 2,249 | Administration and Management, Personnel and Human Resources, Management of Personnel Resources, Management of Financial Resources, Sales and Marketing |
| Business and Financial Operations | 1,338 | Law and Government, Administrative, Administration and Management, Psychology, Sociology and Anthropology |
| Sales and Related | 979 | Sales and Marketing, Customer and Personal Service, Negotiation, Persuasion, Administrative |
| Office and Administrative Support | 549 | Administrative, Service Orientation, Customer and Personal Service, Public Safety and Security, Transportation |
| Arts, Design, Entertainment, Sports, and Media | 298 | Fine Arts, Communications and Media, Design, Sales and Marketing, Sociology and Anthropology |
| Architecture and Engineering | 131 | Design, Building and Construction, Engineering and Technology, Physics, Mechanical |
| All other domains (pooled) | 362 | Law and Government, Therapy and Counseling, Public Safety and Security, Chemistry, Biology |

### 6.2 The skill tree

The 704 skills stated in ≥ 5 postings (board tags and ESCO skills, merged by spelling) are placed on **O*NET's own content-model hierarchy** — Software Skills (2.E) and Knowledge (2.C), each with branches and sub-branches. 246 are O*NET products and take O*NET's own filing; 440 were placed by the Decisions API in two `choice` steps (branch, then sub-branch); 18 were judged not to be skills (sectors such as fintech and SaaS). A blind audit of 40 placements found 37 acceptable (92.5%).

![Fig. 13](output/skill_tree/fig13_skill_tree.png)

*Fig. 13. O*NET branch → sub-branch → the skills African postings state. Full tree in tree.csv.*

Management appears as *Business and Management → Administration and Management* (leadership 1,127, stakeholder management 665, project management 287); HR as *Personnel and Human Resources* (talent management 130, employee relations 97). Certifications such as SHRM appear in **no** posting, so the tree cannot show them; absence here is absence from the postings, not from the labour market.

## 7. Worked examples

Ten postings, chosen deterministically: for each occupation, the earliest posting whose ESCO output was empty or thinnest. O*NET values are U.S. reference ratings.

**Senior Manager - IFRS Professional Practice — South Africa**  
ESCO: *Accounting* → **Accountants and Auditors** (13-2011.00) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Reading Comprehension (3.88), Active Listening (3.50), Writing (3.50). Knowledge: Economics and Accounting (4.38), English Language (3.62). Context: Importance of Being Exact or Accurate (4.7). In demand: Intuit QuickBooks, Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint.

**School Bus Driver at Appleton Schools — Kenya**  
ESCO: *nothing* → **Bus Drivers, School** (53-3051.00) · Job Zone 2 — Some preparation (high school). Top skills: Active Listening (3.38), Critical Thinking (3.38), Monitoring (3.38). Knowledge: Transportation (4.55), Public Safety and Security (3.97). Context: Spend Time Sitting (4.3).

**Evergreen Requisition- Service Center Associate (Multiple Locations) — Kenya**  
ESCO: *nothing* → **Customer Service Representatives** (43-4051.00) · Job Zone 2 — Some preparation (high school). Top skills: Active Listening (4.00), Service Orientation (4.00), Speaking (3.88). Knowledge: Customer and Personal Service (4.70), English Language (3.92). Context: Deal With External Customers or the Public in General (4.8). In demand: Microsoft Excel, Microsoft Office software, Microsoft Outlook.

**Data Analyst — South Africa**  
ESCO: *nothing* → **Data Scientists** (15-2051.00) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Mathematics (4.38), Critical Thinking (4.25), Reading Comprehension (3.88). Knowledge: Mathematics (4.52), Computers and Electronics (4.24). Context: Spend Time Sitting (4.8). In demand: Amazon Web Services AWS software, Apache Hadoop, Apache Spark, C++, Git.

**Talent Acquisition Officer — Nigeria**  
ESCO: *nothing* → **Human Resources Specialists** (13-1071.00) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Speaking (4.12), Reading Comprehension (4.00), Active Listening (4.00). Knowledge: Personnel and Human Resources (4.62), Administrative (3.94). Context: Face-to-Face Discussions with Individuals and Within Teams (4.9). In demand: Applicant tracking software, Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint.

**Executive Assistant — South Africa**  
ESCO: *Finance* → **Executive Secretaries and Executive Administrative Assistants** (43-6011.00) · Job Zone 3 — Medium preparation (vocational / associate). Top skills: Reading Comprehension (4.00), Active Listening (4.00), Speaking (3.88). Knowledge: Administrative (4.52), English Language (4.16). Context: Face-to-Face Discussions with Individuals and Within Teams (4.7). In demand: Google Workspace software, Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint.

**Supply & Logistics Manager, P-4 — Ethiopia**  
ESCO: *nothing* → **Transportation, Storage, and Distribution Managers** (11-3071.00) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Reading Comprehension (3.88), Active Listening (3.88), Monitoring (3.75). Knowledge: Transportation (4.46), Administration and Management (4.14). Context: Face-to-Face Discussions with Individuals and Within Teams (4.8). In demand: Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint, Warehouse management system WMS.

**Legal Officer — Kenya**  
ESCO: *nothing* → **Lawyers** (23-1011.00) · Job Zone 5 — Extensive preparation (graduate). Top skills: Speaking (4.62), Reading Comprehension (4.50), Active Listening (4.50). Knowledge: Law and Government (4.98), English Language (4.66). Context: Freedom to Make Decisions (4.7). In demand: Microsoft Office software.

**Procurement Assistant — Egypt**  
ESCO: *nothing* → **Procurement Clerks** (43-3061.00) · Job Zone 2 — Some preparation (high school). Top skills: Reading Comprehension (4.00), Speaking (4.00), Active Listening (3.88). Knowledge: English Language (3.95), Administrative (3.78). Context: Importance of Being Exact or Accurate (4.8). In demand: Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint, Microsoft Word.

**Senior full-stack ai platform engineer — South Africa**  
ESCO: *Artificial Intelligence* → **Software Developers** (15-1252.00) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Programming (4.00), Critical Thinking (3.88), Judgment and Decision Making (3.62). Knowledge: Computers and Electronics (4.75), Mathematics (3.57). Context: Spend Time Sitting (5.0). In demand: Amazon Web Services AWS software, Apache Kafka, Atlassian JIRA, C, C#.

## 8. Is O*NET useful?

| Claim | Test | Result | Fig. |
|---|---|---|---|
| ESCO misses non-computing demand | χ², Cramér's V, permutation, odds ratio | OR 25 (19–33); V = 0.36 | 2 |
| Generic tags do not identify the job | Shannon entropy, Mann–Whitney | 3.6 vs 2.4 bits; p = 2.0 × 10<sup>−5</sup> | 3 |
| ESCO tags cannot stand in for occupation | repeated CV, corrected t | macro-F1 0.19 vs 0.013 | 4 |
| Tech tags misfit outside computing | cluster bootstrap | 96.8% vs 62.3%; Δ 31.9–37.0% | 5 |
| Key skills unrepresentable in ESCO | taxonomy lookup | 0 of 16 | 6 |
| O*NET adds preparation level | Goodman intervals | Zone 4: 73.3% (72.2–74.4%) | 7 |
| O*NET reveals unstated demand | expected − observed | median stated 7%; 23 never | 8 |
| The layer is accurate enough to use | blind audits, Wilson CI | 92%–100% acceptable by band; 44:1 vs job-title match | 9, 11 |

O*NET should **not replace** ESCO. ESCO is the EU standard and multilingual, which matters for francophone and lusophone Africa, and its occupations pillar would restore occupation identity. What O*NET adds even over full ESCO is quantitative: importance ratings, work context, Job Zones, a skill hierarchy, and the Hot and In-Demand flags. The European Commission publishes an official ESCO–O*NET crosswalk, so the two can share codes.

## 9. Limitations

- **O*NET describes U.S. occupations.** Every O*NET figure is a U.S. reference profile, not a measurement of the African job.
- **Titles and tags only.** No posting has a description.
- **One reviewer.** Every audit verdict was made by one person, blind to source and band where stated. A paper needs a second, independent coder and Cohen's κ.
- **A proprietary, non-deterministic model.** gpt-6-luna is an OpenAI beta model; a re-run need not reproduce its answers, so every answer is cached in `output/decisions.csv` and committed, with the model name.
- **The shortlist can miss.** Recall@20 is 91.9%: for the rest, the right occupation was not offered and the model could only choose a neighbour or decline.
- **Title conventions differ.** "Officer" and "Executive" often mean more senior roles in African and British usage than in U.S. titles.
- **The skill tree inherits two judgements**: O*NET's filing of products (AWS sits under database query software) and the model's placement of concepts (92.5% acceptable; Agile and Scrum landed under Engineering and Technology while Kanban went to Administration and Management).
- **The technology check covers named products only**, and four generic nouns inside product names were excluded by hand (*Project Management*, *Database*, *Web services*, *Database management systems*).
- **The gap measure cannot separate assumed, untagged and genuinely absent demand** (§5.7).

## 10. Next steps

1. **A second coder** on the head-to-head, band and skill-tree audits, with Cohen's κ.
2. **Load ESCO's occupations and full skills pillars** and the official ESCO–O*NET crosswalk, so both layers share occupation codes.
3. **Collect posting descriptions**, which would let the layer see soft skills, certifications and trade skills that titles cannot carry.
4. **Use Job Zones to align demand with curriculum level** in the gap measure.
5. **Pin and re-validate the decision model** whenever its version changes.

## 11. Reproducing this report

```bash
cd onet
./scripts/fetch_onet.sh                  # O*NET 31.0, SHA-256 checked
./scripts/export_postings.sh             # postings + stored ESCO skills
python3 scripts/shortlist.py             # Qwen3-Embedding-8B shortlists (ASU)
python3 scripts/decide.py                # Decisions API, cached in output/decisions.csv
MAPPING=before python3 scripts/analyse.py && MAPPING=before python3 scripts/figures.py
MAPPING=after  python3 scripts/analyse.py && MAPPING=after  python3 scripts/figures.py
python3 scripts/compare.py && python3 scripts/pipeline_figure.py
python3 scripts/skill_domains.py && python3 scripts/skill_tree.py && python3 scripts/skill_tree_figure.py
python3 scripts/build_report.py          # REPORT.md and REPORT.pdf
```

Every number in this report is read from `output/` by `scripts/build_report.py`; none is typed by hand.

### Attribution

This report includes information from the **O*NET 31.0 Database** by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), used under the CC BY 4.0 license (creativecommons.org/licenses/by/4.0). O*NET® is a trademark of USDOL/ETA. The data were filtered, aggregated and matched to job postings by the authors, with the help of language models; USDOL/ETA has not approved, endorsed or tested these modifications. ESCO v1.2.1 is published by the European Commission.

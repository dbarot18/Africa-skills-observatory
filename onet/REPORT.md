# Adding an O*NET occupation layer to the Africa Skills Observatory

**A statistical comparison with the deployed ESCO skill extraction across all 10,512 job postings**

Africa Skills Observatory · research report · 19 October 2026  
Data: 10,512 job postings · O*NET 31.0 (August 2026) · ESCO v1.2.1 Digital Skills Collection

---

## Summary

The observatory classifies labour demand by string-matching skill names from ESCO's **Digital Skills Collection** against each posting's title and technology tags. This report tests, over every one of the 10,512 postings in the database, what that extraction can and cannot see, and whether an **O*NET occupation layer** fixes what it misses. Each claim below is a hypothesis with a named test, an effect size and a confidence interval; the full methods are in §4.4.

- **ESCO is blind outside computing.** Among postings whose occupation is known, ESCO assigns no skill to 0.6% of computing jobs but 22.8% of all others (odds ratio 49.7, 95% CI 25.6–96.6; χ²(10) = 478.1, Cramér's V = 0.36, permutation p < 10<sup>−4</sup>). Transport loses 56%, engineering 40%, sales 38%. (Fig. 2)
- **ESCO tags do not identify the job.** Generic tags spread across dozens of occupations — *Communication* across 85, *Finance* across 79, *Data Analysis* across 64. Concept tags carry more uncertainty about the occupation than product tags (median 3.4 vs 2.3 bits, one-sided Mann–Whitney p = 8.4 × 10<sup>−5</sup>). (Fig. 3)
- **Even a trained classifier cannot recover the occupation from ESCO tags.** Predicting the O*NET occupation from a posting's ESCO tags reaches macro-F1 0.31 over 40 occupations — far above chance (0.025; corrected t = 28.3) but wrong for most postings. (Fig. 4)
- **Outside computing, half of ESCO's technology tags do not fit the job.** 95.4% of technology tags on computing postings are in that occupation's O*NET technology profile, against 47.4% elsewhere (difference 48.0 points, 95% cluster-bootstrap CI 42.7–53.0%). (Fig. 5)
- **The skills that matter most cannot be expressed in the deployed ESCO.** All 16 skills that O*NET rates 3.0 or higher on average across this demand — Critical Thinking, Reading Comprehension, Active Listening and others — have no entry in the deployed taxonomy. (Fig. 6)
- **O*NET finds demand the postings never state.** Of 108 technologies O*NET flags *In Demand* for at least 50 mapped postings, the median is stated in 7% of them and 18 are never stated. Microsoft Excel is stated in 65 of 2,627 postings that would be expected to need it. (Fig. 8)

**The cost.** O*NET identifies the occupation of 3,608 postings (34.3%, 95% CI 33.4–35.2%) across 193 occupations, at an audited 88–90% accuracy. ESCO tags 85.5% of postings with at least one skill. ESCO reaches more postings; O*NET says much more about the ones it reaches. The two answer different questions, and the recommendation is to use them together. (Figs. 1, 9)

|  | Deployed ESCO | O*NET layer |
|---|---|---|
| Occupation identity | none | 193 occupations |
| Postings reached | 85.5% (≥ 1 tag) | 34.3% (occupation identified) |
| Skill importance | presence only | 1–5 importance for 35 skills |
| Cognitive and interpersonal skills | 0 of 16 that matter here | all 16 rated |
| Work environment | none | rated context items (public contact, hazards, time pressure) |
| Preparation level | none | Job Zone 1–5 (72% of mapped demand at bachelor's level) |
| Hot / In-Demand technologies | none | flagged per occupation |

> **Recommendation.** Add O*NET as a second layer *alongside* ESCO, not as a replacement. Label every O*NET figure as a U.S. reference profile for the occupation, never as a measurement of the African job, and never merge the two into one number.

## 1. The question

The observatory measures skill demand from African job postings and compares it with national curricula. Its demand side rests on a single step — extracting skills from each posting. This report asks whether that extraction is adequate, where it fails, and whether O*NET can be layered on top to repair what it misses; in particular, whether it can reveal skills that are needed but absent from demand as it is written.

The comparison is framed as five testable claims. Each is paired with the figure that tests it and the statistic that decides it (summarised in §7).

## 2. Data

### 2.1 Postings

10,512 postings from the observatory's job database, weighted toward South Africa, Nigeria and Kenya. Each has a **title** and, for 75.5% of them, a **technologies** field of tags supplied by the source board. **There is no job-description column.** Everything below — ESCO and O*NET alike — works from titles and tags alone. The postings have 8,194 distinct titles.

### 2.2 ESCO, as the observatory uses it

The taxonomy (`lib/esco-taxonomy.json`) is built from **one ESCO file**, `digitalSkillsCollection_en.csv`: 1,160 entries, almost all ICT. The extractor lowercases the title and tags and looks for each entry's surface forms as substrings. Across all postings it assigned 272 distinct skills. The comparison uses the skills **the observatory actually stored**, not a re-run of the extractor, so it measures what the dashboard shows.

> **This is not a verdict on ESCO.** Full ESCO has an occupations pillar of roughly 3,000 occupations and a skills pillar of roughly 13,900 skills; the observatory loaded neither. Several failures below belong to *this use of ESCO*, and loading ESCO's occupations would repair some of them. §7 separates what O*NET adds over full ESCO from what it merely restores.

### 2.3 O*NET

O*NET 31.0 (U.S. Department of Labor, Employment and Training Administration, August 2026), downloaded as `db_31_0_csv.zip` and verified against SHA-256 `55033fc6…3987cd`. It describes 1,016 occupations. Ratings flagged *Recommend Suppress* are excluded.

| File | Used for |
|---|---|
| occupation_data | title and description of each occupation |
| job_titles, sample_of_reported_titles | ~54,000 alternate and reported titles, for matching |
| essential_skills, transferable_skills | importance (1–5) of 35 skills — split into two files from 31.0 |
| knowledge | importance of 33 knowledge domains |
| work_context | the physical and social work environment |
| job_zones | preparation level, 1–5 |
| software_skills | technologies, with Hot Technology and In Demand flags |
| task_statements | core tasks |

## 3. A handful of postings

What the deployed extraction stores for a few real postings:

| Posting title | ESCO skills assigned |
|---|---|
| Nursery and Primary Teachers | **TypeScript**, Communication |
| Customer Service Representative | Customer Service, **Blockchain consensus mechanisms** |
| Procurement Officer | **Source (digital game creation systems)** |
| Human Resources Officer | **Database** |
| Inside Sales Representative | **SPARK**, Salesforce, **Service-oriented modelling** |
| Legal Counsel | **Finance** |
| Executive Assistant | **Finance** |
| Full Stack Software Engineer | **Scratch** |
| School Bus Driver · Primary School Teachers · Accountant · HR Generalist | **— nothing —** |

Three different failures appear, and they need different fixes:

- **Blindness.** Teachers, drivers, accountants and HR staff get nothing, because a digital-skills taxonomy has no words for their work.
- **Substring false positives.** *Scratch*, *SPARK*, *Source* and *Blockchain consensus mechanisms* are matched on a word that occurs in the posting with a different meaning.
- **No occupation.** Even where the tags are right, they describe skills, never the job. Nothing separates a statistician tagged *Data Analysis* from a marketing manager tagged *Data Analysis* — the sense in which the current data "classifies everyone as a data person".

## 4. Method

### 4.1 Matching a posting to an O*NET occupation

Matching is **lexical and deterministic**: every match can be explained from the strings alone. Resolving an entity by its *name* is where nearest-neighbour similarity does the most damage — a confident wrong occupation is worse than none — so no embeddings are used here.

Each title is cleaned: the employer is cut ("Driver *at MOE Business Limited*"), the first segment is kept, plurals are folded only where O*NET has the singular, and *full time* / *part time* are removed as phrases (removing "full" alone turned "Senior Full Stack Developer" into "stack developer"). Two tiers are then tried:

| Tier | Rule |
|---|---|
| exact | the cleaned title is one of O*NET's titles |
| core | exact once seniority words are removed ("Senior Accountant" → "accountant") |

When an O*NET title belongs to several occupations — "Data Analyst" is listed under eight — it is resolved only by O*NET's own evidence: the occupation whose *primary* title it is; then the one O*NET attests from the most *sources*; then its *reported* titles. A remaining tie is marked **ambiguous** and excluded rather than settled by picking one. A **specialty** occupation (code not ending in .00) is accepted only if the posting contains the words that distinguish it — O*NET lists "Business Development Manager" only under *Wind Energy Development Managers*.

### 4.2 Audited accuracy

A third, fuzzy **token** tier (weighted word overlap) was built and then switched off after an audit. Forty random postings were drawn from each tier and every match judged correct, defensible or wrong (`output/mapping_audit_sample.csv`).

| Tier | n | Acceptable | 95% CI | Wrong | 95% CI |
|---|---|---|---|---|---|
| exact | 40 | 87.5% | 73.9–94.5% | 12.5% | 5.5–26.1% |
| core | 40 | 90.0% | 76.9–96.0% | 10.0% | 4.0–23.1% |
| token | 40 | 62.5% | 47.0–75.8% | 37.5% | 24.2–53.0% |

![Fig. 9](output/figures/fig9_mapping_accuracy.png)

*Fig. 9. The exact and core tiers are acceptable about nine times in ten; the fuzzy tier was wrong more than a third of the time ("Support Officer" → *Military Officer Special and Tactical Operations Leaders*) and is not used.*

Most "defensible" verdicts reflect O*NET's own coding — "Data Engineer" → *Database Architects* is where O*NET files it — rather than mapping errors.

### 4.3 Coverage

| Outcome | Postings | Share |
|---|---|---|
| exact | 2,552 | 24.3% |
| core | 1,056 | 10.0% |
| **identified, single occupation** | **3,608** | **34.3%** |
| ambiguous | 741 | 7.0% |
| unmapped | 6,163 | 58.6% |

![Fig. 1](output/figures/fig1_coverage.png)

*Fig. 1. Coverage is the price of precision: ESCO reaches more postings, but a tag is not an occupation.*

**The mapped subset is not a random sample.** 42.4% of mapped postings are computing jobs, because software titles are standardised and match O*NET well. Every share computed over mapped postings inherits that skew. Of the 3,608 mapped postings, 227 (6.3%) fall in catch-all occupations such as *Managers, All Other*, which carry no ratings.

The 6,904 postings not identified (unmapped or ambiguous) form a long tail: they have 4,234 distinct cleaned titles, and the 50 most common cover only 20.1%. They are, however, concentrated in a few **head nouns**: *manager* (1,174), *engineer* (1,048), *developer* (680), *analyst* (332), *specialist* (240) together cover 50.3%. The most frequent single titles are "full stack developer" (223), "full stack engineer" (100), "backend engineer" (83), "business development manager" (75), "sales development representative" (62).

### 4.4 Statistical methods

- **Proportions** carry Wilson 95% intervals, which stay inside [0, 1] and behave at small n.
- **Association** between occupational group and ESCO blindness: Pearson χ² with Cramér's V. Small expected cells were checked against Cochran's rule (minimum expected count 2.1; 14% of cells below 5 — rule met), and the p-value was confirmed by 10,000 label permutations. The computing vs non-computing contrast is an odds ratio with a Woolf interval (statsmodels `Table2x2`).
- **Tag informativeness**: Shannon entropy (bits) of each tag's distribution over O*NET occupations, for the 76 tags on at least 30 mapped postings; concept vs product tags compared by one-sided Mann–Whitney U, and the frequency–entropy relation by Spearman's ρ.
- **Occupation recovery**: multinomial logistic regression on binary ESCO-tag features, 5 × 5 repeated stratified cross-validation, compared with a stratified dummy classifier on identical folds using the Nadeau–Bengio corrected resampled t-test (the naive paired t-test is anti-conservative because training sets overlap). Reported for macro-F1 and balanced accuracy, at the detailed-occupation and SOC-group levels.
- **Technology fit**: a cluster bootstrap over postings (4,000 resamples), because tags on one posting are not independent; intervals are percentile intervals.
- **Job Zone shares**: Goodman simultaneous 95% intervals for the multinomial.
- **Demand gap**: expected − observed, a subtraction, never a ratio. No significance test is applied to observed ≤ expected, because it holds by construction.

## 5. Results

### 5.1 Who the deployed extraction cannot see

Among mapped postings, the share that received **no ESCO skill at all**, by SOC major group:

| Occupational group | Mapped postings | No ESCO skill | 95% CI |
|---|---|---|---|
| Computer and Mathematical | 1,529 | 0.6% | 0.3–1.1% |
| Arts, Design, Entertainment, Sports, and Media | 134 | 11.9% | 7.5–18.5% |
| Office and Administrative Support | 249 | 16.5% | 12.4–21.6% |
| Business and Financial Operations | 341 | 17.6% | 13.9–22.0% |
| Management | 1,017 | 22.6% | 20.2–25.3% |
| Legal | 26 | 23.1% | 11.0–42.1% |
| Life, Physical, and Social Science | 17 | 23.5% | 9.6–47.3% |
| Sales and Related | 159 | 37.7% | 30.6–45.5% |
| Other groups (n<15 each, pooled) | 62 | 38.7% | 27.6–51.2% |
| Architecture and Engineering | 58 | 39.7% | 28.1–52.5% |
| Transportation and Material Moving | 16 | 56.2% | 33.2–76.9% |

![Fig. 2](output/figures/fig2_blind_by_group.png)

*Fig. 2. The extraction sees computing demand almost perfectly and loses a fifth to a half of most other groups.*

The association is strong and not a small-sample artefact: χ²(10) = 478.1, p = 2.1 × 10<sup>−96</sup>, Cramér's V = 0.364, permutation p < 10<sup>−4</sup> (10,000 permutations, none as extreme). A non-computing posting has 49.7 times the odds of receiving no skill (95% CI 25.6–96.6). Of the 1,527 postings ESCO found nothing in, the O*NET layer identifies 482 (31.6%) — mostly sales, marketing, HR, finance and general managers.

### 5.2 One tag, many occupations

| ESCO tag | Postings tagged | Distinct occupations | SOC groups | Outside computing |
|---|---|---|---|---|
| Communication | 1,001 | 85 | 14 | 82% |
| Finance | 1,758 | 79 | 12 | 60% |
| Leadership | 1,127 | 73 | 12 | 70% |
| Computer technology | 1,398 | 71 | 13 | 40% |
| Data Analysis | 1,613 | 64 | 12 | 29% |
| Agile | 1,356 | 48 | 10 | 26% |
| SQL | 2,038 | 43 | 8 | 9% |
| Microsoft Azure | 1,292 | 27 | 8 | 3% |
| Amazon Web Services | 1,289 | 27 | 7 | 4% |
| DevOps | 1,282 | 27 | 7 | 6% |
| Python | 1,458 | 24 | 5 | 4% |
| Git | 1,017 | 24 | 6 | 3% |

A tag that sits on 64 occupations cannot tell them apart. Entropy makes that precise: it is the number of bits still needed to name the occupation once the tag is known.

![Fig. 3](output/figures/fig3_tag_entropy.png)

*Fig. 3. Concept tags (filled diamonds) sit higher — they leave more uncertainty about the occupation than tags that name a product.*

Concept tags carry a median 3.42 bits against 2.26 for product tags (Mann–Whitney U = 1069, one-sided p = 8.4 × 10<sup>−5</sup>). More frequent tags are also less informative (Spearman ρ = 0.42, p = 1.9 × 10<sup>−4</sup>), so the tags that dominate the dashboard are the ones that say least about who is being hired. The repository already records that *Data Analysis* also absorbs "data entry", clerical work, which inflates it further.

### 5.3 Can ESCO tags stand in for an occupation?

The strongest form of the question: give a classifier every ESCO tag and the O*NET occupation as the label, and see how well it learns to recover the job.

| Target | Classes | n | Metric | ESCO model | Chance | Corrected t | p |
|---|---|---|---|---|---|---|---|
| detailed occupation | 40 | 3,007 | f1 macro | 0.313 | 0.025 | 28.3 | 6.2 × 10<sup>−20</sup> |
| detailed occupation | 40 | 3,007 | balanced accuracy | 0.374 | 0.026 | 25.8 | 5.1 × 10<sup>−19</sup> |
| occupational group | 8 | 3,513 | f1 macro | 0.345 | 0.124 | 19.1 | 5.0 × 10<sup>−16</sup> |
| occupational group | 8 | 3,513 | balanced accuracy | 0.417 | 0.125 | 13.6 | 9.3 × 10<sup>−13</sup> |

![Fig. 4](output/figures/fig4_occupation_recovery.png)

*Fig. 4. ESCO tags carry real occupational signal — far above chance — but not enough to identify the job.*

Both readings matter. ESCO tags are not noise: the model beats chance by a wide, significant margin. But at macro-F1 0.31 across 40 occupations, and 0.35 even across just 8 broad groups, most postings would be assigned the wrong occupation; 10% of them have no tag to learn from at all. An occupation layer cannot be derived from the ESCO output — it has to come from the title.

### 5.4 Do the technology tags fit the job?

O*NET lists the technologies each occupation actually uses. For each technology tag ESCO assigned to a mapped posting, we checked whether it is in that occupation's O*NET technology profile. Only tags that name a real product were checked (6,513 tags); concepts such as *Finance*, *Agile* and *Leadership* cannot be checked against a technology list and were **excluded, not failed**.

![Fig. 5](output/figures/fig5_tech_fit.png)

*Fig. 5. On computing jobs the tags fit; on every other kind of job, about half do not.*

The difference is 48.0 percentage points (95% CI 42.7–53.0%, cluster bootstrap over postings). The most frequent mismatches include *Power BI* on Statisticians and *SQL* or *Power BI* on catch-all managers. "Not in the O*NET profile" is **not** the same as wrong — a statistician in Nairobi may genuinely use Power BI — but outside computing the tags stop being a reliable description of the occupation.

### 5.5 What only O*NET provides

**Preparation level.** O*NET's Job Zone gives each occupation a preparation level, which the observatory cannot estimate today.

| Job Zone | Meaning | Postings | Share | Goodman 95% CI |
|---|---|---|---|---|
| 2 | Some preparation (high school) | 213 | 6.2% | 5.3–7.4% |
| 3 | Medium preparation (vocational / associate) | 330 | 9.7% | 8.5–11.0% |
| 4 | Considerable preparation (bachelor's) | 2,455 | 71.9% | 69.9–73.8% |
| 5 | Extensive preparation (graduate) | 417 | 12.2% | 10.9–13.7% |

![Fig. 7](output/figures/fig7_job_zones.png)

*Fig. 7. Mapped demand is mostly bachelor's level — partly because the mapped subset over-represents computing.*

This connects to the curriculum side, which already separates degree, vocational and secondary sources and forbids ranking across them (CLAUDE.md, rule 12). With Job Zones, demand can be split the same way, so Rwanda's TVET Level 5 curriculum is compared with Zone 3 demand rather than with all demand.

**Work environment.** O*NET rates the conditions of each occupation. Posting-weighted over the mapped demand (U.S. reference scale 1–5):

| Work context item | All mapped | Computing | Other |
|---|---|---|---|
| Face-to-Face Discussions with Individuals and Within Teams | 4.29 | 3.94 | 4.57 |
| Work With or Contribute to a Work Group or Team | 4.4 | 4.31 | 4.48 |
| Spend Time Sitting | 4.39 | 4.73 | 4.1 |
| Spend Time Standing | 2.06 | 1.78 | 2.29 |
| Outdoors, Exposed to All Weather Conditions | 1.48 | 1.11 | 1.79 |
| Exposed to Hazardous Conditions | 1.17 | 1.06 | 1.27 |
| Exposed to Hazardous Equipment | 1.21 | 1.05 | 1.34 |
| Time Pressure | 3.85 | 3.6 | 4.05 |
| Deal With External Customers or the Public in General | 3.14 | 2.29 | 3.84 |
| Importance of Being Exact or Accurate | 4.25 | 4.25 | 4.26 |
| Freedom to Make Decisions | 4.22 | 4.19 | 4.25 |
| Physical Proximity | 2.64 | 2.35 | 2.87 |

ESCO has no equivalent. This is what would let the observatory describe *what the work is like*, not only which tools it uses.

### 5.6 Skills the deployed extraction cannot represent

Averaging O*NET importance over the mapped demand gives 16 skills rated 3.0 or higher. **None has any surface form in the deployed ESCO taxonomy:** Critical Thinking (3.84) · Reading Comprehension (3.82) · Active Listening (3.79) · Speaking (3.72) · Judgment and Decision Making (3.60) · Complex Problem Solving (3.59) · Writing (3.49) · Active Learning (3.45) · Monitoring (3.34) · Time Management (3.28) · Social Perceptiveness (3.26) · Coordination (3.26) · Systems Analysis (3.22) · Systems Evaluation (3.14) · Persuasion (3.08) · Service Orientation (3.06).

![Fig. 6](output/figures/fig6_skill_profiles.png)

*Fig. 6. Importance differs by occupation, which is the information a presence-only skill list cannot hold.*

The profiles are not uniform: across the 16 occupations shown, Programming varies with standard deviation 0.99 and Mathematics 0.74, while Critical Thinking varies by only 0.29 — it matters everywhere. This is the documented soft-skill blind spot (soft skills are unmeasurable from titles) seen from the other side: O*NET supplies, as a reference, exactly what title-only extraction can never measure.

### 5.7 Finding skills that are missing from demand

This is the capability asked for. For each technology O*NET flags **In Demand** for an occupation:

- **expected** — mapped postings whose occupation carries that flag;
- **observed** — those that actually mention it, in the title, tags or ESCO skills;
- **gap = expected − observed** — a subtraction, as the repository requires for every gap (rule 3).

Technology names are matched by alias, because postings use short names — "SQL" rather than "Structured query language SQL". Requiring every word of O*NET's full name, as a first version did, reported SQL in 0 of 1,673 postings while ESCO had found it in over 2,000: a gap made entirely by the matcher. The office-suite results were also checked by plain text search of all postings: "powerpoint" occurs once, "outlook" and "microsoft office" never, "excel" 157 times.

![Fig. 8](output/figures/fig8_demand_gap.png)

*Fig. 8. Every point sits on or below the line by construction; the distance below it is the gap. The office suite is expected almost everywhere and stated almost nowhere.*

| Technology | Expected | Observed | Gap | Observed share |
|---|---|---|---|---|
| Microsoft Excel | 2,627 | 65 | 2,562 | 2% |
| Microsoft Office software | 2,540 | 1 | 2,539 | 0% |
| Microsoft PowerPoint | 2,152 | 0 | 2,152 | 0% |
| Microsoft Outlook | 1,175 | 0 | 1,175 | 0% |
| Structured query language SQL | 1,686 | 803 | 883 | 48% |
| Python | 1,532 | 636 | 896 | 42% |
| Amazon Web Services AWS software | 1,287 | 475 | 812 | 37% |
| Microsoft Azure software | 1,355 | 489 | 866 | 36% |
| Oracle Java | 1,045 | 215 | 830 | 21% |
| Apache Kafka | 955 | 114 | 841 | 12% |
| Atlassian JIRA | 825 | 57 | 768 | 7% |
| C++ | 788 | 24 | 764 | 3% |

By occupation, the gaps concentrate outside computing. Software Developers state 11 of their 30 in-demand technologies in at least a quarter of postings. Human Resources Specialists never state 7 of 7 — including applicant tracking software, Oracle HRIS and Workday. Executive Secretaries never state 6 of 9, and none appears in a quarter of their postings. Statisticians never state 3 of 11 — R, Stata and statistical software — partly a mapping effect, since many arrive through the ambiguous title "Data Analyst".

> **How to read a gap.** A gap is not proof that African employers do not want a tool. Three things produce it, and the data cannot yet separate them: the tool is **assumed** and never written down (most likely for the office suite); the board's **tags were not built to carry it** (the technologies field leans toward software roles); or it is **genuinely less in demand** than in the U.S. What the layer provides is a principled list of *where to look* — specific occupation–technology pairs that a survey, or posting text once descriptions are collected, can resolve.

## 6. Worked examples

Ten postings, chosen deterministically: for each occupation, the earliest posting whose ESCO output was empty or thinnest. O*NET values are U.S. reference ratings.

**Senior Accounting Officer — Ghana**  
ESCO: *Accounting* → **Accountants and Auditors** (13-2011.00, core match) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Reading Comprehension (3.88), Active Listening (3.50), Writing (3.50). Knowledge: Economics and Accounting (4.38), English Language (3.62). Context: Importance of Being Exact or Accurate (4.7). In demand: Intuit QuickBooks, Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint.

**School Bus Driver at Appleton Schools — Kenya**  
ESCO: *nothing* → **Bus Drivers, School** (53-3051.00, exact match) · Job Zone 2 — Some preparation (high school). Top skills: Active Listening (3.38), Critical Thinking (3.38), Monitoring (3.38). Knowledge: Transportation (4.55), Public Safety and Security (3.97). Context: Spend Time Sitting (4.3).

**Customer Service Representative — Kenya**  
ESCO: *Customer Service* → **Customer Service Representatives** (43-4051.00, exact match) · Job Zone 2 — Some preparation (high school). Top skills: Active Listening (4.00), Service Orientation (4.00), Speaking (3.88). Knowledge: Customer and Personal Service (4.70), English Language (3.92). Context: Deal With External Customers or the Public in General (4.8). In demand: Microsoft Excel, Microsoft Office software, Microsoft Outlook.

**Data Scientist (NPSA) — South Africa**  
ESCO: *Data Science* → **Data Scientists** (15-2051.00, exact match) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Mathematics (4.38), Critical Thinking (4.25), Reading Comprehension (3.88). Knowledge: Mathematics (4.52), Computers and Electronics (4.24). Context: Spend Time Sitting (4.8). In demand: Amazon Web Services AWS software, Apache Hadoop, Apache Spark, C++, Git.

**HR Generalist — Nigeria**  
ESCO: *nothing* → **Human Resources Specialists** (13-1071.00, exact match) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Speaking (4.12), Reading Comprehension (4.00), Active Listening (4.00). Knowledge: Personnel and Human Resources (4.62), Administrative (3.94). Context: Face-to-Face Discussions with Individuals and Within Teams (4.9). In demand: Applicant tracking software, Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint.

**Executive Assistant — South Africa**  
ESCO: *Finance* → **Executive Secretaries and Executive Administrative Assistants** (43-6011.00, exact match) · Job Zone 3 — Medium preparation (vocational / associate). Top skills: Reading Comprehension (4.00), Active Listening (4.00), Speaking (3.88). Knowledge: Administrative (4.52), English Language (4.16). Context: Face-to-Face Discussions with Individuals and Within Teams (4.7). In demand: Google Workspace software, Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint.

**Service Delivery Manager — South Africa**  
ESCO: *nothing* → **Transportation, Storage, and Distribution Managers** (11-3071.00, exact match) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Reading Comprehension (3.88), Active Listening (3.88), Monitoring (3.75). Knowledge: Transportation (4.46), Administration and Management (4.14). Context: Face-to-Face Discussions with Individuals and Within Teams (4.8). In demand: Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint, Warehouse management system WMS. **A mapping error, kept on purpose.** O*NET lists the title under this occupation, but in a South African posting it is far more likely an IT service role — a concrete instance of the 10–12% of matches the audit found wrong.

**Legal Counsel — Burkina Faso**  
ESCO: *Finance* → **Lawyers** (23-1011.00, exact match) · Job Zone 5 — Extensive preparation (graduate). Top skills: Speaking (4.62), Reading Comprehension (4.50), Active Listening (4.50). Knowledge: Law and Government (4.98), English Language (4.66). Context: Freedom to Make Decisions (4.7). In demand: Microsoft Office software.

**Procurement Officer — Uganda**  
ESCO: *nothing* → **Procurement Clerks** (43-3061.00, exact match) · Job Zone 2 — Some preparation (high school). Top skills: Reading Comprehension (4.00), Speaking (4.00), Active Listening (3.88). Knowledge: English Language (3.95), Administrative (3.78). Context: Importance of Being Exact or Accurate (4.8). In demand: Microsoft Excel, Microsoft Office software, Microsoft Outlook, Microsoft PowerPoint, Microsoft Word. *Note:* "Officer" in African and British usage is often more senior than the U.S. "Clerk", so the Job Zone likely understates the role.

**Full Stack Software Engineer — South Africa**  
ESCO: *Scratch* → **Software Developers** (15-1252.00, exact match) · Job Zone 4 — Considerable preparation (bachelor's). Top skills: Programming (4.00), Critical Thinking (3.88), Judgment and Decision Making (3.62). Knowledge: Computers and Electronics (4.75), Mathematics (3.57). Context: Spend Time Sitting (5.0). In demand: Amazon Web Services AWS software, Apache Kafka, Atlassian JIRA, C, C#.

## 7. Is O*NET useful?

Yes — as a **layer**. Each claim, the test that decides it, and the result:

| Claim | Test | Result | Fig. |
|---|---|---|---|
| ESCO misses non-computing demand | χ², Cramér's V, permutation, odds ratio | OR 50 (26–97); V = 0.36 | 2 |
| Generic tags do not identify the job | Shannon entropy, Mann–Whitney | 3.4 vs 2.3 bits; p = 8.4 × 10<sup>−5</sup> | 3 |
| ESCO tags cannot stand in for occupation | repeated CV, corrected t | macro-F1 0.31 vs 0.025 | 4 |
| Tech tags misfit outside computing | cluster bootstrap | 95.4% vs 47.4%; Δ 42.7–53.0% | 5 |
| Key skills unrepresentable in ESCO | taxonomy lookup | 0 of 16 | 6 |
| O*NET adds preparation level | Goodman intervals | Zone 4: 71.9% (69.9–73.8%) | 7 |
| O*NET reveals unstated demand | expected − observed | median stated 7%; 18 never | 8 |
| The layer is accurate enough to use | audit, Wilson CI | exact 87.5%, core 90.0% | 9 |

Five capabilities follow that the observatory does not have today:

1. **Identify the occupation** behind a posting, so demand is reported by job, not only by skill word.
2. **Recover non-technical demand** a digital-skills taxonomy cannot see — 482 postings in this sample alone.
3. **Rate skill importance and work conditions**, including the cognitive and interpersonal skills that title-only extraction can never measure.
4. **Split demand by preparation level**, so it is compared with curricula at the matching level.
5. **Point to missing demand**: occupation–technology pairs O*NET expects and the postings never state.

It should **not replace** ESCO. ESCO is the EU standard and multilingual — which matters for francophone and lusophone Africa — and its own occupations pillar would restore occupation identity. What O*NET adds *even over full ESCO* is quantitative content: importance and level ratings, work context, Job Zones, task statements, and the Hot and In-Demand flags. The European Commission publishes an official ESCO–O*NET crosswalk, so the two can share occupation codes.

## 8. Limitations

- **O*NET describes U.S. occupations.** Its ratings come from U.S. workers and analysts, its Hot and In-Demand flags from U.S. postings. Every O*NET figure here is a U.S. reference profile, not a measurement of the African job.
- **Titles and tags only.** No posting has a description, so both systems work from very little text.
- **Coverage is 34.3%, and the mapped subset is not representative** — computing is 42% of it. Shares over mapped postings, such as the Job Zone distribution, inherit that skew. Figs. 2–5 compare *within* the mapped subset, so the skew affects their generality, not their internal validity.
- **The accuracy audit is indicative.** 40 postings per tier gives wide intervals, every verdict was made by one judge, and the sample was drawn before the *full time* phrase fix. A paper needs a second, independent coder, a larger sample and Cohen's κ.
- **Label noise in Fig. 4.** The occupation labels are O*NET matches, themselves 88–90% accurate, so the classifier is scored against imperfect truth. This caps attainable F1 for any model; it does not explain a gap of this size.
- **Title conventions differ.** "Officer" and "Executive" often mark more senior roles in African and British usage than in U.S. titles, which can push a match to a lower-level occupation.
- **O*NET's own coding has quirks** — "Business Development Manager" under a wind-energy specialty; "Full Stack Developer" also under photographic processing. The guards catch some; the audit measures the rest.
- **The technology check covers named products only.** Four generic nouns that occur inside product names — *Project Management*, *Database*, *Web services*, *Database management systems* — were excluded by hand and are listed so the choice can be contested.
- **The gap measure cannot separate assumed, untagged and genuinely absent demand** (§5.7).

## 9. Next steps

1. **Load ESCO's occupations and full skills pillars** and use the official ESCO–O*NET crosswalk, so both layers share occupation codes.
2. **Collect posting descriptions.** Almost every limitation traces back to working from titles alone.
3. **Add a small, documented alias table for head nouns**, starting with the most frequent unidentified titles ("full stack developer", "full stack engineer", "backend engineer", "business development manager"), and re-audit. The long tail means a title list alone will not do it — the top 50 titles cover 20.1% — but five head nouns cover 50.3%.
4. **A second coder** on a larger audit sample, with Cohen's κ reported.
5. **Use Job Zones to align demand with curriculum level** in the gap measure.

## 10. Reproducing this report

```bash
cd onet
./scripts/fetch_onet.sh        # O*NET 31.0, verified against its SHA-256
./scripts/export_postings.sh   # postings + the ESCO skills the app stored
python3 scripts/analyse.py     # tables in output/, headline figures in findings.json
python3 scripts/figures.py     # Figs. 1-9 and statistics.json
python3 scripts/build_report.py  # REPORT.md and REPORT.pdf
```

Every number in this report is read from `output/` by `scripts/build_report.py`; none is typed by hand.

### Attribution

This report includes information from the **O*NET 31.0 Database** by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), used under the CC BY 4.0 license (creativecommons.org/licenses/by/4.0). O*NET® is a trademark of USDOL/ETA. The data were filtered, aggregated and matched to job-posting titles by the authors; USDOL/ETA has not approved, endorsed or tested these modifications. ESCO v1.2.1 is published by the European Commission.

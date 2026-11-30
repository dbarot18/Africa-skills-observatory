"""
ESCO (as deployed) versus an O*NET occupation layer, over every posting.

Run:  python3 scripts/analyse.py
Needs data/postings.csv (scripts/export_postings.sh) and the O*NET 31.0
database in data/raw (scripts/fetch_onet.sh).

Every figure is written to output/ and every headline number to
output/findings.json, so the report cites files rather than retyping numbers.

Two rules from the repository's CLAUDE.md govern the comparisons:

  * A gap is a SUBTRACTION (expected - observed), never a ratio of the two.
  * Two measures on different scales are never merged. O*NET importance (1-5)
    and ESCO match counts are reported side by side and never combined.

And one rule specific to this layer: O*NET describes U.S. occupations. Its
ratings come from U.S. incumbents and analysts, and its "Hot Technology" and
"In Demand" flags from U.S. employer postings. Every O*NET-derived figure here
is therefore a U.S. REFERENCE PROFILE for the occupation, not a measurement of
the African job — and is labelled that way.
"""
from __future__ import annotations

import csv
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
from mapping import OUT, assign_all  # noqa: E402
from onet_layer import clean_title, load_occupations, strip_seniority  # noqa: E402

OUT.mkdir(parents=True, exist_ok=True)
REPO = ROOT.parent

# SOC 2018 major groups.
MAJOR = {
    "11": "Management", "13": "Business and Financial Operations", "15": "Computer and Mathematical",
    "17": "Architecture and Engineering", "19": "Life, Physical, and Social Science",
    "21": "Community and Social Service", "23": "Legal", "25": "Educational Instruction and Library",
    "27": "Arts, Design, Entertainment, Sports, and Media", "29": "Healthcare Practitioners and Technical",
    "31": "Healthcare Support", "33": "Protective Service", "35": "Food Preparation and Serving",
    "37": "Building and Grounds Cleaning and Maintenance", "39": "Personal Care and Service",
    "41": "Sales and Related", "43": "Office and Administrative Support", "45": "Farming, Fishing, and Forestry",
    "47": "Construction and Extraction", "49": "Installation, Maintenance, and Repair", "51": "Production",
    "53": "Transportation and Material Moving", "55": "Military Specific",
}
JOB_ZONE = {
    1: "Little or no preparation", 2: "Some preparation (high school)",
    3: "Medium preparation (vocational / associate)", 4: "Considerable preparation (bachelor's)",
    5: "Extensive preparation (graduate)",
}
# Interpretable work-context items: the part of O*NET with no ESCO analogue at all.
CONTEXT_ITEMS = [
    "Face-to-Face Discussions with Individuals and Within Teams", "Work With or Contribute to a Work Group or Team",
    "Spend Time Sitting", "Spend Time Standing", "Outdoors, Exposed to All Weather Conditions",
    "Exposed to Hazardous Conditions", "Exposed to Hazardous Equipment", "Time Pressure",
    "Deal With External Customers or the Public in General", "Deal With Unpleasant, Angry, or Discourteous People",
    "Importance of Being Exact or Accurate", "Freedom to Make Decisions",
    "Physical Proximity",
]

major = lambda code: MAJOR.get(code[:2], code[:2])
is_computing = lambda code: code.startswith("15-")
norm = lambda s: re.sub(r"[^a-z0-9+#]+", " ", s.lower()).strip()


def tokens(s: str) -> set[str]:
    return set(norm(s).split()) - {"software", "and", "the", "of", "for"}


class Mentions:
    """Does a posting mention an O*NET technology?

    Postings use short names and O*NET uses full ones: "SQL" versus
    "Structured query language SQL", "Jira" versus "Atlassian JIRA". Requiring
    every word of the O*NET name reported SQL as mentioned in 0 of 1,673
    postings while ESCO had found it in over 2,000 - a gap produced entirely by
    the matcher. A technology is mentioned if the posting contains any ALIAS:

      * the full name
      * the name without its VENDOR, where vendors are found from the data as
        words that begin many product names (Microsoft, Oracle, Apache, ...)
      * any acronym written in capitals in the O*NET name (SQL, AWS, JIRA)

    A one-word alias that is also a word of O*NET job titles ("office", "word",
    "project") is dropped, or every Office Manager would count as wanting
    Microsoft Office.
    """

    def __init__(self, product_names: set[str], title_vocab: set[str]):
        first = Counter(n.split()[0].lower() for n in product_names if n.split())
        self.vendors = {w for w, c in first.items() if c >= 8}
        self.title_vocab = title_vocab
        self.cache: dict[str, list[set[str]]] = {}

    def aliases(self, name: str) -> list[set[str]]:
        if name in self.cache:
            return self.cache[name]
        out = []
        full = tokens(name)
        if full:
            out.append(full)
        words = norm(name).split()
        if len(words) > 1 and words[0] in self.vendors:
            rest = tokens(" ".join(words[1:]))
            if rest:
                out.append(rest)
        for w in re.findall(r"\b[A-Z][A-Z0-9#+]{1,}\b", name):
            out.append({w.lower()})
        keep = [a for a in out if not (len(a) == 1 and next(iter(a)) in self.title_vocab)]
        self.cache[name] = keep
        return keep

    def __call__(self, name: str, haystack: set[str]) -> bool:
        return any(a <= haystack for a in self.aliases(name))


def main() -> None:
    occ = load_occupations()
    assigned, mapping_meta = assign_all()
    taxonomy = json.load(open(REPO / "lib" / "esco-taxonomy.json"))
    esco_surface = set(taxonomy["lookup"])

    postings = []
    for r in assigned:
        m = r["match"]
        tech_tags = [t.strip() for t in re.split(r"[,;|]", r["technologies"]) if t.strip()]
        esco = [s for s in r["esco_skills"].split("|") if s]
        text_tokens = tokens(" ".join([r["title"], " ".join(t.replace("-", " ") for t in tech_tags), " ".join(esco)]))
        postings.append({**r, "match": m, "esco": esco, "tech_tags": tech_tags, "tokens": text_tokens})
    n = len(postings)
    mapped = [p for p in postings if p["match"].code]
    with open(OUT / "posting_assignments.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["posting_id", "country", "tier", "onet_code", "decision_confidence"])
        for p in postings:
            m = p["match"]
            w.writerow([p["id"], p["country"], m.tier, m.code or "",
                        m.score if m.tier in ("decision", "unmapped") and m.score is not None else ""])
    F: dict = {"postings": n, "mapping": mapping_meta}

    # ── A. Coverage ─────────────────────────────────────────────────────────
    zero_esco = [p for p in postings if not p["esco"]]
    one_esco = [p for p in postings if len(p["esco"]) == 1]
    recovered = [p for p in zero_esco if p["match"].code]
    tiers = Counter(p["match"].tier for p in postings)
    F["coverage"] = {
        "esco_any_skill": n - len(zero_esco), "esco_zero_skills": len(zero_esco), "esco_one_skill": len(one_esco),
        "onet_occupation_identified": len(mapped), "onet_distinct_occupations": len({p["match"].code for p in mapped}),
        "onet_tiers": dict(tiers),
        "zero_esco_but_onet_identified": len(recovered),
        "zero_esco_recovered_top": Counter(p["match"].onet_title for p in recovered).most_common(15),
        "esco_distinct_skills_used": len({s for p in postings for s in p["esco"]}),
    }
    by_major_mapped = Counter(major(p["match"].code) for p in mapped)
    zero_by_major = Counter(major(p["match"].code) for p in mapped if not p["esco"])
    with open(OUT / "coverage_by_major_group.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["soc_major_group", "postings_mapped", "of_which_zero_esco_skills", "share_zero_esco"])
        for g, c in by_major_mapped.most_common():
            w.writerow([g, c, zero_by_major[g], round(zero_by_major[g] / c, 3)])

    # ── B. How far one ESCO tag spreads across occupations ──────────────────
    spread = []
    esco_count = Counter(s for p in postings for s in p["esco"])
    for skill, total in esco_count.most_common(25):
        carriers = [p for p in mapped if skill in p["esco"]]
        if not carriers:
            continue
        occs = Counter(p["match"].onet_title for p in carriers)
        majors = Counter(major(p["match"].code) for p in carriers)
        non_comp = sum(1 for p in carriers if not is_computing(p["match"].code))
        spread.append({
            "esco_skill": skill, "postings_tagged": total, "of_which_mapped": len(carriers),
            "distinct_onet_occupations": len(occs), "distinct_soc_major_groups": len(majors),
            "share_outside_computing": round(non_comp / len(carriers), 3),
            "top_occupations": "; ".join(f"{o} ({c})" for o, c in occs.most_common(5)),
        })
    with open(OUT / "esco_tag_spread.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(spread[0])); w.writeheader(); w.writerows(spread)
    F["esco_tag_spread"] = {s["esco_skill"]: {k: s[k] for k in ("postings_tagged", "of_which_mapped",
                            "distinct_onet_occupations", "distinct_soc_major_groups", "share_outside_computing")}
                            for s in spread[:12]}

    # ── C. Do ESCO's technology tags fit the occupation? ────────────────────
    # Which ESCO tags name a TECHNOLOGY that O*NET can check?
    #
    # A loose word-overlap test misfired badly: "Finance" matched the niche
    # product "Finance Logix Retirement Planner", "Agile" matched "Oracle Agile
    # PLM", and both were then "checked" against technology lists they could
    # never be on. Concepts are excluded from this check, not failed by it.
    #
    # A tag counts as a technology only if (a) it EQUALS the name of an O*NET
    # product, or (b) it is part of a product O*NET itself flags as a Hot
    # Technology ("Power BI" -> "Microsoft Power BI"). O*NET's generic category
    # labels ("Data analysis software", "Artificial intelligence software") are
    # not products and are excluded: occupations list specific tools instead,
    # so matching a category would mark "Data Analysis @ Data Scientists" as
    # out of profile.
    def generic_category(ex: str) -> bool:
        words = ex.split()
        return len(words) >= 3 and words[-1].lower() == "software" and all(w.islower() for w in words[1:])
    products = {ex for o in occ.values() for ex in o.software if not generic_category(ex)}
    hot_products = {ex for o in occ.values() for ex, (_e, h, _d) in o.software.items() if h and not generic_category(ex)}
    prod_tokens = {ex: tokens(ex) for ex in products}

    # The ESCO side keeps the word "software": stripping it turned "Software
    # Testing" into "testing", which then matched a product. Only the O*NET
    # side drops it, so "Salesforce" still equals "Salesforce software".
    raw_tokens = lambda s_: set(norm(s_).split()) - {"and", "the", "of", "for"}

    # Generic nouns that occur INSIDE product names. Word matching cannot tell
    # a noun from a brand, so these four are excluded by hand and listed in the
    # report where a reader can contest them.
    NOT_PRODUCTS = {"Project Management", "Database", "Web services", "Database management systems"}

    def technology_basis(skill: str) -> str | None:
        if skill in NOT_PRODUCTS:
            return None
        t = raw_tokens(skill)
        if not t:
            return None
        for ex in products:
            if prod_tokens[ex] == t:
                return f"equals O*NET product '{ex}'"
        for ex in hot_products:
            if t <= prod_tokens[ex]:
                return f"part of O*NET hot technology '{ex}'"
        return None
    basis = {s: technology_basis(s) for s in esco_count}
    is_tech = {s: b is not None for s, b in basis.items()}
    with open(OUT / "esco_skill_classification.csv", "w", newline="") as f:
        w = csv.writer(f); w.writerow(["esco_skill", "postings", "checked_as_technology", "basis"])
        for s_, c in esco_count.most_common():
            w.writerow([s_, c, is_tech[s_], basis[s_] or "concept or unrecognised - not checked"])
    pairs, unfit = Counter(), Counter()
    fit_by_group = defaultdict(lambda: [0, 0])
    for p in mapped:
        o = occ[p["match"].code]
        occ_ex = [tokens(ex) for ex in o.software if not generic_category(ex)]
        for s in p["esco"]:
            if not is_tech.get(s):
                continue
            ok = any(raw_tokens(s) <= et for et in occ_ex)
            grp = "computing (SOC 15)" if is_computing(o.code) else "all other occupations"
            fit_by_group[grp][0] += ok
            fit_by_group[grp][1] += 1
            pairs[(s, o.title, ok)] += 1
            if not ok:
                unfit[(s, o.title)] += 1
    with open(OUT / "esco_tech_fit.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["esco_technology", "onet_occupation", "in_occupation_technology_profile", "postings"])
        for (s, t, ok), c in pairs.most_common():
            w.writerow([s, t, ok, c])
    F["esco_tech_fit"] = {
        "technology_tags_checked": sum(v[1] for v in fit_by_group.values()),
        "by_group": {g: {"in_profile": a, "checked": b, "share_in_profile": round(a / b, 3)} for g, (a, b) in fit_by_group.items()},
        "most_common_outside_profile": [(f"{s} @ {t}", c) for (s, t), c in unfit.most_common(15)],
        "esco_skills_that_are_technologies": sum(is_tech.values()),
        "esco_skills_that_are_concepts": len(is_tech) - sum(is_tech.values()),
    }

    # ── D. O*NET profile of the demand ──────────────────────────────────────
    occ_counts = Counter(p["match"].code for p in mapped)
    profiles = []
    for code, c in occ_counts.most_common():
        o = occ[code]
        top_sk = sorted(o.skills.items(), key=lambda kv: -kv[1])[:6]
        top_kn = sorted(o.knowledge.items(), key=lambda kv: -kv[1])[:5]
        top_cx = sorted(((k, v) for k, v in o.work_context.items() if k in CONTEXT_ITEMS), key=lambda kv: -kv[1])[:4]
        hot = sorted(ex for ex, (_, h, _d) in o.software.items() if h)
        dem = sorted(ex for ex, (_, _h, d) in o.software.items() if d)
        profiles.append({
            "onet_code": code, "onet_occupation": o.title, "postings": c, "soc_major_group": major(code),
            "job_zone": o.job_zone, "has_skill_ratings": bool(o.skills),
            "top_skills_us_importance": "; ".join(f"{k} {v:.2f}" for k, v in top_sk),
            "top_knowledge_us_importance": "; ".join(f"{k} {v:.2f}" for k, v in top_kn),
            "work_context_highlights": "; ".join(f"{k} {v:.1f}" for k, v in top_cx),
            "hot_technologies": len(hot), "in_demand_technologies": len(dem),
            "in_demand_examples": "; ".join(dem[:8]),
        })
    with open(OUT / "occupation_profiles.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(profiles[0])); w.writeheader(); w.writerows(profiles)
    no_profile = sum(c for code, c in occ_counts.items() if not occ[code].skills)
    F["profiles"] = {"mapped_postings_with_no_onet_ratings": no_profile,
                     "share": round(no_profile / len(mapped), 3)}

    # Preparation level of the demand — the bridge to curriculum level.
    jz = Counter(occ[p["match"].code].job_zone for p in mapped if occ[p["match"].code].job_zone)
    with open(OUT / "demand_by_job_zone.csv", "w", newline="") as f:
        w = csv.writer(f); w.writerow(["job_zone", "meaning", "postings", "share"])
        tot = sum(jz.values())
        for z in sorted(jz):
            w.writerow([z, JOB_ZONE[z], jz[z], round(jz[z] / tot, 3)])
    F["job_zones"] = {f"{z} {JOB_ZONE[z]}": jz[z] for z in sorted(jz)}

    # Work environment of the demand, posting-weighted, computing vs not.
    ctx = defaultdict(lambda: defaultdict(list))
    for p in mapped:
        o = occ[p["match"].code]
        grp = "computing" if is_computing(o.code) else "non-computing"
        for item in CONTEXT_ITEMS:
            if item in o.work_context:
                ctx[item][grp].append(o.work_context[item])
                ctx[item]["all"].append(o.work_context[item])
    with open(OUT / "demand_work_context.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["work_context_item_us_reference_1to5", "all_mapped", "computing", "non_computing"])
        for item in CONTEXT_ITEMS:
            row = [round(mean(ctx[item][g]), 2) if ctx[item][g] else "" for g in ("all", "computing", "non-computing")]
            w.writerow([item, *row])

    # ── E. Expected versus observed technology demand ───────────────────────
    # expected(T): mapped postings whose occupation O*NET flags T as In Demand
    # observed(T): of those, the postings that actually mention T
    # gap(T) = expected - observed  (subtraction; CLAUDE.md rule 3)
    # Words of O*NET's ~1,000 MAIN occupation titles only ("Office Clerks",
    # "Project Management Specialists"). The 47,000 alternate titles include
    # "JavaScript Developer" and "SQL Developer", and using them made the guard
    # discard the technology names themselves - JavaScript, SQL, C++ and
    # Tableau all came out as never mentioned.
    title_vocab = {t for o in occ.values() for t in norm(o.title).split()}
    mentions = Mentions({ex for o in occ.values() for ex in o.software}, title_vocab)
    exp_, obs_ = Counter(), Counter()
    hot_exp, hot_obs = Counter(), Counter()
    for p in mapped:
        o = occ[p["match"].code]
        for ex, (_el, hot, dem) in o.software.items():
            seen = mentions(ex, p["tokens"])
            if dem:
                exp_[ex] += 1; obs_[ex] += seen
            if hot:
                hot_exp[ex] += 1; hot_obs[ex] += seen
    gap_rows = []
    for ex, e in exp_.items():
        o_ = obs_[ex]
        gap_rows.append({"technology": ex, "expected_postings": e, "observed_postings": o_,
                         "gap": e - o_, "observed_share": round(o_ / e, 3)})
    gap_rows.sort(key=lambda r: -r["gap"])
    with open(OUT / "in_demand_technology_gap.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(gap_rows[0])); w.writeheader(); w.writerows(gap_rows)
    never = [r for r in gap_rows if r["observed_postings"] == 0 and r["expected_postings"] >= 50]
    well = sorted([r for r in gap_rows if r["expected_postings"] >= 50], key=lambda r: -r["observed_share"])[:10]
    F["in_demand_gap"] = {
        "technologies_flagged_in_demand_for_this_demand": len(gap_rows),
        "flagged_for_50plus_postings_and_never_mentioned": len(never),
        "largest_gaps": [(r["technology"], r["expected_postings"], r["observed_postings"]) for r in gap_rows[:15]],
        "best_observed": [(r["technology"], r["expected_postings"], r["observed_postings"]) for r in well],
    }
    # Per-occupation version, for the occupations with enough postings.
    occ_gap = []
    for code, c in occ_counts.most_common():
        if c < 20:
            break
        o = occ[code]; ps = [p for p in mapped if p["match"].code == code]
        dem = [ex for ex, (_e, _h, d) in o.software.items() if d]
        if not dem:
            continue
        rates = {ex: sum(mentions(ex, p["tokens"]) for p in ps) / len(ps) for ex in dem}
        occ_gap.append({"onet_occupation": o.title, "postings": c, "in_demand_technologies": len(dem),
                        "never_mentioned": sum(1 for v in rates.values() if v == 0),
                        "mentioned_in_25pct_plus": sum(1 for v in rates.values() if v >= 0.25),
                        "never_mentioned_examples": "; ".join(sorted(ex for ex, v in rates.items() if v == 0)[:8]),
                        "most_mentioned": "; ".join(f"{ex} {v:.0%}" for ex, v in sorted(rates.items(), key=lambda kv: -kv[1])[:4] if v > 0)})
    with open(OUT / "in_demand_gap_by_occupation.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(occ_gap[0])); w.writeheader(); w.writerows(occ_gap)

    # ── F. O*NET skills that the deployed ESCO layer cannot represent at all ─
    imp = defaultdict(list)
    for p in mapped:
        for k, v in occ[p["match"].code].skills.items():
            imp[k].append(v)
    unrep = []
    for k, vals in imp.items():
        # Is there any ESCO surface form equal to, or contained in, the skill's name?
        name = norm(k)
        in_esco = name in esco_surface or any(f" {s} " in f" {name} " for s in esco_surface if len(s) > 4)
        unrep.append({"onet_skill": k, "mean_us_importance_over_demand": round(mean(vals), 2),
                      "postings_with_rating": len(vals), "representable_in_deployed_esco": in_esco})
    unrep.sort(key=lambda r: -r["mean_us_importance_over_demand"])
    with open(OUT / "onet_skills_vs_deployed_esco.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(unrep[0])); w.writeheader(); w.writerows(unrep)
    important = [r for r in unrep if r["mean_us_importance_over_demand"] >= 3.0]
    F["unrepresentable"] = {
        "onet_skills_rated": len(unrep),
        "important_ge_3": len(important),
        "important_not_representable": [r["onet_skill"] for r in important if not r["representable_in_deployed_esco"]],
        "important_representable": [r["onet_skill"] for r in important if r["representable_in_deployed_esco"]],
    }

    # ── G. A handful of worked examples ─────────────────────────────────────
    wanted = ["Accountants and Auditors", "Bus Drivers, School", "Customer Service Representatives",
              "Data Scientists", "Human Resources Specialists", "Executive Secretaries and Executive Administrative Assistants",
              "Transportation, Storage, and Distribution Managers", "Lawyers", "Procurement Clerks", "Software Developers"]
    examples = []
    for title in wanted:
        cands = [p for p in mapped if p["match"].onet_title == title]
        if not cands:
            continue
        # Prefer a posting whose ESCO output is empty or thin — that is the case
        # the layer exists for — but keep the choice deterministic.
        cands.sort(key=lambda p: (len(p["esco"]) > 1, int(p["id"])))
        p = cands[0]; o = occ[p["match"].code]
        examples.append({
            "posting_title": p["title"].replace("\n", " ").strip(), "country": p["country"],
            "esco_skills_assigned": p["esco"], "technologies_field": p["tech_tags"][:10],
            "onet_occupation": f"{o.code} {o.title}", "match_tier": p["match"].tier,
            "onet_description": o.description, "job_zone": f"{o.job_zone} — {JOB_ZONE.get(o.job_zone, '')}",
            "top_skills_us": [f"{k} ({v:.2f})" for k, v in sorted(o.skills.items(), key=lambda kv: -kv[1])[:5]],
            "top_knowledge_us": [f"{k} ({v:.2f})" for k, v in sorted(o.knowledge.items(), key=lambda kv: -kv[1])[:4]],
            "work_context_us": [f"{k} ({v:.1f})" for k, v in sorted(((k, v) for k, v in o.work_context.items() if k in CONTEXT_ITEMS), key=lambda kv: -kv[1])[:3]],
            "core_tasks": o.tasks[:3],
            "hot_technologies": sorted(ex for ex, (_e, h, _d) in o.software.items() if h)[:8],
            "in_demand_technologies": sorted(ex for ex, (_e, _h, d) in o.software.items() if d)[:8],
            "postings_with_this_occupation": occ_counts[o.code],
        })
    json.dump(examples, open(OUT / "worked_examples.json", "w"), indent=2, ensure_ascii=False)

    # ── Who the mapping misses ──────────────────────────────────────────────
    # Measured so the report can say how concentrated the unmapped titles are,
    # rather than asserting that "a handful of patterns" would fix them.
    unmapped = [p for p in postings if not p["match"].code]
    cleaned = Counter()
    heads = Counter()
    for p in unmapped:
        forms = clean_title(p["title"])
        core = strip_seniority(forms[0]) if forms else ""
        cleaned[core] += 1
        if core:
            heads[core.split()[-1]] += 1
    top50 = sum(c for _t, c in cleaned.most_common(50))
    top5h = heads.most_common(5)
    F["unmapped"] = {
        "postings": len(unmapped), "distinct_cleaned_titles": len(cleaned),
        "top50_titles_share": round(top50 / len(unmapped), 3),
        "top_titles": cleaned.most_common(10),
        "top5_head_nouns": top5h, "top5_head_nouns_share": round(sum(c for _h, c in top5h) / len(unmapped), 3),
    }
    F["mapped_computing_share"] = round(sum(1 for p in mapped if is_computing(p["match"].code)) / len(mapped), 3)
    json.dump(F, open(OUT / "findings.json", "w"), indent=2, ensure_ascii=False)
    print(json.dumps(F, indent=2, ensure_ascii=False)[:6000])


if __name__ == "__main__":
    main()

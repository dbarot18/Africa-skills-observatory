"""ESCO vs O*NET vs SFIA on the same 10,512 job postings: the population-level
statistics of the comparison report (the blind audit is frameworks_audit.py).

What each framework gives a posting, as the observatory has it:
  ESCO   the deployed extraction: ESCO Digital Skills Collection skills string-matched
         in the title and board tags (stored esco_skills) — skills, no occupation
  O*NET  one O*NET-SOC occupation, chosen by the OpenAI Decisions API from an embedding
         shortlist (decide.py), or none
  SFIA   one SFIA 9 skill and a level of responsibility 1-7, chosen by the same Decisions
         API method (sfia_decide.py), or none (outside SFIA) / not identifiable

Statistics: Wilson 95% intervals; Cochran's Q with Holm-corrected exact McNemar tests for
paired coverage; Shannon entropy with the Miller-Madow correction and percentile bootstrap
intervals (1,000 resamples); normalised mutual information and conditional entropies;
Spearman's rho and Kruskal-Wallis with epsilon-squared for levels; odds ratios with Woolf
intervals. SFIA content stays out of the outputs: codes and names only.

Writes output/frameworks/frameworks_stats.json and fw{1..4}_*.png.
"""
from __future__ import annotations

import csv
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt
import numpy as np
from scipy import stats
from sklearn.metrics import normalized_mutual_info_score
from statsmodels.stats.contingency_tables import cochrans_q
from statsmodels.stats.multitest import multipletests

matplotlib.use("Agg")
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from items import evidence, item_key  # noqa: E402
from learning_paths import AREA_COLOURS, AREAS, SUBPATHS, in_path  # noqa: E402
from onet_layer import load_occupations  # noqa: E402
from sfia import load as load_sfia  # noqa: E402

OUT = ROOT / "output" / "frameworks"
RNG = np.random.default_rng(20261125)
AREA_NAME = dict(AREAS) | {"unclassified": "Unclassified (no O*NET occupation)"}
AREA_KEYS = [a for a, _ in AREAS] + ["unclassified"]
DIGITAL = {"software", "cloud_it", "data"}
FW_COL = {"ESCO": "#2F5FBF", "O*NET": "#A65A1E", "SFIA": "#B0478F"}
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 9})

ENTRY = re.compile(r"\b(intern|internship|graduate|trainee|apprentice|junior|jnr|jr|entry[- ]level|learnership)\b")
SENIOR = re.compile(r"\b(senior|snr|sr|lead|principal|staff engineer)\b")
MGMT = re.compile(r"\b(manager|head|director|chief|vp|vice president|ceo|cfo|cto|coo|cio|general manager|executive director)\b")
DEMOTE = re.compile(r"\b(assistant|deputy|junior|associate)\b")


def seniority(title: str) -> int:
    t = title.lower()
    if MGMT.search(t):
        return 3 if DEMOTE.search(t) else 4
    if SENIOR.search(t):
        return 3
    if ENTRY.search(t):
        return 1
    return 2


SEN_NAME = {1: "Entry (intern, graduate, junior)", 2: "No seniority word", 3: "Senior or lead", 4: "Manager, head, director"}


def wilson(k: int, n: int, z: float = 1.96) -> list[float]:
    if not n:
        return [float("nan")] * 2
    p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(c - h, 4), round(c + h, 4)]


def entropy_mm(counts: Counter) -> float:
    n = sum(counts.values())
    h = -sum((c / n) * math.log2(c / n) for c in counts.values() if c)
    return h + (sum(1 for c in counts.values() if c) - 1) / (2 * n * math.log(2))      # Miller-Madow


def cond_entropy(x: list, y: list) -> float:
    """H(X | Y) in bits."""
    joint, py = Counter(zip(x, y)), Counter(y)
    n = len(x)
    return -sum((c / n) * math.log2(c / py[b]) for (a, b), c in joint.items())


def boot(fn, n: int, reps: int = 1000) -> list[float]:
    vals = [fn(RNG.integers(0, n, n)) for _ in range(reps)]
    return [round(float(np.percentile(vals, 2.5)), 3), round(float(np.percentile(vals, 97.5)), 3)]


def jackknife(fn, n: int, groups: int = 20) -> dict:
    """Grouped (delete-a-group) jackknife: bias-corrected estimate and t-based 95% interval. Used for
    entropy-type statistics, whose bootstrap distribution is biased by the duplicates resampling creates."""
    order = RNG.permutation(n)
    parts = np.array_split(order, groups)
    theta = fn(np.arange(n))
    loo = np.array([fn(np.setdiff1d(order, g, assume_unique=True)) for g in parts])
    pseudo = groups * theta - (groups - 1) * loo
    est, se = float(pseudo.mean()), float(pseudo.std(ddof=1) / math.sqrt(groups))
    t = float(stats.t.ppf(.975, groups - 1))
    return {"plug_in": round(float(theta), 3), "estimate": round(est, 3), "ci": [round(est - t * se, 3), round(est + t * se, 3)]}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    occ = load_occupations()
    sk, _lv = load_sfia()
    posts = list(csv.DictReader(open(ROOT / "data" / "postings.csv")))
    N = len(posts)
    onet = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    sfia = {r["item_key"]: r for r in csv.DictReader(open(ROOT / "output" / "sfia" / "decisions.csv"))}
    zone = {}
    for r in csv.DictReader(open(ROOT / "data" / "raw" / "db_31_0_text" / "Job Zones.txt", encoding="utf-8"), delimiter="\t") if (ROOT / "data" / "raw" / "db_31_0_text" / "Job Zones.txt").exists() else []:
        zone[r["O*NET-SOC Code"]] = int(r["Job Zone"])
    if not zone:
        zone = {c: o.job_zone for c, o in occ.items() if getattr(o, "job_zone", None)}

    rows = []
    for r in posts:
        tags, esco, _ev = evidence(r)
        k = item_key(" ".join(r["title"].split())[:160], tags, esco)
        d = sfia[k]
        code = onet.get(r["id"]) or ""
        area = "unclassified"
        if code:
            best = None
            for sp in SUBPATHS:
                if in_path(sp, code, r["title"]):
                    depth = max((len(x) for x in sp["occ"] if code.startswith(x)), default=0)
                    if best is None or depth > best[0]:
                        best = (depth, sp["area"])
            area = best[1] if best else "unclassified"
        rows.append({"id": r["id"], "title": r["title"], "country": r["country"], "esco": esco, "tags": tags, "onet": code,
                     "sfia": d["skill"] if d["skill"] in sk else "", "sfia_raw": d["skill"],
                     "p_sfia": float(d["p_skill"] or 0), "level": int(d["level"]) if d["level"].isdigit() else None,
                     "level_score": float(d["level_score"]) if d["level_score"] else None,
                     "zone": zone.get(code), "area": area, "sen": seniority(r["title"])})

    # ---- coverage: what share of postings each framework can describe at all
    cov = {"ESCO": np.array([bool(x["esco"]) for x in rows]), "O*NET": np.array([bool(x["onet"]) for x in rows]),
           "SFIA": np.array([bool(x["sfia"]) for x in rows])}
    q = cochrans_q(np.column_stack([cov["ESCO"], cov["O*NET"], cov["SFIA"]]).astype(int))
    pairs, pvals = [], []
    for a, b in (("ESCO", "O*NET"), ("ESCO", "SFIA"), ("O*NET", "SFIA")):
        b10, b01 = int(np.sum(cov[a] & ~cov[b])), int(np.sum(~cov[a] & cov[b]))
        p = stats.binomtest(b10, b10 + b01, 0.5).pvalue if b10 + b01 else 1.0
        pairs.append({"pair": f"{a} vs {b}", "only_first": b10, "only_second": b01}); pvals.append(p)
    holm = multipletests(pvals, method="holm")[1]
    for pr, p in zip(pairs, holm):
        pr["p_holm"] = float(p)
    by_area = {}
    for a in AREA_KEYS:
        m = np.array([x["area"] == a for x in rows])
        by_area[a] = {"postings": int(m.sum()), **{fw: {"covered": int((cov[fw] & m).sum()), "share": round(float((cov[fw] & m).sum() / max(1, m.sum())), 4),
                                                     "ci": wilson(int((cov[fw] & m).sum()), int(m.sum()))} for fw in cov}}
    coverage = {fw: {"covered": int(v.sum()), "share": round(float(v.mean()), 4), "ci": wilson(int(v.sum()), N)} for fw, v in cov.items()}
    coverage["all_three"] = int((cov["ESCO"] & cov["O*NET"] & cov["SFIA"]).sum())
    coverage["none_of_three"] = int((~cov["ESCO"] & ~cov["O*NET"] & ~cov["SFIA"]).sum())
    coverage["cochran_q"] = {"Q": round(float(q.statistic), 1), "df": 2, "p": float(q.pvalue)}
    coverage["pairwise_mcnemar"] = pairs
    coverage["by_area"] = by_area

    # SFIA scope: digital (SOC 15) vs other postings
    soc15 = np.array([x["onet"].startswith("15-") for x in rows])
    has_onet = cov["O*NET"]
    a_, b_ = int((cov["SFIA"] & soc15).sum()), int((~cov["SFIA"] & soc15).sum())
    c_, d_ = int((cov["SFIA"] & ~soc15 & has_onet).sum()), int((~cov["SFIA"] & ~soc15 & has_onet).sum())
    orr = (a_ + .5) * (d_ + .5) / ((b_ + .5) * (c_ + .5))
    se = math.sqrt(1 / (a_ + .5) + 1 / (b_ + .5) + 1 / (c_ + .5) + 1 / (d_ + .5))
    scope = {"soc15": {"postings": a_ + b_, "sfia_share": round(a_ / (a_ + b_), 4), "ci": wilson(a_, a_ + b_)},
             "other": {"postings": c_ + d_, "sfia_share": round(c_ / (c_ + d_), 4), "ci": wilson(c_, c_ + d_)},
             "odds_ratio": round(orr, 2), "or_ci": [round(math.exp(math.log(orr) - 1.96 * se), 2), round(math.exp(math.log(orr) + 1.96 * se), 2)],
             "none_by_area": {a: round(float(np.mean([x["sfia_raw"] == "none" for x in rows if x["area"] == a])), 4) for a in AREA_KEYS}}

    # ---- granularity: how finely each framework describes the jobs it covers
    esco_mentions = Counter(s for x in rows for s in x["esco"])
    on_c = Counter(x["onet"] for x in rows if x["onet"])
    sf_c = Counter(x["sfia"] for x in rows if x["sfia"])
    gran = {}
    for fw, c, total in (("ESCO", esco_mentions, len(sk)), ("O*NET", on_c, len(occ)), ("SFIA", sf_c, len(sk))):
        n = sum(c.values())
        top10 = sum(v for _k, v in c.most_common(10)) / n
        gran[fw] = {"categories_in_framework": None, "categories_used": len(c), "entropy_bits": round(entropy_mm(c), 3),
                    "effective_categories": round(2 ** entropy_mm(c), 1), "top10_share": round(top10, 4), "assignments": n}
    gran["ESCO"]["categories_in_framework"] = 1160
    gran["O*NET"]["categories_in_framework"] = len(occ)
    gran["SFIA"]["categories_in_framework"] = len(sk)
    lab_on = [x["onet"] for x in rows if x["onet"]]
    lab_sf = [x["sfia"] for x in rows if x["sfia"]]
    for fw, labs in (("O*NET", lab_on), ("SFIA", lab_sf)):
        arr = np.array(labs)
        gran[fw]["entropy_jackknife"] = jackknife(lambda s: entropy_mm(Counter(arr[s].tolist())), len(arr))
    gran["ESCO"]["skills_per_posting_median"] = float(np.median([len(x["esco"]) for x in rows if x["esco"]]))

    # ---- complementarity: how much SFIA adds to O*NET, and the reverse
    both = [x for x in rows if x["onet"] and x["sfia"]]
    o = [x["onet"] for x in both]; s_ = [x["sfia"] for x in both]
    oa, sa = np.array(o), np.array(s_)
    comp = {"postings_with_both": len(both),
            "nmi": jackknife(lambda i: normalized_mutual_info_score(oa[i], sa[i]), len(both)),
            "H_sfia": round(entropy_mm(Counter(s_)), 3), "H_onet": round(entropy_mm(Counter(o)), 3),
            "H_sfia_given_onet": jackknife(lambda i: cond_entropy(sa[i].tolist(), oa[i].tolist()), len(both)),
            "H_onet_given_sfia": jackknife(lambda i: cond_entropy(oa[i].tolist(), sa[i].tolist()), len(both))}
    by_occ = defaultdict(Counter)
    by_skill = defaultdict(Counter)
    for x in both:
        by_occ[x["onet"]][x["sfia"]] += 1; by_skill[x["sfia"]][x["onet"]] += 1

    def needed(c: Counter, share: float = .8) -> int:
        n = sum(c.values()); run = 0
        for i, (_k, v) in enumerate(c.most_common(), 1):
            run += v
            if run / n >= share:
                return i
        return len(c)

    big_occ = [c for c, v in on_c.most_common() if v >= 30 and c in by_occ]
    big_sk = [c for c, v in sf_c.most_common() if v >= 30 and c in by_skill]
    comp["sfia_skills_per_occupation_80pct"] = {"median": float(np.median([needed(by_occ[c]) for c in big_occ])), "occupations": len(big_occ)}
    comp["occupations_per_sfia_skill_80pct"] = {"median": float(np.median([needed(by_skill[c]) for c in big_sk])), "skills": len(big_sk)}
    comp["top_occupations"] = [{"code": c, "title": occ[c].title, "postings": on_c[c],
                                "sfia": [(k, sk[k].name, v) for k, v in by_occ[c].most_common(3)]} for c in big_occ[:12]]
    comp["top_sfia"] = [{"code": c, "name": sk[c].name, "postings": sf_c[c],
                         "onet": [(k, occ[k].title, v) for k, v in by_skill[c].most_common(3)]} for c in big_sk[:12]]
    catch_all = [c for c in on_c if occ[c].title.endswith("All Other")]
    comp["catch_all"] = {"postings": int(sum(on_c[c] for c in catch_all)),
                         "sfia_distinct": len({x["sfia"] for x in both if x["onet"] in catch_all}),
                         "top": [(k, sk[k].name, v) for k, v in Counter(x["sfia"] for x in both if x["onet"] in catch_all).most_common(6)]}

    # ---- levels of responsibility: SFIA's own dimension, against the titles' seniority words
    lev = [x for x in rows if x["level"] is not None]
    L = np.array([x["level"] for x in lev]); Sn = np.array([x["sen"] for x in lev])
    rho = stats.spearmanr(L, Sn)
    groups = [L[Sn == g] for g in (1, 2, 3, 4)]
    H, p_kw = stats.kruskal(*groups)
    eps2 = (H - 4 + 1) / (len(L) - 4)
    zr = [x for x in lev if x["zone"]]
    rho_zone = stats.spearmanr([x["zone"] for x in zr], [x["sen"] for x in zr])
    rho_lz = stats.spearmanr([x["zone"] for x in zr], [x["level"] for x in zr])
    # how much of the variation in level lies WITHIN an occupation (which O*NET's occupation-level Job Zone cannot express)
    groups_occ = defaultdict(list)
    for x in lev:
        if x["onet"]:
            groups_occ[x["onet"]].append(x["level"])
    allv = np.concatenate([np.array(v) for v in groups_occ.values()])
    ss_tot = float(((allv - allv.mean()) ** 2).sum())
    ss_within = float(sum(((np.array(v) - np.mean(v)) ** 2).sum() for v in groups_occ.values()))
    sw = groups_occ.get("15-1252.00", [])
    sw_sen = [x for x in lev if x["onet"] == "15-1252.00"]
    mw = stats.mannwhitneyu([x["level"] for x in sw_sen if x["sen"] == 3], [x["level"] for x in sw_sen if x["sen"] == 1], alternative="greater")
    n1 = sum(1 for x in sw_sen if x["sen"] == 3); n2 = sum(1 for x in sw_sen if x["sen"] == 1)
    levels = {"distribution": {int(k): int(v) for k, v in sorted(Counter(L.tolist()).items())},
              "by_seniority": {SEN_NAME[g]: {"n": int(len(v)), "median": float(np.median(v)), "mean": round(float(v.mean()), 2)} for g, v in zip((1, 2, 3, 4), groups)},
              "spearman_level_seniority": {"rho": round(float(rho.statistic), 3), "p": float(rho.pvalue),
                                           "ci": boot(lambda i: stats.spearmanr(L[i], Sn[i]).statistic, len(L), 300)},
              "kruskal": {"H": round(float(H), 1), "p": float(p_kw), "epsilon2": round(float(eps2), 3)},
              "spearman_jobzone_seniority": {"rho": round(float(rho_zone.statistic), 3), "p": float(rho_zone.pvalue), "n": len(zr)},
              "spearman_level_jobzone": {"rho": round(float(rho_lz.statistic), 3), "p": float(rho_lz.pvalue)},
              "within_occupation_share_of_level_variance": round(ss_within / ss_tot, 3),
              "software_developers": {"n": len(sw), "senior_vs_entry_mannwhitney_p": float(mw.pvalue),
                                      "rank_biserial": round(2 * mw.statistic / (n1 * n2) - 1, 3), "n_senior": n1, "n_entry": n2,
                                      "median_senior": float(np.median([x["level"] for x in sw_sen if x["sen"] == 3])),
                                      "median_entry": float(np.median([x["level"] for x in sw_sen if x["sen"] == 1]))}}
    # ---- reliability of the SFIA classification itself
    rt = list(csv.DictReader(open(ROOT / "output" / "sfia" / "retest.csv")))
    fl = list(csv.DictReader(open(ROOT / "output" / "sfia" / "full.csv")))
    short = json.load(open(ROOT / "data" / "sfia_shortlists.json"))
    same_rt = sum(1 for r in rt if r["skill"] == sfia[r["item_key"]]["skill"]); same_rt_l = sum(1 for r in rt if r["level"] == sfia[r["item_key"]]["level"])
    same_fl = sum(1 for r in fl if r["skill"] == sfia[r["item_key"]]["skill"])
    inside = sum(1 for r in fl if r["skill"] in short[r["item_key"]] or r["skill"] in ("none", "not_identifiable"))
    reliability = {"retest": {"n": len(rt), "same_skill": same_rt, "same_level": same_rt_l, "ci": wilson(same_rt, len(rt))},
                   "full_list": {"n": len(fl), "same_as_shortlist": same_fl, "ci": wilson(same_fl, len(fl)),
                                 "unconstrained_choice_in_shortlist": inside, "ci_inside": wilson(inside, len(fl))},
                   "items": len(sfia), "input_tokens": int(sum(int(r["input_tokens"] or 0) for r in sfia.values()))}
    out = {"postings": N, "items": len(sfia), "coverage": coverage, "sfia_scope": scope, "granularity": gran,
           "complementarity": comp, "levels": levels, "sfia_reliability": reliability,
           "sfia_outcomes": dict(Counter("skill" if x["sfia"] else x["sfia_raw"] for x in rows))}
    json.dump(out, open(OUT / "frameworks_stats.json", "w"), indent=1, default=str)
    print(json.dumps({k: v for k, v in out.items() if k not in ("complementarity",)}, indent=1, default=str)[:6000])
    print(json.dumps({k: v for k, v in comp.items() if k not in ("top_occupations", "top_sfia")}, indent=1, default=str))

    # ---- figures
    # Fig 1: coverage by career area, three frameworks side by side
    fig, ax = plt.subplots(figsize=(11, 5))
    x = np.arange(len(AREA_KEYS)); w = .26
    for j, fw in enumerate(("ESCO", "O*NET", "SFIA")):
        sh = [by_area[a][fw]["share"] * 100 for a in AREA_KEYS]
        lo = [sh[i] - by_area[a][fw]["ci"][0] * 100 for i, a in enumerate(AREA_KEYS)]
        hi = [by_area[a][fw]["ci"][1] * 100 - sh[i] for i, a in enumerate(AREA_KEYS)]
        ax.bar(x + (j - 1) * w, sh, w, color=FW_COL[fw], label=fw, yerr=[lo, hi], capsize=1.5, edgecolor="white", linewidth=.6)
    ax.set_xticks(x); ax.set_xticklabels([AREA_NAME[a].replace(" (no O*NET occupation)", "") for a in AREA_KEYS], rotation=30, ha="right", fontsize=8)
    ax.set_ylabel("Postings the framework can describe, % (95% CI)"); ax.set_ylim(0, 105)
    ax.legend(frameon=False, ncol=3, loc="lower left", bbox_to_anchor=(0, 1.0), fontsize=8.5); ax.spines[["top", "right"]].set_visible(False)
    ax.text(len(AREA_KEYS) - 1, 3, "none by\ndefinition", ha="center", va="bottom", fontsize=7, color=FW_COL["O*NET"])
    ax.set_title("Fig. F1. Coverage by career area: share of postings each framework can describe", loc="left", fontsize=10.5, fontweight="bold", pad=24)
    fig.tight_layout(); fig.savefig(OUT / "fw1_coverage.png", dpi=200); plt.close(fig)

    # Fig 3: share of postings at each SFIA level (left) and each O*NET Job Zone (right), by the title's seniority words
    from matplotlib import cm
    fig, axs = plt.subplots(1, 2, figsize=(12, 3.9), gridspec_kw={"width_ratios": [1.25, 1]})
    for ax, field, ks_, cmap, ttl in ((axs[0], "level", range(1, 8), cm.get_cmap("RdPu"), "SFIA level of responsibility (1-7)"),
                                      (axs[1], "zone", range(1, 6), cm.get_cmap("YlOrBr"), "O*NET Job Zone of the occupation (1-5)")):
        for gi, g in enumerate((4, 3, 2, 1)):
            vals = [x[field] for x in rows if x["sen"] == g and x[field] is not None]
            cnt = Counter(vals); n = len(vals); left = 0.0
            for kk in ks_:
                w = cnt.get(kk, 0) / n if n else 0
                col = cmap(0.15 + 0.85 * (kk - min(ks_)) / (max(ks_) - min(ks_)))
                ax.barh(gi, w * 100, left=left, color=col, edgecolor="white", linewidth=.6)
                if w >= .07:
                    ax.text(left + w * 50, gi, str(kk), ha="center", va="center", fontsize=8,
                            color="white" if (kk - min(ks_)) / (max(ks_) - min(ks_)) > .45 else "#191919")
                left += w * 100
        ax.set_yticks(range(4)); ax.set_yticklabels([f"{SEN_NAME[g]} (n = {sum(1 for x in rows if x['sen'] == g and x[field] is not None):,})" for g in (4, 3, 2, 1)] if field == "level" else [], fontsize=8)
        ax.set_xlim(0, 100); ax.set_xlabel("Share of postings, %"); ax.set_title(ttl, loc="left", fontsize=9.5)
        ax.spines[["top", "right"]].set_visible(False)
    fig.suptitle(f"Fig. F3. Seniority in the title against SFIA level (Spearman ρ = {rho.statistic:.2f}) and O*NET Job Zone (ρ = {rho_zone.statistic:.2f})",
                 x=0.01, ha="left", fontsize=10.5, fontweight="bold")
    fig.tight_layout(); fig.savefig(OUT / "fw3_levels.png", dpi=200); plt.close(fig)

    # Fig 4: O*NET occupation x SFIA skill (top 12 x top 12), row shares
    rows_o = big_occ[:12]; cols_s = big_sk[:12]
    Mx = np.array([[by_occ[c][s] for s in cols_s] for c in rows_o], dtype=float)
    Mr = Mx / np.array([sum(by_occ[c].values()) for c in rows_o])[:, None]
    fig, ax = plt.subplots(figsize=(11, 6.8))
    im = ax.imshow(Mr, cmap="Purples", vmin=0, vmax=1, aspect="auto")
    for i in range(len(rows_o)):
        for j in range(len(cols_s)):
            if Mx[i, j]:
                ax.text(j, i, f"{int(Mx[i, j]):,}", ha="center", va="center", fontsize=7, color="white" if Mr[i, j] > .55 else "#191919")
    ax.set_yticks(range(len(rows_o))); ax.set_yticklabels([f"{(occ[c].title if len(occ[c].title) <= 48 else occ[c].title[:46] + '…')} ({on_c[c]:,})" for c in rows_o], fontsize=7.5)
    ax.set_xticks(range(len(cols_s))); ax.set_xticklabels([f"{sk[c].name} ({c})" for c in cols_s], rotation=40, ha="right", fontsize=7.5)
    fig.colorbar(im, ax=ax, fraction=.03, pad=.02, label="Share of the occupation's postings")
    ax.set_title("Fig. F4. The 12 largest O*NET occupations (rows) by their SFIA skill (columns)", loc="left", fontsize=10.5, fontweight="bold")
    fig.tight_layout(); fig.savefig(OUT / "fw4_crosswalk.png", dpi=200); plt.close(fig)

    # Fig 2: granularity — how concentrated each framework's assignments are
    fig, ax = plt.subplots(figsize=(8.5, 3.6))
    for fw, c in (("ESCO", esco_mentions), ("O*NET", on_c), ("SFIA", sf_c)):
        v = np.array(sorted(c.values(), reverse=True), dtype=float); cum = np.cumsum(v) / v.sum()
        ax.plot(np.arange(1, len(v) + 1), cum * 100, color=FW_COL[fw], lw=2, label=f"{fw}: {len(v)} categories used, effective {gran[fw]['effective_categories']:.0f}")
    ax.set_xscale("log"); ax.set_xlabel("Categories, most used first (log scale)"); ax.set_ylabel("Cumulative share of assignments, %")
    ax.legend(frameon=False, fontsize=8, loc="lower right"); ax.spines[["top", "right"]].set_visible(False)
    ax.set_title("Fig. F2. How finely each framework spreads the postings across its categories", loc="left", fontsize=10.5, fontweight="bold")
    fig.tight_layout(); fig.savefig(OUT / "fw2_granularity.png", dpi=200); plt.close(fig)
    print("figures written")


if __name__ == "__main__":
    main()

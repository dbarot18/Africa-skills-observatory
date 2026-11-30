"""Before vs after: the title-only O*NET layer against the layered one.

Reads output/before/ and output/after/ (run analyse.py and figures.py with
MAPPING=before and MAPPING=after first) and writes output/comparison/:

  comparison.json            every compared figure, with intervals
  fig11_validation.png       how the Decisions API was validated (in the report)
  figS1_coverage.png, figS2_representativeness.png, figS3_estimates.png
                             before vs after (supplementary, not in the report)

The question is not only "how many more postings", but whether the first
report's conclusions were artefacts of studying a computing-heavy third of the
data. Representativeness is measured as total variation distance (TVD) between
the mapped subset and all postings on what every posting has: country, whether
the board supplied technology tags, and whether ESCO found any skill.
"""
from __future__ import annotations

import csv
import json
from collections import Counter
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt
import numpy as np

matplotlib.use("Agg")
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output" / "comparison"
OUT.mkdir(parents=True, exist_ok=True)
import sys  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from figures import BASE, ESCO, INK, INK2, MUTED, ONET, note, wilson  # noqa: E402,F401

RNG = np.random.default_rng(20261019)
BEFORE_C, AFTER_C = "#9ec5f4", ONET


def load(v: str):
    d = ROOT / "output" / v
    return (json.load(open(d / "findings.json")), json.load(open(d / "statistics.json")),
            {int(r["posting_id"]): r for r in csv.DictReader(open(d / "posting_assignments.csv"))})


def tvd(sub: Counter, pop: Counter) -> float:
    ns, npop = sum(sub.values()), sum(pop.values())
    return 0.5 * sum(abs(sub[k] / ns - pop[k] / npop) for k in pop)


def tvd_ci(features: list[str], mask: np.ndarray, B: int = 2000) -> tuple[float, float, float]:
    """TVD between the mapped subset and the population, bootstrapping postings."""
    arr = np.array(features)
    est = tvd(Counter(arr[mask]), Counter(arr))
    n = len(arr)
    boots = []
    for _ in range(B):
        idx = RNG.integers(0, n, n)
        a, m = arr[idx], mask[idx]
        if m.sum():
            boots.append(tvd(Counter(a[m]), Counter(a)))
    lo, hi = np.percentile(boots, [2.5, 97.5])
    return est, float(lo), float(hi)


def save(fig, name):
    fig.savefig(OUT / f"{name}.png")
    plt.close(fig)
    return f"{name}.png"


def main() -> None:
    Fb, Sb, Ab = load("before")
    Fa, Sa, Aa = load("after")
    posts = {int(r["id"]): r for r in csv.DictReader(open(ROOT / "data" / "postings.csv"))}
    ids = sorted(posts)
    C: dict = {"figures": []}

    # ── coverage by tier ────────────────────────────────────────────────────
    tiers_order = ["exact", "core", "esco_resolved", "contained", "decision"]
    cov = {}
    for name, A in (("before", Ab), ("after", Aa)):
        t = Counter(A[i]["tier"] for i in ids)
        k = sum(t[x] for x in tiers_order)
        cov[name] = {"by_tier": {x: t[x] for x in tiers_order}, "identified": k, "share": k / len(ids),
                     "ci": wilson(k, len(ids)), "distinct_occupations": len({A[i]["onet_code"] for i in ids if A[i]["onet_code"]})}
    C["coverage"] = cov
    C["unidentified_reasons_after"] = Fa["mapping"]["unidentified_reasons"]
    C["decision_threshold"] = Fa["mapping"]["decision_threshold"]

    src = Fa["mapping"]["assignment_source"]
    after_parts = [
        ("Decisions API, agrees with job-title match", src.get("decision (agrees with title rule)", 0), "#0d366b"),
        ("Decisions API, overrides job-title match", src.get("decision (overrides title rule)", 0), "#3987e5"),
        ("Decisions API, no job-title match", src.get("decision (no title rule)", 0), "#9ec5f4"),
        ("job-title match only (model declined)", sum(v for k, v in src.items() if k.startswith("title rule")), "#898781"),
    ]
    before_parts = [("exact title", cov["before"]["by_tier"]["exact"], "#0d366b"),
                    ("core title", cov["before"]["by_tier"]["core"], "#256abf")]
    C["after_sources"] = {n_: v for n_, v, _c in after_parts}
    fig, ax = plt.subplots(figsize=(6.8, 2.5))
    for y, parts, v in ((0, before_parts, "before"), (1, after_parts, "after")):
        left = 0
        for name, cnt, col in parts:
            wdt = cnt / len(ids)
            ax.barh(y, wdt, left=left, color=col, edgecolor="white", linewidth=1.5, height=0.55, label=name)
            if wdt > 0.08:
                ax.text(left + wdt / 2, y, f"{cnt:,}", ha="center", va="center", fontsize=7,
                        color="white" if col in ("#0d366b", "#3987e5", "#256abf") else INK)
            left += wdt
        ax.text(left + 0.01, y, f"{left:.1%}\n{cov[v]['distinct_occupations']} occupations", va="center", fontsize=7.6, color=INK)
    ax.set_yticks([0, 1], ["Before: job-title match", "After: ESCO base + O*NET"])
    ax.set_xlim(0, 1.17)
    ax.set_xticks(np.linspace(0, 1, 6))
    ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax.invert_yaxis()
    h, l = ax.get_legend_handles_labels()
    ax.legend(h, l, ncol=3, loc="upper left", bbox_to_anchor=(-0.02, -0.18), fontsize=6.8, handlelength=1)
    ax.set_title(f"Fig. S1  Share of all {len(ids):,} postings with an O*NET occupation")
    ax.grid(axis="y", visible=False)
    C["figures"].append(save(fig, "figS1_coverage"))

    # ── representativeness ──────────────────────────────────────────────────
    country_top = {c for c, _ in Counter(posts[i]["country"] for i in ids).most_common(10)}
    feats = {
        "country": [posts[i]["country"] if posts[i]["country"] in country_top else "other" for i in ids],
        "board supplied technology tags": [str(bool(posts[i]["technologies"].strip())) for i in ids],
        "ESCO found any skill": [str(bool(posts[i]["esco_skills"].strip())) for i in ids],
    }
    rep = {}
    for name, A in (("before", Ab), ("after", Aa)):
        mask = np.array([bool(A[i]["onet_code"]) for i in ids])
        rep[name] = {f: tvd_ci(vals, mask) for f, vals in feats.items()}
        rep[name]["computing_share_of_mapped"] = float(np.mean(
            [A[i]["onet_code"].startswith("15-") for i in ids if A[i]["onet_code"]]))
    C["representativeness_tvd"] = rep

    fig, ax = plt.subplots(figsize=(6.4, 2.5))
    fl = list(feats)
    for j, v in enumerate(["before", "after"]):
        for i, f in enumerate(fl):
            est, lo, hi = rep[v][f]
            y = i + (j - 0.5) * 0.3
            ax.plot([lo, hi], [y, y], color=BEFORE_C if v == "before" else AFTER_C, lw=2)
            ax.plot(est, y, "o", ms=6, color=BEFORE_C if v == "before" else AFTER_C, mec="white", mew=1,
                    label=("Before" if v == "before" else "After") if i == 0 else None)
            ax.text(hi + 0.0008, y, f"{est:.3f}", va="center", fontsize=7.2, color=INK2)
    ax.set_yticks(range(len(fl)), fl)
    ax.invert_yaxis()
    ax.set_xlim(0, None)
    ax.set_xlabel("Total variation distance from all postings (0 = identical mix)")
    ax.legend(loc="lower right")
    ax.set_title("Fig. S2  The mapped postings move closer to the whole dataset")
    note(ax, f"Bootstrap 95% intervals (2,000 resamples of postings). Computing share of mapped postings: "
             f"{rep['before']['computing_share_of_mapped']:.0%} before, {rep['after']['computing_share_of_mapped']:.0%} after.",
         -0.42)
    ax.grid(axis="y", visible=False)
    C["figures"].append(save(fig, "figS2_representativeness"))

    # ── headline estimates, before vs after ─────────────────────────────────
    def prop(S, path):
        x = S
        for p in path:
            x = x[p]
        return x["p"], x["ci"][0], x["ci"][1]

    rows = [
        ("ESCO finds no skill — computing jobs", lambda S: (S["blind_by_group"]["computing_zero_rate"],
                                                           *S["blind_by_group"]["groups"]["Computer and Mathematical"]["ci"])),
        ("ESCO finds no skill — all other jobs", lambda S: (S["blind_by_group"]["noncomputing_zero_rate"],
                                                           *wilson_rate(S))),
        ("Tech tag fits occupation — computing", lambda S: prop(S, ["tech_fit", "computing"])),
        ("Tech tag fits occupation — other jobs", lambda S: prop(S, ["tech_fit", "noncomputing"])),
        ("Job Zone 4 (bachelor's) share of demand", lambda S: prop(S, ["job_zones", "zone_4"])),
        ("Job Zones 2–3 (school / vocational) share", lambda S: zone23(S)),
    ]
    est = {}
    for label, fn in rows:
        est[label] = {"before": fn(Sb), "after": fn(Sa)}
    C["estimates"] = est
    C["tests"] = {v: {
        "chi2": S["blind_by_group"]["chi2"], "dof": S["blind_by_group"]["dof"], "cramers_v": S["blind_by_group"]["cramers_v"],
        "odds_ratio": S["blind_by_group"]["noncomputing_vs_computing_odds_ratio"],
        "odds_ratio_ci": S["blind_by_group"]["odds_ratio_ci"],
        "entropy_concept_median": S["tag_information"]["median_entropy_bits_concept_tags"],
        "entropy_product_median": S["tag_information"]["median_entropy_bits_product_tags"],
        "mann_whitney_p": S["tag_information"]["mann_whitney_concepts_gt_products"]["p"],
        "recovery_detailed_f1": S["occupation_recovery"]["detailed occupation"]["f1_macro"]["esco_model_mean"],
        "recovery_detailed_chance": S["occupation_recovery"]["detailed occupation"]["f1_macro"]["chance_mean"],
        "recovery_detailed_classes": S["occupation_recovery"]["detailed occupation"]["classes"],
        "recovery_detailed_n": S["occupation_recovery"]["detailed occupation"]["n"],
        "recovery_group_f1": S["occupation_recovery"]["occupational group"]["f1_macro"]["esco_model_mean"],
        "tech_fit_difference": S["tech_fit"]["difference"]["p"], "tech_fit_difference_ci": S["tech_fit"]["difference"]["ci"],
        "gap_technologies_50plus": S["demand_gap"]["technologies_expected_50plus"],
        "gap_median_stated": S["demand_gap"]["median_observed_share"], "gap_never": S["demand_gap"]["never_observed"],
        "important_skills": S["skill_profiles"]["important_skills_ge3"],
        "blind_groups": {k: {"n": g["n"], "p": g["p"], "ci": g["ci"]} for k, g in S["blind_by_group"]["groups"].items()},
    } for v, S in (("before", Sb), ("after", Sa))}

    fig, ax = plt.subplots(figsize=(6.6, 3.4))
    for i, label in enumerate(est):
        for j, v in enumerate(["before", "after"]):
            p, lo, hi = est[label][v]
            y = i + (j - 0.5) * 0.32
            col = BEFORE_C if v == "before" else AFTER_C
            ax.plot([lo, hi], [y, y], color=col, lw=2)
            ax.plot(p, y, "o", ms=6, color=col, mec="white", mew=1, label=("Before" if v == "before" else "After") if i == 0 else None)
            ax.text(hi + 0.012, y, f"{p:.1%}", va="center", fontsize=7.4, color=INK2)
    ax.set_yticks(range(len(est)), list(est))
    ax.invert_yaxis()
    ax.set_xlim(0, 1.08)
    ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax.legend(loc="lower right")
    ax.set_title("Fig. S3  Headline estimates on the title-only layer vs the full layer")
    note(ax, "Wilson, Goodman or cluster-bootstrap 95% intervals, as in Figs. 2, 5 and 7. Same postings, same "
             "statistics; only the occupation mapping differs.", -0.2)
    ax.grid(axis="y", visible=False)
    C["figures"].append(save(fig, "figS3_estimates"))

    # ── how the model was validated ─────────────────────────────────────────
    audit_dir = ROOT / "output" / "audit"
    band_key = {k["item"]: k for k in json.load(open(audit_dir / "decision_bands_key.json"))}
    bands = ["0.95+", "0.80-0.95", "0.60-0.80", "0.40-0.60", "<0.40"]
    bstat = {b: Counter() for b in bands}
    for r in csv.DictReader(open(audit_dir / "layered_tiers.csv")):
        if r["tier"] == "decision":
            bstat[band_key[r["item"]]["band"]][r["verdict"]] += 1
    band_rows = {}
    for b in bands:
        c = bstat[b]; n = sum(c.values()); ok = c["correct"] + c["defensible"]
        band_rows[b] = {"n": n, "correct": c["correct"], "defensible": c["defensible"], "wrong": c["wrong"],
                        "acceptable": ok / n, "acceptable_ci": wilson(ok, n), "correct_share": c["correct"] / n}
    C["decision_band_audit"] = band_rows
    h_key = {k["item"]: k for k in json.load(open(audit_dir / "head_to_head_key.json"))}
    rank = {"correct": 2, "defensible": 1, "wrong": 0}
    hh = {"rule": Counter(), "decision": Counter(), "better": Counter()}
    for r in csv.DictReader(open(audit_dir / "head_to_head_blind.csv")):
        dv, rv = (r["verdict_A"], r["verdict_B"]) if h_key[r["item"]]["A_is"] == "decision" else (r["verdict_B"], r["verdict_A"])
        hh["decision"][dv] += 1; hh["rule"][rv] += 1
        hh["better"]["decision" if rank[dv] > rank[rv] else "rule" if rank[rv] > rank[dv] else "tie"] += 1
    from scipy.stats import binomtest
    nd, nr = hh["better"]["decision"], hh["better"]["rule"]
    hh["sign_test_p"] = binomtest(nd, nd + nr, 0.5).pvalue if nd + nr else None
    hh["n"] = sum(hh["rule"].values())
    C["head_to_head"] = {k: dict(v) if isinstance(v, Counter) else v for k, v in hh.items()}
    C["calibration_against_rules"] = Fa["mapping"]["calibration_against_rules"]

    fig, axes = plt.subplots(1, 2, figsize=(7.4, 2.9), gridspec_kw={"width_ratios": [1.25, 1]})
    ax = axes[0]
    for i, b in enumerate(bands):
        r = band_rows[b]
        ax.barh(i, r["correct_share"], color=ONET, height=0.6, edgecolor="white", linewidth=1.5,
                label="correct" if i == 0 else None)
        ax.barh(i, r["acceptable"] - r["correct_share"], left=r["correct_share"], color=BEFORE_C, height=0.6,
                edgecolor="white", linewidth=1.5, label="defensible" if i == 0 else None)
        ax.plot(r["acceptable_ci"], [i, i], color=INK, lw=1)
        ax.text(1.02, i, f"{r['acceptable']:.0%}", va="center", fontsize=7.6, color=INK)
    ax.axvline(0.875, color=ESCO, lw=1, ls="--")
    ax.text(0.86, -0.62, "exact job-title match 87.5%", fontsize=6.4, color=ESCO, ha="right", va="center")
    ax.set_yticks(range(len(bands)), [f"confidence {b}" for b in bands])
    ax.invert_yaxis()
    ax.set_xlim(0, 1.12)
    ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax.legend(loc="upper left", fontsize=6.6, ncol=2, bbox_to_anchor=(0, -0.13), handlelength=1)
    ax.set_title("a  Model on unmatched postings, by band", fontsize=9)
    ax.grid(axis="y", visible=False)
    ax = axes[1]
    cats = ["correct", "defensible", "wrong"]
    for j, (who, col) in enumerate([("rule", BEFORE_C), ("decision", AFTER_C)]):
        vals = [hh[who][c] for c in cats]
        ax.bar(np.arange(3) + (j - 0.5) * 0.36, vals, width=0.34, color=col, edgecolor="white", linewidth=1.5,
               label="job-title match" if who == "rule" else "Decisions API")
        for x, v in zip(np.arange(3) + (j - 0.5) * 0.36, vals):
            ax.text(x, v + 0.8, str(v), ha="center", fontsize=7.4, color=INK)
    ax.set_xticks(range(3), cats)
    ax.set_ylabel("postings")
    ax.legend(fontsize=7, loc="upper right")
    ax.set_title(f"b  Where they disagree (n={hh['n']}, blind)", fontsize=9)
    fig.suptitle("Fig. 11  How the Decisions API was validated", x=0.01, ha="left", fontweight="bold", fontsize=10.5, y=1.03)
    fig.text(0.01, -0.2, f"(a) 25 postings per confidence band, band hidden from the reviewer. Every band reaches the "
                          f"exact job-title match's audited 87.5%, so all answers are used. (b) 60 postings where the model and the "
                          f"job-title match disagree, the two answers shown as A/B in random order: model better in {nd}, "
                          f"match better in {nr}, sign test p = {hh['sign_test_p']:.1e}.", fontsize=7.2, color=MUTED, wrap=True)
    C["figures"].append(save(fig, "fig11_validation"))
    C["shortlist_recall"] = json.load(open(ROOT / "output" / "shortlist_recall.json"))

    json.dump(C, open(OUT / "comparison.json", "w"), indent=2, default=float)
    print(json.dumps({k: v for k, v in C.items() if k not in ("tests",)}, indent=1, default=float)[:4000])


def wilson_rate(S):
    g = S["blind_by_group"]["groups"]
    n = sum(v["n"] for k, v in g.items() if k != "Computer and Mathematical")
    z = sum(round(v["p"] * v["n"]) for k, v in g.items() if k != "Computer and Mathematical")
    return wilson(z, n)


def zone23(S):
    from statsmodels.stats.proportion import proportion_confint
    z = S["job_zones"]
    n_total = sum(v["n"] for v in z.values())
    k = z.get("zone_2", {"n": 0})["n"] + z.get("zone_3", {"n": 0})["n"]
    lo, hi = proportion_confint(k, n_total, method="wilson")
    return k / n_total, float(lo), float(hi)


if __name__ == "__main__":
    main()

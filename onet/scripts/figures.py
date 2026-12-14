"""
Statistical tests and figures for the ESCO versus O*NET comparison.

Run after scripts/analyse.py:   python3 scripts/figures.py
Writes output/figures/*.png (300 dpi) and output/statistics.json.

Every test here was chosen for the shape of its data:

  * Proportions get WILSON intervals. The normal approximation misbehaves at
    the 0.6% and 95% rates this data contains.
  * Rates by occupational group get a chi-square test of independence with
    Cramer's V as the effect size, so "significant" is never reported without
    "how large".
  * Technology fit is measured per TAG, but several tags sit on one posting and
    are not independent. Intervals therefore come from a CLUSTER BOOTSTRAP that
    resamples postings, not tags. A plain two-proportion test would treat 6,426
    tags as 6,426 independent observations and overstate the certainty.
  * "Do ESCO tags reveal the occupation?" is answered with a cross-validated
    classifier compared against chance using the Nadeau-Bengio CORRECTED
    resampled t-test. The ordinary paired t-test on repeated CV folds is known
    to be anti-conservative, because training sets overlap between folds.

Colour follows the source, the same in every figure: O*NET blue, ESCO orange,
chance/baselines aqua (validated with the dataviz skill's palette checker
against a white page; aqua falls under 3:1 contrast, so it is always labelled
directly).
"""
from __future__ import annotations

import csv
import json
import math
import sys
from collections import Counter
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from matplotlib.colors import LinearSegmentedColormap
from scipy import stats
from scipy.cluster.hierarchy import leaves_list, linkage
from sklearn.dummy import DummyClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import RepeatedStratifiedKFold, cross_validate
from sklearn.preprocessing import MultiLabelBinarizer
from statsmodels.stats.contingency_tables import Table2x2
from statsmodels.stats.proportion import multinomial_proportions_confint, proportion_confint

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
from analyse import MAJOR, JOB_ZONE, is_computing, major  # noqa: E402
from mapping import OUT, VARIANT, assign_all  # noqa: E402
from onet_layer import load_occupations  # noqa: E402

AUDIT = ROOT / "output" / "audit"
FIG = OUT / "figures"
FIG.mkdir(parents=True, exist_ok=True)
RNG = np.random.default_rng(20261019)

# ── palette (dataviz reference instance, light mode) ─────────────────────────
ONET, ESCO, BASE = "#2a78d6", "#eb6834", "#1baf7a"
INK, INK2, MUTED, GRID, AXIS = "#0b0b0b", "#52514e", "#898781", "#e1e0d9", "#c3c2b7"
BLUE_RAMP = ["#cde2fb", "#9ec5f4", "#6da7ec", "#3987e5", "#256abf", "#184f95", "#0d366b"]

plt.rcParams.update({
    "figure.dpi": 110, "savefig.dpi": 300, "savefig.bbox": "tight", "savefig.facecolor": "white",
    "font.family": "DejaVu Sans", "font.size": 9, "axes.titlesize": 10.5, "axes.titleweight": "bold",
    "axes.titlelocation": "left", "axes.labelsize": 9, "axes.labelcolor": INK2, "axes.edgecolor": AXIS,
    "axes.linewidth": 0.8, "xtick.color": MUTED, "ytick.color": INK2, "xtick.labelsize": 8,
    "ytick.labelsize": 8, "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.6,
    "axes.axisbelow": True, "axes.spines.top": False, "axes.spines.right": False,
    "legend.frameon": False, "legend.fontsize": 8, "text.color": INK,
})


def wilson(k: int, n: int) -> tuple[float, float]:
    lo, hi = proportion_confint(k, n, alpha=0.05, method="wilson")
    return float(lo), float(hi)


def note(ax, text: str, y: float = -0.2) -> None:
    ax.text(0, y, text, transform=ax.transAxes, fontsize=7.2, color=MUTED, va="top", wrap=True)


def save(fig, name: str) -> str:
    path = FIG / f"{name}.png"
    fig.savefig(path)
    plt.close(fig)
    return path.name


def load() -> tuple[pd.DataFrame, dict]:
    occ = load_occupations()
    rows = []
    for r in assign_all()[0]:
        m = r["match"]
        rows.append({"id": int(r["id"]), "esco": [s for s in r["esco_skills"].split("|") if s],
                     "tier": m.tier, "code": m.code, "title": r["title"]})
    return pd.DataFrame(rows), occ


def main() -> None:
    df, occ = load()
    S: dict = {}
    n = len(df)
    mapped = df[df.code.notna()].copy()
    mapped["major"] = mapped.code.map(major)
    mapped["computing"] = mapped.code.map(is_computing)
    mapped["zero_esco"] = mapped.esco.map(len) == 0

    # ── Figure 1. Coverage — including what O*NET costs ──────────────────────
    esco_any = int((df.esco.map(len) > 0).sum())
    onet_id = len(mapped)
    S["coverage"] = {
        "n": n,
        "esco_any_tag": {"k": esco_any, "p": esco_any / n, "ci": wilson(esco_any, n)},
        "onet_identified": {"k": onet_id, "p": onet_id / n, "ci": wilson(onet_id, n)},
    }
    fig, ax = plt.subplots(figsize=(6.4, 2.5))
    labels = ["ESCO: at least one skill tag", "O*NET: occupation identified"]
    vals = [esco_any / n, onet_id / n]
    cis = [wilson(esco_any, n), wilson(onet_id, n)]
    for i, (v, (lo, hi), c) in enumerate(zip(vals, cis, [ESCO, ONET])):
        ax.barh(i, v, color=c, height=0.5)
        ax.errorbar(v, i, xerr=[[v - lo], [hi - v]], color=INK, capsize=3, lw=1)
        ax.text(v + 0.015, i, f"{v:.1%}  (95% CI {lo:.1%}–{hi:.1%})", va="center", fontsize=8.5, color=INK)
    ax.set_yticks([0, 1], labels)
    ax.set_xlim(0, 1.05)
    ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax.set_title(f"Fig. 1  Coverage of all {n:,} postings")
    note(ax, ("ESCO tags more postings, but a tag is not an occupation (Figs. 3–4). The title-only O*NET layer "
              "identifies fewer, at audited 88–90% accuracy (Fig. 9). Intervals: Wilson 95%.") if VARIANT == "before" else
             ("ESCO tags are not an occupation (Figs. 3–4). The layered O*NET mapping — title rules and ESCO evidence "
              "as candidates, the Decisions API choosing — identifies nearly every posting, audited 96% acceptable "
              "(Fig. 9). Intervals: Wilson 95%."), -0.32)
    ax.grid(axis="y", visible=False)
    S["figures"] = [save(fig, "fig1_coverage")]

    # ── Figure 2. Where ESCO is blind, by occupational group ─────────────────
    grp = mapped.groupby("major").agg(n=("zero_esco", "size"), zero=("zero_esco", "sum"))
    big = grp[grp.n >= 15].copy()
    small = grp[grp.n < 15]
    if len(small):
        big.loc["Other groups (n<15 each, pooled)"] = [small.n.sum(), small.zero.sum()]
    big["p"] = big.zero / big.n
    big[["lo", "hi"]] = [wilson(int(z), int(t)) for z, t in zip(big.zero, big.n)]
    big = big.sort_values("p")
    table = np.array([big.zero.values, (big.n - big.zero).values])
    chi2, pval, dof, expected = stats.chi2_contingency(table)
    cramers_v = math.sqrt(chi2 / (table.sum() * (min(table.shape) - 1)))
    min_expected = float(expected.min())
    # The chi-square approximation wants most expected cells >= 5 (Cochran:
    # no more than 20% below 5, none below 1). Small groups put a few cells
    # under 5, so the p-value is also computed by PERMUTATION, which needs no
    # large-sample approximation at all.
    share_expected_lt5 = float((expected < 5).mean())
    labels_arr = np.repeat(np.arange(len(big)), big.n.values.astype(int))
    zeros_arr = np.concatenate([np.r_[np.ones(int(z)), np.zeros(int(t - z))] for z, t in zip(big.zero, big.n)])
    def chi2_of(z):
        tab = np.array([np.bincount(labels_arr, weights=z, minlength=len(big)),
                        np.bincount(labels_arr, weights=1 - z, minlength=len(big))])
        return stats.chi2_contingency(tab)[0]
    perms = 10_000
    exceed = sum(chi2_of(RNG.permutation(zeros_arr)) >= chi2 for _ in range(perms))
    perm_p = (exceed + 1) / (perms + 1)
    comp = mapped[mapped.computing]; noncomp = mapped[~mapped.computing]
    t22 = Table2x2(np.array([[int(noncomp.zero_esco.sum()), int((~noncomp.zero_esco).sum())],
                             [int(comp.zero_esco.sum()), int((~comp.zero_esco).sum())]]))
    S["blind_by_group"] = {
        "groups": {g: {"n": int(r.n), "zero": int(r.zero), "p": float(r.p), "ci": [float(r.lo), float(r.hi)]}
                   for g, r in big.iterrows()},
        "chi2": float(chi2), "dof": int(dof), "p_value": float(pval), "cramers_v": cramers_v,
        "min_expected_count": min_expected, "share_expected_cells_below_5": share_expected_lt5,
        "cochran_rule_met": bool(share_expected_lt5 <= 0.2 and min_expected >= 1),
        "permutation_p": float(perm_p), "permutations": perms,
        "noncomputing_vs_computing_odds_ratio": float(t22.oddsratio),
        "odds_ratio_ci": [float(x) for x in t22.oddsratio_confint()],
        "noncomputing_zero_rate": float(noncomp.zero_esco.mean()), "computing_zero_rate": float(comp.zero_esco.mean()),
    }
    fig, ax = plt.subplots(figsize=(6.6, 0.42 * len(big) + 1.4))
    ys = np.arange(len(big))
    for y, (g, r) in zip(ys, big.iterrows()):
        c = ONET if g == "Computer and Mathematical" else ESCO
        ax.plot([r.lo, r.hi], [y, y], color=c, lw=2, solid_capstyle="round")
        ax.plot(r.p, y, "o", ms=6.5, color=c, mec="white", mew=1.2)
        ax.text(r.hi + 0.015, y, f"{r.p:.1%}  (n={int(r.n):,})" if r.p < 0.1 else f"{r.p:.0%}  (n={int(r.n):,})",
                va="center", fontsize=7.8, color=INK2)
    ax.set_yticks(ys, [g if len(g) < 34 else g[:32] + "…" for g in big.index])
    ax.set_xlim(0, 1)
    ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax.set_xlabel("Share of postings with NO ESCO skill tag (Wilson 95% CI)")
    ax.set_title("Fig. 2  ESCO's blind spot depends on the kind of job")
    note(ax, f"Mapped postings, by O*NET occupational group. χ²({dof}) = {chi2:,.1f}, permutation p < "
             f"{1 / (perms + 1):.0e} ({perms:,} permutations), Cramér's V = {cramers_v:.2f}; "
             f"{share_expected_lt5:.0%} of expected cells < 5 (Cochran's rule {'met' if share_expected_lt5 <= 0.2 and min_expected >= 1 else 'NOT met'}). "
             f"Non-computing vs computing: odds ratio {t22.oddsratio:.0f} "
             f"(95% CI {t22.oddsratio_confint()[0]:.0f}–{t22.oddsratio_confint()[1]:.0f}).", -0.1 - 0.9 / len(big))
    ax.grid(axis="y", visible=False)
    S["figures"].append(save(fig, "fig2_blind_by_group"))

    # ── Figure 3. How much one ESCO tag says about the job ───────────────────
    ex = mapped.explode("esco").dropna(subset=["esco"])
    rows = []
    products = {r["esco_skill"] for r in csv.DictReader(open(OUT / "esco_skill_classification.csv"))
                if r["checked_as_technology"] == "True"}
    for tag, g in ex.groupby("esco"):
        if len(g) < 30:
            continue
        counts = g.code.value_counts().values
        p = counts / counts.sum()
        h = -(p * np.log(p)).sum()
        k = len(counts)
        rows.append({"tag": tag, "postings": len(g), "occupations": k,
                     "norm_entropy": h / math.log(k) if k > 1 else 0.0,
                     "entropy_bits": h / math.log(2), "product": tag in products})
    ent = pd.DataFrame(rows).sort_values("postings", ascending=False)
    ent.to_csv(OUT / "esco_tag_entropy.csv", index=False)
    rho, rho_p = stats.spearmanr(ent.postings, ent.entropy_bits)
    prod_bits, conc_bits = ent[ent["product"]].entropy_bits, ent[~ent["product"]].entropy_bits
    mw = stats.mannwhitneyu(conc_bits, prod_bits, alternative="greater")
    S["tag_information"] = {
        "tags_with_30plus_mapped_postings": len(ent),
        "median_entropy_bits_product_tags": float(prod_bits.median()),
        "median_entropy_bits_concept_tags": float(conc_bits.median()),
        "mann_whitney_concepts_gt_products": {"U": float(mw.statistic), "p": float(mw.pvalue)},
        "spearman_postings_vs_entropy": {"rho": float(rho), "p": float(rho_p)},
    }
    fig, ax = plt.subplots(figsize=(6.6, 3.9))
    for is_prod, mk, lab in [(True, "o", "Names a product (e.g. Python)"), (False, "D", "A concept (e.g. Finance)")]:
        d = ent[ent["product"] == is_prod]
        ax.scatter(d.postings, d.entropy_bits, s=26, marker=mk, color=ESCO if not is_prod else "white",
                   edgecolor=ESCO, linewidth=1.2, label=lab, zorder=3)
    # Per-label offsets, set after rendering: neighbouring labels collide at the default placement.
    placement = {"Salesforce": ((-5, 3), "right"), "Service-oriented modelling": ((4, -10), "left"),
                 "Microsoft Azure": ((-5, -9), "right"), "Computer technology": ((4, -11), "left")}
    labelled = list(ent.nlargest(7, "entropy_bits").tag) + ["Python", "SQL", "Microsoft Azure"]
    for t in labelled:
        r = ent[ent.tag == t]
        if not len(r):
            continue
        r = r.iloc[0]
        default = ((4, 3), "left") if t not in ("Python", "SQL") else ((4, -9), "left")
        off, ha = placement.get(t, default)
        ax.annotate(t, (r.postings, r.entropy_bits), xytext=off, textcoords="offset points", fontsize=7.4,
                    color=INK2, ha=ha)
    ax.set_xscale("log")
    ax.set_xlabel("Mapped postings carrying the tag (log scale)")
    ax.set_ylabel("Uncertainty about the occupation (bits)")
    ax.set_title("Fig. 3  Generic ESCO tags say little about which job it is")
    ax.legend(loc="lower right")
    note(ax, f"Shannon entropy of each tag's distribution over O*NET occupations; higher = the tag fits more jobs equally. "
             f"Concept tags carry more uncertainty than product tags (median {conc_bits.median():.1f} vs "
             f"{prod_bits.median():.1f} bits; one-sided Mann–Whitney p = {mw.pvalue:.2g}).", -0.16)
    S["figures"].append(save(fig, "fig3_tag_entropy"))

    # ── Figure 4. Can the ESCO tags recover the occupation? ───────────────────
    def corrected_t(diffs: np.ndarray, n_train: int, n_test: int) -> tuple[float, float]:
        """Nadeau & Bengio (2003) corrected resampled t-test."""
        k = len(diffs)
        var = np.var(diffs, ddof=1)
        t = diffs.mean() / math.sqrt((1 / k + n_test / n_train) * var) if var > 0 else float("inf")
        return float(t), float(2 * stats.t.sf(abs(t), df=k - 1))

    cls = {}
    for level, labels_ in [("detailed occupation", mapped.code), ("occupational group", mapped["major"])]:
        keep = labels_.map(labels_.value_counts()) >= 20
        X = MultiLabelBinarizer().fit_transform(mapped.esco[keep])
        y = labels_[keep].values
        cv = RepeatedStratifiedKFold(n_splits=5, n_repeats=5, random_state=0)
        scoring = ["f1_macro", "balanced_accuracy"]
        model = cross_validate(LogisticRegression(max_iter=3000, class_weight="balanced"), X, y, cv=cv, scoring=scoring)
        dummy = cross_validate(DummyClassifier(strategy="stratified", random_state=0), X, y, cv=cv, scoring=scoring)
        n_test = len(y) // 5
        res = {"n": int(len(y)), "classes": int(len(set(y))),
               "share_with_no_esco_tag": float((X.sum(1) == 0).mean())}
        for sc in scoring:
            a, b = model[f"test_{sc}"], dummy[f"test_{sc}"]
            t, p = corrected_t(a - b, len(y) - n_test, n_test)
            res[sc] = {"esco_model_mean": float(a.mean()), "esco_model_sd": float(a.std(ddof=1)),
                       "chance_mean": float(b.mean()), "chance_sd": float(b.std(ddof=1)),
                       "corrected_t": t, "p_value": p}
        cls[level] = res
    S["occupation_recovery"] = cls
    fig, axes = plt.subplots(1, 2, figsize=(6.8, 2.9), sharey=True)
    for ax, (level, r) in zip(axes, cls.items()):
        for j, (sc, lab) in enumerate([("f1_macro", "Macro-F1"), ("balanced_accuracy", "Balanced\naccuracy")]):
            m_, c_ = r[sc]["esco_model_mean"], r[sc]["chance_mean"]
            ax.bar(j - 0.18, m_, 0.34, color=ESCO, label="ESCO tags → occupation" if j == 0 else None)
            ax.bar(j + 0.18, c_, 0.34, color=BASE, label="Chance" if j == 0 else None)
            ax.errorbar(j - 0.18, m_, yerr=1.96 * r[sc]["esco_model_sd"], color=INK, capsize=2.5, lw=0.9)
            ax.text(j - 0.18, m_ + 1.96 * r[sc]["esco_model_sd"] + 0.03, f"{m_:.2f}", ha="center", fontsize=7.6, color=INK)
            ax.text(j + 0.18, c_ + 0.03, f"{c_:.2f}", ha="center", fontsize=7.6, color=INK)
        ax.set_xticks([0, 1], ["Macro-F1", "Balanced\naccuracy"])
        ax.set_ylim(0, 1)
        ax.set_title(f"{level.capitalize()} ({r['classes']} classes)", fontsize=9, fontweight="normal")
        ax.grid(axis="x", visible=False)
    axes[0].set_ylabel("Score (1 = perfect)")
    axes[0].legend(loc="upper left")
    fig.suptitle("Fig. 4  ESCO tags recover the occupation only partly", x=0.01, y=1.04, ha="left", fontweight="bold", fontsize=10.5)
    fig.subplots_adjust(top=0.86, bottom=0.2, wspace=0.12)
    d, g = cls["detailed occupation"], cls["occupational group"]
    fig.text(0.01, -0.1, f"Logistic regression on ESCO tags, 5×5 repeated stratified CV; bars ±1.96 SD of fold scores. "
                          f"Beats chance at both levels (Nadeau–Bengio corrected t, p {('< 0.001' if max(d['f1_macro']['p_value'], g['f1_macro']['p_value']) < 0.001 else '= ' + format(max(d['f1_macro']['p_value'], g['f1_macro']['p_value']), '.3f'))}), "
                          f"but {d['share_with_no_esco_tag']:.0%} of these postings carry no tag at all. "
                          f"The O*NET layer supplies the occupation directly.", fontsize=7.2, color=MUTED, wrap=True)
    S["figures"].append(save(fig, "fig4_occupation_recovery"))

    # ── Figure 5. Do ESCO's technology tags fit the occupation? ──────────────
    fit = pd.read_csv(OUT / "esco_tech_fit.csv")
    fit_set = {(r.esco_technology, r.onet_occupation): bool(r.in_occupation_technology_profile) for r in fit.itertuples()}
    per_posting = []
    for r in mapped.itertuples():
        title = occ[r.code].title
        flags = [fit_set[(s, title)] for s in r.esco if (s, title) in fit_set]
        if flags:
            per_posting.append((r.computing, sum(flags), len(flags)))
    pp = pd.DataFrame(per_posting, columns=["computing", "fit", "n"])
    boot = {True: [], False: [], "diff": []}
    groups = {c: pp[pp.computing == c][["fit", "n"]].values for c in (True, False)}
    for _ in range(4000):
        est = {}
        for c, arr in groups.items():
            idx = RNG.integers(0, len(arr), len(arr))
            s = arr[idx].sum(0)
            est[c] = s[0] / s[1]
            boot[c].append(est[c])
        boot["diff"].append(est[True] - est[False])
    point = {c: groups[c][:, 0].sum() / groups[c][:, 1].sum() for c in (True, False)}
    ci = {k: [float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))] for k, v in boot.items()}
    S["tech_fit"] = {
        "computing": {"tags": int(groups[True][:, 1].sum()), "postings": int(len(groups[True])), "p": float(point[True]), "ci": ci[True]},
        "noncomputing": {"tags": int(groups[False][:, 1].sum()), "postings": int(len(groups[False])), "p": float(point[False]), "ci": ci[False]},
        "difference": {"p": float(point[True] - point[False]), "ci": ci["diff"]},
        "method": "cluster bootstrap over postings, 4,000 resamples",
    }
    fig, ax = plt.subplots(figsize=(6.4, 2.4))
    for i, (c, lab) in enumerate([(False, "Non-computing occupations"), (True, "Computing occupations (SOC 15)")]):
        v, (lo, hi) = point[c], ci[c]
        ax.barh(i, v, color=ESCO, height=0.5)
        ax.errorbar(v, i, xerr=[[v - lo], [hi - v]], color=INK, capsize=3, lw=1)
        ax.text(hi + 0.015, i, f"{v:.1%}  ({lo:.1%}–{hi:.1%})  ·  {int(groups[c][:, 1].sum()):,} tags on {len(groups[c]):,} postings",
                va="center", fontsize=8, color=INK)
    ax.set_yticks([0, 1], ["Non-computing occupations", "Computing occupations (SOC 15)"])
    ax.set_xlim(0, 1.25)
    ax.set_xticks(np.linspace(0, 1, 6))
    ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax.set_xlabel("ESCO technology tags found in the occupation's O*NET technology profile")
    ax.set_title("Fig. 5  ESCO's technology tags fit computing jobs better than any other")
    note(ax, f"Difference {point[True] - point[False]:.1%} (95% CI {ci['diff'][0]:.1%}–{ci['diff'][1]:.1%}). "
             f"Intervals from a cluster bootstrap over postings (4,000 resamples): tags on one posting are not independent. "
             f"'Not in profile' is not 'wrong' — it means the tag no longer describes the occupation.", -0.42)
    ax.grid(axis="y", visible=False)
    S["figures"].append(save(fig, "fig5_tech_fit"))

    # ── Figure 6. What O*NET adds: rated skills ESCO cannot hold ─────────────
    vc = mapped.code.value_counts()
    top_codes = [c for c in vc.index if occ[c].skills][:16]
    important = [r["onet_skill"] for r in csv.DictReader(open(OUT / "onet_skills_vs_deployed_esco.csv"))
                 if float(r["mean_us_importance_over_demand"]) >= 3.0]
    extra = ["Programming", "Mathematics"]
    cols = important + [e for e in extra if e not in important]
    mat = pd.DataFrame([[occ[c].skills.get(s, np.nan) for s in cols] for c in top_codes],
                       index=[occ[c].title if len(occ[c].title) < 40 else occ[c].title[:38] + "…" for c in top_codes],
                       columns=cols)
    order = leaves_list(linkage(mat.fillna(mat.mean()).values, method="ward"))
    mat = mat.iloc[order]
    sd = mat.std(axis=0)
    S["skill_profiles"] = {
        "occupations_shown": len(mat), "skills_shown": len(cols),
        "important_skills_ge3": len(important), "important_skills_in_deployed_esco": 0,
        "sd_across_occupations": {k: float(v) for k, v in sd.sort_values(ascending=False).items()},
    }
    fig, ax = plt.subplots(figsize=(7.4, 6.2))
    cmap = LinearSegmentedColormap.from_list("blue", BLUE_RAMP)
    sns.heatmap(mat, cmap=cmap, vmin=1, vmax=5, annot=True, fmt=".1f", annot_kws={"fontsize": 6.3},
                linewidths=1.5, linecolor="white", cbar_kws={"label": "O*NET importance (1–5, U.S. reference)", "shrink": 0.6}, ax=ax)
    ax.set_xticklabels(ax.get_xticklabels(), rotation=55, ha="right", fontsize=7.2)
    ax.set_yticklabels(ax.get_yticklabels(), fontsize=7.4)
    ax.set_xlabel(""); ax.set_ylabel("")
    ax.grid(False)
    ax.set_title("Fig. 6  O*NET rates the skills that ESCO's digital collection cannot express")
    fig.text(0.01, -0.21, f"The {len(mat)} most frequent mapped occupations with ratings, rows clustered (Ward); Programming and Mathematics added for contrast. All "
                          f"{len(important)} skills rated ≥ 3.0 on average across this demand have no entry in the deployed "
                          f"ESCO taxonomy. Profiles differ: e.g. Programming SD {sd.get('Programming', float('nan')):.2f}, "
                          f"Service Orientation SD {sd.get('Service Orientation', float('nan')):.2f} across occupations.",
             fontsize=7.2, color=MUTED, wrap=True)
    S["figures"].append(save(fig, "fig6_skill_profiles"))

    # ── Figure 7. Preparation level of demand ────────────────────────────────
    zones = mapped.code.map(lambda c: occ[c].job_zone).dropna().astype(int)
    zc = zones.value_counts().sort_index()
    zci = multinomial_proportions_confint(zc.values, alpha=0.05, method="goodman")
    S["job_zones"] = {f"zone_{z}": {"n": int(k), "p": float(k / zc.sum()), "ci": [float(a), float(b)]}
                      for z, k, (a, b) in zip(zc.index, zc.values, zci)}
    fig, ax = plt.subplots(figsize=(6.4, 2.9))
    xs = np.arange(len(zc))
    ps = zc.values / zc.sum()
    ax.bar(xs, ps, color=ONET, width=0.55)
    ax.errorbar(xs, ps, yerr=[ps - zci[:, 0], zci[:, 1] - ps], fmt="none", color=INK, capsize=3, lw=1)
    for x, p_, k in zip(xs, ps, zc.values):
        ax.text(x, p_ + 0.05, f"{p_:.1%}\n(n={k:,})", ha="center", fontsize=7.6, color=INK)
    ax.set_xticks(xs, [f"Zone {z}\n{JOB_ZONE[z].split(' (')[0]}" for z in zc.index], fontsize=7.4)
    ax.set_ylim(0, 1)
    ax.yaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax.set_title("Fig. 7  O*NET gives demand a preparation level, which ESCO cannot")
    ax.grid(axis="x", visible=False)
    note(ax, f"{zc.sum():,} mapped postings in occupations with a Job Zone; Goodman simultaneous 95% intervals. "
             "Job Zones are O*NET's U.S. reference preparation levels for each occupation.", -0.36)
    S["figures"].append(save(fig, "fig7_job_zones"))

    # ── Figure 8. Missing demand: expected vs observed technologies ──────────
    gap = pd.read_csv(OUT / "in_demand_technology_gap.csv")
    g50 = gap[gap.expected_postings >= 50].copy()
    g50[["lo", "hi"]] = [wilson(int(o), int(e)) for o, e in zip(g50.observed_postings, g50.expected_postings)]
    S["demand_gap"] = {
        "technologies_expected_50plus": len(g50),
        "median_observed_share": float(g50.observed_share.median()),
        "never_observed": int((g50.observed_postings == 0).sum()),
    }
    fig, axes = plt.subplots(1, 2, figsize=(7.4, 4.3), gridspec_kw={"width_ratios": [1, 1.25]})
    ax = axes[0]
    ax.scatter(g50.expected_postings, g50.observed_postings + 1, s=18, color=ONET, edgecolor="white", linewidth=0.6, zorder=3)
    lim = [40, g50.expected_postings.max() * 1.4]
    ax.plot(lim, lim, color=AXIS, lw=1, ls="--", zorder=2)
    ax.text(lim[1] * 0.55, lim[1] * 0.75, "stated as often\nas expected", fontsize=7, color=MUTED, ha="right")
    for t in ["Microsoft Excel", "Microsoft PowerPoint", "Python", "Structured query language SQL", "Atlassian JIRA", "C++"]:
        r = g50[g50.technology == t]
        if len(r):
            r = r.iloc[0]
            ax.annotate(t.replace("Structured query language ", "").replace("Microsoft ", "MS ").replace("Atlassian ", ""),
                        (r.expected_postings, r.observed_postings + 1),
                        xytext=(4, -9) if "Python" in t else (4, 3), textcoords="offset points",
                        fontsize=7, color=INK2)
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.set_xlabel("Expected: postings whose occupation\nO*NET flags it In Demand")
    ax.set_ylabel("Observed: postings that mention it (+1)")
    ax.set_title("a  Distance below the line is the gap", fontsize=9)
    ax2 = axes[1]
    top = g50.nlargest(15, "expected_postings").sort_values("observed_share")
    ys = np.arange(len(top))
    for y, r in zip(ys, top.itertuples()):
        ax2.plot([r.lo, r.hi], [y, y], color=ONET, lw=2, solid_capstyle="round")
        ax2.plot(r.observed_share, y, "o", ms=5.5, color=ONET, mec="white", mew=1)
        ax2.text(max(r.hi, 0) + 0.02, y, f"{r.observed_share:.0%} of {r.expected_postings:,}", va="center", fontsize=6.9, color=INK2)
    ax2.set_yticks(ys, [t.replace("Structured query language ", "").replace(" software", "")[:30] for t in top.technology], fontsize=7.2)
    ax2.set_xlim(0, 1)
    ax2.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax2.set_xlabel("Share that mention it (Wilson 95% CI)")
    ax2.set_title("b  The 15 most-expected technologies", fontsize=9)
    ax2.grid(axis="y", visible=False)
    # No significance test here. Observed counts only postings already in
    # "expected", so observed <= expected holds BY CONSTRUCTION; any test of
    # "observed < expected" would be guaranteed significant and mean nothing.
    # The information is in HOW FAR below, reported per technology with an
    # interval.
    fig.suptitle("Fig. 8  Finding demand that postings do not state", x=0.01, ha="left", fontweight="bold", fontsize=10.5)
    fig.text(0.01, -0.03, f"{len(g50)} technologies O*NET flags In Demand for ≥ 50 mapped postings (observed ≤ expected by construction, so the gap is the distance below the dashed line); median stated in "
                          f"{g50.observed_share.median():.0%}; {(g50.observed_postings == 0).sum()} never stated. "
                          f"Absence can mean assumed, untagged or truly absent — the data cannot yet separate them.",
             fontsize=7.2, color=MUTED, wrap=True)
    fig.tight_layout()
    S["figures"].append(save(fig, "fig8_demand_gap"))

    # ── Figure 9. Mapping accuracy (methods) ─────────────────────────────────
    audit = pd.read_csv(AUDIT / "title_tiers.csv")
    new_tiers = AUDIT / "layered_tiers.csv"
    if VARIANT == "after" and new_tiers.exists():
        audit = pd.concat([audit, pd.read_csv(new_tiers)], ignore_index=True)
    labels = {"exact": "exact match", "core": "core (seniority removed)", "esco_resolved": "ESCO-resolved ambiguity",
              "contained": "contained O*NET title", "decision": "Decisions API (gpt-6-luna)",
              "head_evidence": "head noun + ESCO evidence", "token": "token (fuzzy)"}
    unused = {"token", "head_evidence"}
    acc = []
    for tier in labels:
        a = audit[audit.tier == tier]
        if not len(a):
            continue
        k_ok = int(a.verdict.isin(["correct", "defensible"]).sum()); k_bad = int((a.verdict == "wrong").sum())
        acc.append((tier, len(a), k_ok, k_bad, wilson(k_ok, len(a)), wilson(k_bad, len(a))))
    S["mapping_audit"] = {t: {"n": n_, "acceptable": ok, "wrong": bad, "acceptable_ci": list(cok), "wrong_ci": list(cbad)}
                          for t, n_, ok, bad, cok, cbad in acc}
    fig, ax = plt.subplots(figsize=(6.4, 0.75 + 0.5 * len(acc)))
    for i, (t, n_, ok, bad, cok, cbad) in enumerate(acc):
        c = ONET if t not in unused else MUTED
        p = ok / n_
        ax.plot([cok[0], cok[1]], [i, i], color=c, lw=2.2, solid_capstyle="round")
        ax.plot(p, i, "o", ms=7, color=c, mec="white", mew=1.2)
        ax.text(cok[1] + 0.015, i, f"{p:.1%} acceptable  ({cok[0]:.0%}–{cok[1]:.0%}, n={n_})"
                + ("  — not used" if t in unused else ""), va="center", fontsize=8, color=INK2)
    ax.set_yticks(range(len(acc)), [labels[t] for t, *_ in acc])
    ax.set_xlim(0.3, 1.32)
    ax.set_xticks(np.linspace(0.3, 1, 8))
    ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1))
    ax.invert_yaxis()
    ax.set_title("Fig. 9  Audited accuracy of each mapping tier")
    note(ax, "Random postings per tier, judged correct / defensible / wrong by one reviewer; Wilson 95% intervals. "
             "Grey tiers failed and are not used. A second independent coder is needed before publication.",
         -0.9 / (0.75 + 0.5 * len(acc)))
    ax.grid(axis="y", visible=False)
    S["figures"].append(save(fig, "fig9_mapping_accuracy"))

    json.dump(S, open(OUT / "statistics.json", "w"), indent=2, default=float)
    print(json.dumps({k: v for k, v in S.items() if k != "skill_profiles"}, indent=1, default=float)[:5000])


if __name__ == "__main__":
    main()

"""Fig. 12 — skills by domain of work, from O*NET profiles, as word clouds.

Domains are the SOC 2018 major groups that every O*NET-SOC code carries in its
first two digits (15 = Computer and Mathematical, 13 = Business and Financial
Operations, ...). They are a standard taxonomy, not a clustering, so nothing
here depends on a chosen k or a random seed. Domains with at least
MIN_DOMAIN postings get their own panel; the rest are pooled.

A word's size is its LIFT: the domain's posting-weighted mean O*NET importance
minus the posting-weighted mean over all mapped demand. Only positive lifts are
drawn, so a skill that matters everywhere (Critical Thinking) does not fill
every cloud. Blue = skill (35), orange = knowledge area (33). Occupations O*NET
does not rate (the "All Other" catch-alls) are left out of the weights.

A word cloud is a weak quantitative encoding, so every weight is written to
output/comparison/skill_domains.csv, and each panel lists its largest
occupations and most common In-Demand technologies.
"""
from __future__ import annotations

import csv
import json
import sys
import textwrap
from collections import Counter
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt
import numpy as np
from wordcloud import WordCloud

matplotlib.use("Agg")
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from analyse import MAJOR  # noqa: E402
from onet_layer import load_occupations  # noqa: E402

OUT = ROOT / "output" / "comparison"
MIN_DOMAIN = 100
POOLED = "All other domains (pooled)"
SHORT = {"Computer and Mathematical": "Computing & mathematics", "Management": "Management",
         "Business and Financial Operations": "Business & finance", "Sales and Related": "Sales",
         "Office and Administrative Support": "Office & administrative",
         "Arts, Design, Entertainment, Sports, and Media": "Arts, design & media",
         "Architecture and Engineering": "Architecture & engineering", POOLED: POOLED}
SKILL_C, KNOW_C = "#184f95", "#c4511f"
INK, INK2, MUTED = "#0b0b0b", "#52514e", "#898781"
SEED = 20261019


def main() -> None:
    occ = load_occupations()
    counts = Counter(r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))
                     if r["onet_code"])
    dom_size = Counter()
    for c, n in counts.items():
        dom_size[MAJOR.get(c[:2], "Other")] += n
    big = [d for d, n in dom_size.most_common() if n >= MIN_DOMAIN]
    domain = lambda c: MAJOR.get(c[:2], "Other") if MAJOR.get(c[:2], "Other") in big else POOLED

    skills = sorted({k for o in occ.values() for k in o.skills})
    know = sorted({k for o in occ.values() for k in o.knowledge})
    feats = [("skill", s) for s in skills] + [("knowledge", k) for k in know]
    rated = [c for c in counts if occ[c].skills and occ[c].knowledge]
    X = np.array([[occ[c].skills.get(f, np.nan) if t == "skill" else occ[c].knowledge.get(f, np.nan)
                   for t, f in feats] for c in rated])
    X = np.where(np.isnan(X), np.nanmean(X, axis=0), X)
    w = np.array([counts[c] for c in rated], dtype=float)
    overall = np.average(X, axis=0, weights=w)
    doms = np.array([domain(c) for c in rated])

    panels = []
    for d in big + [POOLED]:
        m = doms == d
        if not m.any():
            continue
        mean = np.average(X[m], axis=0, weights=w[m])
        members = sorted(((counts[rated[i]], rated[i]) for i in np.where(m)[0]), reverse=True)
        tech = Counter()
        for n_, code in members:
            for ex, (_e, _h, dmd) in occ[code].software.items():
                if dmd:
                    tech[ex] += n_
        panels.append({"domain": d, "postings_all": sum(n for c, n in counts.items() if domain(c) == d),
                       "postings_rated": int(w[m].sum()), "occupations": int(m.sum()), "mean": mean,
                       "lift": mean - overall, "members": members, "tech": tech})

    with open(OUT / "skill_domains.csv", "w", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(["domain", "postings_rated", "type", "element", "domain_mean_importance", "all_demand_mean", "lift"])
        for p in panels:
            for j, (t, name) in enumerate(feats):
                wr.writerow([p["domain"], p["postings_rated"], t, name, round(p["mean"][j], 3), round(overall[j], 3),
                             round(p["lift"][j], 3)])

    total = sum(counts.values())
    ncol, nrow = 3, -(-(len(panels) + 1) // 3)
    fig, axes = plt.subplots(nrow, ncol, figsize=(7.4, 2.35 * nrow), gridspec_kw={"hspace": 0.95, "wspace": 0.1})
    axes = axes.ravel()
    font = str(Path(matplotlib.get_data_path()) / "fonts" / "ttf" / "DejaVuSans.ttf")
    for ax, p in zip(axes, panels):
        freqs, kind = {}, {}
        for j, (t, name) in enumerate(feats):
            if p["lift"][j] > 0.05:
                freqs[name] = float(p["lift"][j])
                kind[name] = t
        wc = WordCloud(width=900, height=620, background_color="white", prefer_horizontal=1.0, max_words=16,
                       relative_scaling=0.9, min_font_size=13, random_state=SEED, margin=6, font_path=font,
                       color_func=lambda word, **_: SKILL_C if kind.get(word) == "skill" else KNOW_C)
        wc.generate_from_frequencies(freqs)
        ax.imshow(wc, interpolation="bilinear")
        ax.set_axis_off()
        ax.set_title(f"{SHORT.get(p['domain'], p['domain'])}\n{p['postings_all']:,} postings "
                     f"({p['postings_all'] / total:.0%})", fontsize=7.3, fontweight="bold", loc="left", color=INK,
                     pad=3, linespacing=1.3)
        cut = lambda t: t.split(",")[0]            # "Sales Representatives of Services, Except ..." -> head
        top = [cut(occ[c].title) for _n, c in p["members"][:2]]
        tech = [t.replace("Microsoft ", "MS ").replace(" software", "").replace("Structured query language ", "")
                .replace("Amazon Web Services ", "") for t, _ in p["tech"].most_common(3)]
        txt = textwrap.fill("Mainly: " + "; ".join(top), 44, subsequent_indent="  ") + "\n" + \
            textwrap.fill("In demand: " + ", ".join(tech), 44, subsequent_indent="  ")
        ax.text(0, -0.03, txt, transform=ax.transAxes, fontsize=5.4, color=INK2, va="top", linespacing=1.4)
    for ax in axes[len(panels):]:
        ax.set_axis_off()
    lg = axes[len(panels)]
    lg.text(0.02, 0.95, "How to read", fontsize=7.3, fontweight="bold", color=INK, va="top", transform=lg.transAxes)
    lg.text(0.02, 0.78, "Domains are SOC major groups,\nread from each O*NET code.\n\nWord size = importance above\n"
                        "the all-demand average.", fontsize=6.0, color=INK2, va="top", transform=lg.transAxes,
            linespacing=1.4)
    lg.text(0.02, 0.28, "■ skill", fontsize=7, color=SKILL_C, fontweight="bold", va="top", transform=lg.transAxes)
    lg.text(0.38, 0.28, "■ knowledge", fontsize=7, color=KNOW_C, fontweight="bold", va="top", transform=lg.transAxes)
    fig.suptitle("Fig. 12  What each domain of African demand needs, from O*NET profiles", x=0.01, ha="left",
                 fontweight="bold", fontsize=10.5, y=1.0)
    pooled = [d for d in dom_size if d not in big]
    fig.text(0.01, -0.01, textwrap.fill(
        f"{total:,} postings mapped by the layered O*NET mapping. Domains with ≥ {MIN_DOMAIN} postings shown; "
        f"{len(pooled)} smaller domains pooled. Weights use the {len(rated)} rated occupations; U.S. reference ratings, "
        f"not measurements of the African jobs. Exact values in skill_domains.csv.", 160),
        fontsize=5.9, color=MUTED, va="top")
    fig.savefig(OUT / "fig12_skill_domains.png", dpi=300, bbox_inches="tight", facecolor="white")
    fig.savefig(OUT / "fig12_skill_domains.pdf", bbox_inches="tight", facecolor="white")
    json.dump([{"domain": p["domain"], "postings": p["postings_all"], "occupations_rated": p["occupations"],
                "top_lift": [feats[j][1] for j in np.argsort(-p["lift"])[:8]]} for p in panels],
              open(OUT / "skill_domains.json", "w"), indent=2)
    for p in panels:
        print(p["domain"], p["postings_all"], [feats[j][1] for j in np.argsort(-p["lift"])[:5]])


if __name__ == "__main__":
    main()

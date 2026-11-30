"""Fig. 13 — the skill tree as an indented hierarchy, journal style.

Reads output/skill_tree/tree.csv (scripts/skill_tree.py). Two panels: (a)
Software skills and (b) Knowledge, each showing O*NET branch → sub-branch →
the skills African postings state. Leaf bars are postings that state the skill;
branch and sub-branch totals are DISTINCT postings (a posting naming Python and
Java counts once), recomputed from the postings rather than summed.
"""
from __future__ import annotations

import csv
import re
import sys
from collections import defaultdict
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt

matplotlib.use("Agg")
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from skill_tree import norm  # noqa: E402

OUT = ROOT / "output" / "skill_tree"
INK, INK2, MUTED, RULE = "#0b0b0b", "#52514e", "#898781", "#c3c2b7"
# name, colour, branches, max sub-branches, leaves per sub-branch. A sub-branch is
# shown if it has at least MIN_SUB postings, so Personnel and HR is not hidden
# behind larger siblings.
PANELS = [("Software skills", "#2a78d6", 5, 3, 4), ("Knowledge", "#c4511f", 4, 5, 3)]
MIN_SUB = 50


def main() -> None:
    rows = [r for r in csv.DictReader(open(OUT / "tree.csv")) if r["method"] != "not_a_skill"]
    leaf_row = {r["skill"]: r for r in rows}
    post = defaultdict(set)
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        for x in [x for x in re.split(r"[,;|]", r["technologies"]) if x.strip()] + \
                 [s for s in r["esco_skills"].split("|") if s]:
            n = norm(x)
            if n in leaf_row:
                post[n].add(int(r["id"]))

    def union(skills):
        s = set()
        for k in skills:
            s |= post[k]
        return len(s)

    plan = []
    for top, colour, nb, ns, nl in PANELS:
        tr = [r for r in rows if r["top_level"] == top]
        branches = defaultdict(lambda: defaultdict(list))
        for r in tr:
            branches[r["branch"]][r["sub_branch"]].append(r["skill"])
        ranked = sorted(branches, key=lambda b: -union([s for sub in branches[b].values() for s in sub]))[:nb]
        items = []
        for b in ranked:
            subs = [s for s in sorted(branches[b], key=lambda s: -union(branches[b][s]))
                    if union(branches[b][s]) >= MIN_SUB][:ns]
            items.append((b, union([s for sub in branches[b].values() for s in sub]),
                          [(s, union(branches[b][s]),
                            sorted(branches[b][s], key=lambda k: -len(post[k]))[:nl]) for s in subs]))
        plan.append((top, colour, items, len(tr)))

    n_rows = [sum(len(leaves) for _b, _n, subs in items for _s, _m, leaves in subs) for _t, _c, items, _k in plan]
    fig, axes = plt.subplots(2, 1, figsize=(7.2, 0.155 * sum(n_rows) + 1.6),
                             gridspec_kw={"height_ratios": n_rows, "hspace": 0.06})
    fig.subplots_adjust(top=0.965, bottom=0.03)
    vmax = max(len(post[l]) for _t, _c, items, _k in plan for _b, _n, subs in items for _s, _m, ls in subs for l in ls)
    X_B, X_S, X_L, X_BAR, W_BAR = 0.0, 0.22, 0.52, 0.77, 0.17
    for ax, (top, colour, items, n_skills), letter in zip(axes, plan, "ab"):
        y = 0
        ax.set_xlim(0, 1.0)
        for b, nb_, subs in items:
            y0 = y
            for s, ns_, leaves in subs:
                ys0 = y
                for l in leaves:
                    n = len(post[l])
                    ax.text(X_L, y, l if len(l) <= 28 else l[:26].rstrip() + "…", fontsize=6.2, color=INK, va="center")
                    ax.barh(y, W_BAR * n / vmax, left=X_BAR, height=0.62, color=colour, alpha=0.85)
                    ax.text(X_BAR + W_BAR * n / vmax + 0.005, y, f"{n:,}", fontsize=5.6, color=INK2, va="center")
                    y += 1
                ax.plot([X_L - 0.012] * 2, [ys0 - 0.3, y - 0.7], color=RULE, lw=0.8)
                label = s if len(s) <= 33 else s[:31].rstrip() + "…"
                ax.text(X_S, (ys0 + y - 1) / 2, f"{label}\n{ns_:,} postings", fontsize=6.0, color=INK2, va="center",
                        linespacing=1.25)
                y += 0.25
            ax.plot([X_S - 0.012] * 2, [y0 - 0.3, y - 0.95], color=colour, lw=1.4)
            import textwrap
            ax.text(X_B, (y0 + y - 1.25) / 2, textwrap.fill(b, 16) + f"\n{nb_:,} postings", fontsize=6.6, color=INK,
                    va="center", fontweight="bold", linespacing=1.25)
            ax.axhline(y - 0.62, color="#e1e0d9", lw=0.6)
            y += 0.45
        ax.set_ylim(y - 0.4, -1.6)
        ax.axis("off")
        ax.text(0, -1.35, f"{letter}  {top}", fontsize=8.6, fontweight="bold", color=colour, va="center")
        ax.text(1.0, -1.35, f"{n_skills} stated skills placed; largest branches shown", fontsize=5.8, color=MUTED,
                va="center", ha="right")
        for x, t in ((X_B, "O*NET branch"), (X_S, "O*NET sub-branch"), (X_L, "Skill stated in postings")):
            ax.text(x, -0.75, t, fontsize=5.6, color=MUTED, va="center", style="italic")
    fig.suptitle("Fig. 13  The skill tree of African demand, on O*NET's hierarchy", x=0.01, ha="left",
                 fontweight="bold", fontsize=10.5, y=0.995)
    fig.text(0.01, 0.022, "Branches and sub-branches are O*NET's content model (Software Skills 2.E, Knowledge 2.C). "
                          "Skills are board tags and ESCO skills, merged by spelling; products placed by O*NET's own "
                          "filing, other skills by the Decisions API (audited 92.5% acceptable, n = 40). Bars: postings "
                          "stating the skill. Totals count distinct postings. Full tree in tree.csv.",
             fontsize=5.7, color=MUTED, va="top", wrap=True)
    fig.savefig(OUT / "fig13_skill_tree.png", dpi=300, bbox_inches="tight", facecolor="white")
    fig.savefig(OUT / "fig13_skill_tree.pdf", bbox_inches="tight", facecolor="white")
    print("rows", n_rows)


if __name__ == "__main__":
    main()

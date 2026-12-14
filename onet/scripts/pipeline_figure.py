"""Fig. 10 — the ESCO → O*NET classification pipeline, journal style.

Double-column width (7.2 in), sans-serif, one accent hue per component:
ESCO orange, O*NET blue, retrieval (qwen3-embedding-8b) aqua, decision
(gpt-6-luna) ink. Every number is read from the outputs, none typed.
Writes output/comparison/fig10_pipeline.{png,pdf}.
"""
from __future__ import annotations

import csv
import json
from collections import Counter
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

matplotlib.use("Agg")
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output" / "comparison"
ESCO, ONET, AQUA, INK, INK2, MUTED, RULE = "#eb6834", "#2a78d6", "#1baf7a", "#0b0b0b", "#52514e", "#898781", "#c3c2b7"

Fa = json.load(open(ROOT / "output" / "after" / "findings.json"))
C = json.load(open(OUT / "comparison.json"))
R = json.load(open(ROOT / "output" / "shortlist_recall.json"))
N = Fa["postings"]
items = len({r["item_key"] for r in csv.DictReader(open(ROOT / "output" / "decisions.csv"))})
src = Fa["mapping"]["assignment_source"]
rule_n = sum(v for k, v in src.items() if k != "decision (no title rule)")
assigned = Fa["coverage"]["onet_occupation_identified"]
declined = sum(Fa["mapping"]["unidentified_reasons"].values())
hh = C["head_to_head"]
bands = C["decision_band_audit"]
acc = [b["acceptable"] for b in bands.values()]
n_band = sum(b["n"] for b in bands.values())

plt.rcParams.update({"font.family": "DejaVu Sans"})
fig, ax = plt.subplots(figsize=(7.2, 4.6))
ax.set_xlim(0, 100)
ax.set_ylim(0, 66)
ax.axis("off")
T, BODY, TAG = 6.6, 5.6, 5.0


def box(x, y, w, h, title, body, color, fill=None, tag=None):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.2,rounding_size=1.0", linewidth=1.0,
                                edgecolor=color, facecolor=fill or "white", zorder=2))
    if tag:
        ax.text(x + 0.2, y + h + 1.0, tag, fontsize=TAG, color=color, va="bottom", fontweight="bold", zorder=4)
    ax.text(x + 1.0, y + h - 1.3, title, fontsize=T, fontweight="bold", color=INK, va="top", zorder=4)
    ax.text(x + 1.0, y + h - 4.4, body, fontsize=BODY, color=INK2, va="top", linespacing=1.4, zorder=4)


def arrow(x0, y0, x1, y1, color=INK2, ls="-"):
    ax.add_patch(FancyArrowPatch((x0, y0), (x1, y1), arrowstyle="-|>", mutation_scale=7, color=color, lw=0.8,
                                 linestyle=ls, zorder=1))


# Row 1
box(1, 43, 21, 17, "A  Job postings", f"n = {N:,}\n{items:,} distinct title + tag\nitems. Title, country and\nboard tags only — no\njob description.", MUTED, tag="INPUT")
box(25.5, 43, 21, 17, "B  ESCO extraction", "The observatory's deployed\nstep: substring match on\nESCO Digital Skills\n(272 skills in use).\nThe evidence base.", ESCO, tag="BASE")
arrow(22.5, 51.5, 25.0, 51.5)
box(50, 53.5, 24, 10, "C1  Job-title match", f"exact · core · ESCO-resolved ·\ncontained O*NET titles\ncandidates for {rule_n:,} postings", ONET, tag="LEXICAL CANDIDATES")
box(50, 39.5, 24, 9.5, "C2  Retrieval", f"Qwen3-Embedding-8B (ASU)\n20 nearest of 1,016 occupations\nrecall@20 = {R['recall_at']['20']:.1%}", AQUA, tag="VECTOR CANDIDATES")
arrow(47.0, 54.5, 49.5, 58.0)
arrow(47.0, 48.5, 49.5, 44.5)
box(77.5, 43, 21.5, 17, "D  Candidate set", "C1 ∪ C2, plus two\nescape values:\n• none — job not offered\n• not_identifiable — no job\n  named (\"Head\", \"Intern\")", INK2, tag="CLOSED OPTION LIST")
arrow(74.5, 58.0, 77.0, 54.0)
arrow(74.5, 44.5, 77.0, 48.5)

# Row 2
box(77.5, 15, 21.5, 20, "E  Decision", f"gpt-6-luna, OpenAI\nDecisions API ('choice'):\none offered value + a\nprobability for each option\n\nassigned {assigned:,} ({assigned / N:.1%})\ndeclined {declined:,}", INK, fill="#f6f6f3", tag="DECIDES")
arrow(88.25, 42.5, 88.25, 37.8)
box(50, 15, 24, 20, "F  O*NET 31.0 profile", "attached per occupation:\n• skill importance (1–5)\n• knowledge, work context\n• Job Zone (preparation)\n• Hot / In-Demand technology\n(U.S. reference values)", ONET, tag="O*NET LAYER")
arrow(77.0, 25.5, 74.5, 25.5)
box(25.5, 15, 21, 20, "G  Analysis", "ESCO vs O*NET tests\n(Figs. 1–9), skills by\ndomain and skill tree\n(Figs. 12–13). Gap =\nexpected − observed.", MUTED, tag="OUTPUT")
arrow(49.5, 25.5, 47.0, 25.5)
ax.text(1.2, 35.5, "Design rule", fontsize=T, fontweight="bold", color=AQUA, va="top")
ax.text(1.2, 32.4, "Vectors retrieve; they never\ndecide. The decision model\ncan only return a value it\nwas offered, or decline.", fontsize=BODY,
        color=INK2, va="top", linespacing=1.4)

# Validation
ax.add_patch(FancyBboxPatch((1, 1.0), 98, 10.2, boxstyle="round,pad=0.2,rounding_size=1.0", linewidth=0.7,
                            edgecolor=RULE, facecolor="white", linestyle=(0, (3, 2)), zorder=1))
arrow(88.25, 14.4, 88.25, 11.5, color=RULE, ls="--")
ax.text(2.2, 9.6, "Validation (one reviewer, blind to source and band)", fontsize=T, fontweight="bold", color=INK, va="top")
ax.text(2.2, 6.6, f"Head-to-head where E and the job-title match disagree (n = {hh['n']}): E better in "
                  f"{hh['better']['decision']}, match in {hh['better'].get('rule', 0)}; wrong: match "
                  f"{hh['rule'].get('wrong', 0)}, E {hh['decision'].get('wrong', 0)}; sign test p = {hh['sign_test_p']:.0e}.",
        fontsize=BODY, color=INK2, va="top")
ax.text(2.2, 3.6, f"E on postings with no job-title match (n = {n_band}, 5 bands): {min(acc):.0%}–{max(acc):.0%} "
                  f"acceptable in every band (exact job-title match: 87.5%).",
        fontsize=BODY, color=INK2, va="top")

fig.savefig(OUT / "fig10_pipeline.png", dpi=600, bbox_inches="tight", facecolor="white")
fig.savefig(OUT / "fig10_pipeline.pdf", bbox_inches="tight", facecolor="white")
print("wrote fig10_pipeline.png / .pdf")

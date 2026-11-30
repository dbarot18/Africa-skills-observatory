"""Figures in the style of the ESCO–O*NET crosswalk page, made from our pipeline.

  cw1_pipeline.png       two-lane pipeline: Data Science / Human Expertise
  cw2_models_table.png   "Details on the AI models employed" table
  cw3_topk.png           top-K accuracy, exact and exact/broad/narrow/close
  cw4_occupations.png    O*NET occupations in embedding space, coloured by SOC
  cw4_occupations.html   the same, interactive: hover shows the African postings
                         mapped there and the ESCO skills they carry

Numbers come from output/crosswalk/topk.json, output/after/ and the stored
qwen3-embedding-8b vectors; none is typed.
"""
from __future__ import annotations

import csv
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch, Polygon

matplotlib.use("Agg")
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from analyse import MAJOR  # noqa: E402
from onet_layer import load_occupations  # noqa: E402

OUT = ROOT / "output" / "crosswalk"
TOPK = json.load(open(OUT / "topk.json"))
CM = json.load(open(ROOT / "output" / "comparison" / "comparison.json"))
F = json.load(open(ROOT / "output" / "after" / "findings.json"))
RED, YEL, BLU = "#d7263d", "#f6a821", "#0b4a95"
INK, INK2, MUTED = "#0b0b0b", "#52514e", "#898781"
plt.rcParams.update({"font.family": "DejaVu Sans"})


# ── 1. pipeline ─────────────────────────────────────────────────────────────
def pipeline():
    fig, ax = plt.subplots(figsize=(8.6, 4.6))
    ax.set_xlim(0, 100); ax.set_ylim(0, 56); ax.axis("off")
    ds, he = "#d9a066", "#7ea6d8"
    ax.add_patch(FancyBboxPatch((14, 31), 70, 21, boxstyle="round,pad=0.3,rounding_size=1.5", lw=1.6, ec=ds, fc="#fdf6ee"))
    ax.add_patch(FancyBboxPatch((14, 4), 70, 24, boxstyle="round,pad=0.3,rounding_size=1.5", lw=1.6, ec=he, fc="#f2f6fc"))
    ax.add_patch(FancyBboxPatch((14, 31), 3.2, 21, boxstyle="square,pad=0", lw=0, fc="#f6dcc0"))
    ax.add_patch(FancyBboxPatch((14, 4), 3.2, 24, boxstyle="square,pad=0", lw=0, fc="#d3e1f4"))
    ax.text(15.6, 41.5, "Data Science", rotation=90, ha="center", va="center", fontsize=8.5, fontweight="bold", color="#8a5a24")
    ax.text(15.6, 16, "Human Expertise", rotation=90, ha="center", va="center", fontsize=8.5, fontweight="bold", color="#2d5a94")

    def node(x, y, w, h, label, sub, fc, ec, tc=INK):
        ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.25,rounding_size=0.8", lw=1.1, ec=ec, fc=fc))
        ax.text(x + w / 2, y + h / 2 + (1.1 if sub else 0), label, ha="center", va="center", fontsize=6.1,
                fontweight="bold", color=tc)
        if sub:
            ax.text(x + w / 2, y + h / 2 - 1.9, sub, ha="center", va="center", fontsize=5.3, color=tc if tc != INK else INK2)

    def arrow(x0, y0, x1, y1, c=INK2, ls="-"):
        ax.add_patch(FancyArrowPatch((x0, y0), (x1, y1), arrowstyle="-|>", mutation_scale=8, color=c, lw=1, ls=ls))

    # input
    ax.text(6.5, 47.5, "Job postings\n+ ESCO skills", ha="center", fontsize=6.6, fontweight="bold", color=INK)
    ax.add_patch(plt.Circle((6.5, 41.5), 3.2, color="#eb6834"))
    ax.text(6.5, 41.5, "ESCO", ha="center", va="center", fontsize=6.4, color="white", fontweight="bold")
    arrow(10, 41.5, 20.2, 41.5)
    node(20.5, 37, 15.5, 9, "Qwen3-Embedding-8B", "20 nearest of 1,016", "#fff3c4", "#d9b44a")
    node(39.5, 37, 14, 9, "Decisions API", "gpt-6-luna, re-ranks", "#fff3c4", "#d9b44a")
    arrow(36.3, 41.5, 39.2, 41.5)
    node(57, 37, 14, 9, "Compare models", "top-K accuracy", "#fff3c4", "#d9b44a")
    ax.add_patch(Polygon([[76, 41.5], [78.5, 44], [81, 41.5], [78.5, 39]], fc="#fff3c4", ec="#d9b44a", lw=1))
    ax.text(78.5, 47, "Select best\nmodel", ha="center", fontsize=5.8, color=INK2)
    arrow(71.3, 41.5, 75.8, 41.5)
    ax.plot([81, 82.5, 82.5, 28, 28], [41.5, 41.5, 50.5, 50.5, 46.4], color="#d9b44a", lw=1)
    arrow(28, 47.2, 28, 46.2, c="#d9b44a")
    arrow(28, 36.6, 28, 22.6, c="#d9b44a")
    # human lane
    node(20.5, 13, 15.5, 9, "O*NET suggestions", "per posting", "white", "#2d5a94")
    node(39, 13, 13, 9, "Blind audit", "head-to-head, A/B", "#0b4a95", "#0b4a95", "white")
    node(55, 13, 13, 9, "Blind audit", "5 confidence bands", "#0b4a95", "#0b4a95", "white")
    arrow(36.3, 17.5, 38.7, 17.5); arrow(52.3, 17.5, 54.7, 17.5)
    ax.add_patch(Polygon([[71, 17.5], [73.5, 20], [76, 17.5], [73.5, 15]], fc="#3d6db5", ec="#3d6db5"))
    arrow(68.3, 17.5, 70.8, 17.5)
    arrow(73.5, 20.2, 64.5, 36.6, c="#3d6db5")
    node(86, 13, 12, 9, "Mapping table", f"{F['coverage']['onet_occupation_identified']:,} postings", "white", INK)
    arrow(76.2, 17.5, 85.7, 17.5)
    hh, bands = CM["head_to_head"], CM["decision_band_audit"]
    acc = [b["acceptable"] for b in bands.values()]
    ax.text(14, 1.0, f"Validation: model better than the job-title match in {hh['better']['decision']} of {hh['n']} disagreements; "
                     f"{min(acc):.0%}–{max(acc):.0%} acceptable in every confidence band. One reviewer, blind.",
            fontsize=6.0, color=INK2)
    fig.suptitle("Mapping African job postings to O*NET", x=0.12, ha="left", fontsize=11, fontweight="bold", y=0.99)
    fig.savefig(OUT / "cw1_pipeline.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


# ── 2. model table ──────────────────────────────────────────────────────────
MODELS = {
    "Model": ["Qwen3-Embedding-8B", "Qwen3-Embedding-8B", "Qwen3-Embedding-8B\n+ Decisions API (gpt-6-luna)"],
    "Source embedding": ["Posting title", "Posting title + ESCO skills\n+ board tags", "As Model 2"],
    "Target embedding": ["O*NET title + 15 alternate\ntitles + description"] * 3,
    "Scoring": ["Cosine similarity (cs)", "Cosine similarity (cs)",
                "Model 2's top 20, ordered by\nDecisions API probability"],
    "Batch size": ["64", "64", "1 posting per call"],
}


def models_table():
    fig, ax = plt.subplots(figsize=(8.6, 3.6))
    ax.axis("off")
    cols = ["", "Model 1", "Model 2", "Model 3"]
    rows = list(MODELS)
    y, h = 1.0, 1 / (len(rows) + 1)
    grad = np.linspace(0, 1, 256).reshape(1, -1)
    ax.imshow(grad, extent=[0, 1, 1 - h, 1], aspect="auto",
              cmap=matplotlib.colors.LinearSegmentedColormap.from_list("g", ["#1f3d96", "#0c9a96"]), zorder=0)
    xs = [0.0, 0.17, 0.44, 0.71]
    for x, c in zip(xs, cols):
        ax.text(x + 0.02 + (0.1 if c else 0), 1 - h / 2, c, color="white", fontsize=9, va="center")
    for i, r in enumerate(rows):
        top = 1 - h * (i + 1)
        if i % 2 == 0:
            ax.add_patch(plt.Rectangle((0, top - h), 1, h, color="#c3d3e6", zorder=0))
        ax.text(0.02, top - h / 2, r, fontsize=7.6, fontweight="bold", va="center", color=INK)
        for j, v in enumerate(MODELS[r]):
            ax.text(xs[j + 1] + 0.02, top - h / 2, v, fontsize=7.0, va="center", color=INK, linespacing=1.3)
    ax.set_xlim(0, 1); ax.set_ylim(0, 1)
    fig.suptitle("Details on the AI models employed for the occupation mapping", x=0.02, ha="left",
                 fontsize=10, fontweight="bold", y=1.0)
    fig.savefig(OUT / "cw2_models_table.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


# ── 3. top-K curves ─────────────────────────────────────────────────────────
def topk():
    fig, axes = plt.subplots(1, 2, figsize=(9.2, 3.5))
    ks = TOPK["k"]
    for ax, scope, title in ((axes[0], "exact", "Performance of the AI models (exact matches)"),
                             (axes[1], "exact_broad_narrow_close",
                              "Performance of the AI models (exact, broad,\nnarrow and close matches)")):
        for m, c, lab in (("model1", RED, "Model 1"), ("model2", YEL, "Model 2"), ("model3", BLU, "Model 3")):
            ax.plot(ks, TOPK[scope][m], "-o", color=c, lw=2, ms=4.5, label=lab)
        ax.set_title(title, fontsize=8.6, color=INK2, fontweight="bold")
        ax.set_xticks(ks)
        ax.set_xlabel("K (top K occupation suggestions)", fontsize=7.8, color=INK2)
        ax.set_ylabel("Accuracy", fontsize=7.8, color=INK2)
        ax.grid(color="#e6e6e6", lw=0.7); ax.set_axisbelow(True)
        for s in ("top", "right"):
            ax.spines[s].set_visible(False)
        ax.tick_params(labelsize=7.2, colors=INK2)
        ax.legend(loc="lower right", fontsize=7.2, frameon=False)
        n = TOPK[scope]["n_items_with_a_match"]
        ax.text(1, -0.27, f"n = {n} postings with such a match in the pool", transform=ax.transAxes, ha="right",
                fontsize=6.4, color=MUTED)
    fig.text(0.01, -0.07, f"{TOPK['n_items']} posting items, stratified by SOC group; relations judged by one reviewer on "
                          "the pooled top-10 of the three models. Axes labelled K and accuracy (the source page has them "
                          "transposed).", fontsize=6.4, color=MUTED)
    fig.tight_layout()
    fig.savefig(OUT / "cw3_topk.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


# ── 4. occupation scatter ───────────────────────────────────────────────────
SOC_COLOURS = ["#4e79a7", "#f28e2b", "#e15759", "#76b7b2", "#59a14f", "#edc948", "#b07aa1", "#ff9da7", "#9c755f",
               "#bab0ac", "#1f77b4", "#2ca02c", "#d62728", "#9467bd", "#8c564b", "#e377c2", "#17becf", "#bcbd22",
               "#393b79", "#637939", "#8c6d31", "#843c39", "#7b4173"]


def scatter():
    from sklearn.decomposition import PCA
    from sklearn.manifold import TSNE
    occ = load_occupations()
    z = np.load(ROOT / "data" / "embeddings" / "occupations.npz")
    assert str(z["model"]) == "qwen3-embedding-8b"
    codes, V = list(z["keys"]), z["vectors"]
    XY = TSNE(2, perplexity=30, init="pca", random_state=20261019).fit_transform(PCA(50, random_state=0).fit_transform(V))
    counts, titles, skills = Counter(), defaultdict(Counter), defaultdict(Counter)
    post = {r["id"]: r for r in csv.DictReader(open(ROOT / "data" / "postings.csv"))}
    for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv")):
        c = r["onet_code"]
        if c:
            counts[c] += 1
            p = post[r["posting_id"]]
            titles[c][" ".join(p["title"].split())[:60]] += 1
            for s in p["esco_skills"].split("|"):
                if s:
                    skills[c][s] += 1
    groups = sorted({c[:2] for c in codes})
    colour = {g: SOC_COLOURS[i % len(SOC_COLOURS)] for i, g in enumerate(groups)}
    fig, ax = plt.subplots(figsize=(9.2, 6.2))
    for g in groups:
        idx = [i for i, c in enumerate(codes) if c[:2] == g]
        sizes = [10 + 6 * np.sqrt(counts[codes[i]]) for i in idx]
        ax.scatter(XY[idx, 0], XY[idx, 1], s=sizes, color=colour[g], alpha=0.85, edgecolor="white", lw=0.5,
                   label=f"{g} - {MAJOR.get(g, g)}"[:34])
    ax.axis("off")
    ax.legend(loc="center left", bbox_to_anchor=(1.0, 0.5), fontsize=6.4, frameon=False, markerscale=0.8,
              handletextpad=0.3, labelspacing=0.5)
    fig.suptitle("O*NET occupations in embedding space, sized by African postings mapped to them", x=0.02, ha="left",
                 fontsize=10, fontweight="bold", y=0.99)
    fig.text(0.02, 0.01, "t-SNE of qwen3-embedding-8b vectors (title, alternate titles and description) for all 1,016 "
                         "O*NET occupations; colour = SOC major group; point area ∝ postings. Interactive version: "
                         "cw4_occupations.html.", fontsize=6.4, color=MUTED)
    fig.savefig(OUT / "cw4_occupations.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    pts = [{"x": round(float(XY[i, 0]), 2), "y": round(float(XY[i, 1]), 2), "c": colour[c[:2]], "g": c[:2],
            "code": c, "t": occ[c].title, "n": counts[c],
            "titles": [t for t, _ in titles[c].most_common(3)], "esco": [s for s, _ in skills[c].most_common(5)]}
           for i, c in enumerate(codes)]
    legend = [{"g": g, "name": MAJOR.get(g, g), "c": colour[g]} for g in groups]
    (OUT / "cw4_occupations.html").write_text(HTML.replace("__DATA__", json.dumps(pts)).replace("__LEGEND__", json.dumps(legend)))


HTML = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>O*NET occupations and African postings</title>
<style>
:root{--bg:#fff;--ink:#0b0b0b;--ink2:#52514e;--muted:#898781;--line:#e1e0d9}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--ink:#f3f2ee;--ink2:#c3c2b7;--muted:#898781;--line:#3a3936}}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,sans-serif}
main{max-width:1200px;margin:0 auto;padding:16px}
h1{font-size:20px;margin:4px 0 4px}p{color:var(--ink2);margin:0 0 12px}
.wrap{display:flex;gap:16px;flex-wrap:wrap}svg{flex:1 1 640px;min-width:0;border:1px solid var(--line);border-radius:8px}
ul{list-style:none;padding:0;margin:0;flex:0 1 300px;font-size:12px}li{display:flex;gap:6px;align-items:center;padding:2px 4px;cursor:pointer;border-radius:4px}
li:hover{background:var(--line)}li.off{opacity:.35}i{width:10px;height:10px;border-radius:50%;flex:none}
#tip{position:fixed;pointer-events:none;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:8px 10px;font-size:12px;max-width:320px;display:none;box-shadow:0 2px 8px rgba(0,0,0,.15)}
#tip b{display:block;margin-bottom:2px}#tip small{color:var(--muted)}
</style></head><body><main>
<h1>O*NET occupations and the African postings mapped to them</h1>
<p>Each point is an O*NET occupation, placed by its qwen3-embedding-8b embedding (t-SNE) and coloured by SOC group; area grows with the number of African job postings the pipeline mapped to it. Hover for those postings and the ESCO skills they carry. Click a group to hide or show it.</p>
<div class="wrap"><svg id="s" viewBox="0 0 800 600" role="img" aria-label="Scatter of O*NET occupations"></svg><ul id="lg"></ul></div>
<div id="tip"></div></main>
<script>
const P=__DATA__,L=__LEGEND__,s=document.getElementById('s'),tip=document.getElementById('tip'),off=new Set();
const xs=P.map(p=>p.x),ys=P.map(p=>p.y),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
const X=v=>20+(v-x0)/(x1-x0)*760,Y=v=>580-(v-y0)/(y1-y0)*560,NS='http://www.w3.org/2000/svg';
function draw(){s.innerHTML='';P.slice().sort((a,b)=>b.n-a.n).forEach(p=>{if(off.has(p.g))return;const c=document.createElementNS(NS,'circle');
c.setAttribute('cx',X(p.x));c.setAttribute('cy',Y(p.y));c.setAttribute('r',3+1.2*Math.sqrt(p.n));c.setAttribute('fill',p.c);c.setAttribute('fill-opacity',.85);
c.setAttribute('stroke','#fff');c.setAttribute('stroke-width',.6);
c.onmousemove=e=>{tip.style.display='block';tip.style.left=(e.clientX+14)+'px';tip.style.top=(e.clientY+10)+'px';
tip.innerHTML=`<b>${p.t}</b><small>${p.code} · SOC ${p.g}</small><br>${p.n.toLocaleString()} African postings`+
(p.titles.length?`<br><small>e.g. ${p.titles.join('; ')}</small>`:'')+(p.esco.length?`<br>ESCO skills: ${p.esco.join(', ')}`:'')};
c.onmouseleave=()=>tip.style.display='none';s.appendChild(c)})}
const lg=document.getElementById('lg');L.forEach(l=>{const li=document.createElement('li');li.innerHTML=`<i style="background:${l.c}"></i>${l.g} - ${l.name}`;
li.onclick=()=>{off.has(l.g)?off.delete(l.g):off.add(l.g);li.classList.toggle('off');draw()};lg.appendChild(li)});draw();
</script></body></html>"""


if __name__ == "__main__":
    pipeline(); models_table(); topk(); scatter()
    print("wrote", sorted(p.name for p in OUT.glob("cw*")))

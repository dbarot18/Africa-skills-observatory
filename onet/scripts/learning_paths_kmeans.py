"""The nine career areas, examined as a data analyst would: data overview, key
statistics, a k-means clustering of the jobs (k = 9), and the evidence for the
report's findings and recommendations.

The areas were DEFINED from the O*NET-SOC job families of the paths
(learning_paths.py); this script never uses that definition to form clusters.
It clusters the jobs themselves — every classified posting, as its
Qwen3-Embedding-8B vector of title and skill tags (L2-normalised, so Euclidean
k-means follows cosine similarity) — into nine groups with plain k-means, then
compares the nine clusters with the nine areas.

Statistics: Wilson 95% intervals for proportions; percentile bootstrap (1,000
resamples of postings) for ARI, NMI and purity; a permutation null that reshuffles
the 25 paths among the areas keeping area sizes (10,000 draws); D'Agostino K²
normality tests; Kruskal-Wallis with epsilon-squared; chi-square with Cramer's V.

Writes output/learning_paths/kmeans_stats.json and kmeans_fig{1..5}.png (report only).
The images are titled in the order the appendix shows them: fig4 = Fig. A1,
fig3 = A2, fig1 = A3, fig5 = A4, fig2 = A5. Clusters are numbered C1-C9 in the
order of the appendix table (by dominant area, then size).
"""
from __future__ import annotations

import csv
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt
import numpy as np
from scipy import stats
from scipy.optimize import linear_sum_assignment
from sklearn.cluster import KMeans
from sklearn.manifold import TSNE
from sklearn.metrics import adjusted_rand_score, normalized_mutual_info_score, silhouette_score

matplotlib.use("Agg")
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from items import evidence, item_key  # noqa: E402
from learning_paths import AREA_COLOURS, AREAS, SUBPATHS, in_path  # noqa: E402
from onet_layer import load_occupations  # noqa: E402

OUT = ROOT / "output" / "learning_paths"
SEED = 20261125
RNG = np.random.default_rng(SEED)
K = 9
AREA_NAME = dict(AREAS)
AREA_KEYS = [a for a, _ in AREAS]
STOP = set("and of the for to in a an with & - – — / senior junior lead head manager officer specialist assistant "
           "intern graduate associate principal chief deputy executive coordinator consultant analyst engineer "
           "developer at on (m/f) m/f hybrid remote contract permanent job vacancy role position team".split())
# Place names and job-ad boilerplate that recruiters put in titles: they say where, not what, the job is.
STOP |= set("south africa african cape town johannesburg pretoria durban sandton centurion midrand gauteng stellenbosch "
            "port elizabeth nigeria lagos abuja kenya nairobi ghana accra uganda kampala ethiopia addis ababa tanzania "
            "dar salaam rwanda kigali zambia lusaka botswana gaborone namibia windhoek egypt cairo morocco senegal dakar "
            "home month months hours full-time part-time ref fixed-term temporary urgent new based office group".split())
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 9})


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (float("nan"), float("nan"))
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (round(c - h, 4), round(c + h, 4))


def cramers_v(table: np.ndarray) -> tuple[float, float, float, int]:
    chi2, p, dof, _ = stats.chi2_contingency(table)
    n = table.sum()
    v = math.sqrt(chi2 / (n * (min(table.shape) - 1)))
    return round(float(chi2), 1), float(p), round(v, 3), int(dof)


def describe(x: np.ndarray) -> dict:
    mode = Counter(x.tolist()).most_common(1)[0][0]
    return {"n": int(len(x)), "mean": round(float(x.mean()), 2), "median": float(np.median(x)), "mode": int(mode),
            "sd": round(float(x.std(ddof=1)), 2), "p10": float(np.percentile(x, 10)), "p25": float(np.percentile(x, 25)),
            "p75": float(np.percentile(x, 75)), "p90": float(np.percentile(x, 90)), "min": int(x.min()), "max": int(x.max())}


def main() -> None:
    occ = load_occupations()
    assign = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    z = np.load(ROOT / "data" / "embeddings" / "postings.npz")
    row = {k: i for i, k in enumerate(z["keys"])}
    V = z["vectors"]
    posts = list(csv.DictReader(open(ROOT / "data" / "postings.csv")))
    N_ALL = len(posts)
    keys_item, tags_n, esco_n, title_words = [], [], [], []
    for r in posts:
        tags, esco, _ev = evidence(r)
        keys_item.append(item_key(" ".join(r["title"].split())[:160], tags, esco))
        tags_n.append(len(tags)); esco_n.append(len(esco)); title_words.append(len(r["title"].split()))
    tags_n, esco_n, title_words = np.array(tags_n), np.array(esco_n), np.array(title_words)

    # ---- area of every classified posting (a posting matched in two areas goes to the path naming its occupation most specifically)
    best = {}
    for sp in SUBPATHS:
        for i, r in enumerate(posts):
            code = assign.get(r["id"])
            if in_path(sp, code, r["title"]):
                depth = max((len(x) for x in sp["occ"] if (code or "").startswith(x)), default=0)
                if i not in best or depth > best[i][0]:
                    best[i] = (depth, sp["area"], sp["key"])
    idx = np.array(sorted(best))
    area = np.array([best[i][1] for i in idx])
    path_of = np.array([best[i][2] for i in idx])
    shared_area = sum(1 for i in idx if len({sp["area"] for sp in SUBPATHS if in_path(sp, assign.get(posts[i]["id"]), posts[i]["title"])}) > 1)
    path_counts = Counter(k for sp in SUBPATHS for k in [sp["key"]] for i, r in enumerate(posts) if in_path(sp, assign.get(r["id"]), r["title"]))
    shown = {a: sum(path_counts[sp["key"]] for sp in SUBPATHS if sp["area"] == a) for a in AREA_KEYS}

    # ---- 1. data overview
    classified = len(idx)
    overview = {
        "postings": N_ALL, "fields": ["id", "title", "company", "country", "source", "technologies", "esco_skills"],
        "date_field": False,
        "distinct_items": len(set(keys_item)), "duplicate_postings": N_ALL - len(set(keys_item)),
        "duplicate_share": round((N_ALL - len(set(keys_item))) / N_ALL, 4),
        "classified": classified, "classified_share": round(classified / N_ALL, 4), "classified_ci": wilson(classified, N_ALL),
        "unclassified": N_ALL - classified,
        "missing_country": sum(1 for r in posts if not r["country"].strip()),
        "missing_tags": int((tags_n == 0).sum()), "missing_tags_share": round(float((tags_n == 0).mean()), 4),
        "missing_esco": int((esco_n == 0).sum()), "missing_esco_share": round(float((esco_n == 0).mean()), 4),
        "no_skill_at_all": int(((tags_n == 0) & (esco_n == 0)).sum()),
        "countries": len({r["country"] for r in posts}), "sources": len({r["source"] for r in posts}),
        "top_countries": Counter(r["country"] for r in posts).most_common(6),
        "top_sources": Counter(r["source"] for r in posts).most_common(6),
        "posting_in_two_areas": shared_area,
        "site_area_counts": shown, "site_total": int(sum(shown.values())),
        "title_words": describe(title_words),
    }
    skills_n = tags_n + esco_n
    q1, q3 = np.percentile(skills_n, [25, 75])
    overview["skill_count_outliers"] = int((skills_n > q3 + 3 * (q3 - q1)).sum())
    is_out = skills_n > q3 + 3 * (q3 - q1)
    overview["skill_count_outlier_threshold"] = float(q3 + 3 * (q3 - q1))
    overview["skill_count_max"] = int(skills_n.max())
    overview["outliers_by_area"] = {a: int(is_out[idx[area == a]].sum()) for a in AREA_KEYS}
    overview["outliers_unclassified"] = int(is_out.sum() - is_out[idx].sum())
    pname = {sp["key"]: sp["name"] for sp in SUBPATHS}
    overview["two_area_detail"] = [
        {"title": posts[i]["title"], "onet_code": assign.get(posts[i]["id"]),
         "areas": sorted({sp["area"] for sp in SUBPATHS if in_path(sp, assign.get(posts[i]["id"]), posts[i]["title"])}),
         "assigned_area": best[i][1], "assigned_path": pname[best[i][2]]}
        for i in idx if len({sp["area"] for sp in SUBPATHS if in_path(sp, assign.get(posts[i]["id"]), posts[i]["title"])}) > 1]
    overview["software_shown_minus_unique"] = int(shown["software"] - int(np.sum(area == "software")))
    overview["soc15_postings"] = int(sum(1 for i in idx if assign[posts[i]["id"]].startswith("15-")))
    overview["usable_share"] = round(classified / N_ALL, 4)
    overview["usable_with_skills"] = int(sum(1 for i in idx if skills_n[i] > 0))

    # ---- 2. key statistics by area
    by_area = {}
    for a in AREA_KEYS:
        m = idx[area == a]
        by_area[a] = {"postings": int(len(m)), "share": round(len(m) / classified, 4), "share_ci": wilson(len(m), classified),
                      "paths": sum(1 for sp in SUBPATHS if sp["area"] == a),
                      "occupations": len({assign[posts[i]["id"]] for i in m}),
                      "countries": len({posts[i]["country"] for i in m}),
                      "skills_per_posting": describe(skills_n[m]),
                      "no_tags": int((tags_n[m] == 0).sum()), "no_tags_share": round(float((tags_n[m] == 0).mean()), 4),
                      "no_tags_ci": wilson(int((tags_n[m] == 0).sum()), len(m)),
                      "normality_p": float(stats.normaltest(skills_n[m]).pvalue)}
    groups = [skills_n[idx[area == a]] for a in AREA_KEYS]
    H, p_kw = stats.kruskal(*groups)
    eps2 = (H - K + 1) / (classified - K)
    tag_table = np.array([[int((tags_n[idx[area == a]] > 0).sum()), int((tags_n[idx[area == a]] == 0).sum())] for a in AREA_KEYS])
    top_c = [c for c, _ in Counter(posts[i]["country"] for i in idx).most_common(6)]
    ctab = np.array([[sum(1 for i in idx[area == a] if (posts[i]["country"] if posts[i]["country"] in top_c else "Other") == c)
                      for c in top_c + ["Other"]] for a in AREA_KEYS])
    top_s = [c for c, _ in Counter(posts[i]["source"] for i in idx).most_common(6)]
    stab = np.array([[sum(1 for i in idx[area == a] if (posts[i]["source"] if posts[i]["source"] in top_s else "Other") == c)
                      for c in top_s + ["Other"]] for a in AREA_KEYS])
    rho_tag = stats.spearmanr(tags_n[idx], esco_n[idx])
    key_stats = {
        "by_area": by_area,
        "skills_kruskal": {"H": round(float(H), 1), "p": float(p_kw), "epsilon2": round(float(eps2), 3)},
        "no_tags_by_area": dict(zip(("chi2", "p", "cramers_v", "dof"), cramers_v(tag_table))),
        "area_by_country": {**dict(zip(("chi2", "p", "cramers_v", "dof"), cramers_v(ctab))), "countries": top_c + ["Other"],
                            "table": ctab.tolist()},
        "area_by_source": {**dict(zip(("chi2", "p", "cramers_v", "dof"), cramers_v(stab))), "sources": top_s + ["Other"],
                           "table": stab.tolist()},
        "tags_vs_esco_spearman": {"rho": round(float(rho_tag.statistic), 3), "p": float(rho_tag.pvalue)},
        "all_classified": {"skills_per_posting": describe(skills_n[idx]),
                           "no_tags": int((tags_n[idx] == 0).sum()), "no_tags_share": round(float((tags_n[idx] == 0).mean()), 4),
                           "no_tags_ci": wilson(int((tags_n[idx] == 0).sum()), classified),
                           "occupations": len({assign[posts[i]["id"]] for i in idx}),
                           "countries": len({posts[i]["country"] for i in idx})},
    }

    # ---- 3. k-means with k = 9 on ALL the jobs, nothing sampled: the postings without an identifiable
    #      occupation are clustered too; agreement with the areas is measured on those with an area
    X = V[[row[keys_item[i]] for i in range(N_ALL)]]
    km = KMeans(n_clusters=K, n_init=20, random_state=0).fit(X)
    lab_all = km.labels_
    lab = lab_all[idx]
    unc = np.setdiff1d(np.arange(N_ALL), idx)
    unc_by_cluster = [int(np.sum(lab_all[unc] == c)) for c in range(K)]
    ari = adjusted_rand_score(area, lab)
    nmi = normalized_mutual_info_score(area, lab)
    ctg = np.array([[int(np.sum((lab == c) & (area == a))) for a in AREA_KEYS] for c in range(K)])
    purity = ctg.max(1).sum() / classified
    r_ind, c_ind = linear_sum_assignment(-ctg)
    matched = ctg[r_ind, c_ind].sum() / classified
    boot = {"ari": [], "nmi": [], "purity": [], "matched": []}
    for _ in range(1000):
        s = RNG.integers(0, classified, classified)
        a_s, l_s = area[s], lab[s]
        boot["ari"].append(adjusted_rand_score(a_s, l_s)); boot["nmi"].append(normalized_mutual_info_score(a_s, l_s))
        cs = np.array([[np.sum((l_s == c) & (a_s == a)) for a in AREA_KEYS] for c in range(K)])
        boot["purity"].append(cs.max(1).sum() / classified)
        rr, cc = linear_sum_assignment(-cs); boot["matched"].append(cs[rr, cc].sum() / classified)
    ci = {k: [round(float(np.percentile(v, 2.5)), 3), round(float(np.percentile(v, 97.5)), 3)] for k, v in boot.items()}
    # null: the 25 paths reshuffled among the areas, area sizes (in paths) kept
    pkeys = [sp["key"] for sp in SUBPATHS]
    parea = np.array([sp["area"] for sp in SUBPATHS])
    pos = {k: j for j, k in enumerate(pkeys)}
    pidx = np.array([pos[k] for k in path_of])
    null = np.array([adjusted_rand_score(RNG.permutation(parea)[pidx], lab) for _ in range(10_000)])
    p_perm = float((np.sum(null >= ari) + 1) / (len(null) + 1))
    # stability over ten random starts
    sols = [KMeans(n_clusters=K, n_init=1, random_state=s).fit(X).labels_ for s in range(10)]
    pair = [adjusted_rand_score(sols[i], sols[j]) for i in range(10) for j in range(i + 1, 10)]
    # how many clusters suit the data: inertia and silhouette for k = 2..15, the silhouette over ALL postings
    # (one cosine-distance matrix, reused by every silhouette and by t-SNE)
    D = np.clip(1 - X @ X.T, 0, None).astype(np.float32)
    np.fill_diagonal(D, 0)
    sel = {}
    for k in range(2, 16):
        m = KMeans(n_clusters=k, n_init=10, random_state=0).fit(X)
        sel[k] = {"inertia": round(float(m.inertia_), 1), "silhouette": round(float(silhouette_score(D, m.labels_, metric="precomputed")), 4)}
    sil9 = sel[K]["silhouette"]
    # the elbow: the k farthest from the straight line joining the first and last points of the normalised curve
    ks_ = sorted(sel); xs = np.array([(k - ks_[0]) / (ks_[-1] - ks_[0]) for k in ks_])
    ys = np.array([sel[k]["inertia"] for k in ks_]); ys = (ys - ys.min()) / (ys.max() - ys.min())
    knee = int(ks_[int(np.argmax(np.abs(ys - (1 - xs)) / math.sqrt(2)))])
    drop = {int(k): round(100 * (sel[k - 1]["inertia"] - sel[k]["inertia"]) / sel[k - 1]["inertia"], 2) for k in ks_[1:]}
    drop_knee_to_k = round(100 * (sel[knee]["inertia"] - sel[K]["inertia"]) / sel[knee]["inertia"], 2)
    sil_area = float(silhouette_score(D[np.ix_(idx, idx)], area, metric="precomputed"))
    # cluster profiles
    titles_tok = [re.findall(r"[a-z][a-z+#./-]{2,}", posts[i]["title"].lower()) for i in range(N_ALL)]
    # words that distinguish a cluster: share of its postings using the word x log(9 / clusters using it)
    cl_words = [Counter(w for j in np.where(lab_all == c)[0] for w in set(titles_tok[j]) if w not in STOP) for c in range(K)]
    df = Counter(w for cw in cl_words for w, n in cw.items() if n / max(1, sum(lab_all == cl_words.index(cw))) >= 0.02)
    tfidf = [{w: (n / int(np.sum(lab_all == c))) * math.log(K / df.get(w, 1)) for w, n in cl_words[c].items() if n >= 5} for c in range(K)]
    profiles = []
    for c in range(K):
        m_all = np.where(lab_all == c)[0]
        m = np.where(lab == c)[0]            # the cluster's postings that have an area
        ac = Counter(area[m])
        oc = Counter(assign[posts[idx[j]]["id"]] for j in m).most_common(4)
        words = sorted(tfidf[c].items(), key=lambda kv: -kv[1])[:6]
        profiles.append({"cluster": c, "postings": int(len(m_all)), "share": round(len(m_all) / N_ALL, 4),
                         "with_area": int(len(m)), "no_occupation": unc_by_cluster[c],
                         "dominant_area": ac.most_common(1)[0][0], "dominant_share": round(ac.most_common(1)[0][1] / len(m), 3),
                         "areas": {a: int(n) for a, n in ac.most_common()},
                         "occupations": [(occ[o].title if o in occ else o, n) for o, n in oc],
                         "title_words": [w for w, _ in words]})
    # clusters are numbered C1..C9 in display order: by dominant area, then by size
    for r, c in enumerate(sorted(range(K), key=lambda c: (AREA_KEYS.index(profiles[c]["dominant_area"]), -profiles[c]["postings"]))):
        profiles[c]["label"] = f"C{r + 1}"
    area_recall = {a: round(float(ctg[:, j].max() / max(1, ctg[:, j].sum())), 3) for j, a in enumerate(AREA_KEYS)}
    kmeans = {"k": K, "inputs": "Qwen3-Embedding-8B vectors (4,096 dimensions) of title and skill tags, L2-normalised",
              "n": N_ALL, "n_compared": classified, "unclassified_by_cluster": unc_by_cluster, "silhouette_on": "all postings", "n_init": 20, "ari": round(ari, 3), "nmi": round(nmi, 3), "purity": round(float(purity), 3),
              "matched_agreement": round(float(matched), 3), "ci95": ci,
              "null_ari_mean": round(float(null.mean()), 3), "null_ari_95": round(float(np.percentile(null, 95)), 3), "p_perm": p_perm,
              "stability_ari_mean": round(float(np.mean(pair)), 3), "stability_ari_range": [round(float(min(pair)), 3), round(float(max(pair)), 3)],
              "selection": sel, "elbow_k": knee, "inertia_drop_pct": drop, "inertia_drop_elbow_to_k": drop_knee_to_k, "silhouette_k9": sil9, "silhouette_areas": round(sil_area, 4),
              "contingency": ctg.tolist(), "areas_order": AREA_KEYS, "profiles": profiles,
              "area_best_cluster_share": area_recall,
              "matching": {int(r): AREA_KEYS[c] for r, c in zip(r_ind, c_ind)}}
    out = {"overview": overview, "key_statistics": key_stats, "kmeans": kmeans}
    json.dump(out, open(OUT / "kmeans_stats.json", "w"), indent=1, default=str)
    print(json.dumps({k: v for k, v in kmeans.items() if k not in ("selection", "contingency", "profiles")}, indent=1, default=str))
    for p in profiles:
        print(p["cluster"], p["postings"], p["dominant_area"], p["dominant_share"], p["title_words"], p["occupations"][:2])

    # ---- figures (the page's area colours; black text with colour swatches)
    col = {a: AREA_COLOURS[a][0] for a in AREA_KEYS}

    def cname(p):
        return f"{p['label']} · " + ", ".join(p["title_words"][:3])

    order_c = sorted(range(K), key=lambda c: (AREA_KEYS.index(profiles[c]["dominant_area"]), -profiles[c]["postings"]))
    # Fig K1: clusters x areas, row-normalised
    CT = np.column_stack([ctg, unc_by_cluster])
    M = CT[order_c] / CT[order_c].sum(1, keepdims=True)
    fig, ax = plt.subplots(figsize=(11.2, 5.9))
    im = ax.imshow(M, cmap="Greens", vmin=0, vmax=1, aspect="auto")
    for r, c in enumerate(order_c):
        for j in range(K + 1):
            v = CT[c, j]
            if v:
                ax.text(j, r, f"{v:,}", ha="center", va="center", fontsize=7.5, color="white" if M[r, j] > .55 else "#191919")
    ax.set_yticks(range(K)); ax.set_yticklabels([f"{cname(profiles[c])}  (n={profiles[c]['postings']:,})" for c in order_c], fontsize=8)
    ax.set_xticks(range(K + 1)); ax.set_xticklabels([AREA_NAME[a] for a in AREA_KEYS] + ["No identifiable occupation"], rotation=35, ha="right", fontsize=8)
    ax.tick_params(axis="x", pad=12, length=0)
    for j, a in enumerate(AREA_KEYS + ["none"]):
        ax.scatter([j], [-0.03], marker="s", s=46, color=col.get(a, "#BDBDBD"), edgecolor="#555", linewidth=.4,
                   transform=ax.get_xaxis_transform(), clip_on=False, zorder=5)
    fig.colorbar(im, ax=ax, fraction=.03, pad=.02, label="Share of the cluster's postings")
    ax.set_title(f"Fig. A3. The nine k-means clusters of all {N_ALL:,} postings, by career area", loc="left", fontsize=10.5, fontweight="bold")
    fig.tight_layout(); fig.savefig(OUT / "kmeans_fig1.png", dpi=200); plt.close(fig)

    # Fig A5 (file fig2): ALL postings in two dimensions, coloured by the defined career area
    emb = TSNE(n_components=2, metric="precomputed", init="random", perplexity=40, random_state=7).fit_transform(D)
    area_all = np.array(["none"] * N_ALL, dtype=object)
    area_all[idx] = area
    fig, ax = plt.subplots(figsize=(11, 5.8))
    m = area_all == "none"
    ax.scatter(emb[m, 0], emb[m, 1], s=3, color="#BDBDBD", alpha=.8, linewidths=0, label="No identifiable occupation")
    for a in AREA_KEYS:
        m = area_all == a
        ax.scatter(emb[m, 0], emb[m, 1], s=3, color=col[a], alpha=.85, linewidths=0, label=AREA_NAME[a])
    ax.set_xticks([]); ax.set_yticks([]); ax.spines[:].set_visible(False)
    ax.legend(markerscale=4, fontsize=8, frameon=False, loc="center left", bbox_to_anchor=(1.0, 0.5), title="Career area", title_fontsize=8.5)
    ax.set_title(f"Fig. A5. All {N_ALL:,} postings placed by text similarity (t-SNE), coloured by career area", loc="left", fontsize=10.5, fontweight="bold")
    fig.tight_layout(); fig.savefig(OUT / "kmeans_fig2.png", dpi=200); plt.close(fig)

    # Fig K3: the elbow curve (left) and the silhouette (right), one axis each
    ks = sorted(sel)
    fig, axs = plt.subplots(1, 2, figsize=(11, 3.9))
    inert = [sel[k]["inertia"] for k in ks]
    axs[0].plot(ks, inert, "-o", color="#0F2A23", ms=4, zorder=2)
    axs[0].scatter([K], [sel[K]["inertia"]], s=120, facecolor="#FFC627", edgecolor="#191919", zorder=3)
    axs[0].annotate(f"k = {K} (nine career areas)", (K, sel[K]["inertia"]), xytext=(K + 0.6, sel[K]["inertia"] + 230),
                    fontsize=8.5, arrowprops=dict(arrowstyle="-", color="#555", lw=.8))
    axs[0].scatter([knee], [sel[knee]["inertia"]], s=120, facecolor="none", edgecolor="#B0478F", linewidth=1.8, zorder=3)
    axs[0].annotate(f"weak bend (chord rule), k = {knee}", (knee, sel[knee]["inertia"]), xytext=(knee - 4.6, sel[knee]["inertia"] - 330),
                    fontsize=8.5, color="#B0478F", arrowprops=dict(arrowstyle="-", color="#B0478F", lw=.8))
    axs[0].set_xlabel("Number of clusters k"); axs[0].set_ylabel("Within-cluster sum of squares (inertia)")
    axs[0].set_title("Elbow curve", loc="left", fontsize=9.5)
    sils = [sel[k]["silhouette"] for k in ks]
    axs[1].plot(ks, sils, "-s", color="#B0478F", ms=4, zorder=2)
    axs[1].scatter([K], [sel[K]["silhouette"]], s=120, facecolor="#FFC627", edgecolor="#191919", zorder=3)
    axs[1].set_ylim(0, max(sils) * 1.25)
    axs[1].set_xlabel("Number of clusters k"); axs[1].set_ylabel("Mean silhouette (cosine)")
    axs[1].set_title("Silhouette: below 0.25 = no strong natural clusters", loc="left", fontsize=9.5)
    for ax in axs:
        ax.set_xticks(ks); ax.spines[["top", "right"]].set_visible(False)
    fig.suptitle("Fig. A2. Choosing k: the elbow curve and the silhouette for k = 2 to 15", x=0.01, ha="left", fontsize=10.5, fontweight="bold")
    fig.tight_layout(); fig.savefig(OUT / "kmeans_fig3.png", dpi=200); plt.close(fig)

    # Fig K4: postings per area with 95% intervals, and skills stated per posting
    fig, axs = plt.subplots(1, 2, figsize=(12, 4.4), gridspec_kw={"width_ratios": [1, 1.25]})
    sh = [by_area[a]["share"] * 100 for a in AREA_KEYS]
    err = np.array([[by_area[a]["share"] * 100 - by_area[a]["share_ci"][0] * 100, by_area[a]["share_ci"][1] * 100 - by_area[a]["share"] * 100] for a in AREA_KEYS]).T
    y = np.arange(K)[::-1]
    axs[0].barh(y, sh, color=[col[a] for a in AREA_KEYS], edgecolor="#555", linewidth=.4, xerr=err, capsize=2)
    for yy, a in zip(y, AREA_KEYS):
        axs[0].text(by_area[a]["share"] * 100 + 1.4, yy, f"{by_area[a]['postings']:,}", va="center", fontsize=7.5)
    axs[0].set_yticks(y); axs[0].set_yticklabels([AREA_NAME[a] for a in AREA_KEYS], fontsize=8)
    axs[0].set_xlabel("Share of classified postings, % (95% CI)"); axs[0].spines[["top", "right"]].set_visible(False)
    bp = axs[1].boxplot([skills_n[idx[area == a]] for a in AREA_KEYS[::-1]], vert=False, widths=.6, patch_artist=True, showfliers=False)
    for patch, a in zip(bp["boxes"], AREA_KEYS[::-1]):
        patch.set_facecolor(col[a]); patch.set_edgecolor("#555")
    for med in bp["medians"]:
        med.set_color("#191919")
    axs[1].set_yticklabels([]); axs[1].set_xlabel("Skill count per posting (board tags + ESCO skills; outliers hidden)")
    axs[1].spines[["top", "right"]].set_visible(False)
    fig.suptitle("Fig. A1. How large each area is, and how much skill information its postings carry", x=0.01, ha="left", fontsize=10.5, fontweight="bold")
    fig.tight_layout(); fig.savefig(OUT / "kmeans_fig4.png", dpi=200); plt.close(fig)
    # Fig K5: word cloud of job-title words for each cluster (word size = share of the cluster's postings using the word)
    from wordcloud import WordCloud
    from matplotlib.colors import to_rgb
    fig, axs = plt.subplots(3, 3, figsize=(12, 8.6))
    for ax, c in zip(axs.flat, order_c):
        pcl = profiles[c]
        base = to_rgb(col[pcl["dominant_area"]])
        dark = tuple(int(255 * v * (0.55 if AREA_COLOURS[pcl["dominant_area"]][1] != "#FFFFFF" else 1.0)) for v in base)
        freqs = {w: n for w, n in cl_words[c].items() if n >= 3}
        wc = WordCloud(width=700, height=380, background_color="white", prefer_horizontal=.95, max_words=40, random_state=3,
                       color_func=lambda *a, **k: "rgb(%d,%d,%d)" % dark).generate_from_frequencies(freqs)
        ax.imshow(wc, interpolation="bilinear"); ax.set_xticks([]); ax.set_yticks([])
        for sp_ in ax.spines.values():
            sp_.set_edgecolor(col[pcl["dominant_area"]]); sp_.set_linewidth(2.2)
        ax.set_title(f"{cname(pcl)}  ·  n = {pcl['postings']:,}\nmostly {AREA_NAME[pcl['dominant_area']]} ({pcl['dominant_share']:.0%})", fontsize=8.5, loc="left")
    fig.suptitle("Fig. A4. What the jobs in each k-means cluster are called: title words, sized by frequency", x=0.01, ha="left", fontsize=10.5, fontweight="bold")
    fig.tight_layout(); fig.savefig(OUT / "kmeans_fig5.png", dpi=200); plt.close(fig)
    print("figures written")


if __name__ == "__main__":
    main()

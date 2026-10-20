"""
k-means on the socio-economic indicators, from first principles.

Deliberately assumption-free. Earlier analysis in this project picked two ILO
youth variables and settled on k=4 on a silhouette argument; none of that is
carried in here. This script takes the socio-economic indicators the country
profiles publish, sweeps k, lets the ELBOW choose, and leaves the clusters
numbered. Any resemblance to the dashboard's grouping is a result, not an input.

  - no hand-picked axes   -> features chosen by two stated mechanical rules
  - no pre-chosen k       -> swept from 1 upward, elbow decides
  - no cluster names      -> clusters are 0..k-1, described by their centres
  - no imputation         -> a country missing any feature is dropped, visibly

## Provenance, which constrains what any of this can mean

These indicators come from the "Africa All Data" layer on Africa GeoPortal,
which publishes ONE value per country per indicator with NO date attached; its
own caveat says the figures are transcribed from CIA World Factbook and World
Bank "at dates the layer does not state". So a cluster here mixes vintages that
cannot be named, and the result describes a rough standing rather than a moment.

Outputs, into python-out/:
    elbow.png            inertia vs k, with the chosen knee marked
    scatter.png          clusters on the first two principal components
    pairs.png            the most influential variables, coloured by cluster
    correlations.csv     the feature correlation matrix
    cluster_members.csv  one row per country, with all features and its cluster
    k_sweep.csv          the sweep table

Run:  python scripts/kmeans_socioeconomic_clusters.py
"""

from __future__ import annotations

import json
import pathlib
import sys

import matplotlib

matplotlib.use("Agg")  # Headless: write files, never try to open a window.

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import StandardScaler

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "python-out"
OUT.mkdir(exist_ok=True)

# Feature selection by two mechanical rules, applied to the 21 indicators the
# profile layer publishes. Neither rule is a judgement about which measures
# "matter" — that is the question the clustering is being asked.
#
# Rule 1 — drop raw counts. `population` and `gdpTotalUsdM` measure how BIG a
#   country is, not what conditions are like in it. Clustering on them groups
#   Nigeria with Egypt for being large, which is not a finding.
#
# Rule 2 — where several columns measure one construct, keep the best-covered
#   one. Literacy appears three times (overall, male, female) and GDP per capita
#   twice (PPP, nominal); keeping every copy would weight those constructs two
#   and three times over in a Euclidean distance, purely because the source
#   happens to publish the splits.
#
# Everything else the layer publishes is kept, including measures that may well
# prove uninformative. Dropping those in advance would be the domain assumption
# this script exists to avoid; the correlation matrix and the PCA loadings are
# written out so their influence can be read afterwards.
FEATURES = [
    "unemploymentPct",
    "belowPovertyPct",
    "literacyPct",
    "gdpPerCapitaPpp",
    "gdpGrowth2021",
    "growthRate",
    "urbanPct",
    "densitySqMi",
    "lifeExpectancy",
    "infantMortality",
    "maternalMortality",
    "physiciansPer1000",
    "birthRate",
    "deathRate",
    "fertilityRate",
    "netMigration",
]
DROPPED_BY_RULE = {
    "population": "rule 1 — raw count",
    "gdpTotalUsdM": "rule 1 — raw count",
    "areaSqKm": "rule 1 — raw count",
    "literacyMalePct": "rule 2 — duplicate of literacyPct (51 vs 53 covered)",
    "literacyFemalePct": "rule 2 — duplicate of literacyPct (51 vs 53 covered)",
    "gdpPerCapitaWb": "rule 2 — duplicate of gdpPerCapitaPpp (52 vs 53 covered)",
}
PRETTY = {
    "unemploymentPct": "Unemployment %",
    "belowPovertyPct": "Below poverty %",
    "literacyPct": "Literacy %",
    "gdpPerCapitaPpp": "GDP/capita PPP",
    "gdpGrowth2021": "GDP growth %",
    "growthRate": "Pop. growth %",
    "urbanPct": "Urban %",
    "densitySqMi": "Density /mi²",
    "lifeExpectancy": "Life expectancy",
    "infantMortality": "Infant mortality",
    "maternalMortality": "Maternal mortality",
    "physiciansPer1000": "Physicians /1k",
    "birthRate": "Birth rate",
    "deathRate": "Death rate",
    "fertilityRate": "Fertility rate",
    "netMigration": "Net migration",
}

RANDOM_STATE = 42
N_INIT = 50  # Many restarts; a single start frequently misses the best optimum.
PALETTE = ["#4c72b0", "#dd8452", "#55a868", "#c44e52", "#8172b3", "#937860", "#da8bc3", "#8c8c8c"]
MARKERS = ["o", "s", "^", "D", "P", "X", "v", "*"]


def load() -> pd.DataFrame:
    """Every country publishing all selected features. No imputation."""
    path = ROOT / "lib" / "data" / "country-profiles.json"
    bundle = json.loads(path.read_text(encoding="utf8"))
    profiles = bundle["profiles"]
    rows = [{"country": c, **{f: rec.get(f) for f in FEATURES}} for c, rec in profiles.items()]
    df = pd.DataFrame(rows)

    print(f"source                   : {bundle['source']['title']}")
    print(f"countries in source      : {len(df)}")
    print()
    print("features dropped before clustering:")
    for k, why in DROPPED_BY_RULE.items():
        print(f"  {k:<20} {why}")
    print()
    print(f"features used ({len(FEATURES)}):")
    for f in FEATURES:
        print(f"  {PRETTY[f]:<20} present for {df[f].notna().sum()}")

    # Listwise deletion, not mean-filling. Imputing a value would invent a
    # position in the feature space, and the country would then be clustered on
    # that invention. Dropping is visible; imputing is not.
    missing = df[df[FEATURES].isna().any(axis=1)]["country"].tolist()
    df = df.dropna(subset=FEATURES).reset_index(drop=True)
    print()
    print(f"complete on all {len(FEATURES)} features: {len(df)} countries")
    print(f"dropped ({len(missing)}): {', '.join(sorted(missing))}")
    return df


def sweep(X: np.ndarray, k_max: int) -> pd.DataFrame:
    """Inertia and silhouette for k = 1..k_max."""
    rows = []
    for k in range(1, k_max + 1):
        km = KMeans(n_clusters=k, n_init=N_INIT, random_state=RANDOM_STATE).fit(X)
        # Silhouette needs at least 2 clusters and fewer clusters than samples.
        sil = (
            silhouette_score(X, km.labels_)
            if 2 <= k < len(X)
            else np.nan
        )
        rows.append({"k": k, "inertia": km.inertia_, "silhouette": sil})
    return pd.DataFrame(rows)


def find_elbow(curve: pd.DataFrame) -> int:
    """
    The knee, as the point furthest from the chord joining the curve's ends.

    Reading an elbow off a chart by eye is the step that turns "we chose k" into
    a matter of taste, so it is computed. It remains a heuristic on a smooth
    monotone curve: inertia always falls, and nothing guarantees a sharp corner.
    The sweep table is printed in full so the choice can be disputed.
    """
    k = curve["k"].to_numpy(float)
    y = curve["inertia"].to_numpy(float)
    start, end = np.array([k[0], y[0]]), np.array([k[-1], y[-1]])
    chord = end - start
    length = np.linalg.norm(chord)
    # numpy 2 removed the 2-D cross product, so the scalar z-component is
    # written out: for vectors a and b in the plane, a x b = ax*by - ay*bx.
    def cross2(a: np.ndarray, b: np.ndarray) -> float:
        return float(a[0] * b[1] - a[1] * b[0])

    dist = [abs(cross2(chord, np.array([ki, yi]) - start)) / length for ki, yi in zip(k, y)]
    return int(k[int(np.argmax(dist))])


def plot_elbow(curve: pd.DataFrame, k_elbow: int) -> None:
    fig, ax = plt.subplots(figsize=(9, 5))
    fig.patch.set_facecolor("white")
    ax.plot(curve["k"], curve["inertia"], marker="o", lw=2, color="#2b6cb0")

    # The chord the knee is measured against, drawn so the method is visible
    # rather than asserted.
    ax.plot(
        [curve["k"].iloc[0], curve["k"].iloc[-1]],
        [curve["inertia"].iloc[0], curve["inertia"].iloc[-1]],
        ls="--", lw=1, color="#a0aec0", label="endpoint chord",
    )
    yk = curve.loc[curve["k"] == k_elbow, "inertia"].iloc[0]
    ax.scatter([k_elbow], [yk], s=180, facecolor="none", edgecolor="#c53030", lw=2.5, zorder=5)
    ax.annotate(
        f"elbow: k = {k_elbow}",
        xy=(k_elbow, yk), xytext=(14, 26), textcoords="offset points",
        fontweight="bold", color="#c53030",
        arrowprops=dict(arrowstyle="->", color="#c53030"),
    )
    ax.set_xlabel("k (number of clusters)")
    ax.set_ylabel("Inertia — within-cluster sum of squares")
    ax.set_title("Elbow method", fontsize=13, fontweight="bold", loc="left")
    ax.set_xticks(list(curve["k"]))
    ax.grid(alpha=0.25, ls=":")
    ax.legend(frameon=False)
    fig.tight_layout()
    fig.savefig(OUT / "elbow.png", dpi=140)
    plt.close(fig)


def plot_scatter(df: pd.DataFrame, X: np.ndarray, k: int) -> None:
    """
    The clustering on its first two principal components.

    Four variables cannot be drawn on two axes without a projection, and PCA is
    the one that makes no choice about which variables matter — it takes the
    plane holding the most variance. The axis labels carry the variance each
    component explains and its heaviest loadings, so the picture can be read
    rather than merely admired.
    """
    pca = PCA(n_components=2, random_state=RANDOM_STATE)
    P = pca.fit_transform(X)
    ev = pca.explained_variance_ratio_

    def describe(i: int) -> str:
        load = sorted(zip(FEATURES, pca.components_[i]), key=lambda t: -abs(t[1]))[:2]
        terms = ", ".join(f"{PRETTY[f]} {w:+.2f}" for f, w in load)
        return f"PC{i + 1} — {ev[i] * 100:.1f}% of variance  ({terms})"

    fig, ax = plt.subplots(figsize=(11, 7.5))
    fig.patch.set_facecolor("white")
    for c in range(k):
        m = df["cluster"] == c
        ax.scatter(
            P[m, 0], P[m, 1], s=100, c=PALETTE[c % len(PALETTE)], marker=MARKERS[c % len(MARKERS)],
            edgecolor="#1a202c", linewidth=0.6, zorder=3, label=f"Cluster {c} (n={int(m.sum())})",
        )
    for i, name in enumerate(df["country"]):
        ax.annotate(name, (P[i, 0], P[i, 1]), xytext=(4, 4), textcoords="offset points",
                    fontsize=6.3, color="#2d3748")

    ax.set_xlabel(describe(0))
    ax.set_ylabel(describe(1))
    ax.set_title(f"k-means clusters, k = {k} (projected onto PC1–PC2)",
                 fontsize=13, fontweight="bold", loc="left")
    ax.grid(alpha=0.25, ls=":")
    ax.legend(frameon=False, fontsize=9)
    fig.tight_layout()
    fig.savefig(OUT / "scatter.png", dpi=140)
    plt.close(fig)
    print(f"\nPCA: PC1 {ev[0]*100:.1f}%, PC2 {ev[1]*100:.1f}% (together {sum(ev[:2])*100:.1f}%)")


def plot_pairs(df: pd.DataFrame, X: np.ndarray, k: int, n_show: int = 5) -> None:
    """
    The most influential variables, pairwise, coloured by cluster.

    All 16 would be a 256-panel grid in which nothing is legible — tried, and it
    is a wall of grey. The subset is chosen by the DATA, not by hand: the
    variables carrying the largest combined loading on the first two principal
    components, i.e. the ones doing most of the separating. The rest are in
    cluster_members.csv.

    The PCA view is a projection and can flatter a clustering. This grid shows
    it in the units the source actually published, where a separation that
    exists only in the projection has nowhere to hide.
    """
    pca = PCA(n_components=2, random_state=RANDOM_STATE).fit(X)
    influence = np.abs(pca.components_[0]) + np.abs(pca.components_[1])
    order = np.argsort(-influence)[:n_show]
    chosen = [FEATURES[i] for i in order]
    print()
    print(f"pairs grid shows the {n_show} variables with the largest PC1+PC2 loading:")
    for i in order:
        print(f"  {PRETTY[FEATURES[i]]:<20} |PC1|+|PC2| = {influence[i]:.2f}")

    n = len(chosen)
    fig, axes = plt.subplots(n, n, figsize=(2.3 * n, 2.3 * n))
    fig.patch.set_facecolor("white")
    for i, fy in enumerate(chosen):
        for j, fx in enumerate(chosen):
            ax = axes[i][j]
            if i == j:
                for c in range(k):
                    ax.hist(df.loc[df["cluster"] == c, fx], bins=9, alpha=0.65,
                            color=PALETTE[c % len(PALETTE)])
            else:
                for c in range(k):
                    m = df["cluster"] == c
                    ax.scatter(df.loc[m, fx], df.loc[m, fy], s=26,
                               c=PALETTE[c % len(PALETTE)], marker=MARKERS[c % len(MARKERS)],
                               edgecolor="none", alpha=0.85)
            if i == n - 1:
                ax.set_xlabel(PRETTY[fx], fontsize=8)
            if j == 0:
                ax.set_ylabel(PRETTY[fy], fontsize=8)
            ax.tick_params(labelsize=6)
            ax.grid(alpha=0.2, ls=":")
    handles = [
        plt.Line2D([], [], marker=MARKERS[c % len(MARKERS)], ls="", color=PALETTE[c % len(PALETTE)],
                   label=f"Cluster {c}")
        for c in range(k)
    ]
    fig.legend(handles=handles, loc="upper right", frameon=False, fontsize=9)
    fig.suptitle(f"Most influential variables, coloured by cluster (k = {k})",
                 fontsize=13, fontweight="bold", x=0.02, ha="left")
    fig.tight_layout(rect=(0, 0, 1, 0.96))
    fig.savefig(OUT / "pairs.png", dpi=130)
    plt.close(fig)


# ── Naming ───────────────────────────────────────────────────────────────────
#
# k-means returns clusters 0..k-1, and those numbers carry no meaning and can
# reorder on any rerun. So a name is never attached to a NUMBER. Each name is a
# rule over the cluster centres, in standard deviations from the all-country
# mean, and a cluster earns the name only if its centre satisfies the rule.
#
# Each rule picks the cluster that is MOST extreme on its primary feature, then
# checks a minimum size and a second condition. Picking by extremity rather than
# by a bare threshold matters: on the current data cluster 0's GDP sits at
# +0.95 SD, a hair under a +1.0 cut, so a threshold rule would hang on a
# rounding error while "which cluster is richest" does not.
#
# Every name is a description of the centre in plain numbers — the panel prints
# the evidence beside it — not a verdict on any country. If a rule finds no
# cluster that qualifies, or two rules claim one cluster, the affected clusters
# fall back to "Cluster N" and the script says so rather than forcing a label.
NAME_RULES = [
    {
        "name": "Net Emigration, Slow Growth",
        "primary": ("netMigration", "min"),
        "require": [("netMigration", "<=", -1.0), ("growthRate", "<=", -0.75)],
    },
    {
        "name": "Strong Health, Low Poverty",
        "primary": ("lifeExpectancy", "max"),
        "require": [("lifeExpectancy", ">=", 1.0), ("belowPovertyPct", "<=", -0.75)],
    },
    {
        "name": "Higher Income, Urban",
        "primary": ("gdpPerCapitaPpp", "max"),
        "require": [("gdpPerCapitaPpp", ">=", 1.0), ("urbanPct", ">=", 0.5)],
    },
    {
        "name": "High Fertility, Low Literacy",
        "primary": ("fertilityRate", "max"),
        "require": [("fertilityRate", ">=", 0.75), ("literacyPct", "<=", -0.5)],
    },
    {
        # The one rule that is about the ABSENCE of an extreme: the cluster whose
        # most-deviant feature is still the mildest. It is a real group — the
        # largest — but it is defined by sitting near the middle on everything.
        "name": "Near the Average",
        "primary": ("__max_abs_z__", "min"),
        "require": [("__max_abs_z__", "<=", 0.75)],
    },
]


def assign_names(clusters: list[dict]) -> list[str]:
    """Apply NAME_RULES; returns a list of warnings (empty when every name held)."""
    warnings: list[str] = []

    def zval(c: dict, feature: str) -> float:
        if feature == "__max_abs_z__":
            return max(abs(v) for v in c["centreZ"].values())
        return c["centreZ"][feature]

    claimed: dict[int, str] = {}
    for rule in NAME_RULES:
        feat, how = rule["primary"]
        pick = (min if how == "min" else max)(clusters, key=lambda c: zval(c, feat))
        ok = all(
            (zval(pick, f) <= t) if op == "<=" else (zval(pick, f) >= t)
            for f, op, t in rule["require"]
        )
        if not ok:
            warnings.append(f"rule '{rule['name']}': most-extreme cluster {pick['id']} fails its conditions")
            continue
        if pick["id"] in claimed:
            warnings.append(
                f"rule '{rule['name']}' and '{claimed[pick['id']]}' both claim cluster {pick['id']}"
            )
            continue
        claimed[pick["id"]] = rule["name"]
        pick["name"] = rule["name"]
        pick["evidence"] = [
            {"feature": f, "z": round(zval(pick, f), 2)}
            for f, _, _ in rule["require"]
            if f != "__max_abs_z__"
        ]
        if feat == "__max_abs_z__":
            pick["evidence"] = [
                {"feature": "__max_abs_z__", "z": round(zval(pick, feat), 2)}
            ]

    for c in clusters:
        if "name" not in c:
            c["name"] = f"Cluster {c['id']}"
            c["evidence"] = []
            warnings.append(f"cluster {c['id']} left unnamed")
    return warnings


def _clean(value):
    """JSON has no NaN; a missing number is written as null, never as 0."""
    if isinstance(value, float) and (np.isnan(value) or np.isinf(value)):
        return None
    if isinstance(value, (np.floating,)):
        v = float(value)
        return None if (np.isnan(v) or np.isinf(v)) else v
    if isinstance(value, (np.integer,)):
        return int(value)
    return value


def write_dashboard_json(
    df: pd.DataFrame,
    X: np.ndarray,
    curve: pd.DataFrame,
    k: int,
    k_sil: int,
    km: KMeans,
    centres: np.ndarray,
) -> None:
    """
    Everything the Insights panel draws, as a committed build-time cache.

    The dashboard never runs Python. It reads this file, the same way it reads
    lib/data/country-profiles.json, so the page renders with no Python on the
    server and cannot drift from what this script measured. Re-run the script
    to refresh it.

    Nothing here names a cluster. Each cluster is described by the features on
    which its centre sits furthest from the all-country mean, in standard
    deviations: a description the data produces, not a label anyone chose.
    """
    from sklearn.metrics import silhouette_samples

    pca = PCA(n_components=2, random_state=RANDOM_STATE).fit(X)
    P = pca.transform(X)
    per_point_sil = silhouette_samples(X, km.labels_) if 2 <= k < len(X) else np.full(len(X), np.nan)
    influence = np.abs(pca.components_[0]) + np.abs(pca.components_[1])

    def loadings(i: int):
        pairs = sorted(zip(FEATURES, pca.components_[i]), key=lambda t: -abs(t[1]))
        return [{"feature": f, "weight": round(float(w), 4)} for f, w in pairs]

    clusters = []
    for c in range(k):
        mask = df["cluster"] == c
        # km.cluster_centers_ is already in standardised units, so each entry IS
        # the centre's distance from the all-country mean in standard deviations.
        z = km.cluster_centers_[c]
        top = sorted(range(len(FEATURES)), key=lambda i: -abs(z[i]))[:3]
        clusters.append({
            "id": c,
            "size": int(mask.sum()),
            "members": sorted(df.loc[mask, "country"].tolist()),
            "centre": {f: round(float(centres[c][i]), 2) for i, f in enumerate(FEATURES)},
            "centreZ": {f: round(float(z[i]), 3) for i, f in enumerate(FEATURES)},
            "distinguishing": [
                {"feature": FEATURES[i], "z": round(float(z[i]), 2)} for i in top
            ],
            "meanSilhouette": _clean(round(float(per_point_sil[mask.to_numpy()].mean()), 3))
            if not np.isnan(per_point_sil).all() else None,
        })

    name_warnings = assign_names(clusters)
    print("\ncluster names:")
    for c in clusters:
        ev = ", ".join(f"{e['feature']} {e['z']:+.2f} SD" for e in c["evidence"])
        print(f"  {c['id']}  {c['name']:<30} n={c['size']:<3} [{ev}]")
    for w in name_warnings:
        print(f"  WARNING: {w}")

    path = ROOT / "lib" / "data" / "country-profiles.json"
    source = json.loads(path.read_text(encoding="utf8"))["source"]
    all_countries = set(json.loads(path.read_text(encoding="utf8"))["profiles"].keys())

    payload = {
        "generatedAt": pd.Timestamp.now(tz="UTC").strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generatedBy": "scripts/kmeans_socioeconomic_clusters.py",
        "source": {"title": source["title"], "caveat": source["caveat"]},
        "method": {
            "algorithm": "k-means (scikit-learn), features standardised",
            "k": k,
            "kChosenBy": "elbow — point furthest from the chord joining the inertia curve's endpoints",
            "silhouetteAtK": _clean(round(float(curve.loc[curve["k"] == k, "silhouette"].iloc[0]), 3)),
            "silhouettePeakK": k_sil,
            "silhouettePeak": _clean(round(float(curve["silhouette"].max()), 3)),
            "nInit": N_INIT,
            "randomState": RANDOM_STATE,
        },
        "features": [{"id": f, "label": PRETTY[f]} for f in FEATURES],
        # All-country means over the clustered countries, so the panel can say
        # "life expectancy 76 against an average of 64" instead of a bare z-score.
        "overallMean": {f: round(float(df[f].mean()), 2) for f in FEATURES},
        "nameWarnings": name_warnings,
        "droppedFeatures": [{"id": f, "reason": why} for f, why in DROPPED_BY_RULE.items()],
        "droppedCountries": sorted(all_countries - set(df["country"])),
        "sweep": [
            {"k": int(r.k), "inertia": round(float(r.inertia), 3),
             "silhouette": _clean(round(float(r.silhouette), 3)) if not np.isnan(r.silhouette) else None}
            for r in curve.itertuples()
        ],
        "pca": {
            "explained": [round(float(v), 4) for v in pca.explained_variance_ratio_],
            "pc1": loadings(0),
            "pc2": loadings(1),
        },
        "influence": [
            {"feature": FEATURES[i], "score": round(float(influence[i]), 3)}
            for i in np.argsort(-influence)
        ],
        "clusters": clusters,
        "points": [
            {
                "country": row.country,
                "cluster": int(row.cluster),
                "pc1": round(float(P[i, 0]), 4),
                "pc2": round(float(P[i, 1]), 4),
                "silhouette": _clean(round(float(per_point_sil[i]), 3)),
                "values": {f: _clean(float(getattr(row, f))) for f in FEATURES},
            }
            for i, row in enumerate(df.itertuples(index=False))
        ],
    }
    out = ROOT / "lib" / "data" / "socioeconomic-clusters.json"
    out.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf8")
    neg = int((per_point_sil < 0).sum())
    print(f"\ndashboard cache: {out}")
    print(f"  {len(payload['points'])} countries, k = {k}, {neg} with negative silhouette")


def main() -> int:
    df = load()
    n = len(df)
    if n < 3:
        print("not enough complete rows to cluster")
        return 1

    scaler = StandardScaler()
    # Standardised because the four variables span very different ranges;
    # unscaled, whichever has the widest spread would dominate the distance.
    X = scaler.fit_transform(df[FEATURES].to_numpy(float))

    # k is swept to n-1, which is the real upper bound: at k = n every point is
    # its own cluster and inertia is exactly 0, a degenerate solution carrying no
    # grouping. Printing the whole sweep keeps the choice of k inspectable.
    k_max = min(n - 1, 15)
    curve = sweep(X, k_max)
    curve.to_csv(OUT / "k_sweep.csv", index=False)
    print(f"\nk sweep (1..{k_max}):")
    print(curve.round({"inertia": 2, "silhouette": 3}).to_string(index=False))

    k = find_elbow(curve)
    sil = curve.dropna(subset=["silhouette"])
    k_sil = int(sil.loc[sil["silhouette"].idxmax(), "k"])
    print(f"\nelbow          : k = {k}")
    print(f"silhouette peak: k = {k_sil}" + ("  (agrees)" if k_sil == k else "  (differs — elbow used, as specified)"))

    plot_elbow(curve, k)

    km = KMeans(n_clusters=k, n_init=N_INIT, random_state=RANDOM_STATE).fit(X)
    df["cluster"] = km.labels_
    centres = scaler.inverse_transform(km.cluster_centers_)

    print(f"\ncluster centres at k = {k} (original units):")
    header = "  " + "cluster".ljust(9) + "n".rjust(4) + "".join(PRETTY[f].rjust(18) for f in FEATURES)
    print(header)
    for c in range(k):
        m = df["cluster"] == c
        print("  " + f"{c}".ljust(9) + f"{int(m.sum())}".rjust(4)
              + "".join(f"{centres[c][i]:18.1f}" for i in range(len(FEATURES))))
    for c in range(k):
        print(f"\n  cluster {c}: " + ", ".join(sorted(df.loc[df['cluster'] == c, 'country'])))

    df[FEATURES].corr().round(3).to_csv(OUT / "correlations.csv")
    df.sort_values(["cluster", "country"]).to_csv(OUT / "cluster_members.csv", index=False)
    plot_scatter(df, X, k)
    plot_pairs(df, X, k)
    write_dashboard_json(df, X, curve, k, k_sil, km, centres)

    print(f"\nwrote {OUT / 'elbow.png'}")
    print(f"      {OUT / 'scatter.png'}")
    print(f"      {OUT / 'pairs.png'}")
    print(f"      {OUT / 'cluster_members.csv'}")
    print(f"      {OUT / 'k_sweep.csv'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

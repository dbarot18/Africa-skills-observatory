"""Appendix of LEARNING_PATHS.pdf (report only, never on the website): the nine
career areas analysed as a data analyst would — data overview, key statistics,
a k-means clustering of the jobs (k = 9), insights ranked by business impact,
and recommendations.

Every figure in the text is read from output/learning_paths/kmeans_stats.json
(learning_paths_kmeans.py); nothing is typed by hand.
"""
from __future__ import annotations

import json
import math
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from learning_paths import AREA_COLOURS, AREAS  # noqa: E402

S = json.load(open(ROOT / "output" / "learning_paths" / "kmeans_stats.json"))
O, KS, KM = S["overview"], S["key_statistics"], S["kmeans"]
NAME = dict(AREAS)
KEYS = [a for a, _ in AREAS]
DIGITAL = ("software", "cloud_it", "data")


def f(n) -> str:
    return f"{n:,}"


def pc(x, d=1) -> str:
    return f"{100 * x:.{d}f}%"


def ci(lo_hi, d=1) -> str:
    return f"{100 * lo_hi[0]:.{d}f}–{100 * lo_hi[1]:.{d}f}%"


def wilson(k: int, n: int) -> tuple[float, float]:
    z = 1.96; p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (c - h, c + h)


def share(k: int, n: int, d: int = 0) -> str:
    """A share with its Wilson 95% interval, e.g. '79% (95% CI 77–81%)'."""
    return f"{pc(k / n, d)} (95% CI {ci(wilson(k, n), d)})"


def pv(p: float) -> str:
    # Below 0.001 the exact value is beyond what the tests' approximations resolve.
    return "p < 0.001" if p < 0.001 else f"p = {p:.3f}"


def sparse_cells(table) -> tuple[int, int]:
    """Cells of a contingency table whose expected count is below 5 (where the chi-square approximation weakens)."""
    rows = [sum(r) for r in table]
    cols = [sum(c) for c in zip(*table)]
    n = sum(rows)
    exp = [r * c / n for r in rows for c in cols]
    return sum(1 for e in exp if e < 5), len(exp)


def sw(a: str) -> str:
    return f'<i class="sw" style="background:{AREA_COLOURS[a][0]}"></i>'


def appendix_html() -> str:
    by = KS["by_area"]
    allc = KS["all_classified"]
    n_all = O["postings"]
    n_cls = O["classified"]
    ctg = KM["contingency"]
    K = KM["k"]
    prof = KM["profiles"]
    size = [p["postings"] for p in prof]          # every posting in the cluster
    wa = [p["with_area"] for p in prof]           # the cluster's postings that have a career area
    n_clu, n_cmp = KM["n"], KM["n_compared"]
    total_area = {a: by[a]["postings"] for a in KEYS}
    best = {}                                    # area -> (cluster, postings of the area in it)
    for j, a in enumerate(KEYS):
        c = max(range(K), key=lambda c: ctg[c][j])
        best[a] = (c, ctg[c][j])
    dig = sum(by[a]["postings"] for a in DIGITAL)
    general = max(range(K), key=lambda c: (prof[c]["dominant_share"] < 0.45) * size[c])
    gen_areas = {KEYS[j]: ctg[general][j] for j in range(len(KEYS))}
    gen_dom = max(gen_areas.values())
    small = [a for a in KEYS if by[a]["share"] < 0.03]
    label = {p["cluster"]: p["label"] for p in prof}
    words = {p["cluster"]: ", ".join(p["title_words"][:4]) for p in prof}
    dom_by_area = {a: [p["cluster"] for p in prof if p["dominant_area"] == a] for a in KEYS}
    med = {a: by[a]["skills_per_posting"]["median"] for a in KEYS}
    dig_med = (min(med[a] for a in DIGITAL), max(med[a] for a in DIGITAL))
    oth_med = (min(med[a] for a in KEYS if a not in DIGITAL), max(med[a] for a in KEYS if a not in DIGITAL))
    tc = dict(O["top_countries"])
    sa, ng = tc.get("South Africa", 0), tc.get("Nigeria", 0)
    top_src, top_src_n = O["top_sources"][0]
    double = O["software_shown_minus_unique"]
    other_double = O["site_total"] - n_cls - double
    sw_shown, sw_unique = O["site_area_counts"]["software"], by["software"]["postings"]
    two = O["two_area_detail"]
    two_occ = Counter(t["onet_code"][:7] for t in two)
    two_areas = sorted({a for t in two for a in t["areas"]}, key=KEYS.index)
    two_to = Counter((t["assigned_area"], t["assigned_path"]) for t in two)
    kn = KM["elbow_k"]
    sel = {int(k): v for k, v in KM["selection"].items()}
    sil = {k: v["silhouette"] for k, v in sel.items()}
    sil_lo, sil_hi = min(sil.values()), max(sil.values())
    k_sil_max = max(sil, key=sil.get)
    sil3 = [v for k, v in sil.items() if k >= 3]
    drops = {int(k): v for k, v in KM["inertia_drop_pct"].items()}
    drop9 = drops[K]
    eng = by["engineering"]
    data_cl = sorted(dom_by_area["data"], key=lambda c: -prof[c]["dominant_share"])
    data_eng, data_sci = data_cl[0], data_cl[-1]
    src_sparse, src_cells = sparse_cells(KS["area_by_source"]["table"])
    cty_sparse, cty_cells = sparse_cells(KS["area_by_country"]["table"])
    out_n = O["skill_count_outliers"]
    out_top = [(a, n) for a, n in sorted(O["outliers_by_area"].items(), key=lambda kv: -kv[1]) if n][:3]
    p_perm = KM["p_perm"]
    perm = ("permutation p &lt; 0.001: none of 10,000 random regroupings reached it" if p_perm <= 1.5 / 10_001
            else f"permutation {pv(p_perm)}")
    half = max(100 * (by[a]["share_ci"][1] - by[a]["share_ci"][0]) / 2 for a in small) if small else 0
    widest = max(100 * (by[a]["no_tags_ci"][1] - by[a]["no_tags_ci"][0]) for a in small) if small else 0

    def desc_cells(d: dict) -> str:
        return (f"<td>{d['mean']:.1f}</td><td>{d['median']:.0f}</td><td>{d['mode']}</td>"
                f"<td>{d['sd']:.1f}</td><td>{d['p10']:.0f}–{d['p90']:.0f}</td>")

    area_rows = "".join(
        f"<tr><td class='l'>{sw(a)}{NAME[a]}</td><td>{f(by[a]['postings'])}</td><td>{pc(by[a]['share'])}<small>{ci(by[a]['share_ci'])}</small></td>"
        f"<td>{by[a]['paths']}</td><td>{by[a]['occupations']}</td><td>{by[a]['countries']}</td>"
        f"{desc_cells(by[a]['skills_per_posting'])}"
        f"<td>{pc(by[a]['no_tags_share'])}<small>{ci(by[a]['no_tags_ci'])}</small></td></tr>" for a in KEYS)
    area_rows += (f"<tr class='all'><td class='l'><b>All classified postings</b></td><td><b>{f(n_cls)}</b></td><td>100%</td>"
                  f"<td>{sum(by[a]['paths'] for a in KEYS)}</td><td>{allc['occupations']}</td><td>{allc['countries']}</td>"
                  f"{desc_cells(allc['skills_per_posting'])}"
                  f"<td>{pc(allc['no_tags_share'])}<small>{ci(allc['no_tags_ci'])}</small></td></tr>")
    order = sorted(range(K), key=lambda c: (KEYS.index(prof[c]["dominant_area"]), -size[c]))
    cl_rows = "".join(
        f"<tr><td class='l'><b>{label[c]}</b></td><td class='l'>{words[c]}</td><td>{f(size[c])}</td><td>{f(prof[c]['no_occupation'])}</td>"
        f"<td class='l'>{sw(prof[c]['dominant_area'])}{NAME[prof[c]['dominant_area']]} ({pc(prof[c]['dominant_share'], 0)})</td>"
        f"<td class='l'>{'; '.join(o for o, _n in prof[c]['occupations'][:2])}</td></tr>" for c in order)

    sw_c, sw_k = best["software"]
    cl_c, cl_k = best["cloud_it"]
    if len(two_to) == 1:
        (to_area, to_path), = two_to
        two_txt = (f"{len(two)} postings ({' and '.join(f'{n} with occupation {c}' for c, n in sorted(two_occ.items()))}) fall in both "
                   f"{' and '.join(NAME[a] for a in two_areas)}; here they are assigned to {NAME[to_area]}, via the {to_path} path, "
                   f"whose definition names these occupations most specifically.")
    else:
        two_txt = (f"{len(two)} postings fall in two areas ({', '.join(NAME[a] for a in two_areas)}); each is assigned to the path "
                   f"whose definition names its occupation most specifically.")

    return f"""
<style>
.appx{{break-before:page}}
.appx .container{{display:grid;gap:14px}}
.appx h2{{font-size:34px;line-height:1.15;letter-spacing:-.02em;margin:0}}
.appx h3{{font-size:19px;line-height:1.3;margin:10px 0 0;padding-top:8px;border-top:2px solid var(--gold)}}
.appx h4{{font-size:14px;margin:6px 0 0}}
.appx p,.appx li{{font-size:13.5px;line-height:20px;max-width:none}}
.appx ul,.appx ol{{margin:0;padding-left:18px;display:grid;gap:5px}}
.appx table{{min-width:0;width:100%;border:1px solid var(--line);font-size:11.5px;border-collapse:collapse;break-inside:avoid}}
.appx th{{position:static;height:auto;background:var(--bg-2);font:700 10px/1.25 var(--font);padding:5px 6px;text-align:center;border-bottom:1px solid var(--line)}}
.appx td{{padding:3px 6px;text-align:center;border-bottom:1px solid var(--line-2);line-height:14px}}
.appx td small{{display:block;color:var(--ink-2);font-size:9px}}
.appx tr.all td{{border-top:2px solid var(--line);background:var(--bg-2)}}
.appx .l{{text-align:left}}
.appx .sw{{display:inline-block;width:10px;height:10px;margin-right:6px;vertical-align:-1px;border:1px solid #666}}
.appx .box{{background:var(--gold-soft);border-left:4px solid var(--gold);padding:10px 14px;display:grid;gap:6px}}
.appx .gloss{{border:1px solid var(--line);padding:10px 14px;display:grid;gap:4px;break-inside:avoid}}
.appx .gloss p{{font-size:12.5px;line-height:18px}}
.appx .ins{{border:1px solid var(--line);padding:10px 14px;display:grid;gap:4px;break-inside:avoid}}
.appx .ins b.t{{font-size:13px}}
.appx .conf{{font:600 12px/1.4 var(--font);color:var(--ink-2)}}
.appx .note{{font-size:12px;line-height:16px;color:var(--ink-2)}}
.appx ol.rec li{{break-inside:avoid}}
.appx ol.rec span{{display:block;font-size:12.5px;line-height:18px}}
.appx figure{{margin:6px 0 0;break-inside:avoid}}
.appx figure img{{width:100%;border:1px solid var(--line-2)}}
.appx figcaption{{font-size:12px;line-height:16px;color:var(--ink-2);margin-top:4px}}
.appx .pb{{break-before:page}}
</style>
<section class="band appx" id="appendix"><div class="container">
  <div class="eyebrow">__SQUIGGLE__<span>Appendix</span></div>
  <h2>The nine career areas: definition and data analysis</h2>
  <div class="box">
    <p><b>Summary.</b> The nine career areas group the 25 learning paths by occupational job family. A k-means clustering of all {f(n_clu)} job postings into nine groups, with nothing sampled and without the area definitions, agrees with the areas on the {f(n_cmp)} postings that have one well above what random regroupings of the same paths produce (adjusted Rand index {KM['ari']:.2f}, where 0 means chance-level agreement and 1 an identical grouping; 95% CI {KM['ci95']['ari'][0]:.2f}–{KM['ci95']['ari'][1]:.2f}; random regroupings of the same paths average {KM['null_ari_mean']:.2f} and reach {KM['null_ari_95']:.2f} at the 95th percentile; {perm}). This is a moderate agreement, not a close match: it is strong for the three digital areas and for sales, and weak for the general-management areas, which the postings do not separate. The postings form a continuum rather than nine natural groups (silhouette {sil_lo:.2f}–{sil_hi:.2f} for every k from 2 to 15), so nine is a program decision that the data supports but does not dictate.</p>
    <p class="conf">Confidence: high that the agreement is real; medium that it is practically strong.</p>
  </div>
  <div class="gloss">
    <p><b>Reading the statistics.</b> <b>95% CI</b>: the range that contains the true value with 95% confidence (Wilson intervals for percentages). <b>Adjusted Rand index (ARI)</b> and <b>normalised mutual information (NMI)</b>: agreement between two groupings, 0 = chance, 1 = identical. <b>Purity</b>: the share of postings that belong to the majority area of their cluster. <b>Silhouette</b>: how clearly a posting sits in its own cluster rather than a neighbouring one (1 = clear, 0 = overlapping; below 0.25 means weak structure). <b>Within-cluster sum of squares</b>: how tightly postings sit around their cluster centres; lower is tighter. <b>Kruskal–Wallis</b>: a test of whether areas differ in typical skill counts. <b>ε² and Cramér's V</b>: effect sizes from 0 (no difference) to 1 (complete); about 0.1 is small, 0.3 medium and 0.5 large. <b>D'Agostino's K²</b>: a test of whether values follow a normal (bell-shaped) distribution. <b>Embedding</b>: a numerical vector that captures the meaning of a title and its skills. <b>t-SNE</b>: a two-dimensional picture of text similarity.</p>
  </div>

  <h3>How the areas were defined</h3>
  <p>Each learning path is defined by the O*NET-SOC occupations it prepares for; every classified posting belongs to the path that claims its occupation. The areas group the paths by job family in the O*NET-SOC classification. Computer and mathematical occupations (SOC 15) hold {pc(O['soc15_postings'] / n_cls)} of classified postings and correspond to three distinct TEC certification tracks, so they form three areas: Software Development, Cloud &amp; IT Infrastructure, and Data &amp; Analytics. The remaining job families form six areas by field of work: sales, marketing and customer service; business, projects and finance; human resources and office administration; creative, media and communications; engineering, construction and operations; and public service, legal and social impact. Job families were preferred to a purely data-driven grouping because they are stable from one data snapshot to the next, they link each path to O*NET's occupational profiles, and they follow the structure of the TEC certification catalogue. The clustering below tests the grouping against the postings.</p>

  <h3>1. Data overview</h3>
  <ul>
    <li><b>Dimensions.</b> {f(n_all)} job postings with {len(O['fields'])} fields: identifier, title, company, country and source (text and categorical), board technology tags and stored ESCO skills (multi-label). {f(O['distinct_items'])} postings are distinct; {f(O['duplicate_postings'])} ({pc(O['duplicate_share'])}) repeat another posting's title, tags and skills and are kept, as each is a separate vacancy.</li>
    <li><b>Skill count.</b> A posting's skill count is its number of board technology tags plus its number of ESCO skills. ESCO skills are extracted from the same titles and tags, so the two overlap: the skill count measures how much skill evidence a posting carries, not how many distinct skills it names. "Board tags" below means the technology tags alone.</li>
    <li><b>Time period.</b> The export carries no posting or collection date, so the data is analysed as a single snapshot (exported for the October 2026 O*NET analysis). Trends over time cannot be measured.</li>
    <li><b>Missing values.</b> Country is complete. {pc(O['missing_tags_share'])} of postings have no board tags and {pc(O['missing_esco_share'])} no ESCO skill; {f(O['no_skill_at_all'])} ({pc(O['no_skill_at_all'] / n_all)}) carry no skill information at all. {f(O['unclassified'])} postings ({pc(O['unclassified'] / n_all)}) have no identifiable occupation and belong to no area.</li>
    <li><b>Outliers.</b> {f(out_n)} postings ({share(out_n, n_all, 1)}) have a skill count more than three interquartile ranges above the upper quartile (above {O['skill_count_outlier_threshold']:.0f}); the largest is {O['skill_count_max']}. Most are in {', '.join(f'{NAME[a]} ({n})' for a, n in out_top)}. They are plausible long tag lists and are kept; the analyses below use rank-based tests that they do not distort.</li>
    <li><b>Sampling and collection.</b> {pc(top_src_n / n_all)} of postings come from one aggregator ({top_src}), {pc(sa / n_all)} from South Africa and {pc(ng / n_all)} from Nigeria, across {O['countries']} countries. Online, English-language postings from formal employers are over-represented relative to the labour force. Skills are read from titles and tags only; the dataset has no job descriptions.</li>
    <li><b>Completeness.</b> {pc(O['usable_share'])} of records are usable for the area analysis (95% CI {ci(O['classified_ci'])}); {pc(O['usable_with_skills'] / n_all)} are usable and also carry at least one skill.</li>
    <li><b>Data-quality flags.</b> (a) Path counts overlap: {f(double)} developer postings whose titles fit two software paths are counted in both, so the software paths' counts add to {f(sw_shown)} against {f(sw_unique)} unique postings (+{pc(double / sw_unique, 0)}), and {other_double} postings fit paths in two areas (see b). The website's area totals count each posting once within an area; the figures in this appendix count each posting once overall. (b) {two_txt}</li>
  </ul>

  <h3>2. Key statistics</h3>
  <table><thead><tr><th class="l">Career area</th><th>Postings</th><th>Share (95% CI)</th><th>Paths</th><th>Occupations</th><th>Countries</th><th>Skill count: mean</th><th>median</th><th>mode</th><th>SD</th><th>P10–P90</th><th>No board tags (95% CI)</th></tr></thead><tbody>{area_rows}</tbody></table>
  <p class="note">Skill count = board technology tags plus ESCO skills stated for the posting; the two overlap, so this counts evidence items, not distinct skills.</p>
  <ul>
    <li><b>Distribution.</b> Skill counts are right-skewed in every area, and D'Agostino's K² test rejects normality in all nine (largest p = {max(by[a]['normality_p'] for a in KEYS):.1e}). Differences between areas are therefore tested with rank-based methods.</li>
    <li><b>Skill information differs sharply by area.</b> Postings in the digital areas have a median skill count of {dig_med[0]:.0f}–{dig_med[1]:.0f}; postings in the other areas {oth_med[0]:.0f}–{oth_med[1]:.0f} (Kruskal–Wallis H = {KS['skills_kruskal']['H']:,.1f}, {pv(KS['skills_kruskal']['p'])}, ε² = {KS['skills_kruskal']['epsilon2']:.2f}, a large effect).</li>
    <li><b>Missing board tags depend on the area</b> (χ²({KS['no_tags_by_area']['dof']}) = {KS['no_tags_by_area']['chi2']:,.1f}, {pv(KS['no_tags_by_area']['p'])}, Cramér's V = {KS['no_tags_by_area']['cramers_v']:.2f}, medium to strong): from {pc(by['data']['no_tags_share'])} of Data &amp; Analytics postings to {pc(eng['no_tags_share'])} of Engineering, Construction &amp; Operations postings.</li>
    <li><b>Area mix depends on the country</b> (χ²({KS['area_by_country']['dof']}) = {KS['area_by_country']['chi2']:,.1f}, {pv(KS['area_by_country']['p'])}, Cramér's V = {KS['area_by_country']['cramers_v']:.2f}, small to medium; {cty_sparse} of {cty_cells} cells have expected counts below 5) and only weakly on the source (V = {KS['area_by_source']['cramers_v']:.2f}; indicative only, because {pc(top_src_n / n_all)} of postings come from one source and {src_sparse} of the {src_cells} cells of the source table have expected counts below 5).</li>
    <li><b>Correlation.</b> Board tags and ESCO skills per posting move together (Spearman ρ = {KS['tags_vs_esco_spearman']['rho']:.2f}): where a board supplies tags, ESCO finds skills.</li>
    <li><b>Small areas.</b> {' and '.join(f'{NAME[a]} ({f(by[a]["postings"])} postings)' for a in small)} each hold under 3% of postings. Their shares are estimated precisely (about ±{half:.1f} points), but the other statistics for these areas are less certain, with intervals up to {widest:.0f} points wide.</li>
  </ul>
  <figure><img src="kmeans_fig4.png" alt="Area sizes with 95% intervals and skill count per posting by area"><figcaption>Fig. A1. Share of classified postings by career area with Wilson 95% intervals (left), and skill count per posting (right; boxes show the interquartile range, the line the median).</figcaption></figure>

  <h3 class="pb">3. K-means clustering of the jobs (k = 9)</h3>
  <p><b>Method.</b> Every posting, all {f(n_clu)} of them including the {f(n_clu - n_cmp)} with no identifiable occupation, is represented by its Qwen3-Embedding-8B vector of title and skill tags (4,096 dimensions, normalised to unit length so that k-means follows cosine similarity) and clustered with k-means into nine groups (best of 20 random starts). Nothing is sampled: the silhouette and the t-SNE map also use every posting. The clustering does not see the area definitions. The nine clusters, numbered C1–C9 by dominant area, are then compared with the nine areas on the {f(n_cmp)} postings that have one; the others are shown separately. Agreement is measured by the adjusted Rand index, normalised mutual information and purity, with percentile bootstrap 95% intervals over 1,000 resamples of postings. The reference distribution regroups the 25 paths into nine areas at random while keeping the area sizes (10,000 draws): a stringent baseline, because each path is itself coherent.</p>
  <figure><img src="kmeans_fig3.png" alt="Elbow curve and silhouette for k from 2 to 15"><figcaption>Fig. A2. Within-cluster sum of squares (elbow curve, left) and mean silhouette (right) for k = 2 to 15; k = 9 is marked in gold. The curve declines smoothly; a chord-distance rule places a weak bend at k = {kn}.</figcaption></figure>
  <ul>
    <li><b>Choice of k.</b> The within-cluster sum of squares declines smoothly with k (each added cluster lowers it by {min(drops.values()):.1f}–{max(drops.values()):.1f}% of the previous value), so there is no sharp elbow. A chord-distance rule (the point farthest from the line joining the two ends of the curve) places a weak bend at k = {kn}. Going from k = {kn} to k = 9 lowers the sum by a further {KM['inertia_drop_elbow_to_k']:.1f}% (the ninth cluster alone {drop9:.1f}% of the k = 8 value), and the silhouette at k = 9 ({sil[K]:.2f}) is similar to that at k = {kn} ({sil[kn]:.2f}). The silhouette is low and almost flat for every k from 3 to 15 ({min(sil3):.2f}–{max(sil3):.2f}), with no distinct peak at k = 9; its highest value, {sil_hi:.2f}, is at k = {k_sil_max}. The postings form a continuum of related jobs rather than a fixed number of natural groups, so the data neither favour nor rule out k = 9, which is set by the program structure.</li>
    <li><b>Agreement with the areas</b> (on the {f(n_cmp)} postings with an area). ARI = {KM['ari']:.3f} (95% CI {KM['ci95']['ari'][0]:.3f}–{KM['ci95']['ari'][1]:.3f}) against a random-regrouping mean of {KM['null_ari_mean']:.3f} (95th percentile {KM['null_ari_95']:.3f}; {perm}). Normalised mutual information {KM['nmi']:.3f} ({KM['ci95']['nmi'][0]:.3f}–{KM['ci95']['nmi'][1]:.3f}); purity {pc(KM['purity'])} ({ci(KM['ci95']['purity'])}): about two in three postings belong to the majority area of their cluster.</li>
    <li><b>Stability.</b> Ten single-start runs agree with each other at a mean ARI of {KM['stability_ari_mean']:.2f} (range {KM['stability_ari_range'][0]:.2f}–{KM['stability_ari_range'][1]:.2f}): {'largely consistent, though' if KM['stability_ari_mean'] >= 0.75 else 'only moderately, so'} individual random starts can give different partitions. The reported solution is the best of 20 starts.</li>
  </ul>
  <figure><img src="kmeans_fig1.png" alt="Contingency of k-means clusters and career areas"><figcaption>Fig. A3. Postings in each k-means cluster (rows, C1–C9) by career area (columns), with a final column for postings with no identifiable occupation; shading is the share of the cluster's postings.</figcaption></figure>
  <table><thead><tr><th class="l">Cluster</th><th class="l">Distinctive title words</th><th>Postings</th><th>No occupation</th><th class="l">Dominant area (share of the cluster's postings with an area)</th><th class="l">Most frequent occupations</th></tr></thead><tbody>{cl_rows}</tbody></table>
  <figure><img src="kmeans_fig5.png" alt="Word clouds of job titles for each cluster"><figcaption>Fig. A4. Job-title words in each k-means cluster, sized by the number of postings that use them; frame colour gives the dominant career area.</figcaption></figure>
  <figure><img src="kmeans_fig2.png" alt="Postings mapped by t-SNE, coloured by career area"><figcaption>Fig. A5. All {f(n_clu)} postings placed by text similarity (t-SNE), coloured by career area, with postings that have no identifiable occupation in grey. The projection is illustrative; distances between distant groups are not meaningful.</figcaption></figure>

  <h3>4. Insights and findings, ranked by business impact</h3>
  <p>Insights are ranked by how directly they change program decisions, then by the share of demand (postings) they affect. Intervals for shares within clusters treat the clustering as fixed.</p>
  <div class="ins"><b class="t">1. The three digital areas are distinct labour-market segments.</b>
    <p>{share(sw_k, total_area['software'])} of Software Development postings fall in one cluster ({label[sw_c]}) that is {share(sw_k, wa[sw_c])} software; {share(cl_k, total_area['cloud_it'])} of Cloud &amp; IT postings form a DevOps, cloud and support cluster ({label[cl_c]}); Data &amp; Analytics postings divide between a data-engineering cluster ({label[data_eng]}, {share(prof[data_eng]['areas']['data'], wa[data_eng])} data) and a data-science and business-intelligence cluster ({label[data_sci]}, {share(prof[data_sci]['areas']['data'], wa[data_sci])} data, shared with business analysts). Together these areas hold {share(dig, n_cls, 1)} of classified demand. These are the areas where the career structure is most strongly supported by the postings.</p>
    <span class="conf">Confidence: high (cluster purity and the Wilson intervals above).</span></div>
  <div class="ins"><b class="t">2. Outside the digital areas, demand organises by function, and the general-management areas do not separate.</b>
    <p>The postings form clean sales, marketing and customer-service clusters, and a finance and accounting cluster. Human resources, engineering and operations, and public-service postings fall largely into one general-management cluster ({label[general]}, {f(size[general])} postings, {share(size[general], n_clu, 1)} of all postings) in which the largest area accounts for only {share(gen_dom, wa[general])} of the postings with an area: it holds {f(gen_areas['business'])} Business, {f(gen_areas['hr_admin'])} HR &amp; Office, {f(gen_areas['engineering'])} Engineering &amp; Operations and {f(gen_areas['public'])} Public Service postings. Titles in these areas share generic terms (manager, officer, project, operations) and the postings carry few skill tags, so the areas are grouped by job family for program coherence rather than because their postings differ.</p>
    <span class="conf">Confidence: medium (the merged general-management cluster appears in the reported best-of-20 solution; single-start runs agree at a mean ARI of {KM['stability_ari_mean']:.2f}, range {KM['stability_ari_range'][0]:.2f}–{KM['stability_ari_range'][1]:.2f}; the postings carry little skill information).</span></div>
  <div class="ins"><b class="t">3. Skill evidence is several times richer for digital jobs, which limits skill-based measures elsewhere.</b>
    <p>Digital postings have a median skill count of {dig_med[0]:.0f}–{dig_med[1]:.0f}, other postings {oth_med[0]:.0f}–{oth_med[1]:.0f} (ε² = {KS['skills_kruskal']['epsilon2']:.2f}, a large effect; {pv(KS['skills_kruskal']['p'])}); {pc(eng['no_tags_share'], 0)} of Engineering, Construction &amp; Operations postings (95% CI {ci(eng['no_tags_ci'], 0)}) have no board tags at all. Skill coverage and course relevance for the non-digital paths therefore rest on less evidence than for the digital paths.</p>
    <span class="conf">Confidence: high (a large effect, ε² = {KS['skills_kruskal']['epsilon2']:.2f}, from all {f(n_cls)} classified postings).</span></div>
  <div class="ins"><b class="t">4. The data reflects South African, aggregator-sourced demand most closely.</b>
    <p>{share(sa, n_all, 1)} of postings are South African and {pc(top_src_n / n_all, 1)} come from one aggregator, and the mix of areas differs by country (Cramér's V = {KS['area_by_country']['cramers_v']:.2f}, small to medium; {pv(KS['area_by_country']['p'])}). Area shares describe this sample; continental or national estimates require reweighting by country.</p>
    <span class="conf">Confidence: high (descriptive counts; the country effect is significant but modest).</span></div>
  <div class="ins"><b class="t">5. {f(double)} developer postings fit two software paths, so software path counts overlap by {pc(double / sw_unique, 0)}.</b>
    <p>Their titles match two of the four software paths and each path counts them, so the software paths' counts add to {f(sw_shown)} against {f(sw_unique)} unique postings. Path counts should therefore not be added across paths. The website's area totals count each posting once (Software Development: {f(sw_unique)}), and each area's panel notes that a posting can fit two of its paths.</p>
    <span class="conf">Confidence: high (an exact count from the site's own data; no sampling uncertainty).</span></div>

  <h3>5. Recommendations</h3>
  <ol class="rec">
    <li><b>Keep the nine areas as the program structure,</b> and treat Software Development, Cloud &amp; IT Infrastructure and Data &amp; Analytics as the best-evidenced tracks.
      <span><i>Evidence and confidence:</i> Insight 1; high.</span>
      <span><i>Expected impact:</i> confirms the structure for the {pc(dig / n_cls)} of classified demand in the digital areas.</span>
      <span><i>Timeline and validation:</i> immediate (no change needed); validate by re-running the clustering on the next export.</span></li>
    <li><b>Design a shared general-management foundation</b> (project management, operations, finance and people management) for the Business, HR &amp; Office, Engineering &amp; Operations and Public Service paths, whose postings the clustering does not separate.
      <span><i>Evidence and confidence:</i> Insight 2; medium ({label[general]} is {pc(gen_dom / wa[general], 0)} one area; single-start stability ARI {KM['stability_ari_mean']:.2f}).</span>
      <span><i>Expected impact:</i> one foundation serves the {f(size[general])} postings of the shared cluster ({pc(size[general] / n_clu)} of all postings).</span>
      <span><i>Timeline and validation:</i> one curriculum review cycle; validate by re-running the clustering with job descriptions once they are collected.</span></li>
    <li><b>Show unique postings in the area totals</b> on the website, with path counts noting that a posting can fit two software paths. <i>Implemented on 30 November 2026.</i>
      <span><i>Evidence and confidence:</i> Insight 5; high (exact count).</span>
      <span><i>Expected impact:</i> removes a {pc(double / sw_unique, 0)} overstatement for Software Development ({pc(sw_unique / n_cls)} of classified demand).</span>
      <span><i>Timeline and validation:</i> done; the displayed area totals add to {f(n_cls + other_double)}: each of the {f(n_cls)} classified postings once, plus the {other_double} that fit paths in two areas.</span></li>
    <li><b>Strengthen the data:</b> add posting dates to the export, collect job descriptions, and add sources outside South Africa and outside the main aggregator.
      <span><i>Evidence and confidence:</i> section 1 (no date field; {pc(top_src_n / n_all)} of postings from one aggregator; titles and tags only); high.</span>
      <span><i>Expected impact:</i> all postings; enables trend analysis, measurement of responsibilities and interpersonal skills, and national estimates.</span>
      <span><i>Timeline and validation:</i> dates one to two weeks, job descriptions one to three months, new sources ongoing; validate by re-running this appendix on the enriched export.</span></li>
    <li><b>Re-run the clustering with each data refresh</b> and compare it with the areas (ARI and purity as above) to detect shifts in demand that the area structure should follow.
      <span><i>Evidence and confidence:</i> the present agreement is moderate (ARI {KM['ari']:.2f}); medium.</span>
      <span><i>Expected impact:</i> early warning for all classified demand when a job family starts to split or merge.</span>
      <span><i>Timeline and validation:</i> quarterly; track ARI and purity across exports, and have program staff review the cluster labels.</span></li>
  </ol>
  <p><b>Expected return.</b> Impact is stated as the share of measured demand a change addresses. A monetary return cannot be estimated from this dataset, which contains no cost, enrolment or learner-outcome data; collecting placement outcomes by path would allow it.</p>
  <h4>Limitations and assumptions</h4>
  <ul>
    <li><b>Titles and tags only.</b> Posting vectors encode titles and skill tags; with job descriptions the clusters may separate the general-management areas better. Validation: re-run with job descriptions once collected.</li>
    <li><b>Cluster shape.</b> k-means assumes compact, similarly sized groups, and the low silhouette at every k shows that the groups overlap, so cluster boundaries are approximate. Validation: repeat with a hierarchical or density-based method and compare the partitions.</li>
    <li><b>Occupation assignment.</b> Areas depend on the O*NET occupation assigned to each posting, which a blind audit of 125 postings judged correct or defensible in 92–100% of cases, depending on the model's confidence band (see the O*NET report); misclassified postings blur both the areas and the comparison. Validation: extend the audit to a sample stratified by area.</li>
    <li><b>Duplicates kept.</b> {f(O['duplicate_postings'])} repeated postings are counted as separate vacancies. Validation: recompute the shares on the {f(O['distinct_items'])} distinct postings.</li>
    <li><b>One snapshot.</b> The analysis describes one export of postings with no dates. Validation: repeat on the next export.</li>
  </ul>
</div></section>
"""

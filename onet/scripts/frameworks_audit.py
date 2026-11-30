"""Blind audit of ESCO, O*NET and SFIA on the same postings.

prepare  Draw a stratified random sample: 36 distinct postings from each of the nine
         career areas and from the postings with no O*NET occupation (360), excluding
         the SFIA pilot items. For every posting the judges see the title, country and
         board tags, and four labels to rate: the O*NET occupation, the SFIA skill, the
         SFIA level and each ESCO skill. In 10% of postings the O*NET occupation, and in
         another 10% the SFIA skill, is replaced by a random one (decoys the judges are
         not told about), to measure whether they detect wrong labels.
         Writes output/frameworks/audit_sample.json (key: which labels are decoys) and
         judge packets in batches of 30 (packets carry SFIA text: kept in data/sfia/).
analyse  Merge the two judges and the adjudication (audit_judgements.json) and compute
         accuracy with stratum weights, McNemar tests, Cohen's kappa and decoy detection.
"""
from __future__ import annotations

import csv
import json
import math
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy import stats

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from items import evidence, item_key  # noqa: E402
from learning_paths import AREAS, SUBPATHS, in_path  # noqa: E402
from onet_layer import load_occupations  # noqa: E402
from sfia import load as load_sfia  # noqa: E402

OUT = ROOT / "output" / "frameworks"
PACKETS = ROOT / "data" / "sfia" / "audit_packets"      # gitignored: the packets quote SFIA descriptions
SEED = 20261126
PER_STRATUM = 36
BATCH = 30
STRATA = [a for a, _ in AREAS] + ["unclassified"]


def first_sentence(text: str) -> str:
    return text.split(". ")[0].rstrip(".")[:220]


def prepare() -> None:
    OUT.mkdir(parents=True, exist_ok=True); PACKETS.mkdir(parents=True, exist_ok=True)
    occ = load_occupations(); sk, lv = load_sfia()
    onet = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    sfia = {r["item_key"]: r for r in csv.DictReader(open(ROOT / "output" / "sfia" / "decisions.csv"))}
    pilot = {r["item_key"] for f in ("pilot.csv", "pilot_v1.csv") for r in csv.DictReader(open(ROOT / "output" / "sfia" / f))}
    seen, pool = set(), defaultdict(list)
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        tags, esco, _ev = evidence(r)
        k = item_key(" ".join(r["title"].split())[:160], tags, esco)
        if k in seen or k in pilot:
            continue
        seen.add(k)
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
        pool[area].append({"posting_id": r["id"], "item_key": k, "title": " ".join(r["title"].split()), "country": r["country"],
                           "tags": tags[:15], "esco": esco, "onet": code, "sfia": sfia[k]["skill"], "level": sfia[k]["level"], "area": area})
    rnd = random.Random(SEED)
    sample = []
    for a in STRATA:
        sample += rnd.sample(pool[a], PER_STRATUM)
    rnd.shuffle(sample)
    used_occ = sorted({p["onet"] for v in pool.values() for p in v if p["onet"]})
    used_sk = sorted({p["sfia"] for v in pool.values() for p in v if p["sfia"] in sk})
    n = len(sample)
    idx = list(range(n)); rnd.shuffle(idx)
    decoy_onet = {i for i in idx[: n // 10] if sample[i]["onet"]}
    decoy_sfia = {i for i in idx[n // 10: n // 5] if sample[i]["sfia"] in sk}
    key = []
    for i, p in enumerate(sample):
        p["audit_id"] = f"A{i + 1:03d}"
        shown_onet = rnd.choice([c for c in used_occ if c != p["onet"] and c[:2] != p["onet"][:2]]) if i in decoy_onet else p["onet"]
        shown_sfia = rnd.choice([c for c in used_sk if c != p["sfia"] and sk[c].category != sk[p["sfia"]].category]) if i in decoy_sfia else p["sfia"]
        p["shown_onet"], p["shown_sfia"] = shown_onet, shown_sfia
        key.append({k: p[k] for k in ("audit_id", "posting_id", "item_key", "title", "area", "onet", "sfia", "level", "esco", "shown_onet", "shown_sfia")}
                   | {"decoy_onet": i in decoy_onet, "decoy_sfia": i in decoy_sfia})
    json.dump({"seed": SEED, "per_stratum": PER_STRATUM, "strata": STRATA,
               "stratum_population": {a: len(pool[a]) for a in STRATA}, "items": key}, open(OUT / "audit_sample.json", "w"), indent=1)
    level_text = {L.level: f"Level {L.level} ({L.phrase}): {L.essence}" for L in lv}
    batches = []
    for b in range(0, n, BATCH):
        packets = []
        for p in sample[b:b + BATCH]:
            o = p["shown_onet"]; s = p["shown_sfia"]
            packets.append({
                "audit_id": p["audit_id"], "title": p["title"], "country": p["country"], "board_tags": p["tags"],
                "onet_occupation": (f"{occ[o].title}: {first_sentence(occ[o].description)}" if o else "NONE: no O*NET occupation was assigned"),
                "sfia_skill": (f"{sk[s].name} ({s}): {sk[s].overall}" if s in sk else
                               "NONE: judged outside SFIA's scope" if s == "none" else "NOT IDENTIFIABLE: the title was judged to name no job"),
                "sfia_level": level_text.get(int(p["level"]), "none") if str(p["level"]).isdigit() else "none",
                "esco_skills": p["esco"]})
        f = PACKETS / f"batch_{b // BATCH + 1:02d}.json"
        json.dump(packets, open(f, "w"), indent=1, ensure_ascii=False)
        batches.append(str(f))
    json.dump(batches, open(PACKETS / "batches.json", "w"), indent=1)
    print(f"{n} postings in {len(batches)} batches; decoys: O*NET {len(decoy_onet)}, SFIA {len(decoy_sfia)}")
    print("stratum populations:", {a: len(pool[a]) for a in STRATA})


def wilson(k: int, n: int, z: float = 1.96) -> list[float]:
    if not n:
        return [float("nan")] * 2
    p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(c - h, 4), round(c + h, 4)]


ACCEPT = {"correct", "defensible", "none_correct"}


def kappa(a: list, b: list) -> float:
    cats = sorted(set(a) | set(b))
    n = len(a)
    po = sum(x == y for x, y in zip(a, b)) / n
    pe = sum((a.count(c) / n) * (b.count(c) / n) for c in cats)
    return round((po - pe) / (1 - pe), 3) if pe < 1 else 1.0


def analyse() -> None:
    key = json.load(open(OUT / "audit_sample.json"))
    raw = json.load(open(OUT / "audit_judgements.json"))
    pop = key["stratum_population"]
    items = {x["audit_id"]: x for x in key["items"]}
    A, B, ADJ = {}, {}, {}
    for blk in raw:
        for x in (blk.get("a") or {}).get("items", []):
            A[x["audit_id"]] = x
        for x in (blk.get("b") or {}).get("items", []):
            B[x["audit_id"]] = x
        for x in ((blk.get("adj") or {}).get("items") or []):
            ADJ[(x["audit_id"], x["field"])] = x["final"]
    ids = [i for i in items if i in A and i in B]
    rng = np.random.default_rng(SEED)

    def final(i: str, f: str) -> str:
        a, b = A[i][f], B[i][f]
        if f == "sfia_level":
            if a == b:
                return a
            if "cannot_tell" in (a, b):
                return a if b == "cannot_tell" else b
            return ADJ.get((i, f), a if a == "plausible" and b == "plausible" else "disputed")
        if (a in ACCEPT) == (b in ACCEPT):
            return a if a == b else ("defensible" if a in ACCEPT else a)        # agree on acceptability; strict 'correct' needs both
        return ADJ.get((i, f), "disputed")

    rows = []
    for i in ids:
        k = items[i]
        rows.append({"id": i, "area": k["area"], "digital": k["area"] in ("software", "cloud_it", "data"),
                     "decoy_onet": k["decoy_onet"], "decoy_sfia": k["decoy_sfia"], "onet_assigned": bool(k["onet"]),
                     "sfia_assigned": k["sfia"] not in ("none", "not_identifiable"),
                     "onet": final(i, "onet"), "sfia": final(i, "sfia_skill"), "level": final(i, "sfia_level"),
                     "onet_a": A[i]["onet"], "onet_b": B[i]["onet"], "sfia_a": A[i]["sfia_skill"], "sfia_b": B[i]["sfia_skill"],
                     "level_a": A[i]["sfia_level"], "level_b": B[i]["sfia_level"],
                     "esco_a": A[i]["esco"], "esco_b": B[i]["esco"], "adeq_a": A[i]["esco_adequacy"], "adeq_b": B[i]["esco_adequacy"],
                     "n_esco": len(k["esco"])})
    strata = key["strata"]
    n_by = Counter(r["area"] for r in rows)

    def est(sel, ok) -> dict:
        """Proportion over the selected audit rows, raw and weighted to the posting population (stratified bootstrap CI)."""
        rs = [r for r in rows if sel(r)]
        if not rs:
            return {"n": 0}
        k = sum(ok(r) for r in rs)
        by = defaultdict(list)
        for r in rs:
            by[r["area"]].append(1.0 if ok(r) else 0.0)
        w = {h: pop[h] for h in by}
        def wmean(d):
            return sum(w[h] * np.mean(v) for h, v in d.items()) / sum(w[h] for h in d)
        point = wmean(by)
        bs = []
        for _ in range(2000):
            bs.append(wmean({h: rng.choice(v, len(v)) for h, v in by.items()}))
        return {"n": len(rs), "k": int(k), "raw": round(k / len(rs), 4), "wilson": wilson(k, len(rs)),
                "weighted": round(float(point), 4), "weighted_ci": [round(float(np.percentile(bs, 2.5)), 4), round(float(np.percentile(bs, 97.5)), 4)]}

    acc = lambda f: (lambda r: r[f] in ACCEPT)
    strict = lambda f: (lambda r: r[f] in ("correct", "none_correct"))
    res = {"n": len(rows), "per_stratum": dict(n_by)}
    for fw, f, dec in (("O*NET", "onet", "decoy_onet"), ("SFIA", "sfia", "decoy_sfia")):
        real = lambda r, dec=dec: not r[dec]
        res[fw] = {"acceptable": est(real, acc(f)), "strict": est(real, strict(f)),
                   "acceptable_digital": est(lambda r, dec=dec: not r[dec] and r["digital"], acc(f)),
                   "acceptable_other": est(lambda r, dec=dec: not r[dec] and not r["digital"] and r["area"] != "unclassified", acc(f)),
                   "acceptable_unclassified": est(lambda r, dec=dec: not r[dec] and r["area"] == "unclassified", acc(f)),
                   "by_area": {h: est(lambda r, h=h, dec=dec: not r[dec] and r["area"] == h, acc(f)) for h in strata},
                   "decoys_rejected": est(lambda r, dec=dec: r[dec], lambda r, f=f: r[f] not in ACCEPT),
                   "disputed_left": sum(1 for r in rows if r[f] == "disputed")}
    # paired comparison on postings where neither label is a decoy
    pr = [r for r in rows if not r["decoy_onet"] and not r["decoy_sfia"]]
    def mcnemar(rs):
        b = sum(1 for r in rs if r["onet"] in ACCEPT and r["sfia"] not in ACCEPT)
        c = sum(1 for r in rs if r["onet"] not in ACCEPT and r["sfia"] in ACCEPT)
        return {"n": len(rs), "onet_only": b, "sfia_only": c, "p": float(stats.binomtest(b, b + c, .5).pvalue) if b + c else 1.0}
    res["paired"] = {"all": mcnemar(pr), "digital": mcnemar([r for r in pr if r["digital"]]),
                     "other": mcnemar([r for r in pr if not r["digital"] and r["area"] != "unclassified"]),
                     "unclassified": mcnemar([r for r in pr if r["area"] == "unclassified"])}
    lv = [r for r in rows if r["level"] not in ("cannot_tell", "disputed")]
    res["sfia_level"] = {"judged": len(lv), "plausible": est(lambda r: r["level"] not in ("cannot_tell", "disputed"), lambda r: r["level"] == "plausible"),
                         "too_low": sum(r["level"] == "too_low" for r in lv), "too_high": sum(r["level"] == "too_high" for r in lv),
                         "cannot_tell": sum(r["level"] == "cannot_tell" for r in rows)}
    # inter-rater agreement
    three = lambda v: {"none_correct": "correct", "none_wrong": "wrong"}.get(v, v)
    res["kappa"] = {
        "onet_3cat": kappa([three(r["onet_a"]) for r in rows], [three(r["onet_b"]) for r in rows]),
        "onet_accept": kappa([r["onet_a"] in ACCEPT for r in rows], [r["onet_b"] in ACCEPT for r in rows]),
        "sfia_3cat": kappa([three(r["sfia_a"]) for r in rows], [three(r["sfia_b"]) for r in rows]),
        "sfia_accept": kappa([r["sfia_a"] in ACCEPT for r in rows], [r["sfia_b"] in ACCEPT for r in rows]),
        "level_plausible": kappa([r["level_a"] == "plausible" for r in rows if "cannot_tell" not in (r["level_a"], r["level_b"])],
                                 [r["level_b"] == "plausible" for r in rows if "cannot_tell" not in (r["level_a"], r["level_b"])]),
        "agreement_onet_accept": round(float(np.mean([(r["onet_a"] in ACCEPT) == (r["onet_b"] in ACCEPT) for r in rows])), 3),
        "agreement_sfia_accept": round(float(np.mean([(r["sfia_a"] in ACCEPT) == (r["sfia_b"] in ACCEPT) for r in rows])), 3)}
    # ESCO: precision of the extracted skills (posting-cluster bootstrap) and adequacy
    pairs_ab, prec = [], {"a": [], "b": []}
    for r in rows:
        da = {x["skill"].lower(): x["relevant"] for x in r["esco_a"]}; db = {x["skill"].lower(): x["relevant"] for x in r["esco_b"]}
        common = [s for s in da if s in db]
        pairs_ab += [(da[s], db[s]) for s in common]
        for j, d in (("a", da), ("b", db)):
            if d:
                prec[j].append((sum(d.values()), len(d), r["area"]))
    def precision(lst, sel=lambda a: True):
        v = [(k, n) for k, n, a in lst if sel(a)]
        k, n = sum(x for x, _ in v), sum(y for _, y in v)
        bs = [sum(v[i][0] for i in s) / max(1, sum(v[i][1] for i in s)) for s in (rng.integers(0, len(v), len(v)) for _ in range(2000))]
        return {"skills": n, "relevant": k, "precision": round(k / n, 4) if n else None,
                "ci": [round(float(np.percentile(bs, 2.5)), 4), round(float(np.percentile(bs, 97.5)), 4)]}
    dig = lambda a: a in ("software", "cloud_it", "data")
    res["esco"] = {"judge_a": precision(prec["a"]), "judge_b": precision(prec["b"]),
                   "judge_a_digital": precision(prec["a"], dig), "judge_b_digital": precision(prec["b"], dig),
                   "judge_a_other": precision(prec["a"], lambda a: not dig(a)), "judge_b_other": precision(prec["b"], lambda a: not dig(a)),
                   "kappa_relevance": kappa([x for x, _ in pairs_ab], [y for _, y in pairs_ab]), "skills_compared": len(pairs_ab),
                   "adequacy_a": dict(Counter(r["adeq_a"] for r in rows)), "adequacy_b": dict(Counter(r["adeq_b"] for r in rows)),
                   "adequacy_describes": est(lambda r: True, lambda r: r["adeq_a"] == "describes_main_work" and r["adeq_b"] == "describes_main_work"),
                   "adequacy_describes_digital": est(lambda r: r["digital"], lambda r: r["adeq_a"] == "describes_main_work" and r["adeq_b"] == "describes_main_work"),
                   "adequacy_describes_other": est(lambda r: not r["digital"], lambda r: r["adeq_a"] == "describes_main_work" and r["adeq_b"] == "describes_main_work")}
    res["adjudicated"] = len(ADJ)
    json.dump(res, open(OUT / "audit_results.json", "w"), indent=1)
    print(json.dumps({k: v for k, v in res.items() if k not in ("O*NET", "SFIA")}, indent=1)[:3500])
    for fw in ("O*NET", "SFIA"):
        print(fw, {k: res[fw][k] for k in ("acceptable", "strict", "acceptable_digital", "acceptable_other", "acceptable_unclassified", "decoys_rejected", "disputed_left")})


if __name__ == "__main__":
    {"prepare": prepare, "analyse": analyse}[sys.argv[1]]()

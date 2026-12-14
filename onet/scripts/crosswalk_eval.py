"""Recreate the ESCO–O*NET crosswalk evaluation on our data and pipeline.

The ESCO data-science team compared three models by how often the exact match
(and, separately, an exact/broad/narrow/close match) appears in a model's top-K
suggestions, K = 1..10, against human-validated relations
(esco.ec.europa.eu/en/about-esco/data-science-and-esco/crosswalk-between-esco-and-onet).

Here the source is an African job POSTING instead of an O*NET occupation, the
target is an O*NET occupation instead of an ESCO one, and the three models are:

  Model 1  Qwen3-Embedding-8B, cosine similarity, posting TITLE only
  Model 2  Qwen3-Embedding-8B, cosine similarity, title + ESCO skills + board tags
  Model 3  Model 2's top 20 re-ranked by the OpenAI Decisions API (gpt-6-luna),
           ordered by its probability for each option

Evaluation set: N_ITEMS posting items, stratified by SOC major group (as ESCO
stratified its batches), in BATCHES batches. Relations are judged on the POOL —
the union of the three models' top-10 — so no model is scored against a list
built from its own suggestions only. Relation types follow ESCO's guidelines:
exact (same scope), broad (O*NET occupation is broader), narrow (narrower),
close (overlapping, neither contains the other). One reviewer.

Stages (python3 scripts/crosswalk_eval.py <stage>):
  sample   draw the items, write output/crosswalk/eval_items.json
  rank     run the three models, write ranks.json and the labelling pool
  score    read labels.csv, write topk.json
"""
from __future__ import annotations

import csv
import json
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from analyse import MAJOR  # noqa: E402
from items import evidence, item_key  # noqa: E402
from onet_layer import load_occupations  # noqa: E402

OUT = ROOT / "output" / "crosswalk"
OUT.mkdir(parents=True, exist_ok=True)
N_ITEMS, BATCHES, K_MAX, POOL_K, RERANK = 60, 3, 10, 10, 20
SEED = 20261019


def stage_sample():
    rows = {r["posting_id"]: r for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    items = {}
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        tags, esco, _ev = evidence(r)
        title = " ".join(r["title"].split())[:160]
        k = item_key(title, tags, esco)
        if k in items:
            continue
        code = rows[r["id"]]["onet_code"]
        items[k] = {"item_key": k, "title": title, "country": r["country"], "tags": tags, "esco": esco,
                    "stratum": MAJOR.get(code[:2], "Unmapped") if code else "Unmapped"}
    by = defaultdict(list)
    for it in items.values():
        by[it["stratum"]].append(it)
    total = sum(len(v) for v in by.values())
    rng = random.Random(SEED)
    # Proportional allocation, at least one item from every stratum with 20+ items.
    alloc = {s: max(1 if len(v) >= 20 else 0, round(N_ITEMS * len(v) / total)) for s, v in by.items()}
    while sum(alloc.values()) > N_ITEMS:
        alloc[max(alloc, key=alloc.get)] -= 1
    while sum(alloc.values()) < N_ITEMS:
        alloc[max(by, key=lambda s: len(by[s]) / (alloc[s] + 1))] += 1
    sample = []
    for s, n in alloc.items():
        sample += rng.sample(by[s], n)
    rng.shuffle(sample)
    for i, it in enumerate(sample):
        it["id"] = f"X{i + 1:02d}"
        it["batch"] = i * BATCHES // len(sample) + 1
    json.dump(sample, open(OUT / "eval_items.json", "w"), indent=1)
    print(Counter(it["stratum"] for it in sample))


def stage_rank():
    import shortlist as sl
    import decide as dc
    occ = load_occupations()
    items = json.load(open(OUT / "eval_items.json"))
    oz = np.load(ROOT / "data" / "embeddings" / "occupations.npz")
    pz = np.load(ROOT / "data" / "embeddings" / "postings.npz")
    assert str(oz["model"]) == sl.MODEL == str(pz["model"]), "embedding model mismatch"
    codes = list(oz["keys"])
    ov = oz["vectors"]
    pidx = {k: i for i, k in enumerate(pz["keys"])}
    # Model 1: title only — embedded now, same model and instruction as shortlist.py.
    tv = sl.embed([f"Instruct: {sl.TASK}\nQuery: {it['title']}" for it in items])
    ranks = {}
    for it, t in zip(items, tv):
        m1 = [codes[j] for j in np.argsort(-(ov @ t))[:30]]
        m2_all = [codes[j] for j in np.argsort(-(ov @ pz["vectors"][pidx[it["item_key"]]]))[:30]]
        ranks[it["id"]] = {"model1": m1, "model2": m2_all}
    # Model 3: the Decisions API scores Model 2's top 20; its probability orders them.
    def rerank(it):
        opts = ranks[it["id"]]["model2"][:RERANK]
        lines = [f"Job posting title: {it['title']}", f"Country: {it['country']}"]
        tl = list(dict.fromkeys(it["esco"] + it["tags"]))[:15]
        if tl:
            lines.append(f"Skill tags: {', '.join(tl)}")
        d = dc.ask({"model": dc.MODEL, "input": "\n".join(lines), "questions": [{
            "type": "choice", "name": "occupation", "instructions": dc.INSTRUCTIONS,
            "choices": [{"value": c, "description": f"{occ[c].title}: {dc.first_sentence(occ[c].description)}"}
                        for c in opts]}]})
        a = d["answers"][0]
        p = {x["value"]: x["probability"] for x in a.get("probabilities", [])}
        return it["id"], sorted(opts, key=lambda c: -p.get(c, 0)) + ranks[it["id"]]["model2"][RERANK:]
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(8) as ex:
        for i, r in ex.map(rerank, items):
            ranks[i]["model3"] = r
    json.dump(ranks, open(OUT / "ranks.json", "w"), indent=1)
    with open(OUT / "labelling_pool.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "batch", "title", "country", "tags", "onet_code", "onet_title", "relation"])
        for it in items:
            pool = list(dict.fromkeys(c for m in ("model1", "model2", "model3") for c in ranks[it["id"]][m][:POOL_K]))
            for c in sorted(pool):
                w.writerow([it["id"], it["batch"], it["title"], it["country"],
                            ", ".join(list(dict.fromkeys(it["esco"] + it["tags"]))[:8]), c, occ[c].title, ""])
    print("pool rows", sum(1 for _ in open(OUT / "labelling_pool.csv")) - 1)


def stage_score():
    ranks = json.load(open(OUT / "ranks.json"))
    rel = defaultdict(dict)
    for r in csv.DictReader(open(OUT / "labels.csv")):
        if r["relation"]:
            rel[r["id"]][r["onet_code"]] = r["relation"]
    out = {"n_items": len(ranks), "k": list(range(1, K_MAX + 1))}
    for scope, ok in (("exact", {"exact"}), ("exact_broad_narrow_close", {"exact", "broad", "narrow", "close"})):
        eligible = [i for i in ranks if any(v in ok for v in rel[i].values())]
        out[scope] = {"n_items_with_a_match": len(eligible)}
        for m in ("model1", "model2", "model3"):
            out[scope][m] = [round(sum(any(rel[i].get(c) in ok for c in ranks[i][m][:k]) for i in eligible)
                                   / len(eligible), 4) for k in range(1, K_MAX + 1)]
    out["relation_counts"] = Counter(v for d in rel.values() for v in d.values())
    out["items_with_no_match_in_pool"] = [i for i in ranks if not rel[i]]
    json.dump(out, open(OUT / "topk.json", "w"), indent=1)
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    {"sample": stage_sample, "rank": stage_rank, "score": stage_score}[sys.argv[1]]()

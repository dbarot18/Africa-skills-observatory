"""Shortlist O*NET occupations for each posting with qwen3-embedding-8b.

VECTORS RETRIEVE; THEY NEVER DECIDE (rule 16). This step only narrows 1,016
occupations to the K nearest, so the decision model chooses among plausible
options. Whether the shortlist contains the right answer is MEASURED, not
assumed: recall@K against the postings the exact and core title tiers already
identified.

Embeddings run on the ASU gateway (RESEARCH_* in `computer use/.env`). The
model and dimension are stored with the vectors and checked on load: comparing
vectors from two different models raises no error and returns confident,
wrong neighbours.

Outputs (data/, not committed — reproducible from the gateway):
  data/embeddings/occupations.npz   occupation vectors + model + codes
  data/embeddings/postings.npz      one vector per distinct posting item
  data/shortlists.json              item_key -> [code, ...] nearest first
"""
from __future__ import annotations

import csv
import json
import os
import ssl
import sys
import time
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
REPO = ROOT.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from items import evidence, item_key  # noqa: E402
from onet_layer import LayeredMapper, _read, load_occupations  # noqa: E402

MODEL = "qwen3-embedding-8b"
K = 12
EMB = ROOT / "data" / "embeddings"
TASK = "Given a job posting title and its skill tags, retrieve the occupation the job belongs to"

# The ASU gateway settings come from the environment (CI secrets) or, locally, from "computer use/.env".
_ENV_FILE = REPO / "computer use" / ".env"
ENV = {**(dict(l.strip().split("=", 1) for l in open(_ENV_FILE) if "=" in l and not l.lstrip().startswith("#"))
          if _ENV_FILE.exists() else {}),
       **{k: os.environ[k] for k in ("RESEARCH_BASE_URL", "RESEARCH_API_KEY") if os.environ.get(k)}}
import certifi  # noqa: E402
CTX = ssl.create_default_context(cafile=certifi.where())


def embed(texts: list[str], attempt: int = 0) -> np.ndarray:
    body = {"model": MODEL, "input": texts}
    req = urllib.request.Request(ENV["RESEARCH_BASE_URL"].rstrip("/") + "/embeddings", data=json.dumps(body).encode(),
                                 headers={"Authorization": "Bearer " + ENV["RESEARCH_API_KEY"],
                                          "Content-Type": "application/json"})
    try:
        d = json.load(urllib.request.urlopen(req, context=CTX, timeout=300))
    except Exception:
        if attempt >= 4:
            raise
        time.sleep(5 * 2 ** attempt)
        return embed(texts, attempt + 1)
    v = np.array([x["embedding"] for x in sorted(d["data"], key=lambda x: x["index"])], dtype=np.float32)
    return v / np.linalg.norm(v, axis=1, keepdims=True)


def embed_all(texts: list[str], batch: int = 64) -> np.ndarray:
    chunks = [texts[i:i + batch] for i in range(0, len(texts), batch)]
    with ThreadPoolExecutor(6) as ex:
        return np.vstack(list(ex.map(embed, chunks)))


def load(path: Path, keys: list[str]) -> np.ndarray | None:
    if not path.exists():
        return None
    z = np.load(path, allow_pickle=False)
    if str(z["model"]) != MODEL:
        raise SystemExit(f"{path} was built with {z['model']}, not {MODEL}: rebuild it, never mix models")
    if list(z["keys"]) != keys:
        return None
    return z["vectors"]


def occupation_text(o, alts: list[str]) -> str:
    t = o.title
    if alts:
        t += ". Also called: " + "; ".join(alts[:15])
    return t + ". " + o.description


def main() -> None:
    EMB.mkdir(parents=True, exist_ok=True)
    occ = load_occupations()
    alts = defaultdict(list)
    for r in _read("job_titles"):
        if r["Job Title"] not in alts[r["O*NET-SOC Code"]]:
            alts[r["O*NET-SOC Code"]].append(r["Job Title"])
    codes = sorted(occ)
    ov = load(EMB / "occupations.npz", codes)
    if ov is None:
        ov = embed_all([occupation_text(occ[c], alts[c]) for c in codes])
        np.savez(EMB / "occupations.npz", vectors=ov, keys=np.array(codes), model=MODEL)
    print("occupations", ov.shape, flush=True)

    mapper = LayeredMapper(occ)
    items: dict[str, str] = {}
    rule: dict[str, str] = {}
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        tags, esco, ev = evidence(r)
        title = " ".join(r["title"].split())[:160]
        k = item_key(title, tags, esco)
        tag_list = list(dict.fromkeys(esco + tags))[:12]
        items[k] = f"Instruct: {TASK}\nQuery: {title}" + (f" | skills: {', '.join(tag_list)}" if tag_list else "")
        m = mapper.map(r["title"], ev)
        if m.tier in ("exact", "core"):
            rule[k] = m.code
    keys = sorted(items)
    pv = load(EMB / "postings.npz", keys)
    if pv is None:
        pv = embed_all([items[k] for k in keys])
        np.savez(EMB / "postings.npz", vectors=pv, keys=np.array(keys), model=MODEL)
    print("posting items", pv.shape, flush=True)

    sims = pv @ ov.T
    top = np.argsort(-sims, axis=1)[:, :max(K, 30)]
    short = {k: [codes[j] for j in top[i, :K]] for i, k in enumerate(keys)}
    json.dump(short, open(ROOT / "data" / "shortlists.json", "w"))

    # Recall@k of the shortlist against the exact/core title matches.
    idx = {k: i for i, k in enumerate(keys)}
    rec = Counter()
    for k, code in rule.items():
        ranked = [codes[j] for j in top[idx[k]]]
        for kk in (1, 5, 12, 20, 30):
            rec[kk] += code in ranked[:kk]
    out = {"model": MODEL, "dims": int(ov.shape[1]), "K": K, "reference_items": len(rule),
           "recall_at": {kk: round(v / len(rule), 4) for kk, v in sorted(rec.items())}}
    json.dump(out, open(ROOT / "output" / "shortlist_recall.json", "w"), indent=2)
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()

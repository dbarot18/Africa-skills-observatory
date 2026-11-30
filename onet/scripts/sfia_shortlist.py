"""Shortlist SFIA 9 skills for each posting item with qwen3-embedding-8b.

Mirrors shortlist.py (the O*NET shortlist) so the two frameworks are classified
by the same method: vectors only narrow 147 skills to the K nearest, and the
Decisions API chooses (rule 16: vectors retrieve, they never decide). How much
the shortlist costs is measured, not assumed: sfia_decide.py's FULL mode
re-asks a random sample with all 147 skills offered.

Posting items are re-embedded with a skill-retrieval instruction (the O*NET
vectors were built with an occupation-retrieval instruction, and Qwen3 query
vectors depend on it). Model and keys are stored with the vectors and checked
on load.

Outputs (gitignored: they derive from licensed SFIA text):
  data/embeddings/sfia_skills.npz      skill vectors + model + codes
  data/embeddings/sfia_postings.npz    one vector per posting item
  data/sfia_shortlists.json            item_key -> [code, ...] nearest first
"""
from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from items import evidence, item_key  # noqa: E402
from sfia import load as load_sfia  # noqa: E402
from shortlist import MODEL, embed_all, load  # noqa: E402

K = 20
EMB = ROOT / "data" / "embeddings"
TASK = "Given a job posting title and its skill tags, retrieve the professional skill that best describes the main work of the job"


def skill_text(s) -> str:
    return f"{s.name}. {s.category}: {s.subcategory}. {s.overall} {s.guidance[:700]}"


def main() -> None:
    skills, _levels = load_sfia()
    codes = sorted(skills)
    sv = load(EMB / "sfia_skills.npz", codes)
    if sv is None:
        sv = embed_all([skill_text(skills[c]) for c in codes])
        np.savez(EMB / "sfia_skills.npz", vectors=sv, keys=np.array(codes), model=MODEL)
    print("skills", sv.shape, flush=True)
    items = {}
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        tags, esco, _ev = evidence(r)
        title = " ".join(r["title"].split())[:160]
        k = item_key(title, tags, esco)
        tag_list = list(dict.fromkeys(esco + tags))[:12]
        items[k] = f"Instruct: {TASK}\nQuery: {title}" + (f" | skills: {', '.join(tag_list)}" if tag_list else "")
    keys = sorted(items)
    pv = load(EMB / "sfia_postings.npz", keys)
    if pv is None:
        pv = embed_all([items[k] for k in keys])
        np.savez(EMB / "sfia_postings.npz", vectors=pv, keys=np.array(keys), model=MODEL)
    print("posting items", pv.shape, flush=True)
    sims = pv @ sv.T
    top = np.argsort(-sims, axis=1)[:, :K]
    json.dump({k: [codes[j] for j in top[i]] for i, k in enumerate(keys)}, open(ROOT / "data" / "sfia_shortlists.json", "w"))
    print("wrote", len(keys), "shortlists of", K)


if __name__ == "__main__":
    main()

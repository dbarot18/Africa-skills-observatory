"""Server-side data for the learning paths' faculty mode (/learning-paths/faculty in the dashboard).

Written by learning_paths_page.py next to the page, from the same inputs, so that the dashboard
validates, scores and explains changes from exactly what the page shows:

  lib/learning-paths/model.json  the page's data object D (catalogue, paths, relevance scores,
                                 skill-coverage inputs, occupations, rules): version 1's content
                                 and the baseline every later version is applied to
  lib/learning-paths/onet.json   O*NET 31.0 for every occupation with core tasks: title, Job Zone,
                                 the most important core tasks, Hot Technology tools (In Demand first) and In Demand tools;
                                 and each path's occupations (learning_paths_tasks.py's choice)
  lib/learning-paths/vocab.json  the vocabularies an uploaded course is read against, so that its
                                 evidence means what the catalogue's evidence means: the posting
                                 skills (normalised as the postings were), O*NET skills, knowledge
                                 areas and abilities, and in-demand tools; with skill_tree.norm's
                                 synonyms for the dashboard to normalise live skills the same way

O*NET appears in faculty mode as evidence for faculty and the assistant only, never as nodes on
the map (30 Nov 2026 rule: O*NET goes in the score).
"""
from __future__ import annotations

import csv
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output" / "learning_paths"
RAW = ROOT / "data" / "raw" / "db_31_0_csv"
LIB = ROOT.parent / "lib" / "learning-paths"
TOP_TASKS = 6
TOP_TOOLS = 10
TOP_HOT = 15
POSTING_VOCAB = 400        # most requested posting skills offered to the upload reader, plus every path's top 20


def onet_profiles() -> dict:
    from onet_layer import load_occupations
    occ = load_occupations()
    stmt = {(r["O*NET-SOC Code"], r["Task ID"]): r for r in csv.DictReader(open(RAW / "task_statements.csv"))}
    imp = defaultdict(list)
    for r in csv.DictReader(open(RAW / "task_ratings.csv")):
        s = stmt.get((r["O*NET-SOC Code"], r["Task ID"]))
        if r["Scale ID"] == "IM" and s and s["Task Type"] == "Core":
            imp[r["O*NET-SOC Code"]].append((round((float(r["Data Value"]) - 1) / 4 * 100), s["Task"]))
    out = {}
    for code, o in sorted(occ.items()):
        tasks = sorted(imp.get(code, []), key=lambda t: (-t[0], t[1]))
        # Hot Technology tools, those O*NET also flags In Demand first (its employer-demand signal), then by name:
        # an alphabetical cut would keep "AJAX" and drop Power BI for Business Intelligence Analysts
        hot = sorted((ex for ex, (_e, h, _d) in o.software.items() if h), key=lambda ex: (not o.software[ex][2], ex))
        demand = sorted({ex for ex, (_e, _h, d) in o.software.items() if d})
        out[code] = {"title": o.title, "jz": o.job_zone, "tasks": [[i, t] for i, t in tasks[:TOP_TASKS]],
                     "hot": hot[:TOP_HOT], "hot_total": len(hot), "hot_in_demand": sum(1 for ex in hot if o.software[ex][2]),
                     "demand": demand[:TOP_TOOLS], "core_tasks": len(tasks)}
    return out


def vocabularies(data: dict) -> dict:
    from learning_paths_data import ARTIFACTS, NOT_SKILLS
    from onet_layer import load_occupations
    from skill_tree import SYNONYMS, norm
    posts = list(csv.DictReader(open(ROOT / "data" / "postings.csv")))
    cnt = Counter()
    for r in posts:
        raw = [x for x in re.split(r"[,;|]", r["technologies"]) if x.strip()] + [s for s in r["esco_skills"].split("|") if s]
        cnt.update({norm(x) for x in raw if norm(x)})
    skip = NOT_SKILLS | ARTIFACTS
    # ties break by name: Counter.most_common keeps insertion order, which follows set iteration (the hash seed)
    top = [s for s, _c in sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0])) if s not in skip][:POSTING_VOCAB]
    for p in data["paths"]:
        for s, _w in p["cov"]:
            if s not in top:
                top.append(s)
    occ = load_occupations()
    rating = sorted({k for o in occ.values() for k in list(o.skills) + list(o.knowledge)}
                    | {r["Element Name"] for r in csv.DictReader(open(RAW / "abilities.csv")) if r["Scale ID"] == "IM"})
    path_codes = {o["code"] for p in json.load(open(OUT / "task_fit.json"))["paths"].values() for o in p["occupations"]}
    tools = Counter(ex for code in path_codes if code in occ for ex, (_e, _h, d) in occ[code].software.items() if d)
    unstated = sorted({t for c in data["catalog"] for t in c.get("tools", [])} | {t for t, _n in sorted(tools.items(), key=lambda kv: (-kv[1], kv[0]))[:150]})
    return {"posting": [[s, cnt[s]] for s in top], "rating": rating, "unstated": unstated,
            "not_skills": sorted(skip), "synonyms": dict(sorted(SYNONYMS.items())), "postings": len(posts)}


def write_server_data(data: dict) -> None:
    LIB.mkdir(parents=True, exist_ok=True)
    (LIB / "model.json").write_text(json.dumps(data, ensure_ascii=False))
    tf = json.load(open(OUT / "task_fit.json"))
    onet = {"source": data["onetSource"],
            "paths": {k: v["occupations"] for k, v in tf["paths"].items()},
            "occupations": onet_profiles()}
    (LIB / "onet.json").write_text(json.dumps(onet, ensure_ascii=False))
    (LIB / "vocab.json").write_text(json.dumps(vocabularies(data), ensure_ascii=False))
    for f in ("model.json", "onet.json", "vocab.json"):
        print("wrote", LIB / f, (LIB / f).stat().st_size // 1024, "KB")

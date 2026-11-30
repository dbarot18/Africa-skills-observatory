"""Demand evidence for the TEC learning paths, from the layered O*NET mapping.

Each path is defined by the O*NET occupations it prepares for (PATHS). Postings
mapped to those occupations are the path's demand; the skills they state (board
tags + ESCO skills, normalised as in skill_tree.py) are its skill evidence.
Writes output/learning_paths/paths.json.
"""
from __future__ import annotations

import csv
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from onet_layer import load_occupations  # noqa: E402
from skill_tree import norm  # noqa: E402

OUT = ROOT / "output" / "learning_paths"
OUT.mkdir(parents=True, exist_ok=True)

# Path -> O*NET-SOC code prefixes. "43-" excludes customer service (43-4051), which is in Sales.
PATHS = {
    "software": ["15-1252", "15-1254", "15-1253", "15-1251", "15-1255"],
    "cloud_it": ["15-1299.08", "15-1244", "15-1232", "15-1231", "15-1241", "15-1212", "15-1299.05", "11-3021",
                 "15-1211", "15-1242", "15-1299.09"],
    "data": ["15-2051", "15-1243", "15-2041", "15-2031", "15-2099"],
    "sales": ["41-", "11-2022", "11-2021", "11-2011", "11-2032", "43-4051", "13-1161", "27-3031"],
    "business": ["11-1021", "11-1011", "13-1082", "11-3031", "13-1111", "13-1199", "13-2011", "13-2051", "11-9199",
                 "13-2031", "13-2054", "13-2041", "11-3071", "11-3061", "13-1081", "13-1023", "13-1041", "11-9151"],
    "hr_admin": ["13-1071", "11-3121", "43-6011", "43-6014", "11-3012", "43-", "13-1151", "11-3131", "11-3111",
                 "13-1141"],
}
# Not a skill a course teaches: sectors, business models, generic words.
NOT_SKILLS = {"fintech", "saas", "ecommerce", "e commerce systems", "computer technology", "cloud native", "b2b",
              "automation", "api", "rest", "analytics", "data quality", "ai"}
# Extraction artefacts in the postings' ESCO skills, traced to the postings that produce them:
# "service oriented modelling" (marketing, DevOps and sales titles), "computer assisted language
# learning" (AI and call-centre roles), "source"/"rage (digital game creation systems)" (sourcing,
# hotel titles), "blockchain consensus mechanisms" (point-of-sale), UN grade codes ("p 4") and
# job-board category labels. None is a skill the posting asks for.
ARTIFACTS = {"service oriented modelling", "computer assisted language learning", "source (digital game creation systems)",
             "rage (digital game creation systems)", "blockchain consensus mechanisms", "p 4", "duties and responsibilities",
             "management and administration", "administration"}


def path_of(code: str) -> str | None:
    for p, prefixes in PATHS.items():
        for x in prefixes:
            if code.startswith(x) and not (x == "43-" and code.startswith("43-4051")):
                return p
    return None


def main() -> None:
    occ = load_occupations()
    assign = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    by_path = defaultdict(Counter)
    occs = defaultdict(Counter)
    n_path = Counter()
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        code = assign.get(r["id"])
        p = path_of(code) if code else None
        n_path[p or ("unassigned" if code else "unmapped")] += 1
        if not p:
            continue
        occs[p][occ[code].title] += 1
        seen = set()
        for x in [x for x in re.split(r"[,;|]", r["technologies"]) if x.strip()] + [s for s in r["esco_skills"].split("|") if s]:
            s = norm(x)
            if s and s not in NOT_SKILLS and s not in seen:
                seen.add(s)
                by_path[p][s] += 1
    out = {"postings": sum(n_path.values()), "path_postings": dict(n_path), "paths": {}}
    for p in PATHS:
        out["paths"][p] = {"postings": n_path[p], "top_occupations": occs[p].most_common(6),
                           "top_skills": [(s, c, round(c / n_path[p], 3)) for s, c in by_path[p].most_common(12)]}
    json.dump(out, open(OUT / "paths.json", "w"), indent=1)
    for p, d in out["paths"].items():
        print(p, d["postings"], d["top_occupations"][:3])
        print("   ", [(s, f"{sh:.0%}") for s, c, sh in d["top_skills"][:10]])
    print(out["path_postings"])


if __name__ == "__main__":
    main()

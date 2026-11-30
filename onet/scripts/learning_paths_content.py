"""Course content and skill coverage for the learning-paths page.

The paths themselves (catalogue, 0-1 relevance scores, picks) come unchanged
from learning_paths_mix.py. This step adds what each catalogue course actually
teaches, from its TEC course plan (course_data.json, written by
learning_paths_courses.py from the verified course-plan extraction), and the
one figure shown per path:

  skill coverage = share of the path's 20 most requested posting skills,
                   weighted by the share of postings requesting each, that the
                   selected courses teach according to their course plans.

No O*NET data enters coverage. The catalogue is the TEC course folders, and every
course in it has a verified record (mix.json names the records of each course).
Coverage counts the core path: Tier 1, the Tier 2 slots, the main certificate and
the Tier 3 course; the alternative certificate, the trending pick, the optional
career-readiness courses and the coverage electives are extras and do not count.

Writes output/learning_paths/content.json.
"""
from __future__ import annotations

import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from learning_paths import SUBPATHS, in_path  # noqa: E402
from learning_paths_data import ARTIFACTS, NOT_SKILLS  # noqa: E402
from skill_tree import norm  # noqa: E402

OUT = ROOT / "output" / "learning_paths"
TOP_N = 20
LEVEL = {"introduced": 0, "applied": 1, "core": 2}

def main() -> None:
    mix = json.load(open(OUT / "mix.json"))
    cd = json.load(open(OUT / "course_data.json")) if (OUT / "course_data.json").exists() else {"units": [], "stats": {}}
    units = {u["id"]: u for u in cd["units"]}
    PLANS = {c["name"]: c["units"] for c in mix["catalog"]}
    missing = [i for ids in PLANS.values() for i in ids if i not in units]
    assert not missing, f"catalogue courses without a course record: {missing}"

    courses = {}
    for c in mix["catalog"]:
        ids = PLANS[c["name"]]
        got = [units[i] for i in ids if i in units]
        if not ids:
            status = "no-plan"
        elif len(got) < len(ids) or not all(u.get("verified") for u in got):
            status = "pending"
        else:
            status = "verified"
        skills, evidence = {}, {}
        if status == "verified":
            for u in got:
                for s, lv in u["skills"].items():
                    if s not in skills or LEVEL[lv] > LEVEL[skills[s]]:
                        skills[s] = lv
                        evidence[s] = u["evidence"][s]
        if len(got) > 1:      # two plans: each plan becomes a branch whose topics are its modules
            modules = [{"title": u["plan_title"], "topics": [m["title"] for m in u["modules"]]} for u in got]
        else:
            modules = got[0]["modules"] if got else []
        courses[c["name"]] = {
            "status": status, "plans": [u["plan_title"] for u in got], "codes": [u["code"] for u in got],
            "summary": " ".join(u["summary"] for u in got), "effort": "; ".join(u["effort"] for u in got if u.get("effort")),
            "modules": modules, "skills": skills, "evidence": evidence,
            "other": sorted({x for u in got for x in u.get("other", [])})[:12],
            "source": [f for u in got for f in u["source"]],
        }

    # the denominator: each path's 20 most requested posting skills, less non-skills and extraction artefacts
    assign = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    posts = list(csv.DictReader(open(ROOT / "data" / "postings.csv")))
    sk = {}
    for r in posts:
        raw = [x for x in re.split(r"[,;|]", r["technologies"]) if x.strip()] + [s for s in r["esco_skills"].split("|") if s]
        sk[r["id"]] = {norm(x) for x in raw if norm(x)}
    paths, membership = {}, Counter()
    for sp in SUBPATHS:
        mem = [r["id"] for r in posts if in_path(sp, assign.get(r["id"]), r["title"])]
        membership.update(mem)
        cnt = Counter(s for i in mem for s in sk[i])
        top = [(s, round(c / len(mem), 4)) for s, c in cnt.most_common(80) if s not in NOT_SKILLS and s not in ARTIFACTS][:TOP_N]
        p = next(x for x in mix["paths"] if x["key"] == sp["key"])
        CORE = {"orientation", "career", "foundation", "employability"}
        chosen = [x["name"] for t in ("0", "1", "2") for x in p["picks"][t] if x["role"] in CORE]
        chosen += [p["picks"]["3"][0]["name"]] + [x["name"] for x in p["picks"]["3"] if x["role"] == "course"]
        complete = all(courses[n]["status"] != "pending" for n in chosen)
        taught = {s for n in chosen for s in courses[n]["skills"]}
        tot = sum(v for _s, v in top)
        cov = round(sum(v for s, v in top if s in taught) / tot, 4) if complete and tot else None
        paths[sp["key"]] = {"skills": top, "coverage": cov, "complete": complete}

    st = Counter(c["status"] for c in courses.values())
    out = {"courses": courses, "paths": paths,
           "stats": {**cd.get("stats", {}), "in_paths": len(membership),
                     "counted_twice": sum(membership.values()) - len(membership),
                     "catalog_verified": st["verified"], "catalog_pending": st["pending"],
                     "catalog_no_plan": st["no-plan"], "no_plan": [n for n, c in courses.items() if c["status"] == "no-plan"]}}
    json.dump(out, open(OUT / "content.json", "w"), indent=1, ensure_ascii=False)
    print(f"catalogue: {st['verified']} verified · {st['pending']} pending · {st['no-plan']} without a course plan")
    done = [k for k, v in paths.items() if v["complete"]]
    print(f"coverage available for {len(done)} of {len(paths)} paths")
    for k, v in paths.items():
        if v["complete"]:
            print(f"  {k:<12} {v['coverage']:.0%}")


if __name__ == "__main__":
    main()

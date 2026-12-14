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
  lib/learning-paths/profiles.json  what students read about an occupation, for a path faculty added or
                                 gave new jobs (the page embeds the generated paths' own): O*NET's
                                 description, titles also used, knowledge, skills, interests, work
                                 styles and education, with the Job Zone texts

O*NET is never a node on the map (30 Nov 2026 rule: O*NET goes in the score). Since 11 Dec 2026 the
details panel shows students the O*NET profile of a path's main occupations in place of the skill-
coverage figure, which faculty mode alone shows: a selection of what O*NET's own student site, My
Next Move, shows, and nothing O*NET does not state (no wages: those are U.S. BLS figures).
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
# the student profile: what My Next Move shows, cut to what fits a details panel
PROFILE_TASKS, PROFILE_TECH, PROFILE_KNOWLEDGE, PROFILE_SKILLS, PROFILE_STYLES, PROFILE_ALSO = 5, 8, 4, 5, 4, 5
PROFILE_SHARE = 0.15       # a path shows the occupations with at least this share of its postings (up to 3; else its top 3)
INTERESTS = ["Realistic", "Investigative", "Artistic", "Social", "Enterprising", "Conventional"]   # RIASEC, 1.B.1.a-f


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


def _importance(files: list[str]) -> dict[str, list[tuple[float, str]]]:
    """Each occupation's elements with their O*NET importance (IM), leaving out values O*NET recommends suppressing."""
    out = defaultdict(list)
    for f in files:
        for r in csv.DictReader(open(RAW / f)):
            if r["Scale ID"] == "IM" and r["Recommend Suppress"] != "Y":
                out[r["O*NET-SOC Code"]].append((float(r["Data Value"]), r["Element Name"]))
    return out


def student_profiles() -> dict:
    """For every O*NET 31.0 occupation, what students read about it (the rest of the panel's profile, tasks and
    technology, comes from onet_profiles). Each list is in O*NET's own order of importance:
      desc       the occupation's description
      also       titles also used for it: those My Next Move shows, else the first reported
      knowledge  the most important knowledge areas (importance, IM)
      skills     the most important essential and transferable skills (IM, one scale)
      styles     the most distinctive work styles (Distinctiveness Rank 1, 2, ...)
      interests  the first, second and third interest high-points (RIASEC)
      edu        the education level most respondents reported, with its share
    """
    desc = {r["O*NET-SOC Code"]: r["Description"] for r in csv.DictReader(open(RAW / "occupation_data.csv"))}
    shown, reported = defaultdict(list), defaultdict(list)
    for r in csv.DictReader(open(RAW / "sample_of_reported_titles.csv")):
        (shown if r["Shown in My Next Move"] == "Y" else reported)[r["O*NET-SOC Code"]].append(r["Reported Job Title"])
    knowledge = _importance(["knowledge.csv"])
    skills = _importance(["essential_skills.csv", "transferable_skills.csv"])
    styles = defaultdict(list)
    for r in csv.DictReader(open(RAW / "work_styles.csv")):
        if r["Scale ID"] == "DR" and float(r["Data Value"]) > 0:
            styles[r["O*NET-SOC Code"]].append((float(r["Data Value"]), r["Element Name"]))
    high = defaultdict(dict)
    for r in csv.DictReader(open(RAW / "career_interest_types.csv")):
        if r["Scale ID"] == "IH" and float(r["Data Value"]) > 0:
            high[r["O*NET-SOC Code"]][r["Element Name"]] = INTERESTS[int(float(r["Data Value"])) - 1]
    # "First Professional Degree - awarded for completion of a program that: ..." reads as its name
    cats = {r["Category"]: r["Category Description"].split(" - ")[0].strip()
            for r in csv.DictReader(open(RAW / "education_categories.csv")) if r["Scale ID"] == "RL"}
    edu = defaultdict(list)
    for r in csv.DictReader(open(RAW / "education.csv")):
        if r["Scale ID"] == "RL" and r["Recommend Suppress"] != "Y":
            edu[r["O*NET-SOC Code"]].append((float(r["Data Value"]), int(r["Category"])))

    def top(xs: list[tuple[float, str]], k: int) -> list[str]:
        return [n for _v, n in sorted(xs, key=lambda t: (-t[0], t[1]))[:k]]

    out = {}
    for code in sorted(desc):
        e = max(edu.get(code, []), default=None, key=lambda t: (t[0], -t[1]))
        out[code] = {
            "desc": desc[code],
            "also": (shown.get(code) or reported.get(code) or [])[:PROFILE_ALSO],
            "knowledge": top(knowledge.get(code, []), PROFILE_KNOWLEDGE),
            "skills": top(skills.get(code, []), PROFILE_SKILLS),
            "styles": [n for _r, n in sorted(styles.get(code, []))[:PROFILE_STYLES]],
            "interests": [high[code][k] for k in ("First Interest High-Point", "Second Interest High-Point", "Third Interest High-Point")
                          if k in high.get(code, {})],
            "edu": [cats[str(e[1])], round(e[0])] if e and e[0] > 0 else None,
        }
    return out


def job_zones() -> dict:
    """O*NET's Job Zone names and their education sentence (31.0 merges zones 1 and 2 into "Job Zone 1-2")."""
    return {r["Job Zone"]: {"name": r["Name"], "education": r["Education"]} for r in csv.DictReader(open(RAW / "job_zone_reference.csv"))}


def page_profile(code: str, occ: dict, extra: dict) -> dict:
    """One occupation as the details panel shows it: onet_profiles' title, Job Zone, core tasks (most important
    first) and Hot Technology tools (In Demand first), with student_profiles' fields."""
    o = occ[code]
    return {"title": o["title"], "jz": o["jz"], "tasks": [t for _i, t in o["tasks"][:PROFILE_TASKS]], "tech": o["hot"][:PROFILE_TECH], **extra[code]}


def profile_codes(occupations: list[dict], counts: list, postings: int) -> list[str]:
    """The occupations a path's panel describes: of its task-fit occupations (those with O*NET core tasks), the ones
    with at least PROFILE_SHARE of the path's postings (up to 3), else its top 3. A task-fit weight is a share of the
    chosen occupations' postings, not of the path's, so the share comes from the path's own occupation counts.
    The page's profileCodes() applies the same rule to a path faculty added or gave new jobs."""
    n = {t: k for t, k in counts}
    ranked = sorted(occupations, key=lambda o: (-o["weight"], o["code"]))
    big = [o["code"] for o in ranked if postings and n.get(o["title"], 0) / postings >= PROFILE_SHARE][:3]
    return big or [o["code"] for o in ranked[:3]]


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
            "not_skills": sorted(skip), "synonyms": dict(sorted(SYNONYMS.items())), "postings": len(posts),
            "evidence": catalog_evidence()}


def catalog_evidence() -> dict:
    """What each generated catalogue course's relevance rests on, as learning_paths_mix.CATALOG states it: [[kind, keys]]
    (posting skills, O*NET rating elements, unstated O*NET tools, or "outside" for career readiness). The page's catalogue
    keeps only the posting keys ("teaches"), so faculty mode reads this to show a course's full evidence when its record
    is edited, and to send it to learning_paths_score.py unchanged when an edit leaves it as it was."""
    import learning_paths_mix as MX
    return {c["name"]: [[kind, list(keys)] for kind, keys in c["evidence"]] for c in MX.CATALOG}


def write_server_data(data: dict, occ: dict | None = None, extra: dict | None = None) -> None:
    LIB.mkdir(parents=True, exist_ok=True)
    (LIB / "model.json").write_text(json.dumps(data, ensure_ascii=False))
    tf = json.load(open(OUT / "task_fit.json"))
    occ = occ or onet_profiles()
    extra = extra or student_profiles()
    onet = {"source": data["onetSource"],
            "paths": {k: v["occupations"] for k, v in tf["paths"].items()},
            "occupations": occ}
    (LIB / "onet.json").write_text(json.dumps(onet, ensure_ascii=False))
    (LIB / "vocab.json").write_text(json.dumps(vocabularies(data), ensure_ascii=False))
    profiles = {"source": data["onetSource"], "jobZones": job_zones(), "occupations": {c: extra[c] for c in occ if c in extra}}
    (LIB / "profiles.json").write_text(json.dumps(profiles, ensure_ascii=False))
    for f in ("model.json", "onet.json", "vocab.json", "profiles.json"):
        print("wrote", LIB / f, (LIB / f).stat().st_size // 1024, "KB")

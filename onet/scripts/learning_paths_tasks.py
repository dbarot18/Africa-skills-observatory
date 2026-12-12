"""O*NET core-task fit: how directly each TEC course prepares a learner for the core
tasks of each learning path's occupations. It enters every course's 0-1 relevance
score as the "task" evidence (learning_paths_mix.py).

For each path, the occupations that hold its postings (largest first, until they
cover at least COVER of them, at most MAX_OCC; "All Other" catch-alls have no O*NET
tasks and are skipped). For each occupation, its O*NET 31.0 core tasks, the TOP_TASKS
most important, with their importance on O*NET OnLine's 0-100 scale, and its Job
Zone and SVP range. For each course x occupation, one OpenAI Decisions API `score`
question (gpt-6-luna, the model of the O*NET layer) on four levels:

  0  no preparation          the course teaches nothing these tasks need
  1  indirect                a general skill that helps with some tasks, not the tasks
  2  direct, some tasks      teaches how to do one or more of the tasks
  3  direct, core tasks      teaches how to do several of the most important core tasks

fit(course, occupation) = P(direct, core tasks) + 0.5 x P(direct, some tasks), from the
answer's probabilities. Only direct preparation counts: an indirect, general skill is
already credited through O*NET's importance ratings of skills, knowledge and abilities
(the "rating" evidence), and counting it again would lift every course on every path.
A path's task fit for a course = the postings-weighted mean over its occupations.

The orientation and the career-readiness courses are not scored: their place is set
by program design. Answers are cached in output/learning_paths/task_fit.csv; a
re-run sends only missing pairs. Writes output/learning_paths/task_fit.json.
"""
from __future__ import annotations

import csv
import json
import re
import sys
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from learning_paths import SUBPATHS, in_path  # noqa: E402
from learning_paths_mix import CATALOG  # noqa: E402

RAW = ROOT / "data" / "raw" / "db_31_0_csv"
OUT = ROOT / "output" / "learning_paths"
CACHE = OUT / "task_fit.csv"
COVER, MAX_OCC, TOP_TASKS = 0.80, 8, 10
SCORED_KINDS = {"course", "certificate", "t3course"}
LEVEL_WEIGHT = {0: 0.0, 1: 0.0, 2: 0.5, 3: 1.0}   # no preparation, indirect, direct for some tasks, direct for the core
LEVELS = [
    {"label": "No preparation", "description": "The course teaches nothing these tasks need."},
    {"label": "Indirect", "description": "The course builds a general skill that helps with some of these tasks, but does not teach the tasks themselves."},
    {"label": "Direct for some tasks", "description": "The course teaches how to do one or more of these tasks, but not the most important ones."},
    {"label": "Direct for the core tasks", "description": "The course teaches how to do several of the most important core tasks."},
]
INSTRUCTIONS = (
    "How directly does this course prepare a learner to perform this occupation's core tasks? The tasks are "
    "listed with their O*NET importance (0-100); weigh the most important ones most. Judge only from the course's "
    "stated content. A course on a general professional skill (communication, teamwork, goal setting, office "
    "software) is at most 'Indirect' unless the tasks themselves are mainly about that skill. Do not credit a "
    "course for a skill the tasks do not need. A program built around one vendor's platform (for example "
    "Salesforce, ServiceNow or Workday) prepares directly only when this occupation's core tasks are carried out "
    "in that platform; otherwise it is at most 'Indirect'."
)


def fit_of(probs: dict[int, float]) -> float:
    return sum(LEVEL_WEIGHT[k] * v for k, v in probs.items()) / sum(probs.values())


def core_task_codes() -> set[str]:
    return {r["O*NET-SOC Code"] for r in csv.DictReader(open(RAW / "task_statements.csv")) if r["Task Type"] == "Core"}


def occupations_for(codes: Counter, has_tasks: set[str]) -> list[tuple[str, float]]:
    """A path's occupations for the task fit: the most frequent ones with O*NET core tasks, until they cover COVER
    of the path's postings or MAX_OCC are chosen, each weighted by its share of the chosen postings."""
    n = sum(codes.values())
    chosen, cum = [], 0
    for c, k in codes.most_common():
        if c not in has_tasks:
            continue
        chosen.append((c, k))
        cum += k
        if cum / n >= COVER or len(chosen) == MAX_OCC:
            break
    tot = sum(k for _c, k in chosen)
    return [(c, k / tot) for c, k in chosen]


def occupations_by_path() -> dict[str, list[tuple[str, float]]]:
    assign = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    posts = list(csv.DictReader(open(ROOT / "data" / "postings.csv")))
    has_tasks = core_task_codes()
    out = {}
    for sp in SUBPATHS:
        codes = Counter(assign[r["id"]] for r in posts if in_path(sp, assign.get(r["id"]), r["title"]))
        out[sp["key"]] = occupations_for(codes, has_tasks)
    return out


def occupation_text() -> dict[str, str]:
    title = {r["O*NET-SOC Code"]: r["Title"] for r in csv.DictReader(open(RAW / "occupation_data.csv"))}
    jz = {r["O*NET-SOC Code"]: int(r["Job Zone"]) for r in csv.DictReader(open(RAW / "job_zones.csv"))}
    ref = {int(r["Job Zone"]): r for r in csv.DictReader(open(RAW / "job_zone_reference.csv"))}
    stmt = {(r["O*NET-SOC Code"], r["Task ID"]): r for r in csv.DictReader(open(RAW / "task_statements.csv"))}
    imp = defaultdict(list)
    for r in csv.DictReader(open(RAW / "task_ratings.csv")):
        if r["Scale ID"] == "IM" and stmt.get((r["O*NET-SOC Code"], r["Task ID"]), {}).get("Task Type") == "Core":
            imp[r["O*NET-SOC Code"]].append((round((float(r["Data Value"]) - 1) / 4 * 100), stmt[(r["O*NET-SOC Code"], r["Task ID"])]["Task"]))
    out = {}
    for code, tasks in imp.items():
        tasks.sort(key=lambda t: -t[0])
        z = jz.get(code)
        zr = ref.get(z) or ref.get(2) if z else None
        lines = [f"Occupation: {title[code]} (O*NET-SOC {code})"]
        if zr:
            lines.append(f"Typical preparation: {zr['Name']}; SVP range {zr['SVP Range'].strip('()')}.")
        lines.append("Core tasks, with O*NET importance (0-100):")
        lines += [f"- ({i}) {t}" for i, t in tasks[:TOP_TASKS]]
        out[code] = "\n".join(lines)
    return out


def describe_course(c: dict, units: list[dict]) -> str:
    """The text the task-fit question reads for a course: its catalogue line and, per course plan, the plan's summary,
    module titles and the skills the plan teaches. An uploaded course passes its extracted structure as one unit."""
    kind = {"course": f"Tier {c['tier']} course", "certificate": "Tier 3 certificate program", "t3course": "Tier 3 university course"}[c["kind"]]
    lines = [f"Course: {c['name']} ({kind})", f"Description: {c['desc']}."]
    for u in units:
        if u.get("summary"):
            lines.append(f"Content: {u['summary']}")
        mods = [m["title"] for m in u.get("modules", [])][:16]
        if mods:
            lines.append("Modules: " + "; ".join(mods))
        if u.get("skills"):
            lines.append("Skills taught (from the course documents): " + ", ".join(sorted(u["skills"])))
    return "\n".join(lines)


def course_text() -> dict[str, str]:
    units = {u["id"]: u for u in json.load(open(OUT / "course_data.json"))["units"]}
    return {c["name"]: describe_course(c, [units[i] for i in c["units"]]) for c in CATALOG if c["kind"] in SCORED_KINDS}


# The first error, and an authentication error (401/403): once the key is rejected every further question would
# fail the same way, so the rest are skipped instead of sent.
LAST_ERROR: str | None = None
AUTH_ERROR: str | None = None


def api_reason(e: Exception) -> str:
    """The API's own message ("Your API key has expired. ...") when the error carries its JSON body."""
    m = re.search(r'"message":\s*"((?:[^"\\]|\\.)*)"', str(e))
    return (m.group(1) if m else str(e))[:300]


def ask_fit(dec, name: str, code: str, occ_text: str, text: str) -> dict | None:
    """One Decisions API score question: how directly the course prepares for the occupation's core tasks.
    Returns a task_fit.csv row, or None when the question could not be answered."""
    global LAST_ERROR, AUTH_ERROR
    if AUTH_ERROR:
        return None
    payload = {"model": dec.MODEL, "input": occ_text + "\n\n" + text,
               "questions": [{"type": "score", "name": "task_fit", "instructions": INSTRUCTIONS, "levels": LEVELS}]}
    try:
        d = dec.ask(payload)
    except Exception as e:
        LAST_ERROR = LAST_ERROR or api_reason(e)
        if re.search(r"HTTP 40[13]\b", str(e)):
            AUTH_ERROR = AUTH_ERROR or api_reason(e)
        print(f"  failed {name} x {code}: {e}", file=sys.stderr, flush=True)
        return None
    a = next((x for x in d.get("answers", []) if x.get("name") == "task_fit"), {})
    if a.get("type") != "score":
        return None
    probs = {int(p["value"]): p["probability"] for p in a["probabilities"]}
    top = max(probs, key=probs.get)
    return {"course": name, "onet_code": code, "fit": round(fit_of(probs), 4), "level": top, "p_level": round(probs[top], 4),
            "confidence": round(a["confidence"], 4), "probabilities": json.dumps({k: round(v, 4) for k, v in sorted(probs.items())}),
            "model": dec.MODEL, "input_tokens": d.get("usage", {}).get("input_tokens", "")}


FIELDS = ["course", "onet_code", "fit", "level", "p_level", "confidence", "probabilities", "model", "input_tokens"]


def read_cache(path: Path) -> dict[tuple[str, str], dict]:
    if not path.exists():
        return {}
    return {(r["course"], r["onet_code"]): r for r in csv.DictReader(open(path))}


def path_fit(name: str, occs: list[tuple[str, float]], cached: dict, titles: dict[str, str], key: str | None = None) -> dict:
    """A course's core-task fit on one path: the fit on each of the path's occupations, weighted by its share.
    `key` is the course's name in the cache when that differs from its display name (uploaded courses)."""
    k = key or name
    parts = [(code, wt, fit_of({int(a): v for a, v in json.loads(cached[(k, code)]["probabilities"]).items()})) for code, wt in occs]
    return {"fit": round(sum(wt * f for _c, wt, f in parts), 4),
            "by_occupation": [{"code": c, "title": titles[c], "weight": round(wt, 3), "fit": round(f, 3)} for c, wt, f in parts]}


def main() -> None:
    import decide as dec
    if not dec.KEY:
        raise SystemExit("OPENAI_API_KEY is not set")
    paths = occupations_by_path()
    occ_text = occupation_text()
    courses = course_text()
    pairs = sorted({(name, code) for name in courses for occs in paths.values() for code, _w in occs})
    cached = read_cache(CACHE)
    todo = [p for p in pairs if p not in cached]
    print(f"{len(courses)} courses x {len({c for _n, c in pairs})} occupations = {len(pairs)} pairs · {len(cached)} cached · {len(todo)} to score", flush=True)

    def score(pair):
        name, code = pair
        return ask_fit(dec, name, code, occ_text[code], courses[name])

    fields = FIELDS
    t0, done = time.time(), 0
    new = not CACHE.exists()
    with open(CACHE, "a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        if new:
            w.writeheader()
        with ThreadPoolExecutor(dec.WORKERS) as ex:
            for row in ex.map(score, todo):
                if row:
                    w.writerow(row)
                    cached[(row["course"], row["onet_code"])] = row
                done += 1
                if done % 250 == 0:
                    f.flush()
                    print(f"  {done}/{len(todo)} in {time.time() - t0:.0f} s", flush=True)
    missing = [p for p in pairs if p not in cached]
    if missing:
        raise SystemExit(f"{len(missing)} pairs could not be scored; re-run to retry them")
    titles = {r["O*NET-SOC Code"]: r["Title"] for r in csv.DictReader(open(RAW / "occupation_data.csv"))}
    out = {"model": dec.MODEL, "levels": [l["label"] for l in LEVELS], "level_weight": LEVEL_WEIGHT, "cover": COVER, "max_occupations": MAX_OCC, "top_tasks": TOP_TASKS,
           "paths": {}}
    for key, occs in paths.items():
        per_course = {name: path_fit(name, occs, cached, titles) for name in courses}
        out["paths"][key] = {"occupations": [{"code": c, "title": titles[c], "weight": round(wt, 3)} for c, wt in occs], "courses": per_course}
    json.dump(out, open(OUT / "task_fit.json", "w"), indent=1)
    tokens = sum(int(r["input_tokens"] or 0) for r in cached.values())
    print(f"wrote task_fit.json · {len(pairs)} pairs · {tokens / 1e6:.1f}M input tokens in all")


if __name__ == "__main__":
    main()

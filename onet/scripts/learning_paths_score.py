"""Score a course or a learning path for faculty mode, by the same method as the generated paths.

    python3 learning_paths_score.py course < request.json > result.json
    python3 learning_paths_score.py path   < request.json > result.json

The dashboard (lib/learning-paths/scorer.ts) runs this as a background job: an uploaded course
structure, or a path faculty want to add, is scored exactly as learning_paths_mix.py scores the
TEC folders' courses, so its relevance is comparable with every other course on the map:

  posting   share of the path's postings that name a skill the course teaches
  unstated  O*NET In Demand tools, x0.8
  rating    O*NET importance of a skill, knowledge area or ability, rescaled
  task      O*NET core-task fit, asked of the Decisions API (learning_paths_tasks.py)

and the slots are filled by the same quota and lift rules (learning_paths_mix.pick_path).
Task-fit answers for new course x occupation pairs are cached in task_fit_faculty.csv; the
pipeline's own task_fit.csv is read, never written.

Request (JSON on stdin):
  uploads   courses faculty already added (each: name, cacheKey, tier, kind, desc, level,
            evidence [[kind, keys]], tools, unit {summary, modules, skills})
  paths     paths faculty added and have not retired (each: key, area, name, occ, title)
  edited    generated paths whose jobs faculty changed (each: key, occ, title); their rules are changed in
            place, so fallbacks and title exclusions follow them as the dashboard's live counts do
  retired   keys of retired paths, left out of the course means
  course    course mode: the course to score (as an upload)
  replace   course mode: the course is a new structure for a course already in the catalogue (same name);
            it is scored in that course's place
  path      path mode: the path to add (key, area, name, occ [O*NET code prefixes], title regex or null);
            with "edit": true, new jobs for a path that exists, scored in its own place
  taskFit   ask the Decisions API for missing core-task pairs (default true)

Progress goes to stderr as JSON lines {"stage", "done", "total"}; the result to stdout.
Relevance uses the analysis snapshot (data/postings.csv mapped to O*NET 31.0), not live counts.
"""
from __future__ import annotations

import csv
import json
import re
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import learning_paths_mix as M  # noqa: E402
import learning_paths_tasks as T  # noqa: E402
from learning_paths import SUBPATHS  # noqa: E402
from learning_paths_data import ARTIFACTS, NOT_SKILLS  # noqa: E402
from skill_tree import norm  # noqa: E402

FACULTY_CACHE = M.OUT / "task_fit_faculty.csv"
MIN_POSTINGS = 10        # below this a path's relevance figures are noise; the request is refused
CORE_ROLES = {"career", "foundation", "employability", "certificate", "course"}
KINDS = {"course", "certificate", "t3course"}


def progress(stage: str, done: int = 0, total: int = 0) -> None:
    print(json.dumps({"stage": stage, "done": done, "total": total}), file=sys.stderr, flush=True)


def fail(message: str) -> None:
    print(json.dumps({"error": message}))
    sys.exit(2)


def course_spec(c: dict, vocab: set[str]) -> tuple[dict, list[str]]:
    """An uploaded course in the catalogue's own form; returns it and the evidence keys that were dropped."""
    if c.get("kind") not in KINDS:
        fail(f"course kind must be one of {sorted(KINDS)}")
    tier = int(c.get("tier") or 0)
    if (c["kind"] == "course") != (tier in (1, 2)) or tier not in (1, 2, 3):
        fail("a course is Tier 1 or 2; a certificate or Tier 3 course is Tier 3")
    dropped, ev = [], []
    for kind, keys in c.get("evidence") or []:
        if kind == "posting":
            keep = [norm(k) for k in keys if norm(k)]
        elif kind == "rating":
            keep = [k for k in keys if k in vocab]
            dropped += [k for k in keys if k not in vocab]
        elif kind == "unstated":
            keep = [k for k in keys if k]
        else:
            dropped += list(keys)
            continue
        if keep:
            ev.append((kind, keep))
    spec = {"tier": tier, "name": c["name"], "evidence": ev, "units": [], "desc": c.get("desc") or c["name"], "kind": c["kind"],
            "duration": c.get("duration"), "level": c.get("level"),
            "tools": list(c.get("tools") or []) or [k for kind, keys in ev if kind == "unstated" for k in keys]}
    spec["text"] = T.describe_course(spec, [c.get("unit") or {}])
    spec["cacheKey"] = c.get("cacheKey") or c["name"]
    return spec, dropped


def path_rule(p: dict, has_codes: set[str]) -> dict:
    occ = [str(x).strip() for x in p.get("occ") or [] if str(x).strip()]
    if not occ:
        fail("a path needs at least one O*NET occupation code")
    bad = [x for x in occ if not any(c.startswith(x) for c in has_codes)]
    if bad:
        fail(f"no O*NET 31.0 occupation starts with {', '.join(bad)}")
    title = p.get("title") or None
    if title:
        try:
            re.compile(title)
        except re.error as e:
            fail(f"title pattern does not compile: {e}")
    return {"key": p["key"], "area": p["area"], "name": p["name"], "occ": occ, "title": title, "why": p.get("why", ""), "gap": p.get("gap", "")}


def page_scores(scores: dict) -> dict:
    """mix.json's per-course scores in the page's form (learning_paths_page.py)."""
    return {k: [round(v["score"], 2), v["basis"], v["hot"], v["task"], v["task_by"]] for k, v in scores.items()}


def coverage_skills(ctx: dict, mem: list) -> list:
    """The path's 20 most requested posting skills, as learning_paths_content.py computes them (ties by name)."""
    cnt = Counter(s for i, _c in mem for s in ctx["skillsets"][i])
    return [(s, round(c / len(mem), 4)) for s, c in M.most_common(cnt, 80) if s not in NOT_SKILLS and s not in ARTIFACTS][:20]


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode not in ("course", "path"):
        fail("usage: learning_paths_score.py course|path < request.json")
    req = json.load(sys.stdin)
    progress("loading O*NET and the analysis snapshot")
    ctx = M.load_context()
    has_codes = set(ctx["occ"])
    vocab = ctx["vocab"]
    retired = set(req.get("retired") or [])
    edits = {e["key"]: e for e in req.get("edited") or []}
    if mode == "path" and req["path"].get("edit"):
        edits[req["path"]["key"]] = req["path"]
    for i, sp in enumerate(SUBPATHS):
        e = edits.get(sp["key"])
        if not e:
            continue
        if sp.get("fallback"):
            fail(f"{sp['name']} takes the jobs no other path takes; its jobs follow from the other paths")
        r = path_rule({**e, "area": sp["area"], "name": sp["name"]}, has_codes)
        SUBPATHS[i] = {**sp, "occ": r["occ"], "title": r["title"]}

    uploads, notes = [], []
    for u in req.get("uploads") or []:
        spec, dropped = course_spec(u, vocab)
        uploads.append(spec)
    new_course = None
    if mode == "course":
        new_course, dropped = course_spec(req["course"], vocab)
        if dropped:
            notes.append(f"O*NET elements not in O*NET 31.0, ignored: {', '.join(dropped)}")
        names = set(M.NAMES) | {u["name"] for u in uploads}
        if req.get("replace"):
            if new_course["name"] not in names:
                fail(f"there is no course named {new_course['name']!r} to replace")
        elif new_course["name"] in names:
            fail(f"a course named {new_course['name']!r} is already in the catalogue")
    # an upload under a catalogue course's name is that course's newer structure, scored in its place (and in its
    # position, so ties break as they did); other uploads follow the catalogue, as the pipeline orders courses
    by_name = {u["name"]: u for u in uploads}
    if new_course:
        by_name[new_course["name"]] = new_course
    base = set(M.NAMES)
    catalog = [by_name.get(c["name"], c) for c in M.CATALOG] + [u for n, u in by_name.items() if n not in base]
    uploads = [u for u in by_name.values() if u is not new_course]
    added_rules = [path_rule(p, has_codes) for p in req.get("paths") or [] if p.get("key") not in retired]
    new_rule = path_rule(req["path"], has_codes) if mode == "path" else None
    if new_rule and req["path"].get("edit"):
        # new jobs for a path that exists: scored in its own place (a generated rule was changed in place above)
        if new_rule["key"] in retired:
            fail(f"{new_rule['name']} is retired; reinstate it before changing its jobs")
        if new_rule["key"] in {sp["key"] for sp in SUBPATHS}:
            new_rule = next(sp for sp in SUBPATHS if sp["key"] == new_rule["key"])
        elif new_rule["key"] in {r["key"] for r in added_rules}:
            added_rules = [new_rule if r["key"] == new_rule["key"] else r for r in added_rules]
        else:
            fail(f"there is no path {new_rule['key']!r} to change")
    elif new_rule and new_rule["key"] in {r["key"] for r in added_rules}:
        fail(f"a path with key {new_rule['key']!r} already exists")
    elif new_rule and new_rule["key"] in {sp["key"] for sp in SUBPATHS}:
        # re-scoring a generated path (the check that this reproduces mix.json): its own rule, with its fallback and
        # title exclusions, in its own place
        new_rule = next(sp for sp in SUBPATHS if sp["key"] == new_rule["key"])

    # Each path's postings and task-fit occupations. Generated paths keep the snapshot's membership and their order
    # (the course means are summed in path order, as learning_paths_mix.py sums them).
    progress("matching snapshot postings to paths")
    rules = [sp for sp in SUBPATHS if sp["key"] not in retired] + added_rules
    if new_rule and new_rule not in rules:
        rules.append(new_rule)
    mem = {r["key"]: M.members(ctx, r) for r in rules}
    if new_rule and len(mem[new_rule["key"]]) < MIN_POSTINGS:
        fail(f"the rule matches {len(mem[new_rule['key']])} postings in the analysis snapshot; at least {MIN_POSTINGS} are needed to measure relevance")
    for r in added_rules:
        if not mem[r["key"]]:
            mem.pop(r["key"])
            notes.append(f"{r['name']}: no snapshot postings; not scored")
    rules = [r for r in rules if r["key"] in mem]
    has_tasks = T.core_task_codes()
    occs = {r["key"]: T.occupations_for(Counter(c for _i, c in mem[r["key"]]), has_tasks) for r in rules}

    # Core-task fit for every pair not answered yet (new course x every occupation, every course x a new path's).
    pipeline_cache, faculty_cache = T.read_cache(T.CACHE), T.read_cache(FACULTY_CACHE)
    cached = {**pipeline_cache, **faculty_cache}
    scored_kinds = [c for c in catalog if c["kind"] in KINDS]
    key_of = {c["name"]: (c.get("cacheKey") or c["name"]) for c in catalog}
    need = set()
    for r in rules:
        for code, _w in occs[r["key"]]:
            for c in scored_kinds:
                if (key_of[c["name"]], code) not in cached:
                    need.add((c["name"], code))
    task_info = {"pairs": len(need), "asked": 0, "failed": 0, "model": None}
    if need:
        if req.get("taskFit") is False:
            fail(f"{len(need)} core-task pairs are not cached and taskFit is off")
        import decide as dec
        if not dec.KEY:
            fail("OPENAI_API_KEY is not set in onet/.env; the core-task fit cannot be computed")
        task_info["model"] = dec.MODEL
        occ_text = T.occupation_text()
        base_text = T.course_text()
        text = {c["name"]: (c["text"] if "text" in c else base_text[c["name"]]) for c in scored_kinds}
        todo = sorted(need)
        t0, done = time.time(), 0
        progress("asking the Decisions API for core-task fit", 0, len(todo))
        new = not FACULTY_CACHE.exists()
        with open(FACULTY_CACHE, "a", newline="") as f:
            w = csv.DictWriter(f, fieldnames=T.FIELDS)
            if new:
                w.writeheader()
            with ThreadPoolExecutor(dec.WORKERS) as ex:
                for row in ex.map(lambda p: T.ask_fit(dec, key_of[p[0]], p[1], occ_text[p[1]], text[p[0]]), todo):
                    done += 1
                    if row:
                        w.writerow(row)
                        f.flush()
                        cached[(row["course"], row["onet_code"])] = row
                        task_info["asked"] += 1
                    else:
                        task_info["failed"] += 1
                    progress("asking the Decisions API for core-task fit", done, len(todo))
        if task_info["failed"]:
            if T.AUTH_ERROR:
                fail(f"The Decisions API rejected the key in onet/.env ({T.AUTH_ERROR}), so the O*NET core-task fit, one of "
                     "the relevance inputs, cannot be computed. Put a valid OPENAI_API_KEY in onet/.env and score again.")
            fail(f"{task_info['failed']} of {len(todo)} core-task questions failed ({T.LAST_ERROR or 'no reason given'}); "
                 "run the job again to retry them")
        task_info["seconds"] = round(time.time() - t0)

    titles = {r["O*NET-SOC Code"]: r["Title"] for r in csv.DictReader(open(T.RAW / "occupation_data.csv"))}
    progress("scoring")
    paths = []
    for r in rules:
        task = {c["name"]: T.path_fit(c["name"], occs[r["key"]], cached, titles, key_of[c["name"]]) for c in scored_kinds} if occs[r["key"]] else {}
        p = M.score_path(ctx, r, mem[r["key"]], catalog, task)
        p["task_occupations"] = [{"code": c, "title": titles[c], "weight": round(w, 3)} for c, w in occs[r["key"]]]
        paths.append(p)

    names = [c["name"] for c in catalog]
    mean = M.course_means(paths, names)
    by_key = {p["key"]: p for p in paths}
    out = {"mode": mode, "task": task_info, "notes": notes}

    if mode == "course":
        n = new_course["name"]
        out["course"] = n
        out["scores"] = {p["key"]: page_scores({n: p["scores"][n]})[n] for p in paths}
        out["raw"] = {p["key"]: p["scores"][n] for p in paths}
        out["mean"] = round(mean[n], 3)
        out["lift"] = {p["key"]: round(p["scores"][n]["score"] - mean[n], 3) for p in paths}
        # Would the pipeline's pick rules choose it, and in place of what? (the same rules with and without it)
        without = M.course_means(paths, [x for x in names if x != n])
        suggest = []
        for p in paths:
            q = json.loads(json.dumps(p))
            M.pick_path(q, mean, catalog)
            before = json.loads(json.dumps(p))
            M.pick_path(before, without, [c for c in catalog if c["name"] != n])
            for t, xs in q["picks"].items():
                hit = next((x for x in xs if x["name"] == n and x["role"] in CORE_ROLES), None)
                if not hit:
                    continue
                gone = [x["name"] for x in before["picks"][t] if x["role"] in CORE_ROLES and x["name"] not in {y["name"] for y in xs}]
                suggest.append({"path": p["key"], "name": p["name"], "tier": t, "role": hit["role"], "score": p["scores"][n]["score"],
                                "lift": hit["lift"], "replaces": gone[0] if gone else None})
        suggest.sort(key=lambda s: (-s["lift"], -s["score"], s["path"]))
        if not suggest:      # no slot by the pick rules: an elective where it is most distinctive (place_electives' rule)
            best = max(paths, key=lambda p: (round(p["scores"][n]["score"] - mean[n], 3), p["scores"][n]["score"], -paths.index(p)))
            suggest.append({"path": best["key"], "name": best["name"], "tier": str(new_course["tier"]), "role": "elective",
                            "score": best["scores"][n]["score"], "lift": round(best["scores"][n]["score"] - mean[n], 3), "replaces": None})
        out["suggest"] = suggest
    else:
        p = by_key[new_rule["key"]]
        M.pick_path(p, mean, catalog)
        out["path"] = {
            "key": p["key"], "area": p["area"], "name": p["name"], "postings": p["postings"],
            "occupations": p["occupations"][:4], "occupation_codes": p["occupation_codes"][:12],
            "why": p["why"], "gap": p["gap"], "weak": p["weak_certificate"],
            "scores": page_scores(p["scores"]), "raw": p["scores"],
            "picks": {t: [[x["name"], x["role"]] for x in v] for t, v in p["picks"].items()},
            "lift": {t: {x["name"]: x["lift"] for x in v} for t, v in p["picks"].items()},
            "cov": coverage_skills(ctx, mem[p["key"]]),
            "jz": p["job_zone"], "trend": p["trending"], "task_occupations": p["task_occupations"],
            "rule": {"occ": new_rule["occ"], "title": new_rule.get("title")},
        }
    progress("done")
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()

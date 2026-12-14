"""Choose an SFIA 9 skill and level of responsibility for every posting item with
the OpenAI Decisions API — the same model and method as decide.py (O*NET), so the
two frameworks differ only in their content.

One request per item, two independent questions on the same input:
  skill  choice   the SFIA skill most central to the job, from the item's 20 nearest
                  skills (sfia_shortlist.py), plus two escape values:
                    none              the job's main work is outside every offered skill
                    not_identifiable  the title names no job ("Head", "Intern", a company)
  level  score    SFIA level of responsibility, 1 (Follow) to 7 (Set strategy); the API
                  returns a probability for every level and their weighted mean

MODE selects the run; every mode caches its answers and re-sends only what is missing:
  main    every item, shortlist options             -> output/sfia/decisions.csv
  retest  300 random items, requests identical to   -> output/sfia/retest.csv
          main (test-retest reliability)
  full    200 random items with ALL 147 skills      -> output/sfia/full.csv
          offered (what the shortlist costs)
  pilot   40 random items, to inspect before a run  -> output/sfia/pilot.csv
LIMIT=n restricts a run to the first n items (pilots).

SFIA text goes to the Decisions API as option descriptions, as cleared by the user
(ASU-licensed use); the cached outputs hold codes and levels only, never SFIA text.
"""
from __future__ import annotations

import csv
import json
import os
import random
import ssl
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import certifi

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from items import evidence, item_key  # noqa: E402
from sfia import load as load_sfia  # noqa: E402

MODEL = "gpt-6-luna"
URL = "https://api.openai.com/v1/decisions"
WORKERS = 8
MODE = os.environ.get("MODE", "main")
LIMIT = int(os.environ.get("LIMIT", "0") or 0)
OUT = ROOT / "output" / "sfia"
CACHE = OUT / {"main": "decisions.csv", "retest": "retest.csv", "full": "full.csv", "pilot": "pilot.csv"}[MODE]
SAMPLE = {"retest": 300, "full": 200, "pilot": 40}
SEED = 20261125
KEY = dict(l.strip().split("=", 1) for l in open(ROOT / ".env") if "=" in l)["OPENAI_API_KEY"]
CTX = ssl.create_default_context(cafile=certifi.where())

SKILL_INSTRUCTIONS = (
    "Which SFIA professional skill is most central to the work this job posting describes? Judge from the title "
    "first; use the skill tags only to choose between skills the title allows. The posting is from Africa, where "
    "'Officer' and 'Executive' usually mean a professional role rather than a clerk or a chief executive. The "
    "chosen skill must describe the job's MAIN work: a skill that covers only one part of it (for example generic "
    "management or planning for a school head, a factory manager or a building architect) is not enough. Choose "
    "'none' when no offered skill describes the main work (for example nursing, driving, cooking, classroom teaching, "
    "construction or legal practice), and 'not_identifiable' when the title names no job."
)
LEVEL_INSTRUCTIONS = (
    "At which SFIA level of responsibility is this role pitched? Judge from the seniority the title signals "
    "(for example intern, graduate, trainee, junior, assistant, officer, specialist, senior, lead, principal, head, "
    "manager, director, chief) and from the kind of work. When the title signals no seniority, judge from the level "
    "at which that job is typically done."
)


def ask(payload: dict, attempt: int = 0) -> dict:
    req = urllib.request.Request(URL, data=json.dumps(payload).encode(),
                                 headers={"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
    try:
        return json.load(urllib.request.urlopen(req, context=CTX, timeout=120))
    except urllib.error.HTTPError as e:
        if e.code in (429, 500, 502, 503, 504) and attempt < 6:
            time.sleep(2 * 2 ** attempt)
            return ask(payload, attempt + 1)
        raise RuntimeError(f"HTTP {e.code}: {e.read()[:300]!r}")
    except Exception:
        if attempt < 6:
            time.sleep(2 * 2 ** attempt)
            return ask(payload, attempt + 1)
        raise


def request(item, skills, levels, options) -> dict:
    key, title, country, tags, esco = item
    lines = [f"Job posting title: {title}"]
    if country:
        lines.append(f"Country: {country}")
    tag_list = list(dict.fromkeys(esco + tags))[:15]
    if tag_list:
        lines.append(f"Skill tags: {', '.join(tag_list)}")
    choices = [{"value": c, "description": f"{skills[c].name}: {skills[c].overall}"} for c in options]
    choices += [{"value": "none", "description": "The job's main work is not described by any of these skills."},
                {"value": "not_identifiable", "description": "The title names no job (e.g. 'Head', 'Intern', "
                                                             "'Consultant' alone, a company or programme name)."}]
    lv = [{"label": f"Level {L.level}: {L.phrase}", "description": L.essence} for L in levels]
    return {"model": MODEL, "input": "\n".join(lines),
            "questions": [{"type": "choice", "name": "skill", "instructions": SKILL_INSTRUCTIONS, "choices": choices},
                          {"type": "score", "name": "level", "instructions": LEVEL_INSTRUCTIONS, "levels": lv}]}


def decide(item, skills, levels, options) -> list:
    d = ask(request(item, skills, levels, options))
    ans = {a["name"]: a for a in d["answers"]}
    a, b = ans.get("skill", {}), ans.get("level", {})
    row = [item[0], item[1]]
    if a.get("type") == "choice":
        probs = sorted(a["probabilities"], key=lambda p: -p["probability"])
        second = probs[1] if len(probs) > 1 else {"value": "", "probability": 0}
        p_choice = next(p["probability"] for p in probs if p["value"] == a["choice"])
        row += [a["choice"], round(p_choice, 4), round(a["confidence"], 4), second["value"], round(second["probability"], 4)]
    else:
        row += [a.get("type", "missing"), "", "", "", ""]
    if b.get("type") == "score":
        probs = {int(p["value"]) + 1: p["probability"] for p in b["probabilities"]}      # API levels are 0-based
        top = max(probs, key=probs.get)
        row += [round(b["score"] + 1, 4), top, round(probs[top], 4), round(b["confidence"], 4),
                json.dumps({k: round(v, 4) for k, v in sorted(probs.items())})]
    else:
        row += [b.get("type", "missing"), "", "", "", ""]
    return row + [len(options), MODEL, d.get("usage", {}).get("input_tokens", "")]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    skills, levels = load_sfia()
    short = json.load(open(ROOT / "data" / "sfia_shortlists.json"))
    items = {}
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        tags, esco, _ev = evidence(r)
        title = " ".join(r["title"].split())[:160]
        k = item_key(title, tags, esco)
        items.setdefault(k, (k, title, r["country"], tags, esco))
    keys = sorted(items)
    if MODE in SAMPLE:
        keys = sorted(random.Random(SEED + {"retest": 0, "full": 1, "pilot": 2}[MODE]).sample(keys, SAMPLE[MODE]))
    done = {r["item_key"] for r in csv.DictReader(open(CACHE))} if CACHE.exists() else set()
    todo = [k for k in keys if k not in done]
    if LIMIT:
        todo = todo[:LIMIT]
    print(f"mode={MODE}: {len(done)} cached, {len(todo)} to decide", flush=True)
    opts = (lambda k: sorted(skills)) if MODE == "full" else (lambda k: short[k])
    new = not CACHE.exists()
    f = open(CACHE, "a", newline="")
    w = csv.writer(f)
    if new:
        w.writerow(["item_key", "title", "skill", "p_skill", "skill_confidence", "skill_second", "p_second",
                    "level_score", "level", "p_level", "level_confidence", "level_probs", "n_options", "model",
                    "input_tokens"])
    n = 0
    with ThreadPoolExecutor(WORKERS) as ex:
        for row in ex.map(lambda k: decide(items[k], skills, levels, opts(k)), todo):
            w.writerow(row)
            n += 1
            if n % 250 == 0:
                f.flush()
                print(f"{n}/{len(todo)}", flush=True)
    f.close()
    print("done", n)


if __name__ == "__main__":
    main()

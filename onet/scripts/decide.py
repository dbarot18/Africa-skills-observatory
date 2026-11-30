"""Choose an O*NET occupation for every posting with the OpenAI Decisions API.

Each distinct posting item (title + tags) is one `choice` question whose options
are the 20 occupations nearest to it by embedding (scripts/shortlist.py) plus
any candidates the title rules already found, and two escape values:

  none             none of the offered occupations fits
  not_identifiable the title names no occupation ("Head", "Intern", a company)

The model can only return a value we supplied, and it returns a probability for
every option and a confidence. Nothing here accepts or rejects an answer: the
threshold is set in analyse.py from measured agreement with the exact/core title
matches, never chosen by hand.

Answers are cached in output/decisions.csv and committed, because a re-run is
not guaranteed to reproduce them. A re-run only sends items the cache lacks.
"""
from __future__ import annotations

import csv
import json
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
from onet_layer import LayeredMapper, load_occupations  # noqa: E402

MODEL = "gpt-6-luna"
URL = "https://api.openai.com/v1/decisions"
N_OPTIONS = 20
WORKERS = 8
import os  # noqa: E402

# CALIBRATION=1 re-asks the exact-title items with the embedding shortlist ONLY.
# In the main run their title-rule code is always among the options, which the
# leftover postings never get; calibrating on that would flatter the model.
CALIBRATION = os.environ.get("CALIBRATION") == "1"
CACHE = ROOT / "output" / ("decisions_calibration.csv" if CALIBRATION else "decisions.csv")
# The key comes from the environment (CI secrets) or, locally, from onet/.env.
_ENV_FILE = ROOT / ".env"
KEY = os.environ.get("OPENAI_API_KEY") or (dict(l.strip().split("=", 1) for l in open(_ENV_FILE) if "=" in l)
                                           .get("OPENAI_API_KEY", "") if _ENV_FILE.exists() else "")
CTX = ssl.create_default_context(cafile=certifi.where())

INSTRUCTIONS = (
    "Which occupation is this job posting for? Judge from the title first; use the skill tags only to choose "
    "between occupations the title allows. The posting is from Africa, where 'Officer' and 'Executive' usually "
    "mean a professional role rather than a clerk or a chief executive. Choose 'not_identifiable' when the title "
    "names no occupation, and 'none' when it names one that is not offered."
)


def first_sentence(text: str) -> str:
    return text.split(". ")[0].rstrip(".")[:180]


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


def decide(item, occ) -> list:
    key, title, country, tags, esco, options = item
    lines = [f"Job posting title: {title}"]
    if country:
        lines.append(f"Country: {country}")
    tag_list = list(dict.fromkeys(esco + tags))[:15]
    if tag_list:
        lines.append(f"Skill tags: {', '.join(tag_list)}")
    choices = [{"value": c, "description": f"{occ[c].title}: {first_sentence(occ[c].description)}"} for c in options]
    choices += [{"value": "none", "description": "The title names an occupation, but none of these fits it."},
                {"value": "not_identifiable", "description": "The title names no occupation (e.g. 'Head', 'Intern', "
                                                             "'Consultant' alone, a company or programme name)."}]
    d = ask({"model": MODEL, "input": "\n".join(lines),
             "questions": [{"type": "choice", "name": "occupation", "instructions": INSTRUCTIONS, "choices": choices}]})
    a = d["answers"][0]
    if a["type"] != "choice":
        return [key, title, a["type"], "", "", "", "", MODEL, d.get("usage", {}).get("input_tokens", "")]
    probs = sorted(a["probabilities"], key=lambda p: -p["probability"])
    second = probs[1] if len(probs) > 1 else {"value": "", "probability": 0}
    p_choice = next(p["probability"] for p in probs if p["value"] == a["choice"])
    return [key, title, a["choice"], round(p_choice, 4), round(a["confidence"], 4), second["value"],
            round(second["probability"], 4), MODEL, d.get("usage", {}).get("input_tokens", "")]


def main() -> None:
    occ = load_occupations()
    mapper = LayeredMapper(occ)
    short = json.load(open(ROOT / "data" / "shortlists.json"))
    done = {r["item_key"] for r in csv.DictReader(open(CACHE))} if CACHE.exists() else set()
    items = {}
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        tags, esco, ev = evidence(r)
        title = " ".join(r["title"].split())[:160]
        k = item_key(title, tags, esco)
        if k in done or k in items:
            continue
        m = mapper.map(r["title"], ev)
        if CALIBRATION and m.tier != "exact":
            continue
        lexical = [] if CALIBRATION else [c for c in ([m.code] if m.code else []) + list(m.candidates) if c in occ]
        options = list(dict.fromkeys(lexical + short[k]))[:N_OPTIONS + len(lexical)]
        items[k] = (k, title, r["country"], tags, esco, options)
    todo = list(items.values())
    print(f"{len(done)} cached, {len(todo)} to decide", flush=True)
    new = not CACHE.exists()
    f = open(CACHE, "a", newline="")
    w = csv.writer(f)
    if new:
        w.writerow(["item_key", "title", "choice", "p_choice", "confidence", "second", "p_second", "model",
                    "input_tokens"])
    n = 0
    with ThreadPoolExecutor(WORKERS) as ex:
        for row in ex.map(lambda it: decide(it, occ), todo):
            w.writerow(row)
            n += 1
            if n % 500 == 0:
                f.flush()
                print(f"{n}/{len(todo)}", flush=True)
    f.close()
    print("done")


if __name__ == "__main__":
    main()

"""What each TEC course teaches, from its own course plan.

Input: output/learning_paths/course_extraction_raw.json, the result of the
tec-course-data workflow (one extraction agent per course, then one adversarial
verifier per course). This script applies the verifier's verdicts and then
checks every surviving claim mechanically:

  1. the skill must be a term of the demand vocabulary (the postings' skills);
  2. the quoted evidence must occur in the cited source file, after normalising
     whitespace, quotation marks and dashes only (no paraphrase survives).

A claim that fails either check is dropped and listed in `rejected`, with the
reason. Writes output/learning_paths/course_data.json.

The source files are plain-text conversions of the course documents (course
plans, certificate pages), made by the conversion step of the same run; their
root is given by COURSE_TEXT (defaults to the path recorded in the raw file).
"""
from __future__ import annotations

import json
import os
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output" / "learning_paths"
RAW = json.load(open(OUT / "course_extraction_raw.json"))
# Courses added from the folders on 30 Nov 2026, and amendments to the original
# records (official certificate names; SCM 516 moved out of the Business
# Intelligence Certificate). The original extraction file is left untouched.
ADDED_PATH = OUT / "course_extraction_added.json"
ADDED = json.load(open(ADDED_PATH)) if ADDED_PATH.exists() else {"results": [], "amend": {}}


def amended_results() -> list[dict]:
    out = []
    for block in RAW["results"]:
        block = json.loads(json.dumps(block))
        fix = ADDED["amend"].get(block["unit"]["id"])
        if fix:
            u, ex, ver = block["unit"], block.get("extract"), block.get("verify")
            u["title"] = fix.get("title", u["title"])
            u["files"] = [f for f in u["files"] if f not in fix.get("drop_files", [])]
            if u.get("members"):
                u["members"] = [m for m in u["members"] if m.get("code") not in fix.get("drop_members", [])]
            if ex:
                ex["modules"] = [m for m in ex["modules"] if m["title"] not in fix.get("drop_modules", [])]
                ex["skills"] = [c for c in ex["skills"] if c["skill"] not in fix.get("drop_skills", [])]
                ex["onet_skills"] = [o for o in ex["onet_skills"] if o["file"] not in fix.get("drop_files", [])]
                ex["tools"] = [t for t in ex["tools"] if t["file"] not in fix.get("drop_files", [])]
            if ver is not None and fix.get("add_skills"):
                ver["additions"] = ver.get("additions", []) + fix["add_skills"]
            if fix.get("why"):
                u["note"] = (u.get("note", "") + " " + fix["why"]).strip()
        out.append(block)
    return out + ADDED["results"]
TEXT_ROOT = Path(os.environ.get("COURSE_TEXT", ROOT / "data" / "course_text"))   # scripts/learning_paths_convert.py
VOCAB = {v["skill"] for v in json.load(open(OUT / "vocab.json"))}

TRANS = str.maketrans({"‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
                       "“": '"', "”": '"', "„": '"', "″": '"',
                       "–": "-", "—": "-", "‒": "-", "−": "-", " ": " ",
                       "…": "...", "•": " ", "●": " ", "": " ", "\t": " "})


def normal(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).translate(TRANS)
    return re.sub(r"\s+", " ", s).strip().lower()


_cache: dict[str, str] = {}


def source(path: str) -> str | None:
    if path not in _cache:
        p = TEXT_ROOT / path
        _cache[path] = normal(p.read_text(errors="ignore")) if p.is_file() else None
    return _cache[path]


def quote_ok(quote: str, path: str, files: list[str]) -> tuple[bool, str]:
    """The quote must occur in the cited file; a citation of a sibling file of the
    same course is accepted when the quote occurs there (the agent cited the wrong
    file of the right course)."""
    q = normal(quote).strip(" .;:,\"'")
    q = re.sub(r"\s*\.\.\.\s*", " ... ", q)
    parts = [x.strip() for x in q.split(" ... ") if x.strip()]
    if not parts or sum(len(x) for x in parts) < 12:
        return False, "quote too short to verify"
    candidates = [path] + [f for f in files if f != path]
    for f in candidates:
        text = source(f)
        if text is None:
            continue
        if all(x in text for x in parts):
            return True, f
    if source(path) is None:
        return False, f"cited file not found: {path}"
    return False, "quote not found in the cited file"


def main() -> None:
    units, rejected = [], []
    proposed = kept = 0
    docs = set()
    for block in amended_results():
        u, ex, ver = block["unit"], block.get("extract"), block.get("verify")
        files = [f for f in u["files"]]
        if u.get("transcripts"):
            files += [str(p.relative_to(TEXT_ROOT)) for p in sorted((TEXT_ROOT / u["transcripts"]).glob("*.txt"))]
        docs.update(f for f in u["files"])
        if not ex:
            rejected.append({"unit": u["id"], "skill": None, "reason": "extraction failed"})
            continue
        verdict = {v["skill"]: v for v in (ver or {}).get("skill_verdicts", [])}
        skills, evidence = {}, {}

        def consider(skill, quote, path, level, origin):
            nonlocal kept
            if skill not in VOCAB:
                rejected.append({"unit": u["id"], "skill": skill, "reason": f"{origin}: not a vocabulary term"})
                return
            ok, where = quote_ok(quote, path, files)
            if not ok:
                rejected.append({"unit": u["id"], "skill": skill, "reason": f"{origin}: {where}", "quote": quote, "file": path})
                return
            if skill not in skills:
                kept += 1
            skills[skill] = level
            evidence[skill] = [quote.strip(), where]

        for c in ex["skills"]:
            proposed += 1
            v = verdict.get(c["skill"])
            if ver is None:
                rejected.append({"unit": u["id"], "skill": c["skill"], "reason": "no verifier verdict (verifier failed)"})
                continue
            if v is None or not v["keep"]:
                rejected.append({"unit": u["id"], "skill": c["skill"], "reason": "verifier: " + (v["reason"] if v else "no verdict"), "quote": c["evidence"]})
                continue
            level = c["level"] if v.get("corrected_level", "unchanged") == "unchanged" else v["corrected_level"]
            consider(c["skill"], c["evidence"], c["file"], level, "extraction")
        for a in (ver or {}).get("additions", []):
            proposed += 1
            consider(a["skill"], a["evidence"], a["file"], a["level"], "verifier addition")

        keep_onet = {v["skill"] for v in (ver or {}).get("onet_verdicts", []) if v["keep"]}
        keep_tool = {v["tool"] for v in (ver or {}).get("tool_verdicts", []) if v["keep"]}
        onet = sorted({o["skill"] for o in ex["onet_skills"] if o["skill"] in keep_onet and quote_ok(o["evidence"], o["file"], files)[0]})
        tools = sorted({t["tool"] for t in ex["tools"] if t["tool"] in keep_tool and quote_ok(t["evidence"], t["file"], files)[0]})
        units.append({
            "id": u["id"], "tier": u["tier"], "kind": u.get("kind", "course"), "name": u["title"],
            "plan_title": ex["title"], "code": ex["code"], "summary": ex["summary"], "effort": ex["effort"],
            "modules": ex["modules"], "skills": skills, "evidence": evidence, "onet_skills": onet, "tools": tools,
            "other": ex["other_skills"][:12], "source": u["files"], "old_name": u.get("old"),
            "members": u.get("members"), "notes": ex["notes"], "module_issues": (ver or {}).get("module_issues", ""),
            "status": u.get("note", ""), "verified": ver is not None,
        })
    stats = {"documents": len(docs), "courses_read": len(units), "courses_verified": sum(u["verified"] for u in units),
             "claims_proposed": proposed, "claims_kept": kept, "rejected": len(rejected)}
    json.dump({"units": units, "stats": stats, "rejected": rejected, "inventory": RAW.get("inventory")},
              open(OUT / "course_data.json", "w"), indent=1, ensure_ascii=False)
    reasons = Counter(r["reason"].split(":")[0] for r in rejected)
    print(f"{len(units)} courses · {proposed} skill claims proposed · {kept} kept · {len(rejected)} rejected {dict(reasons)}")
    for u in units:
        print(f"  T{u['tier']} {u['id']:<10} {u['name'][:48]:<48} {len(u['skills']):>3} skills  {len(u['modules']):>2} modules")


if __name__ == "__main__":
    sys.exit(main())

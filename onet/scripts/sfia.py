"""SFIA 9 (Skills Framework for the Information Age), read from the licensed workbook.

SFIA is the intellectual property of the SFIA Foundation and is used here under
the user's SFIA licence, for ASU-internal research. Its text must not be
redistributed: the workbook lives in data/sfia/ (gitignored), and nothing this
project commits or publishes may carry SFIA descriptions — outputs hold skill
codes, names and levels only.

The workbook (sfia-9_current-standard_en_US_*.xlsx) has 147 skills in six
categories, each defined at one or more of seven levels of responsibility.
"""
from __future__ import annotations

import glob
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
XLSX = Path(os.environ.get("SFIA_XLSX") or sorted(glob.glob(str(ROOT / "data" / "sfia" / "sfia-9_*.xlsx")))[-1])


@dataclass
class Skill:
    code: str
    name: str
    category: str
    subcategory: str
    overall: str
    guidance: str
    levels: list[int]
    level_text: dict[int, str] = field(default_factory=dict)


@dataclass
class Level:
    level: int
    phrase: str
    essence: str


def _clean(s) -> str:
    return re.sub(r"\s+", " ", str(s or "").replace("\xa0", " ")).strip()


def load() -> tuple[dict[str, Skill], list[Level]]:
    wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
    rows = list(wb["Skills"].iter_rows(values_only=True))
    head = [_clean(h) for h in rows[0]]
    col = {h: i for i, h in enumerate(head) if h}
    lvl_cols = {n: col[f"Level {n} description"] for n in range(1, 8) if f"Level {n} description" in col}
    skills = {}
    for r in rows[1:]:
        code = _clean(r[col["Code"]])
        if not code:
            continue
        lt = {n: _clean(r[i]) for n, i in lvl_cols.items() if _clean(r[i])}
        skills[code] = Skill(code=code, name=_clean(r[col["Skill"]]), category=_clean(r[col["Category"]]),
                             subcategory=_clean(r[col["Subcategory"]]), overall=_clean(r[col["Overall description"]]),
                             guidance=_clean(r[col["Guidance notes"]]), levels=sorted(lt), level_text=lt)
    lr = [[_clean(c) for c in r] for r in wb["Levels of responsibility"].iter_rows(values_only=True) if any(r)]
    by = {r[0]: r[1:] for r in lr}
    levels = []
    for n in range(1, 8):
        ess = by.get("Essence of the level", [""] * 7)[n - 1].replace("Essence of the level:", "").strip()
        levels.append(Level(level=n, phrase=by.get("Guiding phrase", [""] * 7)[n - 1], essence=ess))
    return skills, levels


if __name__ == "__main__":
    s, lv = load()
    print(len(s), "skills;", len(lv), "levels")
    import statistics
    print("overall description words: median", statistics.median(len(x.overall.split()) for x in s.values()),
          "max", max(len(x.overall.split()) for x in s.values()))
    for L in lv:
        print(L.level, L.phrase, "|", L.essence[:90])

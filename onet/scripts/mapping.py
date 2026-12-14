"""The two mappings compared in the report, defined in one place.

  before  title rules only (exact, core) — the first report's 34% layer.

  after   ESCO as the base, O*NET on top. For every posting the Decisions API
          (gpt-6-luna, scripts/decide.py) chooses an O*NET occupation from:
            * the 20 occupations nearest the posting by embedding, and
            * every candidate the title rules found (exact, core, ambiguous,
              ESCO-resolved, contained),
          given the posting's title, country, ESCO skills and board tags.
          Its answer is used when its confidence is at or above THRESHOLD.
          Below that, the title rules stand where they matched; otherwise the
          posting stays unidentified, with the reason recorded.

Why the model leads and the rules follow: in a blind head-to-head audit of 60
postings where the two disagreed (output/audit/head_to_head_*), the exact-title
rule was wrong on 20 and the model on none. The rule fails where O*NET's own
title lists mislead it — "Project Manager" -> Architectural and Engineering
Managers, "UI/UX Designer" -> Software Quality Assurance Analysts. Agreement with
the rules therefore cannot calibrate the model; that attempt is recorded in
calibration_against_rules (agreement 53-73%) and was abandoned for this reason.

THRESHOLD is set from a confidence-banded human audit of the model on postings
NO title rule matched (output/audit/layered_tiers.csv, tier "decision"): the
lowest band whose acceptable rate reaches the exact tier's audited 87.5%. It is
a measured value written here, and the audit that produced it is committed.

The head_evidence tier in onet_layer is not used: its spot checks mapped
"Project Coordinator" to Chemical Engineers.

Select with MAPPING=before|after; outputs go to output/<mapping>/.
"""
from __future__ import annotations

import csv
import os
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from items import evidence, item_key  # noqa: E402
from onet_layer import LayeredMapper, Match, TitleMapper, load_occupations

ROOT = Path(__file__).resolve().parent.parent
VARIANT = os.environ.get("MAPPING", "after")
assert VARIANT in ("before", "after"), VARIANT
OUT = ROOT / "output" / VARIANT
RULE_TIERS = ("exact", "core", "esco_resolved", "contained")
# Measured 2026-10-19 (output/audit/layered_tiers.csv + decision_bands_key.json),
# 25 postings per band, acceptable = correct or defensible:
#   >=0.95  96%   0.80-0.95  96%   0.60-0.80  96%   0.40-0.60  100%   <0.40  92%
# Every band reaches the exact tier's 87.5%, so the lowest qualifying threshold
# is 0: confidence orders precision (correct falls from 60% to 36%) but not
# acceptability. Excluding the <0.40 band instead would drop 403 postings.
THRESHOLD = 0.0
GRID = [round(0.30 + 0.05 * i, 2) for i in range(14)]


@dataclass
class Decision:
    choice: str
    confidence: float
    p_choice: float


@lru_cache(maxsize=2)
def decisions(name: str = "decisions.csv") -> dict[str, Decision]:
    out = {}
    for r in csv.DictReader(open(ROOT / "output" / name)):
        if r["confidence"]:
            out[r["item_key"]] = Decision(r["choice"], float(r["confidence"]), float(r["p_choice"]))
    return out


def agreement_with_rules(staged) -> list[dict]:
    """The abandoned calibration: agreement with exact-title matches by threshold,
    from the run in which those items saw the embedding shortlist only."""
    cal = decisions("decisions_calibration.csv")
    ref = [(cal[k], m.code) for _r, k, m in staged if m.tier == "exact" and k in cal]
    table = []
    for t in GRID:
        kept = [(d, c) for d, c in ref if d.confidence >= t]
        table.append({"threshold": t, "reference_items": len(ref), "kept": len(kept),
                      "agreement": round(sum(d.choice == c for d, c in kept) / len(kept), 4) if kept else None})
    return table


@lru_cache(maxsize=1)
def stage() -> list[tuple[dict, str, Match]]:
    occ = load_occupations()
    mapper = LayeredMapper(occ)
    out = []
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        tags, esco, ev = evidence(r)
        out.append((r, item_key(" ".join(r["title"].split())[:160], tags, esco), mapper.map(r["title"], ev)))
    return out


@lru_cache(maxsize=1)
def assign_all(threshold: float | None = None) -> tuple[list[dict], dict]:
    """Every posting with its Match under the selected mapping, plus metadata."""
    occ = load_occupations()
    if VARIANT == "before":
        mapper = TitleMapper(occ)
        return [{**r, "match": mapper.map(r["title"])} for r in csv.DictReader(open(ROOT / "data" / "postings.csv"))], \
            {"variant": "before"}

    threshold = THRESHOLD if threshold is None else threshold
    if threshold is None:
        raise SystemExit("THRESHOLD is not set: run the banded audit (scripts/audit_sample.py) first")
    staged = stage()
    dec = decisions()
    out, reasons, source = [], Counter(), Counter()
    for r, k, m in staged:
        d = dec.get(k)
        rule = m if m.tier in RULE_TIERS else None
        if d and d.choice in occ and d.confidence >= threshold:
            agrees = rule is not None and rule.code == d.choice
            source["decision (agrees with title rule)" if agrees else
                   "decision (overrides title rule)" if rule else "decision (no title rule)"] += 1
            m2 = Match("decision", d.choice, occ[d.choice].title, rule.tier if rule else None, d.confidence)
        elif rule:
            source[f"title rule, model did not assign ({rule.tier})"] += 1
            m2 = rule
        else:
            why = "no_decision" if d is None else d.choice if d.choice in ("none", "not_identifiable") else "below_threshold"
            reasons[why] += 1
            m2 = Match("unmapped", None, None, None, d.confidence if d else None)
        out.append({**r, "match": m2, "item_key": k})
    meta = {"variant": "after", "decision_threshold": threshold, "assignment_source": dict(source),
            "unidentified_reasons": dict(reasons), "calibration_against_rules": agreement_with_rules(staged)}
    return out, meta

"""A posting as the classifiers see it: title + board tags + stored ESCO skills.

Postings with the same title, tags and ESCO skills are one ITEM, classified once
(10,512 postings are 10,134 items). Shared by shortlist.py, decide.py and
mapping.py so the three agree on what an item is.
"""
from __future__ import annotations

import re

from onet_layer import _tokens


def item_key(title: str, tags: list[str], esco: list[str]) -> str:
    return " | ".join([" ".join(title.split()).lower(), ",".join(sorted(tags))[:300], ",".join(sorted(esco))])


def evidence(r) -> tuple[list[str], list[str], set[str]]:
    """Board tags, ESCO skills, and their tokens as a set (the ESCO evidence)."""
    tags = [t.strip() for t in re.split(r"[,;|]", r["technologies"]) if t.strip()]
    esco = [s for s in r["esco_skills"].split("|") if s]
    ev = set(_tokens(" ".join([t.replace("-", " ") for t in tags] + esco)))
    return tags, esco, ev

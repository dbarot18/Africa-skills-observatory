"""
The O*NET layer: map a job-posting title to an O*NET-SOC occupation.

Matching is lexical and deterministic on purpose. This project's standing rule
is that resolving an entity by its NAME is where nearest-neighbour similarity
does the most damage — "cloud" resolving to some arbitrary cloud-flavoured
skill is worse than resolving to nothing. The same holds for job titles: an
embedding will happily put "Sales Manager" near "Sales Representative" and
report it with confidence. So every match here is explainable from the strings
alone, every match records which tier produced it, and a title that clears no
tier stays UNMAPPED rather than being forced into its nearest guess.

MEASURED PRECISION (hand audit, 40 random postings per tier, 2026-10-19,
output/mapping_audit_sample.csv):

  exact  87.5% acceptable, 12.5% wrong
  core   90.0% acceptable, 10.0% wrong
  token  62.5% acceptable, 37.5% wrong   -> OFF by default

The token tier stays in the code so the audit can be reproduced, but it is not
used: wrong a third of the time, with errors like "Support Officer" -> Military
Special and Tactical Operations Leaders and every "Backend Engineer" -> Engineers,
All Other. A smaller layer that is right beats a larger one that is not.

Tiers, tried in order:

  exact  the cleaned title is one of O*NET's known titles
  core   exact once seniority and employment-type words are removed
  token  IDF-weighted word overlap >= TOKEN_THRESHOLD, the O*NET title must
         cover >= TOKEN_RECALL of the posting's own weighted words, and the
         title's HEAD NOUN (its last content word, e.g. "accountant", "driver")
         must be the O*NET title's head too — so neither a shared modifier nor a
         dropped distinctive word can carry a match

An O*NET title can belong to several occupations — "Data Analyst" is listed
under eight. Those are resolved only by O*NET's own evidence, in order:

  1. the occupation whose PRIMARY title it is
  2. the occupation O*NET attests it for from the most SOURCES
     (job_titles.csv "Source(s)": incumbent surveys, employer postings, ...)
  3. among those still tied, the one listing it as a REPORTED title

If several remain, the match is AMBIGUOUS and excluded from occupation-level
figures rather than settled by picking one.

A SPECIALTY occupation (code not ending .00, e.g. 11-9199.10 Wind Energy
Development Managers) is only allowed when the posting contains the words that
distinguish it. O*NET lists "Business Development Manager" under that specialty
alone; without this guard every BDM in the sample became a wind-energy manager.
"""
from __future__ import annotations

import csv
import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

ONET_DIR = Path(__file__).resolve().parent.parent / "data" / "raw" / "db_31_0_csv"
TOKEN_THRESHOLD = 0.62
# Share of the POSTING'S own weighted words the O*NET title must contain. The
# overlap score alone accepted "business manager" for "business development
# manager" — and so filed 103 business-development roles as agents of artists
# and athletes — because it never asked whether the posting's distinctive word
# had been dropped.
TOKEN_RECALL = 0.80

# Words that describe the contract or seniority, never the occupation.
SENIORITY = {
    "senior", "sr", "junior", "jr", "lead", "principal", "intern", "internship",
    "trainee", "graduate", "entry", "level", "mid", "experienced",
    "i", "ii", "iii", "iv", "1", "2", "3", "remote", "hybrid", "contract",
    "contractor", "temporary", "temp", "fulltime", "parttime", "urgent", "urgently", "needed", "wanted", "vacancy", "x2", "x3",
    "freelance", "volunteer", "new", "national", "international",
}
STOP = {"and", "or", "of", "the", "for", "in", "to", "a", "an", "with", "on", "&"}

# Words any occupation title may contain; they never distinguish a specialty.
GENERIC_HEADS = {"manager", "managers", "specialist", "specialists", "worker", "workers",
                 "officer", "officers", "engineer", "engineers", "analyst", "analysts",
                 "technician", "technicians", "operator", "operators", "all", "other",
                 "except", "director", "directors", "assistant", "assistants"}

# Plurals are folded only where O*NET itself has the singular, so "teachers"
# becomes "teacher" but "sales" never becomes "sale" (O*NET has no "sale").
_PLURAL = re.compile(r"(?<=[a-z]{3})s$")


def _tokens(text: str) -> list[str]:
    return [t for t in re.sub(r"[^a-z0-9+#]+", " ", text.lower()).split() if t]


def clean_title(raw: str) -> list[str]:
    """Return candidate cleaned forms of a posting title, most specific first.

    Board titles carry the employer and location: "Driver at MOE Business
    Limited", "Senior Project Accountant - Grants and Sub-Grantee Financial
    Management". The occupation is almost always the first segment.
    """
    text = (raw or "").replace("\n", " ").strip().lower()
    text = re.split(r"\s+at\s+", text, maxsplit=1)[0]          # "... at Company"
    first = re.split(r"\s[-–—|/]\s|\(|,|:|;", text, maxsplit=1)[0]
    out = []
    for form in (first, text):
        toks = [t for t in _tokens(form) if t not in STOP]
        if toks and " ".join(toks) not in out:
            out.append(" ".join(toks))
    return out


# Removed as PHRASES, never word by word: stripping "full" on its own turned
# "Senior Full Stack Developer" into "stack developer", which matches nothing.
CONTRACT_PHRASES = re.compile(r"\b(full|part)\s+time\b")


def strip_seniority(form: str) -> str:
    form = CONTRACT_PHRASES.sub(" ", form)
    return " ".join(t for t in form.split() if t not in SENIORITY)


@dataclass
class Occupation:
    code: str
    title: str
    description: str = ""
    job_zone: int | None = None
    # element name -> importance (1-5), for skills / knowledge / work styles
    skills: dict[str, float] = field(default_factory=dict)
    knowledge: dict[str, float] = field(default_factory=dict)
    # workplace example -> (element name, hot, in_demand)
    software: dict[str, tuple[str, bool, bool]] = field(default_factory=dict)
    work_context: dict[str, float] = field(default_factory=dict)
    tasks: list[str] = field(default_factory=list)


def _read(name: str):
    with open(ONET_DIR / f"{name}.csv", newline="", encoding="utf-8") as f:
        yield from csv.DictReader(f)


def _importance(rows) -> dict[str, dict[str, float]]:
    """Importance ratings (scale IM, 1-5), skipping values O*NET itself flags
    for suppression — those have too little data behind them to publish."""
    out: dict[str, dict[str, float]] = defaultdict(dict)
    for r in rows:
        if r["Scale ID"] == "IM" and r.get("Recommend Suppress", "N") != "Y":
            out[r["O*NET-SOC Code"]][r["Element Name"]] = float(r["Data Value"])
    return out


def load_occupations() -> dict[str, Occupation]:
    occ = {r["O*NET-SOC Code"]: Occupation(r["O*NET-SOC Code"], r["Title"], r["Description"])
           for r in _read("occupation_data")}
    for r in _read("job_zones"):
        if r["O*NET-SOC Code"] in occ:
            occ[r["O*NET-SOC Code"]].job_zone = int(r["Job Zone"])
    # O*NET 31.0 splits skills into "essential" (basic, 2.A) and
    # "transferable" (cross-functional, 2.B); together they are the classic 35.
    for name in ("essential_skills", "transferable_skills"):
        for code, vals in _importance(_read(name)).items():
            if code in occ:
                occ[code].skills.update(vals)
    for code, vals in _importance(_read("knowledge")).items():
        if code in occ:
            occ[code].knowledge.update(vals)
    for r in _read("software_skills"):
        if r["O*NET-SOC Code"] in occ:
            occ[r["O*NET-SOC Code"]].software[r["Workplace Example"]] = (
                r["Element Name"], r["Hot Technology"] == "Y", r["In Demand"] == "Y")
    for r in _read("work_context"):
        # "CX" is the 1-5 context rating; the category breakdowns are not needed.
        if r["Scale ID"] == "CX" and r["O*NET-SOC Code"] in occ and r.get("Recommend Suppress", "N") != "Y":
            occ[r["O*NET-SOC Code"]].work_context[r["Element Name"]] = float(r["Data Value"])
    for r in _read("task_statements"):
        if r["O*NET-SOC Code"] in occ and r["Task Type"] == "Core":
            occ[r["O*NET-SOC Code"]].tasks.append(r["Task"])
    return occ


@dataclass
class Match:
    tier: str                 # exact | core | token | ambiguous | unmapped
    code: str | None
    onet_title: str | None
    matched_on: str | None    # the O*NET title string that produced the match
    score: float | None
    candidates: tuple[str, ...] = ()


class TitleMapper:
    def __init__(self, occ: dict[str, Occupation], token_recall: float = TOKEN_RECALL,
                 use_token_tier: bool = False):
        self.occ = occ
        self.token_recall = token_recall
        self.use_token_tier = use_token_tier
        index: dict[str, set[str]] = defaultdict(set)
        primary: dict[str, set[str]] = defaultdict(set)
        reported: dict[str, set[str]] = defaultdict(set)
        for code, o in occ.items():
            for form in clean_title(o.title)[:1]:
                index[form].add(code); primary[form].add(code)
        sources: dict[str, Counter] = defaultdict(Counter)
        for r in _read("job_titles"):
            n_src = len([x for x in (r.get("Source(s)") or "").split(",") if x.strip()]) or 1
            for col in ("Job Title", "Short Title"):
                if r.get(col):
                    for form in clean_title(r[col])[:1]:
                        index[form].add(r["O*NET-SOC Code"])
                        sources[form][r["O*NET-SOC Code"]] = max(sources[form][r["O*NET-SOC Code"]], n_src)
        for r in _read("sample_of_reported_titles"):
            for form in clean_title(r["Reported Job Title"])[:1]:
                index[form].add(r["O*NET-SOC Code"]); reported[form].add(r["O*NET-SOC Code"])

        # Fold a plural whenever its singular is also an O*NET word. Applied to
        # both sides identically, so it can only make equal things equal.
        # (An earlier version skipped words whose PLURAL was also in the
        # vocabulary — i.e. every primary title, since O*NET names occupations
        # in the plural — so "Data Scientist" never matched "Data Scientists".)
        vocab = {t for k in index for t in k.split()}
        self._sing = lambda t: t[:-1] if (_PLURAL.search(t) and t[:-1] in vocab) else t
        self.index = {self._norm(k): v for k, v in index.items()}
        self.primary = {self._norm(k): v for k, v in primary.items()}
        self.reported = {self._norm(k): v for k, v in reported.items()}
        self.sources = defaultdict(Counter)
        for k, v in sources.items():
            self.sources[self._norm(k)].update(v)
        # Distinguishing words of each specialty: its primary title minus the
        # generic occupational words that any title might share.
        self.primary_tokens = {code: set(self._norm(clean_title(o.title)[0]).split())
                               for code, o in occ.items()}

        # IDF over O*NET titles, so "manager" counts for little and
        # "anaesthesiologist" for a lot.
        df = Counter(t for k in self.index for t in set(k.split()))
        n = len(self.index)
        self.idf = {t: math.log((n + 1) / (c + 1)) + 1 for t, c in df.items()}
        self.by_head: dict[str, list[str]] = defaultdict(list)
        for k in self.index:
            for t in set(k.split()):
                self.by_head[t].append(k)

    def _norm(self, form: str) -> str:
        return " ".join(self._sing(t) for t in form.split())

    def _resolve(self, key: str, posting: set[str]) -> tuple[str | None, tuple[str, ...]]:
        codes = set(self.index[key])
        key_tokens = set(key.split())
        # Specialty guard: drop a .xx specialty whose distinguishing words the
        # posting never mentions.
        for code in list(codes):
            if not code.endswith(".00"):
                distinguishing = self.primary_tokens[code] - key_tokens - GENERIC_HEADS
                if distinguishing and not (distinguishing & posting):
                    codes.discard(code)
        if not codes:
            return None, ()
        if len(codes) == 1:
            return next(iter(codes)), tuple(codes)
        prim = self.primary.get(key, set()) & codes
        if len(prim) == 1:
            return next(iter(prim)), tuple(sorted(codes))
        src = self.sources.get(key, Counter())
        top = max(src.get(c, 0) for c in codes)
        best = {c for c in codes if src.get(c, 0) == top}
        if len(best) == 1:
            return next(iter(best)), tuple(sorted(codes))
        rep = self.reported.get(key, set()) & best
        if len(rep) == 1:
            return next(iter(rep)), tuple(sorted(codes))
        return None, tuple(sorted(codes))

    def _recall(self, posting: set[str], key: set[str]) -> float:
        w = lambda s: sum(self.idf.get(t, 1.0) for t in s)
        return w(posting & key) / w(posting) if posting else 0.0

    def _weighted_overlap(self, a: set[str], b: set[str]) -> float:
        w = lambda s: sum(self.idf.get(t, 1.0) for t in s)
        return w(a & b) / w(a | b) if a | b else 0.0

    def map(self, raw_title: str) -> Match:
        forms = [self._norm(f) for f in clean_title(raw_title)]
        if not forms:
            return Match("unmapped", None, None, None, None)
        posting = {t for f in forms for t in f.split()}
        for tier, variants in (("exact", forms), ("core", [self._norm(strip_seniority(f)) for f in forms])):
            for f in variants:
                if f in self.index:
                    code, cands = self._resolve(f, posting)
                    if code is None and cands:
                        return Match("ambiguous", None, None, f, 1.0, cands)
                    if code:
                        return Match(tier, code, self.occ[code].title, f, 1.0, cands)
                    # Every candidate was a specialty the posting does not
                    # describe; keep looking rather than force one.

        if not self.use_token_tier:
            return Match("unmapped", None, None, None, None)
        core = self._norm(strip_seniority(forms[0]))
        toks = core.split()
        if not toks:
            return Match("unmapped", None, None, None, None)
        head = toks[-1]
        scored = []
        for key in self.by_head.get(head, []):
            ktoks = key.split()
            # The head noun must be the head of the O*NET title too, not merely
            # present somewhere in it ("sales manager" vs "manager of sales").
            if ktoks[-1] != head:
                continue
            if self._recall(set(toks), set(ktoks)) < self.token_recall:
                continue
            scored.append((self._weighted_overlap(set(toks), set(ktoks)), key))
        for score, key in sorted(scored, reverse=True):
            if score < TOKEN_THRESHOLD:
                break
            code, cands = self._resolve(key, posting)
            if code is None and cands:
                return Match("ambiguous", None, None, key, round(score, 3), cands)
            if code:
                return Match("token", code, self.occ[code].title, key, round(score, 3), cands)
        best = max(scored, default=(None, None))
        return Match("unmapped", None, None, best[1], round(best[0], 3) if best[0] else None)


# ── ESCO as the base, O*NET on top ───────────────────────────────────────────
#
# The title tiers above identify a third of postings. LayeredMapper adds three
# tiers that use what ESCO already found in the posting — its skill tags and the
# board's technology tags — as EVIDENCE for choosing among O*NET occupations the
# title has already narrowed down. ESCO never names the occupation by itself;
# Fig. 4 measured that it cannot (macro-F1 0.31). It only breaks ties the title
# leaves open, and each tier's accuracy is audited separately.
#
#   esco_resolved  the title is an O*NET title shared by several occupations;
#                  the posting's ESCO evidence matches one profile clearly best
#   contained      the longest O*NET title (2+ words) that ENDS the posting
#                  title: "cloud data engineer" -> "data engineer"
#   head_evidence  no O*NET title fits, so the candidates are every occupation
#                  with a title sharing the posting's head noun ("engineer"),
#                  and ESCO evidence must pick one by a wider margin
#
# A posting with no evidence, or evidence that does not separate candidates,
# stays unmapped. Forcing a guess would turn an unknown into a wrong answer.

# Scores are sums of IDF weights (see LayeredMapper.score), so margins are
# RATIOS: the winner must beat the runner-up by this factor.
EVIDENCE_RATIO = 1.25        # esco_resolved / contained
HEAD_EVIDENCE_RATIO = 1.5    # head_evidence: the candidate pool is large, so demand more
MIN_SCORE = 2.0


class LayeredMapper(TitleMapper):
    def __init__(self, occ: dict[str, Occupation], **kw):
        super().__init__(occ, **kw)
        title_vocab = {t for code, o in occ.items() for t in _tokens(o.title)}
        first = Counter(_tokens(ex)[0] for o in occ.values() for ex in o.software if _tokens(ex))
        vendors = {w for w, c in first.items() if c >= 8}
        self.profile: dict[str, list[frozenset[str]]] = {}
        for code, o in occ.items():
            items = []
            names = list(o.software) + [k for k, v in o.knowledge.items() if v >= 3.5]
            for name in names:
                aliases = []
                full = [t for t in _tokens(name) if t not in STOP]
                if full:
                    aliases.append(frozenset(full))
                if len(full) > 1 and full[0] in vendors:
                    aliases.append(frozenset(full[1:]))
                aliases += [frozenset([w.lower()]) for w in re.findall(r"\b[A-Z][A-Z0-9#+]{1,}\b", name)]
                # A one-word alias that is also a job-title word ("office",
                # "word", "project") would credit every office manager.
                aliases = [a for a in aliases if not (len(a) == 1 and next(iter(a)) in title_vocab)]
                if aliases:
                    items.append(aliases)
            self.profile[code] = items
        # Count each distinct alias once per occupation, weighted by how few
        # occupations list it. Counting software ITEMS let one evidence word
        # ("sql") score once per SQL product, so occupations with long software
        # lists won on size alone: "Backend Developer" became Database Architects.
        self.aliases = {code: {a for item in items for a in item} for code, items in self.profile.items()}
        df = Counter(a for al in self.aliases.values() for a in al)
        n_occ = len(occ)
        self.alias_idf = {a: math.log(n_occ / c) for a, c in df.items()}
        self.by_final: dict[str, set[str]] = defaultdict(set)
        for key, codes in self.index.items():
            toks = key.split()
            if len(toks) >= 2:
                self.by_final[toks[-1]].update(codes)

    def score(self, code: str, evidence: set[str]) -> float:
        return sum(self.alias_idf[a] for a in self.aliases.get(code, ()) if a <= evidence)

    def _pick(self, codes, evidence, ratio, min_score=MIN_SCORE):
        if not evidence or not codes:
            return None, 0.0
        scored = sorted(((self.score(c, evidence), c) for c in codes), reverse=True)
        top = scored[0][0]
        second = scored[1][0] if len(scored) > 1 else 0.0
        if top >= min_score and top >= ratio * second and top > second:
            return scored[0][1], round(top, 2)
        return None, round(top, 2)

    def map(self, raw_title: str, evidence: set[str] | None = None) -> Match:
        m = super().map(raw_title)
        evidence = evidence or set()
        if m.code:
            return m
        if m.tier == "ambiguous":
            code, h = self._pick(m.candidates, evidence, EVIDENCE_RATIO)
            if code:
                return Match("esco_resolved", code, self.occ[code].title, m.matched_on, float(h), m.candidates)
            return m
        forms = [self._norm(f) for f in clean_title(raw_title)]
        if not forms:
            return m
        posting = {t for f in forms for t in f.split()}
        core = self._norm(strip_seniority(forms[0])).split()
        for i in range(1, len(core) - 1):           # longest proper suffix first, 2+ words
            key = " ".join(core[i:])
            if key in self.index:
                code, cands = self._resolve(key, posting)
                if code is None and cands:
                    code, h = self._pick(cands, evidence, EVIDENCE_RATIO)
                if code:
                    return Match("contained", code, self.occ[code].title, key, 1.0, tuple(cands))
        if core:
            cands = {c for c in self.by_final.get(core[-1], ()) if c.endswith(".00")}
            code, h = self._pick(cands, evidence, HEAD_EVIDENCE_RATIO)
            if code:
                return Match("head_evidence", code, self.occ[code].title, core[-1], float(h), ())
        return m

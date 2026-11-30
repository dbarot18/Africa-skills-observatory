"""A three-level skill tree of African demand, on O*NET's own hierarchy.

  branch       O*NET content-model group     e.g. 2.E.7 Development software
  sub-branch   O*NET element                 e.g. 2.E.7.e Object or component oriented development software
  skill        what the postings state       e.g. typescript, 375 postings

Nothing in the upper two levels is invented here: they are O*NET's content
model (content_model_reference.csv) — Software Skills (2.E), Knowledge (2.C)
and Skills (2.A, 2.B). Only the leaves come from the postings: the board's
technology tags and the ESCO skills the observatory stored, merged by a
normalised form ("TypeScript" = "typescript", "csharp" = "C#").

Placing a leaf:
  1. product   the leaf IS an O*NET technology example (full name, name without
               its vendor, or its acronym, matched as a whole) -> the element
               O*NET files that product under, by majority over occupations.
  2. decision  otherwise the OpenAI Decisions API places it in two `choice`
               questions — group, then element within that group — given the
               leaf and up to five posting titles that state it. Each stage may
               answer not_a_skill (a sector, buzzword or place). Answers are
               cached in output/skill_tree/decisions.csv and committed.

Only leaves stated in at least MIN_POSTINGS postings are placed. "SHRM" and
other certifications do not appear in the data at all, so the tree cannot show
them; absence here is absence from the postings, not from the world.

Outputs: output/skill_tree/tree.csv (every leaf, its placement, postings, method,
per-domain counts) and fig16_skill_tree.{png,pdf}.
"""
from __future__ import annotations

import csv
import json
import re
import ssl
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import certifi

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from analyse import MAJOR  # noqa: E402
from onet_layer import ONET_DIR, _read  # noqa: E402

OUT = ROOT / "output" / "skill_tree"
OUT.mkdir(parents=True, exist_ok=True)
CACHE = OUT / "decisions.csv"
MIN_POSTINGS = 5
MODEL, URL = "gpt-6-luna", "https://api.openai.com/v1/decisions"
KEY = dict(l.strip().split("=", 1) for l in open(ROOT / ".env") if "=" in l)["OPENAI_API_KEY"]
CTX = ssl.create_default_context(cafile=certifi.where())

# Spellings that normalisation alone cannot merge. Each pair is the same skill.
SYNONYMS = {"csharp": "c#", "dotnet": ".net", "nodejs": "node.js", "powerbi": "power bi", "gcp": "google cloud platform",
            "golang": "go", "js": "javascript", "ts": "typescript", "k8s": "kubernetes",
            "postgres": "postgresql", "ml": "machine learning", "ci-cd": "ci/cd", "reactjs": "react", "vuejs": "vue.js",
            "sql-server": "microsoft sql server", "azure": "microsoft azure",
            # Canonical "aws" so the leaf matches O*NET's own AWS acronym.
            "amazon web services": "aws", "amazon-web-services": "aws"}


def norm(s: str) -> str:
    s = s.strip().lower().replace("_", "-")
    s = SYNONYMS.get(s, s)
    return re.sub(r"[\s\-]+", " ", s).strip()


def toks(s: str) -> frozenset[str]:
    return frozenset(t for t in re.sub(r"[^a-z0-9+#.]+", " ", s.lower()).split() if t)


# ── O*NET hierarchy ─────────────────────────────────────────────────────────
def hierarchy():
    ref = {r["Element ID"]: (r["Element Name"], r["Description"]) for r in _read("content_model_reference")}
    groups, elements = {}, defaultdict(dict)
    for eid, (name, desc) in ref.items():
        parts = eid.split(".")
        if eid.startswith(("2.E.", "2.C.")) and len(parts) == 3:
            groups[eid] = (name, desc)
        if eid.startswith(("2.A.", "2.B.")) and len(parts) == 3:
            groups[eid] = (name, desc)
    for eid, (name, desc) in ref.items():
        parent = eid.rsplit(".", 1)[0]
        if parent in groups and eid != parent:
            elements[parent][eid] = (name, desc)
    # Knowledge groups with no sub-elements (2.C.6 Education and Training,
    # 2.C.10 Transportation) are their own single element.
    for g in list(groups):
        if not elements[g]:
            elements[g][g] = groups[g]
    return ref, groups, elements


def product_index(ref):
    """Alias -> Counter(element id) over every O*NET technology example."""
    rows = list(_read("software_skills"))
    first = Counter(sorted(toks(r["Workplace Example"]), key=r["Workplace Example"].lower().find)[0]
                    for r in rows if toks(r["Workplace Example"]))
    vendors = {w for w, c in first.items() if c >= 8}
    idx = defaultdict(Counter)
    for r in rows:
        name = r["Workplace Example"]
        words = [w for w in re.sub(r"[^a-z0-9+#.]+", " ", name.lower()).split() if w]
        aliases = {frozenset(words)} if words else set()
        if len(words) > 1 and words[0] in vendors:
            aliases.add(frozenset(words[1:]))
        if len(words) > 1 and words[-1] == "software":
            aliases.add(frozenset(words[:-1]))
            if words[0] in vendors and len(words) > 2:
                aliases.add(frozenset(words[1:-1]))
        # Acronyms of three or more characters only: "AI" inside a product name
        # would otherwise file every "ai" tag under Analytical software.
        aliases |= {frozenset([a.lower()]) for a in re.findall(r"\b[A-Z][A-Z0-9#+]{2,}\b", name)}
        for a in aliases:
            idx[a][r["Element ID"]] += 1
    return idx


# ── Decisions API ───────────────────────────────────────────────────────────
def ask(payload, attempt=0):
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


# Only sectors and business models: an earlier wording ("buzzword, job type")
# discarded Agile, Scrum and project management, which are plainly skills.
NOT_A_SKILL = {"value": "not_a_skill", "description": "Names an industry, sector or business model (fintech, SaaS, "
                                                      "e-commerce, healthcare), not something a worker does, knows or uses."}


def place(leaf, titles, groups, elements):
    text = f"Skill tag stated in African job postings: \"{leaf}\"\nExample posting titles: " + "; ".join(titles)
    def short(d): return d.split(". ")[0][:170]
    # Concept tags are placed under Software (2.E) or Knowledge (2.C) only.
    # O*NET's skill groups (2.A, 2.B) are general abilities such as Critical
    # Thinking; offered them, the model filed "SDLC" under Critical Thinking and
    # "employee relations" under Negotiation.
    g = ask({"model": MODEL, "input": text, "questions": [{
        "type": "choice", "name": "group",
        "instructions": "Which O*NET group does this skill belong to? Software groups are for named tools, platforms "
                        "and technologies; knowledge groups for subject areas and practices (project management, "
                        "recruitment, accounting, marketing, software engineering methods).",
        "choices": [{"value": k, "description": f"{v[0]}: {short(v[1])}"} for k, v in groups.items()
                    if k.startswith(("2.E", "2.C"))] + [NOT_A_SKILL]}]})
    a = g["answers"][0]
    if a.get("type") != "choice" or a["choice"] == "not_a_skill":
        return [leaf, a.get("choice", a.get("type")), "", round(a.get("confidence", 0), 4), ""]
    gid = a["choice"]
    opts = elements[gid]
    if len(opts) == 1:
        return [leaf, gid, next(iter(opts)), round(a["confidence"], 4), 1.0]
    e = ask({"model": MODEL, "input": text, "questions": [{
        "type": "choice", "name": "element",
        "instructions": f"Within '{groups[gid][0]}', which element does this skill belong to?",
        "choices": [{"value": k, "description": f"{v[0]}: {short(v[1])}"} for k, v in opts.items()] + [NOT_A_SKILL]}]})
    b = e["answers"][0]
    return [leaf, gid, b.get("choice", ""), round(a["confidence"], 4), round(b.get("confidence", 0), 4)]


def main() -> None:
    ref, groups, elements = hierarchy()
    pidx = product_index(ref)
    dom = {int(r["posting_id"]): MAJOR.get(r["onet_code"][:2], "Unmapped") if r["onet_code"] else "Unmapped"
           for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}

    postings_of = defaultdict(set)
    titles_of = defaultdict(list)
    surface = defaultdict(Counter)
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        pid = int(r["id"])
        raw = [x for x in re.split(r"[,;|]", r["technologies"]) if x.strip()] + [s for s in r["esco_skills"].split("|") if s]
        for x in raw:
            n = norm(x)
            if not n:
                continue
            surface[n][x.strip()] += 1
            if pid not in postings_of[n]:
                postings_of[n].add(pid)
                if len(titles_of[n]) < 5:
                    titles_of[n].append(" ".join(r["title"].split())[:70])
    leaves = [n for n, p in postings_of.items() if len(p) >= MIN_POSTINGS]

    placement = {}
    for leaf in leaves:
        hit = pidx.get(toks(leaf))
        if hit:
            placement[leaf] = ("product", hit.most_common(1)[0][0].rsplit(".", 1)[0], hit.most_common(1)[0][0], 1.0, 1.0)

    cached = {r["leaf"]: r for r in csv.DictReader(open(CACHE))} if CACHE.exists() else {}
    todo = [l for l in leaves if l not in placement and l not in cached]
    print(f"{len(leaves)} leaves: {len(placement)} matched to O*NET products, {len(cached)} cached, {len(todo)} to place",
          flush=True)
    if todo:
        new = not CACHE.exists()
        with open(CACHE, "a", newline="") as f:
            w = csv.writer(f)
            if new:
                w.writerow(["leaf", "group", "element", "group_confidence", "element_confidence"])
            with ThreadPoolExecutor(8) as ex:
                for row in ex.map(lambda l: place(l, titles_of[l], groups, elements), todo):
                    w.writerow(row)
        cached = {r["leaf"]: r for r in csv.DictReader(open(CACHE))}
    for leaf in leaves:
        if leaf in placement:
            continue
        r = cached[leaf]
        if r["group"] in groups and r["element"] in elements[r["group"]]:
            placement[leaf] = ("decision", r["group"], r["element"], float(r["group_confidence"]),
                               float(r["element_confidence"] or 0))
        else:
            placement[leaf] = ("not_a_skill", "", "", float(r["group_confidence"] or 0), 0.0)

    domains = sorted({d for d in dom.values()})
    with open(OUT / "tree.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["top_level", "branch_id", "branch", "sub_branch_id", "sub_branch", "skill", "spellings", "postings",
                    "method", "group_confidence", "element_confidence"] + domains)
        for leaf in sorted(leaves, key=lambda l: -len(postings_of[l])):
            m, gid, eid, gc, ec = placement[leaf]
            top = {"2.E": "Software skills", "2.C": "Knowledge", "2.A": "Skills", "2.B": "Skills"}.get(gid[:3], "")
            dc = Counter(dom.get(p, "Unmapped") for p in postings_of[leaf])
            w.writerow([top, gid, groups[gid][0] if gid in groups else "", eid,
                        ref[eid][0] if eid in ref else "", leaf, " | ".join(s for s, _ in surface[leaf].most_common(3)),
                        len(postings_of[leaf]), m, gc, ec] + [dc.get(d, 0) for d in domains])
    print(Counter(p[0] for p in placement.values()))


if __name__ == "__main__":
    main()

"""Classify every dashboard job posting to an O*NET occupation: the live layer
behind the learning paths' job counts (table "JobOccupation").

The method and settings are those of the October 2026 O*NET layer, imported
from the scripts that built it rather than re-implemented:

  item       title (whitespace collapsed, 160 characters) + board tags + stored
             ESCO skills (items.item_key); identical items share one decision
  shortlist  the K = 12 occupations nearest the item by qwen3-embedding-8b on
             the ASU gateway (shortlist.py), plus the title rules' candidates
  decision   one OpenAI Decisions API choice question (decide.py: gpt-6-luna,
             the same instructions and options)
  mapping    the model's occupation when it chose one (mapping.THRESHOLD = 0);
             otherwise the title rule where an exact, core, ESCO-resolved or
             contained rule matched; otherwise unidentified (onetCode NULL)

A job is decided from, in order: an earlier row in the database with the same
item, the analysis cache (output/decisions.csv, the 10,134 items of the
10,512-posting snapshot), this script's own cache (output/decisions_live.csv),
and only then the model. A job whose decision cannot be obtained (the API is
down, a key is missing) gets no row, so the next run retries it instead of
recording a false "unidentified".

Usage (DATABASE_URL = the dashboard database):
  python3 onet/scripts/classify_live.py              classify every job without a row
  python3 onet/scripts/classify_live.py --dry-run    report what would happen, write nothing
  python3 onet/scripts/classify_live.py --max-new N  call the model for at most N new items
New items need OPENAI_API_KEY and RESEARCH_BASE_URL / RESEARCH_API_KEY (ASU gateway),
from the environment or the local .env files; cached items need neither.
Runs after each successful sync, in .github/workflows/classify-occupations.yml.
"""
from __future__ import annotations

import argparse
import csv
import os
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from items import evidence, item_key  # noqa: E402
from mapping import RULE_TIERS, THRESHOLD, Decision, decisions  # noqa: E402
from onet_layer import LayeredMapper, _read, load_occupations  # noqa: E402

LIVE_CACHE = ROOT / "output" / "decisions_live.csv"
MIGRATION = ROOT.parent / "prisma" / "migrations" / "20261130120000_add_job_occupations" / "migration.sql"
TITLE_RULES = "title-rules"
JOBS_SQL = """
SELECT j.id, j.title, j.country, coalesce(j.technologies, '') AS technologies,
       coalesce(string_agg(s.name, '|' ORDER BY s.name), '') AS esco_skills
FROM "Job" j
LEFT JOIN "JobSkill" js ON js."jobId" = j.id
LEFT JOIN "Skill" s ON s.id = js."skillId"
WHERE NOT EXISTS (SELECT 1 FROM "JobOccupation" o WHERE o."jobId" = j.id)
GROUP BY j.id
ORDER BY j.id
"""
KNOWN_SQL = """
SELECT DISTINCT ON ("itemKey") "itemKey", "onetCode", method, confidence, model
FROM "JobOccupation" ORDER BY "itemKey", "decidedAt" DESC
"""


def connect(url: str):
    import psycopg2
    # Prisma URLs carry ?schema=public, which libpq rejects; keep every other parameter (sslmode, ...).
    parts = urlsplit(url)
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query) if k != "schema"])
    return psycopg2.connect(urlunsplit(parts._replace(query=query)))


def ensure_table(con) -> bool:
    """Create "JobOccupation" from its committed Prisma migration when the database lacks it, and record
    the migration in _prisma_migrations with Prisma's checksum, so `prisma migrate deploy` later sees it as
    applied. Only this migration is applied: any other pending migration is left for a deliberate deploy."""
    import hashlib
    import uuid
    with con, con.cursor() as cur:
        cur.execute("SELECT to_regclass('public.\"JobOccupation\"') IS NOT NULL")
        if cur.fetchone()[0]:
            return False
        sql = MIGRATION.read_text()
        cur.execute(sql)
        cur.execute("SELECT to_regclass('public._prisma_migrations') IS NOT NULL")
        if cur.fetchone()[0]:
            cur.execute('INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, '
                        'started_at, applied_steps_count) VALUES (%s, %s, now(), %s, NULL, NULL, now(), 1)',
                        (str(uuid.uuid4()), hashlib.sha256(MIGRATION.read_bytes()).hexdigest(), MIGRATION.parent.name))
    print(f"created table JobOccupation from {MIGRATION.parent.name}", flush=True)
    return True


def assign(d: Decision | None, m, occ) -> tuple[str | None, str, float | None]:
    """mapping.assign_all's rule for one posting."""
    rule = m if m.tier in RULE_TIERS else None
    if d and d.choice in occ and d.confidence >= THRESHOLD:
        return d.choice, "decision", d.confidence
    if rule:
        return rule.code, f"title-{rule.tier}", None
    return None, "unidentified", d.confidence if d else None


def live_cache() -> dict[str, tuple[Decision, str]]:
    out = {}
    if LIVE_CACHE.exists():
        for r in csv.DictReader(open(LIVE_CACHE)):
            if r["confidence"]:
                out[r["item_key"]] = (Decision(r["choice"], float(r["confidence"]), float(r["p_choice"])), r["model"])
    return out


def decide_new(new: dict[str, tuple], occ, mapper_codes: list[str]) -> dict[str, tuple[Decision, str]]:
    """Shortlist and decide items no cache knows: shortlist.py's embedding text and K, decide.py's question."""
    import decide as dec
    import shortlist as sl
    if not dec.KEY:
        raise RuntimeError("OPENAI_API_KEY is not set")
    if not (sl.ENV.get("RESEARCH_BASE_URL") and sl.ENV.get("RESEARCH_API_KEY")):
        raise RuntimeError("RESEARCH_BASE_URL / RESEARCH_API_KEY (ASU gateway) are not set")
    sl.EMB.mkdir(parents=True, exist_ok=True)
    codes = sorted(occ)
    ov = sl.load(sl.EMB / "occupations.npz", codes)
    if ov is None:
        alts: dict[str, list[str]] = {}
        for r in _read("job_titles"):
            alts.setdefault(r["O*NET-SOC Code"], [])
            if r["Job Title"] not in alts[r["O*NET-SOC Code"]]:
                alts[r["O*NET-SOC Code"]].append(r["Job Title"])
        ov = sl.embed_all([sl.occupation_text(occ[c], alts.get(c, [])) for c in codes])
        np.savez(sl.EMB / "occupations.npz", vectors=ov, keys=np.array(codes), model=sl.MODEL)
    keys = list(new)
    texts = []
    for k in keys:
        _k, title, _country, tags, esco, _lex = new[k]
        tag_list = list(dict.fromkeys(esco + tags))[:12]
        texts.append(f"Instruct: {sl.TASK}\nQuery: {title}" + (f" | skills: {', '.join(tag_list)}" if tag_list else ""))
    pv = sl.embed_all(texts)
    top = np.argsort(-(pv @ ov.T), axis=1)[:, :sl.K]
    todo = []
    for i, k in enumerate(keys):
        _k, title, country, tags, esco, lexical = new[k]
        options = list(dict.fromkeys(lexical + [codes[j] for j in top[i]]))[:dec.N_OPTIONS + len(lexical)]
        todo.append((k, title, country, tags, esco, options))
    out = {}
    fresh = not LIVE_CACHE.exists()
    with open(LIVE_CACHE, "a", newline="") as f:
        w = csv.writer(f)
        if fresh:
            w.writerow(["item_key", "title", "choice", "p_choice", "confidence", "second", "p_second", "model", "input_tokens"])

        def one(item):
            try:
                return dec.decide(item, occ)
            except Exception as e:  # leave the item undecided: the next run retries it
                print(f"  decision failed for {item[1]!r}: {e}", flush=True)
                return None

        with ThreadPoolExecutor(dec.WORKERS) as ex:
            for row in ex.map(one, todo):
                if row is None:
                    continue
                w.writerow(row)
                if row[4] != "":
                    out[row[0]] = (Decision(row[2], float(row[4]), float(row[3])), row[7])
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--max-new", type=int, default=50_000, help="call the model for at most this many new items")
    args = ap.parse_args()
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL is not set")
    t0 = time.time()
    occ = load_occupations()
    mapper = LayeredMapper(occ)
    con = connect(url)
    if not args.dry_run:
        ensure_table(con)
    with con, con.cursor() as cur:
        cur.execute(JOBS_SQL)
        cols = [c.name for c in cur.description]
        jobs = [dict(zip(cols, r)) for r in cur.fetchall()]
        cur.execute(KNOWN_SQL)
        known = {r[0]: r[1:] for r in cur.fetchall()}
    analysis = decisions()
    mine = live_cache()
    staged, new, source = [], {}, Counter()
    for r in jobs:
        tags, esco, ev = evidence(r)
        title = " ".join(r["title"].split())[:160]
        k = item_key(title, tags, esco)
        m = mapper.map(r["title"], ev)
        staged.append((r, k, m))
        if k in known or k in analysis or k in mine or k in new:
            continue
        lexical = [c for c in ([m.code] if m.code else []) + list(m.candidates) if c in occ]
        new[k] = (k, title, r["country"], tags, esco, lexical)
    print(f"{len(jobs):,} jobs without an occupation · {len(new):,} new items to decide", flush=True)
    decided: dict[str, tuple[Decision, str]] = {}
    if new and not args.dry_run:
        batch = dict(list(new.items())[:args.max_new])
        try:
            decided = decide_new(batch, occ, sorted(occ))
        except RuntimeError as e:
            print(f"new items not decided: {e}", flush=True)
    rows = []
    for r, k, m in staged:
        if k in known:
            code, method, conf, model = known[k]
            source["earlier run (same item)"] += 1
        else:
            if k in analysis:
                d, model, src = analysis[k], "gpt-6-luna", "analysis cache"
            elif k in mine:
                (d, model), src = mine[k], "live cache"
            elif k in decided:
                (d, model), src = decided[k], "model (new item)"
            elif k in new:
                source["left for the next run (no decision)"] += 1
                continue
            else:
                d, model, src = None, TITLE_RULES, "title rules"
            code, method, conf = assign(d, m, occ)
            if method.startswith("title-") and src != "title rules":
                model = TITLE_RULES
            source[src] += 1
            known.setdefault(k, (code, method, conf, model))
        rows.append((r["id"], code, method, conf, model, k))
    outcome = Counter("unidentified" if c is None else "occupation" for _i, c, *_ in rows)
    print(f"sources: {dict(source)}\noutcome: {dict(outcome)}", flush=True)
    if args.dry_run:
        print("dry run: nothing written")
        return
    from psycopg2.extras import execute_values
    with con, con.cursor() as cur:
        for i in range(0, len(rows), 2000):
            # decidedAt in UTC, as Prisma writes every timestamp: the column default would use the
            # session's time zone, which is not UTC on every machine.
            execute_values(cur, 'INSERT INTO "JobOccupation" ("jobId", "onetCode", method, confidence, model, "itemKey", "decidedAt") VALUES %s '
                                'ON CONFLICT ("jobId") DO NOTHING', rows[i:i + 2000],
                           template="(%s, %s, %s, %s, %s, %s, (now() AT TIME ZONE 'utc'))")
    con.close()
    print(f"wrote {len(rows):,} rows in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()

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
and only then the model. Jobs that need no model call are written first. New
items are then decided CHUNK at a time, and each chunk is written as soon as it
is decided, so a run that is cut short (a time limit, an outage) keeps every
decision it paid for and the next run carries on from there. A job whose
decision cannot be obtained (the API is down, a key is missing) gets no row,
so the next run retries it instead of recording a false "unidentified". An
answer that chooses no occupation is a decision: the job falls back to the
title rules, and the item is not asked again.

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
from collections import Counter, defaultdict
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
CHUNK = 500       # new items decided, then written, per step
JOBS_SQL = """
SELECT j.id, j.title, j.country, coalesce(j.technologies, '') AS technologies,
       coalesce(string_agg(s.name, '|' ORDER BY s.name), '') AS esco_skills
FROM "Job" j
LEFT JOIN "JobSkill" js ON js."jobId" = j.id
LEFT JOIN "Skill" s ON s.id = js."skillId"
{where}
GROUP BY j.id
ORDER BY j.id
"""
UNCLASSIFIED = 'WHERE NOT EXISTS (SELECT 1 FROM "JobOccupation" o WHERE o."jobId" = j.id)'
KNOWN_SQL = """
SELECT DISTINCT ON ("itemKey") "itemKey", "onetCode", method, confidence, model
FROM "JobOccupation" ORDER BY "itemKey", "decidedAt" DESC
"""


def notice(kind: str, msg: str) -> None:
    """A GitHub Actions annotation in CI, shown on the run's summary page; a plain line elsewhere."""
    print(f"::{kind}::{msg}" if os.environ.get("GITHUB_ACTIONS") else f"{kind}: {msg}", flush=True)


def connect(url: str):
    import psycopg2
    # Prisma URLs carry ?schema=public, which libpq rejects; keep every other parameter (sslmode, ...).
    parts = urlsplit(url)
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query) if k != "schema"])
    return psycopg2.connect(urlunsplit(parts._replace(query=query)))


def ensure_table(con, create: bool) -> bool:
    """Whether "JobOccupation" exists. With create, a database that lacks it gets it from its committed
    Prisma migration, recorded in _prisma_migrations with Prisma's checksum so that `prisma migrate deploy`
    later sees it as applied. Only this migration is applied: any other pending migration is left for a
    deliberate deploy."""
    import hashlib
    import uuid
    with con, con.cursor() as cur:
        cur.execute("SELECT to_regclass('public.\"JobOccupation\"') IS NOT NULL")
        if cur.fetchone()[0]:
            return True
        if not create:
            return False
        cur.execute(MIGRATION.read_text())
        cur.execute("SELECT to_regclass('public._prisma_migrations') IS NOT NULL")
        if cur.fetchone()[0]:
            cur.execute('INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, '
                        'started_at, applied_steps_count) VALUES (%s, %s, now(), %s, NULL, NULL, now(), 1)',
                        (str(uuid.uuid4()), hashlib.sha256(MIGRATION.read_bytes()).hexdigest(), MIGRATION.parent.name))
    print(f"created table JobOccupation from {MIGRATION.parent.name}", flush=True)
    return True


def write(url: str, rows: list[tuple]) -> None:
    """Insert rows over a connection of their own: a long run must not depend on one connection staying
    open while the models work, since a serverless database may close an idle one."""
    if not rows:
        return
    from psycopg2.extras import execute_values
    con = connect(url)
    try:
        with con, con.cursor() as cur:
            for i in range(0, len(rows), 2000):
                # decidedAt in UTC, as Prisma writes every timestamp: the column default would use the
                # session's time zone, which is not UTC on every machine.
                execute_values(cur, 'INSERT INTO "JobOccupation" ("jobId", "onetCode", method, confidence, model, "itemKey", "decidedAt") '
                                    'VALUES %s ON CONFLICT ("jobId") DO NOTHING', rows[i:i + 2000],
                               template="(%s, %s, %s, %s, %s, %s, (now() AT TIME ZONE 'utc'))")
    finally:
        con.close()


def assign(d: Decision | None, m, occ) -> tuple[str | None, str, float | None]:
    """mapping.assign_all's rule for one posting."""
    rule = m if m.tier in RULE_TIERS else None
    if d and d.choice in occ and d.confidence >= THRESHOLD:
        return d.choice, "decision", d.confidence
    if rule:
        return rule.code, f"title-{rule.tier}", None
    return None, "unidentified", d.confidence if d else None


def live_cache() -> dict[str, tuple[Decision | None, str]]:
    """This script's earlier answers; None where the model chose no option."""
    out = {}
    if LIVE_CACHE.exists():
        for r in csv.DictReader(open(LIVE_CACHE)):
            d = Decision(r["choice"], float(r["confidence"]), float(r["p_choice"])) if r["confidence"] else None
            out[r["item_key"]] = (d, r["model"])
    return out


class NewItems:
    """Shortlist and decide the items no cache knows: shortlist.py's embedding text and K, decide.py's
    question. Construction checks the keys and embeds the O*NET occupations, once per run."""

    def __init__(self, occ) -> None:
        import decide as dec
        import shortlist as sl
        if not dec.KEY:
            raise RuntimeError("OPENAI_API_KEY is not set")
        if not (sl.ENV.get("RESEARCH_BASE_URL") and sl.ENV.get("RESEARCH_API_KEY")):
            raise RuntimeError("RESEARCH_BASE_URL / RESEARCH_API_KEY (ASU gateway) are not set")
        self.dec, self.sl, self.occ = dec, sl, occ
        self.failed = 0
        sl.EMB.mkdir(parents=True, exist_ok=True)
        self.codes = sorted(occ)
        ov = sl.load(sl.EMB / "occupations.npz", self.codes)
        if ov is None:
            alts: dict[str, list[str]] = {}
            for r in _read("job_titles"):
                alts.setdefault(r["O*NET-SOC Code"], [])
                if r["Job Title"] not in alts[r["O*NET-SOC Code"]]:
                    alts[r["O*NET-SOC Code"]].append(r["Job Title"])
            ov = sl.embed_all([sl.occupation_text(occ[c], alts.get(c, [])) for c in self.codes])
            np.savez(sl.EMB / "occupations.npz", vectors=ov, keys=np.array(self.codes), model=sl.MODEL)
        self.ov = ov

    def decide(self, items: dict[str, tuple]) -> dict[str, tuple[Decision | None, str]]:
        """Decide the items, appending each answer to the live cache. An item whose call fails is left out
        and counted in self.failed: the next run asks again."""
        dec, sl = self.dec, self.sl
        keys = list(items)
        texts = []
        for k in keys:
            _k, title, _country, tags, esco, _lex = items[k]
            tag_list = list(dict.fromkeys(esco + tags))[:12]
            texts.append(f"Instruct: {sl.TASK}\nQuery: {title}" + (f" | skills: {', '.join(tag_list)}" if tag_list else ""))
        top = np.argsort(-(sl.embed_all(texts) @ self.ov.T), axis=1)[:, :sl.K]
        todo = []
        for i, k in enumerate(keys):
            _k, title, country, tags, esco, lexical = items[k]
            options = list(dict.fromkeys(lexical + [self.codes[j] for j in top[i]]))[:dec.N_OPTIONS + len(lexical)]
            todo.append((k, title, country, tags, esco, options))

        def one(item):
            try:
                return dec.decide(item, self.occ)
            except Exception as e:  # leave the item undecided: the next run retries it
                print(f"  decision failed for {item[1]!r}: {e}", flush=True)
                return None

        out = {}
        fresh = not LIVE_CACHE.exists()
        with open(LIVE_CACHE, "a", newline="") as f:
            w = csv.writer(f)
            if fresh:
                w.writerow(["item_key", "title", "choice", "p_choice", "confidence", "second", "p_second", "model", "input_tokens"])
            with ThreadPoolExecutor(dec.WORKERS) as ex:
                for row in ex.map(one, todo):
                    if row is None:
                        self.failed += 1
                        continue
                    w.writerow(row)
                    out[row[0]] = (Decision(row[2], float(row[4]), float(row[3])) if row[4] != "" else None, row[7])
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
    has_table = ensure_table(con, create=not args.dry_run)
    with con, con.cursor() as cur:
        cur.execute(JOBS_SQL.format(where=UNCLASSIFIED if has_table else ""))
        cols = [c.name for c in cur.description]
        jobs = [dict(zip(cols, r)) for r in cur.fetchall()]
        known = {}
        if has_table:
            cur.execute(KNOWN_SQL)
            known = {r[0]: r[1:] for r in cur.fetchall()}
    con.close()
    analysis = decisions()
    mine = live_cache()
    staged, new = [], {}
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
    pending: dict[str, list] = defaultdict(list)
    for e in staged:
        if e[1] in new:
            pending[e[1]].append(e)
    print(f"{len(jobs):,} jobs without an occupation · {len(new):,} new items ({sum(map(len, pending.values())):,} jobs) "
          f"need the model", flush=True)

    source, outcome = Counter(), Counter()
    this_run: dict[str, tuple] = {}

    def rows_for(entries, decided) -> list[tuple]:
        rows = []
        for r, k, m in entries:
            if k in known:
                code, method, conf, model = known[k]
                src = "earlier run (same item)"
            elif k in this_run:
                code, method, conf, model = this_run[k]
                src = "same item as another job"
            else:
                if k in analysis:
                    d, model, src = analysis[k], "gpt-6-luna", "analysis cache"
                elif k in mine:
                    (d, model), src = mine[k], "live cache"
                else:
                    (d, model), src = decided[k], "model (new item)"
                code, method, conf = assign(d, m, occ)
                if method.startswith("title-"):
                    model = TITLE_RULES
                this_run[k] = (code, method, conf, model)
            source[src] += 1
            outcome["unidentified" if code is None else "occupation"] += 1
            rows.append((r["id"], code, method, conf, model, k))
        return rows

    rows = rows_for([e for e in staged if e[1] not in new], {})
    if args.dry_run:
        print(f"sources: {dict(source)}\noutcome: {dict(outcome)}\ndry run: nothing written", flush=True)
        return
    write(url, rows)
    print(f"wrote {len(rows):,} rows from earlier decisions", flush=True)

    decider, error, written = None, None, set()
    if new:
        try:
            decider = NewItems(occ)
        except RuntimeError as e:
            notice("warning", f"{len(new):,} new items not decided: {e}")
    if decider:
        keys = list(new)[:args.max_new]
        t1, done = time.time(), 0
        for i in range(0, len(keys), CHUNK):
            chunk = {k: new[k] for k in keys[i:i + CHUNK]}
            try:
                decided = decider.decide(chunk)
                rows = rows_for([e for k in chunk if k in decided for e in pending[k]], decided)
                write(url, rows)
            except Exception as e:  # the gateway, the API or the database is down: keep what is written, stop
                error = e
                break
            written.update(decided)
            done += len(chunk)
            el = time.time() - t1
            print(f"  {done:,}/{len(keys):,} new items · wrote {len(rows):,} rows · {el / 60:.1f} min, "
                  f"about {el / done * (len(keys) - done) / 60:.0f} min left", flush=True)
    print(f"sources: {dict(source)}\noutcome: {dict(outcome)}\nwrote {sum(outcome.values()):,} rows in {time.time() - t0:.0f} s", flush=True)
    left = sum(len(v) for k, v in pending.items() if k not in written)
    if left:
        why = [f"{decider.failed:,} model calls failed"] if decider and decider.failed else []
        if len(new) > args.max_new:
            why.append(f"--max-new {args.max_new:,}")
        notice("warning", f"{left:,} jobs ({len(new) - len(written):,} new items) are left for the next run"
                          + (f" ({'; '.join(why)})" if why else ""))
    if error:
        notice("error", f"stopped early: {type(error).__name__}: {error}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()

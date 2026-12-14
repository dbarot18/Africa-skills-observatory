# Company research

A browser-driving research agent. It takes hiring companies out of the `Job`
table, drives a real Chrome to find each company's own website, local business
directories, the national companies registry and its public LinkedIn company
page, screenshots every page it reaches, and stores quoted, evidence-backed facts
plus a CRM lead in Postgres.

The model is **`deepseek-v4-1-flash`** (DeepSeek) on the ASU Research Computing
gateway: the same API, key and model the dashboard and learning paths use. It chooses
every search, every link and every fact; the runner only opens the first search
and takes the screenshots.

Nothing here writes to `Job`.

## Quick start

```sh
# 1. configure — the repo root .env, which all three apps share
#    LP_ASSISTANT_API_KEY=...        ASU gateway key
#    LP_ASSISTANT_BASE_URL=https://openai.rc.asu.edu/v1
#    LP_ASSISTANT_MODEL=deepseek-v4-1-flash
#    DATABASE_URL=...
#    RESEARCH_API_KEY / RESEARCH_BASE_URL / RESEARCH_MODEL in computer use/.env
#    override them for this app alone

node --import tsx "computer use/run.ts" doctor      # model, browser, database
node --import tsx "computer use/run.ts" migrate     # create the research schema
node --import tsx "computer use/run.ts" sync        # register every company from Job
node --import tsx "computer use/run.ts" inventory   # summarise companies found in Job

# research one company, with the browser window visible
node --import tsx "computer use/run.ts" research --name "Techno Brain" --visible

# the UI
node --import tsx "computer use/web/server.ts"      # http://localhost:3001
```

Flags: `--country <name>` `--limit <n>` `--concurrency <n>` `--steps <n>`
`--visible` `--no-save` `--refresh` `--company <id>` `--name <text>`.

Runs are concurrent (default 4 at a time). Already-researched companies are
skipped unless `--refresh`.

If Chrome is not found: `npx puppeteer browsers install chrome`, or set
`RESEARCH_BROWSER_EXECUTABLE`.

## What the UI shows

- **Overview** — companies in the database vs researched, verification breakdown,
  evidence counts, and the CSV export.
- **Companies** — every company from the job database, grouped by country and
  filterable by verification state. Each one shows its facts with the verbatim
  quote behind each, evidence screenshots, link provenance, access barriers, the
  full action trace and the captured page text.
- **Dataset** — one row per company, the full flat schema, single CSV export.
- **Run** — pick a specific employer from the job database or work through a
  country in order; add optional research notes; choose how many companies and
  how many at once; see a time estimate measured from previous runs; start with
  the browser visible or headless; cancel mid-run; read the log.

  Research notes are a hint about where to look. They cannot change what counts
  as evidence — the grounding gate runs after the model — and notes that try to
  override the rules are refused with the reason shown.

## Evidence model

Three kinds of captured page, kept strictly apart:

| Kind | Meaning |
|---|---|
| `company_evidence` | The company's own site, a directory, a registry, a LinkedIn `/company/` page. **Only these can support a fact.** |
| `discovery_proof` | Bing/DuckDuckGo captures. Proof of *where a link was found*. Never the source of a fact. |
| `blocked` | A CAPTCHA, an anti-bot challenge, a login wall, or a page that rendered blank. Means **unknown** — never that the company is absent. Never displayed as proof. |

Every accepted fact carries a verbatim quote that must appear character-for-character
in a page that was actually captured, plus that page's screenshot. Claims failing
that are discarded, including the model's own confident ones.

`scam_free` is permanently NULL and has a database constraint saying so. This is an
evidence dataset, not a fraud-labelled ground truth.

## What the browser will not do

Solve a CAPTCHA, forge a challenge token, log in, submit a form, apply, pay,
message anyone, download a file, visit a domain it did not first observe as a link,
or use Google. Each of those is a recorded barrier, not a failure to route around
silently.

## Checks

```sh
node --import tsx --test "computer use/tests/"*.test.ts
npx tsc --noEmit -p "computer use/tsconfig.json"
npx eslint "computer use/" --no-warn-ignored
```

See [CLAUDE.md](CLAUDE.md) for the measured gateway constraints and the rules the
code enforces.

## Note on `data/`

`data/` holds artifacts from the previous GPT-6-Astra experiment (JSONL datasets,
screenshots on disk, run reports). Nothing in the current code reads it. It is left
in place rather than deleted; the current store is the Postgres `research` schema.

# Deployment Guide

## Scheduled sync — GitHub Actions (active on every host)

`.github/workflows/sync.yml` runs `npm run sync` on the 1st and 16th of each
month (03:00 UTC). It was every 6 hours; this repository is private, so Actions
minutes are metered and that rate exhausted the allowance. Run it on demand any
time from the Actions tab, or with the dashboard's Sync jobs button. It runs the sync
**directly**, not by calling `/api/cron/sync` over HTTP, because the sync fans
out to 13 sources and takes minutes — longer than any serverless request is
allowed to live (Netlify ~10s, Vercel 60s on Pro). Triggering it over HTTP got
the request killed mid-flight, leaving a partial sync and no visible error.

Set as **repository secrets** (Settings → Secrets and variables → Actions):

| Secret | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | Production Postgres (Neon) connection string |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` | no | Source no-ops without it |
| `APIFY_TOKEN` | no | " |
| `JOOBLE_COUNTRY_KEYS` | no | " |
| `RELIEFWEB_APPNAME` | no | " |

This workflow is the only scheduled sync, on every host. A `vercel.json` cron
used to sit alongside it; it did nothing outside Vercel and never fired on
Netlify, so it was removed rather than left looking like coverage.

### The in-app "Sync jobs" button

In production `POST /api/sync` fires a `repository_dispatch` at the same
workflow and returns immediately, rather than trying to do minutes of work
inside a function that will be killed. It needs `GITHUB_DISPATCH_TOKEN` (a
fine-grained PAT with Contents: read-write on this repo) and `GITHUB_REPOSITORY`
(`owner/repo`) set on the host. Without both, it falls back to running inline,
which only works locally.

The dashboard is public, so the endpoint is reachable by anyone; a 15-minute
server-side cooldown, read from the most recent `SyncRun` row, is what bounds
how often 13 external job boards can be hit.

## Vercel

Not the current deployment — the site is on Netlify. Kept as a working
alternative.

1. Push the repo to GitHub and import in [Vercel](https://vercel.com).
2. Set root directory to `skills-observatory`.
3. Add environment variables:
   - `DATABASE_URL` — PostgreSQL connection string (Neon, Supabase, or Railway)
   - `CRON_SECRET` — random string, if you re-add a Vercel cron (see below)
   - Optional: `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `APIFY_TOKEN`
4. Run migrations against your production DB: `npx prisma migrate deploy`. The schema is already Postgres — there is no provider to switch.
5. Deploy. The scheduled sync still comes from GitHub Actions above, so there is
   nothing further to configure. If you would rather Vercel own the schedule,
   recreate `vercel.json` with a `crons` entry for `/api/cron/sync` — but note
   that route runs the sync inside a request, and a full 13-source sync exceeds
   even Vercel Pro's 60s function limit, which is why it was removed.

## Railway

1. Create a new project → add **PostgreSQL** plugin.
2. Deploy from GitHub; set `skills-observatory` as root.
3. Set `DATABASE_URL` from Railway Postgres credentials.
4. Add a **cron job** or use [Railway cron](https://docs.railway.app/guides/cron-jobs) hitting `GET /api/cron/sync` with `Authorization: Bearer <CRON_SECRET>`.

## Local PostgreSQL (Docker)

```bash
docker compose up -d
```

Update `.env`:

```
DATABASE_URL="postgresql://aso:devpassword@localhost:5432/africa_skills?schema=public"
```

Credentials and the published port come from `docker-compose.yml`. Then:

```bash
npx prisma migrate dev
npm run db:seed
```

## Data sources

| Source | Type | Env required |
|--------|------|--------------|
| Remotive | Public API | — |
| Arbeitnow | Public API | — |
| BrighterMonday | HTML / JSON-LD scrape | — |
| Jobberman | HTML / JSON-LD scrape | — |
| Adzuna | Public API | `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` |
| Apify Africa aggregator | Paid API | `APIFY_TOKEN` |

## Manual sync

```bash
npm run sync
# or
curl -X POST http://localhost:3000/api/sync
```

## Reports

- CSV: `GET /api/reports?country=Kenya`
- PDF: `GET /api/reports/pdf?country=Kenya`

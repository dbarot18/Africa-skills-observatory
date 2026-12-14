# Deploying Employer Verification on AWS

Everything runs on AWS. One container holds the agent, a real Chrome and the
UI; a second runs Postgres; research output is dumped to S3.

Account **126679582787**, region **us-east-1**, profile **`asu-ev`**.

> The machine's `default` profile is account `843165614011` — a different
> account. Every script here refuses to run against anything but the expected
> account, and every command below passes `--profile asu-ev`.

`aws login` credentials last **12 hours**. When a command fails with "Your
session has expired", run `aws login --profile asu-ev` and sign in as IAM user
`adi-admin` (not root).

## The model does not run on AWS

Inference stays on the ASU Research Computing gateway: `deepseek-v4-1-flash` at
`https://openai.rc.asu.edu/v1`, authenticated with `RESEARCH_API_KEY`. That
parameter holds the key all three apps share: `provision.sh` copies
`LP_ASSISTANT_API_KEY` from the repository-root `.env` when `computer use/.env`
sets no `RESEARCH_API_KEY`. AWS supplies compute only. No Bedrock, no AWS-hosted
model, no AWS inference credentials.

`run.ts doctor` on the instance must report
`deepseek-v4-1-flash @ https://openai.rc.asu.edu/v1`.
If it ever names an AWS endpoint, that is a bug.

## The account is on the AWS Free Plan

The Free Plan **refuses any instance type that is not free-tier eligible**
(`InvalidParameterCombination: not eligible for Free Tier`). There is no API to
leave it — the `account`, `freetier` and `billing` services expose no plan
operation — so it is console-only and needs card details.

Treat that refusal as a feature: it is what keeps spend off the credit card.
The eligible types in us-east-1:

| Type | vCPU | RAM | Arch | Use |
|---|---|---|---|---|
| **m7i-flex.large** | 2 | **8 GB** | x86_64 | **default for both roles** |
| c7i-flex.large | 2 | 4 GB | x86_64 | ~3 lanes |
| t3.small / t4g.small | 2 | 2 GB | x86 / arm64 | ~2 lanes, tight |
| t3.micro / t4g.micro | 2 | 1 GB | x86 / arm64 | cannot run Chrome lanes |

RAM binds, not CPU: the pipeline is gateway-bound at a measured 148 s median
per company, and each Chrome lane needs roughly 0.5–1 GB.

**"Eligible" does not mean free.** m7i-flex.large launches under the Free Plan
but bills against credit like ordinary usage. Measured: **$5.64 gross for 64.7
hours** of one instance plus its disk and networking, all covered by credit.

## Architecture must agree in three places

m7i-flex.large is Intel, so everything defaults to **x86_64 / amd64**:

| Knob | Script | Default |
|---|---|---|
| Image platform | `push-image.sh` | `PLATFORM=linux/amd64` |
| AMI | `provision.sh` | `ARCH=amd64` |
| Instance type | `launch.sh` | `m7i-flex.large` |

A mismatch fails only at boot — an arm64 image on an Intel instance dies with
"exec format error" inside cloud-init logs, hours after the build looked fine.
To use Graviton (`t4g.*`, or `c7g.*` after leaving the Free Plan), change all
three together. Building amd64 on an Apple Silicon Mac goes through QEMU and
takes roughly ten times as long; that is expected, not a hang.

## What the cost guardrails can and cannot do

**AWS Budgets refreshes about three times a day.** A budget notification or
budget action can fire 8–12 hours after the spend that triggered it. It is a
backstop, not a kill switch.

What actually bounds the bill, in order of how fast it reacts:

| Control | Reacts in | Where |
|---|---|---|
| Backfill powers the machine off when the queue empties | seconds | `run.ts backfill` + `InstanceInitiatedShutdownBehavior: terminate` |
| Free Plan refuses non-eligible instance types | immediate | AWS account plan |
| Idle alarm terminates a **backfill** below 3% CPU for 60 min | ~1 hour | `aws/launch.sh` |
| No NAT Gateway, no load balancer, no Elastic IP | always | `aws/provision.sh` |
| Cost anomaly alert (≥ $1) | hours | `aws/guardrails.sh` |
| Zero-real-spend budget ($0.01, credits applied) | 8–12 h | `aws/guardrails.sh` |
| Credit-burn budget ($100, credits excluded) | 8–12 h | `aws/guardrails.sh` |

**A `ui` instance has no idle alarm, so nothing stops it.** That is deliberate
— an idle UI sits near 0% CPU by definition and would be killed hourly — but it
means a `ui` instance runs, and bills, until someone terminates it. One was left
up for weeks after its work finished. Terminate it when you are done.

The absence of a NAT Gateway matters more than it looks: about **$32/month**,
not free tier, and the single most common way an account that "isn't running
anything" starts billing.

The two budgets ask opposite questions, which is why their `CostTypes` differ:

- `zero-real-spend` sets `IncludeCredit: true` — what you actually **owe**
  after credits. It trips on the first cent credits do not cover.
- `credit-burn` sets `IncludeCredit: false` — **gross** usage, showing how fast
  the $100 is going.

Alerts go to `gradishesh@gmail.com`, the account's own address. The SNS
subscription must be **confirmed** from that inbox, or anomaly alerts deliver
nothing (budget alerts email directly and are unaffected).

## Architecture

```
                               EC2  m7i-flex.large  (no inbound ports)
  you ──HTTPS──► Cloudflare ─►  ┌──────────────────────────────────────┐
     (optional quick tunnel)    │ ev-ui        UI + agent + Chrome      │
                                │   :3001      Xvfb :99 + noVNC :6080   │
  you ──SSM port-forward──────► │   /watch/*   proxied, same auth       │
     (aws/tunnel.sh)            │                                       │
                                │ ev-postgres  research.*  (ev-pgdata)  │
                                └───────────────────┬──────────────────┘
                                                    │ pg_dump, hourly
                                                    ▼
                                s3://employer-verification-126679582787
```

**No inbound ports.** The security group has zero inbound rules. Both access
paths dial *out*: SSM Session Manager to AWS, cloudflared to Cloudflare.

**The employer list ships in the image** as `data/employers.seed.json`
(2,835 employers, 49 countries, ~2 MB). The instance's Postgres has no `Job`
table; `RESEARCH_SEED_FILE` points runs at the seed instead.

**Research output stays on the instance** in the `ev-pgdata` volume and is
dumped to S3 — see "Where the data actually lives".

## Deploying

```bash
cd "computer use"
```

**1. Guardrails, before anything can bill.** Free.

```bash
./aws/guardrails.sh
```

Then confirm the SNS email at `gradishesh@gmail.com`.

**2. Infrastructure.** Free; creates no compute. ECR repo, S3 bucket, instance
role, egress-only security group, launch template, and the API key and UI
password in SSM.

```bash
./aws/provision.sh
```

**3. Refresh the employer seed** — only if postings have moved on since the
last export. Needs the local Postgres with the `Job` table.

```bash
node --import tsx run.ts export-seed
```

**4. Build and push the image.** Slow on Apple Silicon (amd64 is emulated).

```bash
./aws/push-image.sh
```

**5. Launch.** The first step that costs money.

```bash
# Unattended run over every remaining company; powers itself off when done.
./aws/launch.sh backfill

# Or: an always-on UI you drive yourself. Has NO idle alarm — terminate it.
./aws/launch.sh ui

# Either, with a public HTTPS hostname:
PUBLIC_TUNNEL=1 ./aws/launch.sh ui
```

Boot takes 3–5 minutes: Docker, the AWS CLI and a 2+ GB image pull.

**6. Load the companies** on a fresh database — a backfill does this itself; a
`ui` instance needs it once:

```bash
aws ssm send-command --profile asu-ev --instance-ids <id> \
  --document-name AWS-RunShellScript \
  --parameters 'commands=["docker run --rm --network ev-net --env-file /etc/employer-verification.env 126679582787.dkr.ecr.us-east-1.amazonaws.com/employer-verification:latest node --import tsx /app/run.ts sync"]'
```

**7. Open it.**

Through the SSM tunnel (needs `brew install --cask session-manager-plugin`):

```bash
./aws/tunnel.sh
```

UI at `http://localhost:3001`. Or, if launched with `PUBLIC_TUNNEL=1`, read the
public URL off the instance:

```bash
aws ssm send-command --profile asu-ev --instance-ids <id> \
  --document-name AWS-RunShellScript \
  --parameters 'commands=["grep -oE \"https://[a-z0-9-]+\\.trycloudflare\\.com\" /var/log/cloudflared.log | head -1"]'
```

Username `adi`; password:

```bash
aws ssm get-parameter --name /employer-verification/RESEARCH_UI_PASSWORD --with-decryption --profile asu-ev --query Parameter.Value --output text
```

On the Run page, **Watch one company** starts one visible browser and opens the
live view, proxied at `/watch/` behind the same password.

## The public URL

A Cloudflare **quick tunnel**: real HTTPS, free, still zero inbound ports.

- **The hostname is random and cannot be chosen or reserved.** It changes
  whenever cloudflared restarts or the instance reboots. Read the current one
  back with the command in step 7.
- To pick between names, start several cloudflared processes, then kill the
  others **by PID** — `pkill -f cloudflared` kills the one you wanted too, and
  a quick-tunnel name cannot be requested back.
- **It is genuinely public.** Anyone with the link reaches the login prompt, and
  one shared password is all that guards unreviewed `risk_flagged` findings
  about named real companies.
- A stable name needs a domain: one you own, added to a free Cloudflare account
  for a named tunnel; or one registered in Route53 (~$13/year, charged to the
  card — never covered by credits).

Do **not** open the instance's own public hostname on port 3001 instead. It has
no TLS, so basic auth would send the password readable on the wire.

## Secrets

Every secret lives in SSM Parameter Store as a `SecureString` (free; Secrets
Manager would be $0.40/secret/month), read at boot by the instance role, which
can read **only** `/employer-verification/*`.

Nothing is baked into the image and nothing is placed in user-data — user-data
is readable through the metadata service by every process on the instance. On
the instance they land in `/etc/employer-verification.env`, mode 600, rather
than on a `docker run` command line, which `ps` would expose.

| Parameter | Purpose |
|---|---|
| `/employer-verification/RESEARCH_API_KEY` | ASU gateway (the shared `LP_ASSISTANT_API_KEY` unless `computer use/.env` sets its own) |
| `/employer-verification/RESEARCH_UI_PASSWORD` | site password (generated, never chosen) |

The Postgres password is generated fresh at each boot and never stored in SSM.

## The UI refuses to start without credentials

Binding anything other than loopback makes `RESEARCH_UI_USER` and
`RESEARCH_UI_PASSWORD` mandatory, and the password must be at least 16
characters. The server exits before opening the port. Loopback keeps working
with no credentials, so local development is unchanged.

The noVNC WebSocket cannot carry basic auth — browsers do not attach it to a
WebSocket handshake — so `/api/machine` hands out a per-process token that the
upgrade checks instead.

## Where the data actually lives

Research output goes to the `ev-postgres` container's `ev-pgdata` volume, on the
instance's EBS disk. **Screenshots are stored in the database as image bytes**
(`research.screenshot.bytes`, with a `sha256`), not as files — so a database
dump is the complete evidence set.

| What happens | Data |
|---|---|
| Reload or close the browser | safe — the browser is only a viewer |
| Your laptop sleeps or Claude Code closes | safe |
| Instance reboots | safe — the volume persists |
| **Instance terminated** | **volume destroyed** — only S3 survives |

Every instance, whatever its role, runs `db-backup.sh watch`:

| Trigger | Why |
|---|---|
| Every 60 minutes (`CHECKPOINT_MINUTES`), **only if data changed** | bounds worst-case loss |
| Spot interruption notice | polls `/spot/instance-action` every 5 s |
| Backfill exit, any code | `terminate-when-done.sh` dumps **before** shutting down |

If the final dump of a backfill **fails**, the instance stays up rather than
terminating — a few cents an hour is far cheaper than silent total data loss.

A checkpoint is **skipped when nothing has been written** since the last dump,
judged from Postgres's own insert/update/delete counters (the UI polling is reads
and does not count). Before that, an idle instance uploaded 181 byte-identical
4.1 GB dumps — 738 GiB, about $18/month, protecting nothing the first copy did
not.

The watcher used to run for backfills only. A `ui` instance then researched
2,826 companies over two days — 4 GB, 20,417 screenshots — with S3 empty the
whole time. It now runs everywhere.

The bucket is private, encrypted, versioned, with old versions expiring at 30
days and checkpoints at 7. The instance can write and read dumps but **cannot
delete** them.

### What has and has not been proven

- **Proven:** seeded 2,835 companies into a fresh Postgres, dumped, dropped the
  schema, restored — 2,835 back, zero errors. That database was small.
- **Proven:** the 4.1 GiB production dump is a well-formed archive —
  `pg_restore -l` reads it and lists all 11 tables, `screenshot` included.
- **Proven on a Mac:** a full restore of a 4.1 GiB dump — 0 errors, every
  screenshot intact. See "Moving the research into the live database".
- **NOT proven on the instance:** the same restore there was killed (exit 137,
  the OOM killer) while the 8 GB box was also running Chrome and Postgres.

That last point also applies to **restore-on-boot**: `user-data.sh` restores the
newest dump before the app starts, and on an 8 GB instance a 4 GB restore may be
killed the same way, leaving a fresh instance with an empty database. The dump
in S3 is unaffected. Restore large dumps by hand on a machine with
headroom, as was done for the verification above.

### Recovering a dump by hand

```bash
aws s3 ls s3://employer-verification-126679582787/ --recursive --human-readable --profile asu-ev
aws s3 cp s3://employer-verification-126679582787/final/<name>.dump . --profile asu-ev
createdb verify
pg_restore -d verify --no-owner --no-acl <name>.dump
```

## Shutting down

```bash
# What is running, since when
aws ec2 describe-instances --profile asu-ev \
  --filters Name=tag:Project,Values=employer-verification Name=instance-state-name,Values=running \
  --query 'Reservations[].Instances[].[InstanceId,InstanceType,LaunchTime]' --output table

# Dump first, so nothing is lost
aws ssm send-command --profile asu-ev --instance-ids <id> \
  --document-name AWS-RunShellScript \
  --parameters 'commands=["DUMP_BUCKET=employer-verification-126679582787 /usr/local/bin/db-backup.sh dump final"]'

# Then stop everything
aws ec2 terminate-instances --profile asu-ev --instance-ids <id>
```

Check nothing was left behind — a stray volume or unattached Elastic IP is the
most likely way the bill grows quietly:

```bash
aws ec2 describe-volumes --profile asu-ev --filters Name=status,Values=available --query 'Volumes[].[VolumeId,Size]' --output table
aws ec2 describe-addresses --profile asu-ev --query 'Addresses[?AssociationId==null].[PublicIp]' --output table
```

## Moving the research into the live database

The research from the AWS run is committed to this repository as
`research-snapshot/` — so the next run against the live database starts from
it instead of redoing 2,826 companies.

| Part | Where | Size |
|---|---|---|
| Companies, facts, quotes, contacts, leads, run history | `research-snapshot/*.jsonl.gz` in git | 51 MB |
| Screenshot image bytes | `s3://employer-verification-126679582787/screenshots/<sha256>.png` | 3.7 GB |

The split exists because GitHub refuses files over 100 MB and the screenshots
are 3.7 GB of the 4 GB. Each part is under 42 MB. The snapshot was scanned for
the API key, AWS keys, database URLs and the UI password before commit; none
are in it.

**To load it**, point `DATABASE_URL` at the target and run:

```bash
cd "computer use"
node --import tsx run.ts sync              # register all 2,835 employers (skip if already done)
node --import tsx run.ts import-snapshot   # load the research on top
```

`import-snapshot` checks every part against its SHA-256 in `manifest.json`
**before writing anything**, so a truncated clone fails cleanly rather than
half-loading. It refuses a database that already holds research of its own
unless given `--merge`, because colliding serial ids would silently drop rows.
A company registered there as `not_researched` is filled in; one the target has
researched itself is left alone.

**Screenshots** arrive as metadata pointing at S3, which keeps the database
small. To store the bytes in the database too — needed for the UI to display
them, and roughly 3.7 GB of storage — fetch and hydrate:

```bash
aws s3 sync s3://employer-verification-126679582787/screenshots/ ./screenshots --profile asu-ev
node --import tsx run.ts hydrate-screenshots --images ./screenshots
```

Every file is checked against the hash in its name before it is loaded.

**Check the target's storage plan first.** With screenshots hydrated this is
about 4 GB, which may exceed a hosted database's free tier. Without them it is
a few hundred MB including indexes.

### Verified end to end, on 2026-10-01

From the newest S3 dump, restored into Postgres 16 on a Mac (16 GB RAM — the
same restore on the 8 GB instance was OOM-killed):

- Restore: 1 min 57 s, **0 errors**. 2,826 researched, 8,530 facts, 27,760
  observations, 2,832 leads, 20,417 screenshots — every one a valid PNG, **0**
  failing its SHA-256.
- Export → fresh empty database → `sync` → `import-snapshot`: researched went
  **0 → 2,826**, every table fully written.
- The next run would **skip 2,675** and pick up **158**: the 151 that failed
  last time (failures saved nothing, so they are retried by design) plus the 9
  never started, less two with a known identity problem.
- `hydrate-screenshots`: all 20,417 back, **0** corrupt.

## Switching to Neon later

Point output at the production database instead of the instance: put the
connection string in SSM as `/employer-verification/DATABASE_URL`, and change
the `DATABASE_URL=` line in `user-data.sh` to read it with `secret`. `Job`
becomes live again and the seed becomes unnecessary.

Do **not** copy the repository root's `.env` value — it points at a developer
Postgres on `localhost:5433`, and an instance using it would boot, fail every
query, and look like an empty database. Neon's string is only in the repo's
GitHub Actions secret, which no token can read; the
`push-database-url-to-ssm.yml` workflow copies it into SSM over OIDC, and is
runnable now that it is on `main`.

## Known gaps

- The CloudWatch billing alarm stays in `INSUFFICIENT_DATA` until **Receive
  billing alerts** is enabled in Billing preferences. There is no API for that
  checkbox. The budgets do not depend on it.
- A 4 GB restore on an 8 GB **instance** is unproven; it works on a 16 GB Mac.
- Gross usage once included **$0.0012 of Bedrock** (Claude Haiku/Sonnet). Nothing
  in this pipeline calls Bedrock; the likely source is the AWS Agent Toolkit's
  MCP server. Worth confirming if it recurs.
- The image is ~2.1 GB, mostly Chromium and fonts. ECR keeps the last 3.
- A run started from the CLI cannot be cancelled from the UI.

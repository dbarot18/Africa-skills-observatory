# Deploying Employer Verification on AWS

Everything runs on AWS. There is no Netlify site and no second front end: one
container holds the agent, a real Chrome, and the UI, and you reach it through
an SSM tunnel rather than over the public internet.

Account **126679582787**, region **us-east-1**, profile **`asu-ev`**.

> The machine's `default` profile is account `843165614011` — a different
> account. Every script here refuses to run against anything but the expected
> account, and every command below passes `--profile asu-ev`.

## The model does not run on AWS

Inference stays on the ASU Research Computing gateway: `qwen38-27b` at
`https://openai.rc.asu.edu/v1`, authenticated with `RESEARCH_API_KEY`. AWS
supplies compute only. No Bedrock, no AWS-hosted model, no AWS inference
credentials.

`run.ts doctor` on the instance must report `qwen38-27b @ openai.rc.asu.edu`.
If it ever names an AWS endpoint, that is a bug.

## What the cost guardrails can and cannot do

**AWS Budgets refreshes about three times a day.** A budget notification or
budget action can fire 8–12 hours after the spend that triggered it. It is a
backstop, not a kill switch, and treating it as one is the mistake this section
exists to prevent.

What actually bounds the bill, in order of how fast it reacts:

| Control | Reacts in | Where |
|---|---|---|
| Backfill powers the machine off when the queue empties | seconds | `run.ts backfill` + `InstanceInitiatedShutdownBehavior: terminate` |
| Idle alarm terminates below 3% CPU for 60 min | ~1 hour | `aws/launch.sh` |
| Spot max price `$0.15/h` | immediate | `aws/launch.sh` |
| No NAT Gateway, no load balancer, no Elastic IP | always | `aws/provision.sh` |
| Cost anomaly alert (≥ $1) | hours | `aws/guardrails.sh` |
| Zero-real-spend budget ($0.01, credits applied) | 8–12 h | `aws/guardrails.sh` |
| Credit-burn budget ($100, credits excluded) | 8–12 h | `aws/guardrails.sh` |

The absence of a NAT Gateway matters more than it looks. It is about
**$32/month**, it is not free tier, and it is the single most common way an
account that "isn't running anything" starts billing. The instance sits in a
public subnet with a public IP that is released when it terminates.

The two budgets ask opposite questions, which is why their `CostTypes` differ:

- `zero-real-spend` sets `IncludeCredit: true`, so it tracks what you actually
  **owe** after credits. It trips on the first cent that credits do not cover —
  this is the card-charge alarm.
- `credit-burn` sets `IncludeCredit: false`, so it tracks **gross** usage and
  shows how fast the $100 is going.

Getting those backwards makes both useless.

## Architecture

```
  your laptop ──SSM port-forward──► EC2 (no inbound ports at all)
   localhost:3001  ─────────────────►  UI + agent  :3001
   localhost:6080  ─────────────────►  noVNC :6080 ─► Xvfb :99 ─► Chrome
                                              │
                                              ▼
                                    Neon Postgres (production)
                                      reads  "Job"      SELECT only
                                      writes research.* its own schema
```

**No inbound ports.** SSM Session Manager dials out from the instance, so the
security group has zero inbound rules and nothing is published to the internet.
The alternative — public 443 behind nginx basic auth — would put a machine
holding unreviewed allegations about named companies on the open internet
behind one shared password. The app still has its own basic auth as defence in
depth.

**ARM64 (Graviton).** Both instance roles are arm64, so one image serves both,
it builds natively on an Apple Silicon Mac, and it is cheaper per vCPU-hour.
Debian's `chromium` has a first-class arm64 build.

| Role | Instance | Lifecycle | Cost |
|---|---|---|---|
| `backfill` | `c7g.2xlarge` spot, 16 lanes | terminates itself when done | ~$1.20 one-off |
| `ui` | `t4g.small` on-demand, 2 lanes | stays up | ~$12/month |

Neither is free tier. Free tier's 1 GB instances cannot run Chrome lanes.

**Spot interruption is safe.** Companies commit as they finish and
`researchedIds()` never re-researches one, so a reclaim means restart and
continue, not redo.

## Runtimes

From the measured **148 s median per company** (`research.agent_action`, not a
guess):

| Scope | 16 lanes (backfill) | 2 lanes (always-on) |
|---|---|---|
| 2,835 companies | ~7.3 h | ~58 h |
| 4,000 companies | ~10.3 h | ~82 h |

A watched (headed) lane runs about half as fast and uses about twice the
memory, which is why watch mode is capped at one company.

## First deploy

```bash
cd "computer use"
```

**1. Guardrails, before anything can bill.**

```bash
./aws/guardrails.sh
```

Then confirm the SNS email subscription — AWS sends a link, and until you click
it the anomaly alerts go nowhere.

**2. Infrastructure.** Free; creates no compute.

```bash
./aws/provision.sh
```

**3a. Or skip the production database for now — ship a seed.**

The employer list is the only thing a run needs from `Job`, and `Job` is not in
the repository and cannot be. `export-seed` freezes that list to a ~2 MB file
that ships inside the image, so a machine with no access to the job database can
still work the full inventory:

```bash
node --import tsx run.ts export-seed
```

The run then reads `data/employers.seed.json` — automatically when no
`DATABASE_URL` is present, or explicitly with `--seed` / `RESEARCH_SEED_FILE`.
A live `Job` table always wins where one exists, so a stale snapshot can never
silently shadow real data, and every run prints the seed's age.

It is a **snapshot**: postings keep arriving, so re-export rather than letting
one drift. Research output still needs somewhere to go — see "Interconnection,
still open" at the end of this file.

**3b. The production database string.** Not copied automatically: the local
`.env` points at a developer Postgres on `localhost:5433`, and an instance
using that would boot, fail every query, and look like an empty database rather
than a misconfiguration. Take it from Neon or the repo's GitHub Actions secret.
The leading space keeps it out of your shell history.

```bash
 aws ssm put-parameter --name /employer-verification/DATABASE_URL --type SecureString --profile asu-ev --overwrite --value '<neon connection string>'
```

**4. Build and push.**

```bash
./aws/push-image.sh
```

**5. Launch.** This is the first step that costs money.

```bash
./aws/launch.sh backfill
```

**6. Watch it.**

```bash
./aws/tunnel.sh
```

UI at `http://localhost:3001`, Chrome at `http://localhost:6080/vnc.html`.
Username `adi`; the password is in SSM:

```bash
aws ssm get-parameter --name /employer-verification/RESEARCH_UI_PASSWORD --with-decryption --profile asu-ev --query Parameter.Value --output text
```

On the Run page, **Watch one company** starts a single visible browser on the
instance's virtual display; the Chrome view then shows it navigating.

## Secrets

Every secret lives in SSM Parameter Store as a `SecureString` (free; Secrets
Manager would be $0.40/secret/month) and is read at boot by the instance role,
which can read **only** `/employer-verification/*`.

Nothing is baked into the image and nothing is placed in user-data — user-data
is readable through the metadata service by every process on the instance, so a
key there is a key disclosed. On the instance they land in
`/etc/employer-verification.env`, mode 600, rather than on a `docker run`
command line, which `ps` would show to any user.

| Parameter | Purpose |
|---|---|
| `/employer-verification/RESEARCH_API_KEY` | ASU gateway |
| `/employer-verification/DATABASE_URL` | Neon; `Job` read-only, `research.*` written |
| `/employer-verification/RESEARCH_UI_PASSWORD` | site password (generated, never chosen) |

## The UI refuses to start without credentials

Binding anything other than loopback makes `RESEARCH_UI_USER` and
`RESEARCH_UI_PASSWORD` mandatory, and the password must be at least 16
characters. The server exits before opening the port rather than serving
openly. Loopback keeps working with no credentials, so local development is
unchanged.

## Shutting down

```bash
# What is running and what it costs
aws ec2 describe-instances --profile asu-ev \
  --filters Name=tag:Project,Values=employer-verification Name=instance-state-name,Values=running \
  --query 'Reservations[].Instances[].[InstanceId,InstanceType,LaunchTime]' --output table

# Stop everything
aws ec2 terminate-instances --profile asu-ev --instance-ids <id>
```

After a backfill, check nothing was left behind — a stray volume or unattached
Elastic IP is the most likely way this bill grows quietly:

```bash
aws ec2 describe-volumes --profile asu-ev --filters Name=status,Values=available --query 'Volumes[].[VolumeId,Size]' --output table
aws ec2 describe-addresses --profile asu-ev --query 'Addresses[?AssociationId==null].[PublicIp]' --output table
```

## Known gaps

- The CloudWatch billing alarm stays in `INSUFFICIENT_DATA` until **Receive
  billing alerts** is enabled in Billing preferences. There is no API for that
  checkbox. The budgets do not depend on it.
- Cost Anomaly Detection needs Cost Explorer enabled, which happens on first
  visit to the console and takes up to 24 h to populate.
- The image is 2.14 GB, mostly Chromium and fonts. ECR keeps the last 3.
- A run started from the CLI cannot be cancelled from the UI: the UI only holds
  a handle to the child it spawned itself.

## Interconnection, still open

The seed solves **input**: a machine with no `Job` table can still know which
2,835 companies to work. It does not solve **output**. Research writes
observations, facts, screenshots and CRM records to a Postgres `research.*`
schema, and that still needs a real home.

Three ways to close it, roughly in order of effort:

1. **Point at Neon** (what the plan assumed). Put the production connection
   string in SSM as in step 3b. `Job` becomes live again, the seed becomes
   unnecessary, and results land beside the main app's data in their own schema.
   One value, no new infrastructure.
2. **Postgres on the instance, dumped to S3 before shutdown.** No external
   database and no ongoing cost, but a self-terminating spot instance destroys
   its volume, so the dump step is not optional — miss it and ten hours of
   research is gone.
3. **RDS or Aurora Serverless.** Durable and independent, but it is the only
   option here with a standing monthly bill, and for a dataset this size that is
   hard to justify.

**RESOLVED: option 2 is implemented** — see "Where the data actually lives"
below. Options 1 and 3 remain available if this ever outgrows a single instance;
switching to Neon is one SSM parameter plus a change to the `DATABASE_URL` line
in `user-data.sh`.

## Where the data actually lives

Research output goes to a **Postgres container on the instance**, dumped to
**S3**. No managed database and no standing monthly bill — but the volume dies
with the instance, so nothing is safe until it has been dumped.

```
  ev-backfill ─┐
               ├─► ev-postgres (container, ev-net, loopback only)
  ev-ui      ──┘         │
                         └──► s3://employer-verification-126679582787
                                checkpoints/<instance>/…   every 20 min, expire 7d
                                final/…                    kept
```

Three dump triggers, because a spot instance gives about **two minutes'** notice:

| Trigger | Why |
|---|---|
| Every 20 minutes | Bounds worst-case loss to 20 minutes |
| Spot interruption notice | `db-backup.sh watch` polls `/spot/instance-action` every 5 s |
| Backfill exit, any code | `terminate-when-done.sh` dumps **before** deciding whether to shut down |

That last ordering is the important one: a shutdown that skipped the dump would
destroy the whole run. If the final dump **fails**, the instance deliberately
stays up rather than terminating — a few cents an hour is far cheaper than
silent total data loss.

On boot the newest object across both prefixes is restored, so a reclaim is a
restart and not a redo: `researchedIds()` then skips everything already done.

The bucket is private, encrypted, versioned, with old versions expiring at 30
days. The instance can write and read dumps but **cannot delete** them — a
backup script that can destroy its own history is a well-worn way to lose data.

**Verified end to end**, not assumed: seeded 2,835 companies into a fresh
Postgres with no `Job` table, dumped to S3, dropped the schema, restored — 2,835
back with zero errors.

### Recovering a dump by hand

```bash
aws s3 ls s3://employer-verification-126679582787/ --recursive --profile asu-ev
aws s3 cp s3://employer-verification-126679582787/final/<name>.dump . --profile asu-ev
pg_restore -d "$DATABASE_URL" --clean --if-exists --no-owner --no-acl <name>.dump
```

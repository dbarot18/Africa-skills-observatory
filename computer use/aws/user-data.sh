#!/usr/bin/env bash
#
# Instance bootstrap. Runs once, as root, at first boot.
#
# Deliberately contains NO secrets. User-data is readable by any process on the
# instance through the metadata service, so anything written here is disclosed
# to everything running on the box. Secrets are pulled from SSM Parameter Store
# by the instance role instead, at the moment they are needed.
set -euxo pipefail
exec > >(tee /var/log/employer-verification-boot.log) 2>&1

PROJECT="employer-verification"

# Identity comes from the instance metadata service, NOT from `aws sts`.
#
# Ubuntu's image does not ship the AWS CLI, so calling `aws` before the install
# step below fails with "command not found" — and under `set -e` that aborts
# the entire bootstrap on line 15, leaving a running instance that installed
# nothing and looks healthy. The identity document carries both values and
# needs no tooling at all.
TOKEN="$(curl -sf -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 21600')"
IDENTITY="$(curl -sf -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/dynamic/instance-identity/document)"
REGION="$(echo "$IDENTITY" | grep -o '"region"[^,]*' | cut -d'"' -f4)"
ACCOUNT_ID="$(echo "$IDENTITY" | grep -o '"accountId"[^,]*' | cut -d'"' -f4)"
ECR="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${PROJECT}"
echo "region=$REGION account=$ACCOUNT_ID"

# Ubuntu 24.04 ships the SSM agent as a snap and it is already running; that is
# what makes the tunnel work with no inbound port.
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends docker.io unzip curl

# The AWS CLI is not preinstalled on Ubuntu's image. Everything below this
# point may use `aws`; nothing above it may.
if ! command -v aws >/dev/null; then
  # Derived from the kernel rather than hardcoded: this same script runs on
  # Graviton (aarch64) and on Intel (x86_64), and the wrong archive installs a
  # binary that cannot execute.
  CLI_ARCH="$(uname -m)"
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${CLI_ARCH}.zip" -o /tmp/awscliv2.zip
  unzip -q /tmp/awscliv2.zip -d /tmp
  /tmp/aws/install
  export PATH="/usr/local/bin:$PATH"
fi
command -v aws >/dev/null || { echo "AWS CLI install failed" >&2; exit 1; }

systemctl enable --now docker

# Pulled early: the backup script is extracted from this image below, and
# nothing can be restored until that script exists.
aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$ECR"
docker pull "${ECR}:latest"


secret() {
  aws ssm get-parameter --name "/${PROJECT}/$1" --with-decryption \
    --region "$REGION" --query Parameter.Value --output text
}

BUCKET="${PROJECT}-${ACCOUNT_ID}"

# ── Postgres on the instance ─────────────────────────────────────────────────
#
# Research output goes here rather than to a managed database. The trade is
# explicit: no standing monthly bill, but the volume dies with the instance, so
# durability is entirely the S3 dump's job (see db-backup.sh). Nothing is safe
# here until it has been dumped.
#
# Bound to 127.0.0.1 and given a generated password: the port must not be
# reachable even if a security-group rule is ever added by mistake.
PGPASS="$(openssl rand -hex 24)"
docker network create ev-net >/dev/null 2>&1 || true
docker volume create ev-pgdata >/dev/null
docker run -d --name ev-postgres --restart unless-stopped \
  --network ev-net \
  -e POSTGRES_USER=research \
  -e POSTGRES_PASSWORD="$PGPASS" \
  -e POSTGRES_DB=research \
  -v ev-pgdata:/var/lib/postgresql/data \
  -p 127.0.0.1:5432:5432 \
  --health-cmd="pg_isready -U research" --health-interval=5s --health-timeout=3s --health-retries=20 \
  postgres:16

# Nothing may touch the database until it is actually accepting connections;
# migrations run at app start and would otherwise fail on a cold container.
for _ in $(seq 1 60); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' ev-postgres 2>/dev/null)" = "healthy" ] && break
  sleep 2
done

# Taken OUT OF THE IMAGE rather than inlined here.
#
# EC2 caps user-data at 16 KB, and inlining the backup script pushed this file
# to 14.4 KB — close enough that the next added comment would have broken the
# launch. Extracting it from the image also guarantees the script matches the
# code it is backing up, instead of drifting from whatever was last pasted in.
docker run --rm --entrypoint cat "${ECR}:latest" /app/aws/db-backup.sh > /usr/local/bin/db-backup.sh
chmod 755 /usr/local/bin/db-backup.sh
test -s /usr/local/bin/db-backup.sh || { echo "db-backup.sh missing from image" >&2; exit 1; }

export DUMP_BUCKET="$BUCKET" AWS_REGION="$REGION"

# Restore before the app starts. This is what makes a spot reclaim a restart
# rather than a redo: the newest dump — which may be a checkpoint from the
# interrupted run — comes back, and researchedIds() then skips everything
# already done.
/usr/local/bin/db-backup.sh restore || echo "restore failed; continuing with an empty database"

# Secrets go to a root-only env file rather than onto the docker command line:
# a command line is visible in `ps` output to every user on the machine.
umask 077
cat > /etc/employer-verification.env <<EOF
# The Postgres container beside this one, addressed by container name over the
# shared network. NOT the production Neon database: research output is written
# here and survives only via the S3 dump.
DATABASE_URL=postgresql://research:${PGPASS}@ev-postgres:5432/research
# This database holds research.* but NO "Job" table, so the employer list comes
# from the seed shipped in the image. Set explicitly, because the automatic
# fallback only triggers when DATABASE_URL is absent — and here it is present.
RESEARCH_SEED_FILE=/app/data/employers.seed.json
RESEARCH_API_KEY=$(secret RESEARCH_API_KEY)
RESEARCH_UI_USER=adi
RESEARCH_UI_PASSWORD=$(secret RESEARCH_UI_PASSWORD)
RESEARCH_BIND=0.0.0.0
PORT=3001
RESEARCH_DISPLAY=:99
# 6 lanes fits 8 GB. More lanes on this instance means the OOM killer
# reaping Chrome mid-navigation, which reads as random failures.
RESEARCH_CONCURRENCY=${RESEARCH_CONCURRENCY:-6}
EOF
chmod 600 /etc/employer-verification.env

# The UI, always up, with the watchable desktop.
#
# Ports are published to 127.0.0.1 ONLY. The security group has no inbound
# rules either, so this is belt and braces: even if a rule were added by
# mistake, nothing would be listening on a public interface. Access is the SSM
# tunnel, which reaches loopback from inside the instance.
docker run -d --name ev-ui --restart unless-stopped \
  --network ev-net \
  --shm-size=1g \
  --env-file /etc/employer-verification.env \
  -p 127.0.0.1:3001:3001 \
  -p 127.0.0.1:6080:6080 \
  "${ECR}:latest"

# ── Public URL via Cloudflare Tunnel ─────────────────────────────────────────
#
# Opt-in. When PUBLIC_TUNNEL=1, cloudflared dials OUT to Cloudflare and gets a
# public HTTPS hostname, so the security group still has zero inbound rules and
# nothing is listening on a public interface. That is the only reason this is
# acceptable at all.
#
# What it DOES change: the UI becomes reachable by anyone with the URL, and the
# only thing between them and unreviewed findings about named real companies is
# the basic-auth password. The server refuses to start without one, and the
# password is 24 random bytes from SSM, but it is a single shared secret on the
# open internet. Leave this off unless a person actually needs to reach it.
#
# A quick tunnel's hostname is random and changes on every restart. A stable
# name needs a Cloudflare account and a domain.
if [ "${PUBLIC_TUNNEL:-0}" = "1" ]; then
  TUNNEL_ARCH="$(dpkg --print-architecture)"
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${TUNNEL_ARCH}" \
    -o /usr/local/bin/cloudflared
  chmod 755 /usr/local/bin/cloudflared

  # The URL is only ever printed to cloudflared's own log, so it is captured to
  # a known path for `aws ssm send-command` to read back.
  nohup /usr/local/bin/cloudflared tunnel --no-autoupdate \
    --url http://127.0.0.1:3001 > /var/log/cloudflared.log 2>&1 &

  for _ in $(seq 1 60); do
    PUBLIC_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' /var/log/cloudflared.log 2>/dev/null | head -1)"
    [ -n "$PUBLIC_URL" ] && break
    sleep 2
  done
  echo "${PUBLIC_URL:-unavailable}" > /var/log/public-url.txt
  logger -t employer-verification "public URL: ${PUBLIC_URL:-unavailable}"
fi

# The backfill, when this instance was launched for one. It is a SEPARATE
# container so a crash in the long run cannot take the UI down with it, and so
# the UI keeps serving progress while the backfill works.
if [ "${RUN_BACKFILL:-0}" = "1" ]; then
  docker run -d --name ev-backfill \
    --network ev-net \
    --shm-size=1g \
    --env-file /etc/employer-verification.env \
    -e RESEARCH_SHUTDOWN_WHEN_DONE=0 \
    "${ECR}:latest" \
    node --import tsx /app/run.ts backfill

  # The instance ends itself when the backfill container exits cleanly.
  #
  # This runs on the HOST rather than inside the container because a container
  # cannot power off its host. Paired with
  # InstanceInitiatedShutdownBehavior=terminate, a clean finish deletes the
  # instance and its volume — which is the only cost control that acts in
  # seconds rather than in the 8-12 hours a budget takes to notice.
  cat > /usr/local/bin/terminate-when-done.sh <<WATCH
#!/usr/bin/env bash
set -uo pipefail
export DUMP_BUCKET="${BUCKET}" AWS_REGION="${REGION}"
code="\$(docker wait ev-backfill)"

# DUMP BEFORE SHUTTING DOWN, ALWAYS, whatever the exit code.
#
# The volume dies with the instance, so a shutdown that skips this destroys
# every company researched in the run. This ordering is the single most
# important line in the file: dump first, decide about terminating second.
logger -t employer-verification "backfill exited \$code; writing final dump before anything else"
if /usr/local/bin/db-backup.sh dump final; then
  logger -t employer-verification "final dump written"
else
  # No dump means no data. Terminating now would be silent, total data loss, so
  # the instance stays up and keeps costing a few cents an hour instead. That is
  # the cheaper mistake by an enormous margin.
  logger -t employer-verification "FINAL DUMP FAILED - staying up so the data can be recovered by hand"
  exit 1
fi

if [ "\$code" = "0" ]; then
  logger -t employer-verification "clean finish; terminating instance"
  shutdown -h now
else
  # A failed run is exactly when a person needs to log in and look. The data is
  # already safe in S3 either way.
  logger -t employer-verification "non-zero exit; staying up for inspection"
fi
WATCH
  chmod +x /usr/local/bin/terminate-when-done.sh
  nohup /usr/local/bin/terminate-when-done.sh >/dev/null 2>&1 &

fi

# ── Checkpoints, for EVERY role ──────────────────────────────────────────────
#
# This used to live inside the RUN_BACKFILL block, on the assumption that only
# a backfill produces data worth saving. That was wrong, and it cost real work:
# a `ui` instance left running for two days researched 2,826 companies - 4 GB,
# 20,417 screenshots - with no checkpoint process running at all. Everything
# depended on somebody remembering to dump by hand before the instance died.
#
# Any instance with a database attached can accumulate data, so any instance
# gets the watcher. It costs one sleeping shell and an hourly pg_dump.
DUMP_BUCKET="$BUCKET" AWS_REGION="$REGION" CHECKPOINT_MINUTES="${CHECKPOINT_MINUTES:-60}" \
  nohup /usr/local/bin/db-backup.sh watch >/var/log/employer-verification-backup.log 2>&1 &

logger -t employer-verification "boot complete"

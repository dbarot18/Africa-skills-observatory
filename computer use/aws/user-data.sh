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
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-aarch64.zip" -o /tmp/awscliv2.zip
  unzip -q /tmp/awscliv2.zip -d /tmp
  /tmp/aws/install
  export PATH="/usr/local/bin:$PATH"
fi
command -v aws >/dev/null || { echo "AWS CLI install failed" >&2; exit 1; }

systemctl enable --now docker

secret() {
  aws ssm get-parameter --name "/${PROJECT}/$1" --with-decryption \
    --region "$REGION" --query Parameter.Value --output text
}

aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$ECR"
docker pull "${ECR}:latest"

# Secrets go to a root-only env file rather than onto the docker command line:
# a command line is visible in `ps` output to every user on the machine.
umask 077
cat > /etc/employer-verification.env <<EOF
DATABASE_URL=$(secret DATABASE_URL)
RESEARCH_API_KEY=$(secret RESEARCH_API_KEY)
RESEARCH_UI_USER=adi
RESEARCH_UI_PASSWORD=$(secret RESEARCH_UI_PASSWORD)
RESEARCH_BIND=0.0.0.0
PORT=3001
RESEARCH_DISPLAY=:99
RESEARCH_CONCURRENCY=${RESEARCH_CONCURRENCY:-16}
EOF
chmod 600 /etc/employer-verification.env

# The UI, always up, with the watchable desktop.
#
# Ports are published to 127.0.0.1 ONLY. The security group has no inbound
# rules either, so this is belt and braces: even if a rule were added by
# mistake, nothing would be listening on a public interface. Access is the SSM
# tunnel, which reaches loopback from inside the instance.
docker run -d --name ev-ui --restart unless-stopped \
  --shm-size=1g \
  --env-file /etc/employer-verification.env \
  -p 127.0.0.1:3001:3001 \
  -p 127.0.0.1:6080:6080 \
  "${ECR}:latest"

# The backfill, when this instance was launched for one. It is a SEPARATE
# container so a crash in the long run cannot take the UI down with it, and so
# the UI keeps serving progress while the backfill works.
if [ "${RUN_BACKFILL:-0}" = "1" ]; then
  docker run -d --name ev-backfill \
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
  cat > /usr/local/bin/terminate-when-done.sh <<'WATCH'
#!/usr/bin/env bash
set -uo pipefail
code="$(docker wait ev-backfill)"
if [ "$code" = "0" ]; then
  logger -t employer-verification "backfill finished cleanly; terminating instance"
  shutdown -h now
else
  # A failed run is exactly when a person needs to log in and look. Staying up
  # costs a few cents an hour; terminating would destroy the logs.
  logger -t employer-verification "backfill exited $code; staying up for inspection"
fi
WATCH
  chmod +x /usr/local/bin/terminate-when-done.sh
  nohup /usr/local/bin/terminate-when-done.sh >/dev/null 2>&1 &
fi

logger -t employer-verification "boot complete"

#!/usr/bin/env bash
#
# Launch an instance.
#
#   ./aws/launch.sh backfill    m7i-flex.large, 6 lanes, self-terminating
#   ./aws/launch.sh ui          m7i-flex.large, stays up -- NO idle alarm, terminate it yourself
#
# Both default to m7i-flex.large, the largest type the AWS Free Plan accepts.
# It is x86_64: push-image.sh and provision.sh must build/select amd64 to match.
#
# This is the only script here that starts billing.
set -euo pipefail

PROFILE="${AWS_PROFILE_NAME:-asu-ev}"
REGION="${AWS_REGION:-us-east-1}"
PROJECT="employer-verification"
EXPECTED_ACCOUNT="${EXPECTED_ACCOUNT:-126679582787}"
ROLE="$1"

aws_() { aws --profile "$PROFILE" --region "$REGION" "$@"; }
ACCOUNT_ID="$(aws_ sts get-caller-identity --query Account --output text)"
[ "$ACCOUNT_ID" = "$EXPECTED_ACCOUNT" ] || { echo "REFUSING: wrong account $ACCOUNT_ID" >&2; exit 1; }

# Refuse to start a second instance of the same role. Duplicates are the
# cheapest mistake to make and the easiest to not notice, because the UI looks
# identical whichever one you tunnel to.
EXISTING="$(aws_ ec2 describe-instances \
  --filters "Name=tag:Project,Values=$PROJECT" "Name=tag:Role,Values=$ROLE" \
            "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].InstanceId' --output text)"
if [ -n "$EXISTING" ]; then
  echo "A '$ROLE' instance already exists: $EXISTING" >&2
  echo "Terminate it first, or tunnel to it with ./aws/tunnel.sh" >&2
  exit 1
fi

case "$ROLE" in
  backfill)
    # m7i-flex.large: 2 vCPU / 8 GB, and the largest FREE-TIER-ELIGIBLE type
    # available. The account is on the AWS Free Plan, which refuses any other
    # instance type outright ("not eligible for Free Tier") — that refusal is
    # the guardrail that keeps spend off the credit card, so it is worked
    # within rather than around.
    #
    # RAM is the binding constraint, not CPU: the pipeline is gateway-bound at
    # 148 s median per company, so lanes matter far more than clock speed, and
    # each Chrome lane needs roughly 0.5-1 GB. 8 GB supports about 6 lanes,
    # which puts the ~2,835-company inventory at roughly 19 hours.
    TYPE="${BACKFILL_TYPE:-m7i-flex.large}"
    # On demand, not spot. Free-tier hours apply to on-demand usage; a spot
    # request is billed separately and would leave the free allowance unused.
    MARKET=""
    USERDATA_EXTRA="RUN_BACKFILL=1 PUBLIC_TUNNEL=${PUBLIC_TUNNEL:-0}"
    ;;
  ui)
    # Same free-tier type as the backfill, for two reasons: 8 GB is what lets
    # runs started from the UI use more than a couple of lanes, and keeping one
    # architecture means one image. t4g.small would be arm64 and would need a
    # second build that then drifts.
    TYPE="${UI_TYPE:-m7i-flex.large}"
    MARKET=""
    USERDATA_EXTRA="RUN_BACKFILL=0 PUBLIC_TUNNEL=${PUBLIC_TUNNEL:-0}"
    ;;
  *) echo "Usage: $0 backfill|ui" >&2; exit 1 ;;
esac

# Insert the role switch immediately after the shebang.
#
# NOT `sed "1a export …"`: that is a GNU extension. BSD sed, which is what
# macOS ships, requires `1a\` and a real newline, and fails with "command a
# expects \ followed by text". Worse, the failure is not fatal to the pipeline
# — the command substitution simply yields an EMPTY string, the instance
# launches with empty user-data, boots into a bare Ubuntu that installs
# nothing, and looks healthy while doing absolutely nothing. printf and tail
# behave identically on both platforms.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
USER_DATA="$(printf '#!/usr/bin/env bash\nexport %s\n%s\n' \
  "$USERDATA_EXTRA" "$(tail -n +2 "$SCRIPT_DIR/user-data.sh")")"

# An empty or truncated user-data is the failure this guards against, so it is
# checked rather than assumed.
USER_DATA_BYTES="$(printf '%s' "$USER_DATA" | wc -c | tr -d ' ')"
if [ "$USER_DATA_BYTES" -lt 500 ]; then
  echo "REFUSING: user-data came out suspiciously short. Check aws/user-data.sh." >&2
  exit 1
fi

# EC2 rejects user-data above 16 KB. The error is not obvious at the call site,
# and the previous design — inlining db-backup.sh here — reached 14.4 KB, so
# this is a live constraint rather than a theoretical one. db-backup.sh is now
# extracted from the image at boot instead.
if [ "$USER_DATA_BYTES" -gt 15000 ]; then
  echo "REFUSING: user-data is ${USER_DATA_BYTES} bytes; EC2's limit is 16384." >&2
  echo "Move something out of user-data.sh and into the image." >&2
  exit 1
fi
echo "user-data: ${USER_DATA_BYTES} bytes"

echo "Launching $ROLE ($TYPE)…"

# Spot interruption is safe here: companies are committed as they finish and
# `researchedIds()` never re-researches one, so a reclaim means restart and
# continue, not redo.
# shellcheck disable=SC2086
INSTANCE_ID="$(aws_ ec2 run-instances \
  --launch-template "LaunchTemplateName=$PROJECT,Version=\$Latest" \
  --instance-type "$TYPE" \
  $MARKET \
  --user-data "$USER_DATA" \
  --tag-specifications \
      "ResourceType=instance,Tags=[{Key=Project,Value=$PROJECT},{Key=Role,Value=$ROLE},{Key=Name,Value=$PROJECT-$ROLE}]" \
      "ResourceType=volume,Tags=[{Key=Project,Value=$PROJECT},{Key=Role,Value=$ROLE}]" \
  --query 'Instances[0].InstanceId' --output text)"

echo "Instance: $INSTANCE_ID"
echo "Waiting for it to run…"
aws_ ec2 wait instance-running --instance-ids "$INSTANCE_ID"

# ── Idle guard ───────────────────────────────────────────────────────────────
#
# The self-terminate path in the runner covers a clean finish. This covers the
# other case: the backfill process dies, or never started, and the instance
# sits there billing. Budgets would not notice for 8-12 hours; this notices in
# one.
#
# BACKFILL ONLY. The `ui` role is meant to stay up, and an idle UI sits near 0%
# CPU by definition — arming this on it would terminate the always-on instance
# exactly one hour after launch, every time.
if [ "$ROLE" = "backfill" ]; then
  # `notBreaching`, NOT `breaching`, for missing data.
  #
  # A brand-new instance has published no CPU datapoints at all, so with
  # `breaching` every one of the 12 evaluation periods counts as a breach and
  # the alarm fires within ~90 seconds of being created — terminating the
  # instance before it has finished installing Docker. Measured: the alarm went
  # INSUFFICIENT_DATA -> ALARM -> terminate 92 seconds after creation.
  #
  # With `notBreaching`, missing data keeps the alarm OK, and it can only fire
  # once 12 real datapoints have come in below the threshold — which is an hour
  # of a genuinely idle instance, which is the thing being guarded against.
  aws_ cloudwatch put-metric-alarm \
    --alarm-name "${PROJECT}-${ROLE}-idle-${INSTANCE_ID}" \
    --alarm-description "Terminate a backfill instance that has stopped doing work" \
    --namespace AWS/EC2 --metric-name CPUUtilization \
    --dimensions "Name=InstanceId,Value=$INSTANCE_ID" \
    --statistic Average --period 300 --evaluation-periods 12 --datapoints-to-alarm 12 \
    --threshold 3 --comparison-operator LessThanThreshold \
    --treat-missing-data notBreaching \
    --alarm-actions "arn:aws:automate:${REGION}:ec2:terminate" \
    --tags "Key=Project,Value=$PROJECT"
  echo "Idle alarm armed: terminates after 60 min of real datapoints below 3% CPU."
else
  echo "No idle alarm: the '$ROLE' role is meant to stay up."
fi

echo
echo "─────────────────────────────────────────────────────────────"
echo "Running. THIS IS NOW COSTING MONEY."
echo
echo "  Watch boot:  aws ssm start-session --target $INSTANCE_ID --profile $PROFILE"
echo "  Open the UI: ./aws/tunnel.sh"
echo "  Terminate:   aws ec2 terminate-instances --instance-ids $INSTANCE_ID --profile $PROFILE"
echo
echo "The instance needs 2-3 minutes to install Docker and pull the image"
echo "before the UI answers."

#!/usr/bin/env bash
#
# Open the instance's UI and its Chrome view on this machine.
#
#   ./aws/tunnel.sh            the running instance (ui role preferred)
#   ./aws/tunnel.sh i-0abc123  a specific instance
#
# This is how "log on to the EC2 instance and see the Chrome window opening"
# actually works. SSM Session Manager dials OUT from the instance, so there is
# no inbound port, no public listener, and nothing to expose. The tunnel is
# authenticated by the same IAM identity as every other command here.
set -euo pipefail

PROFILE="${AWS_PROFILE_NAME:-asu-ev}"
REGION="${AWS_REGION:-us-east-1}"
PROJECT="employer-verification"
UI_PORT="${UI_PORT:-3001}"
VNC_PORT="${VNC_PORT:-6080}"

aws_() { aws --profile "$PROFILE" --region "$REGION" "$@"; }

TARGET="${1:-}"
if [ -z "$TARGET" ]; then
  TARGET="$(aws_ ec2 describe-instances \
    --filters "Name=tag:Project,Values=$PROJECT" "Name=instance-state-name,Values=running" \
    --query 'sort_by(Reservations[].Instances[], &LaunchTime)[-1].InstanceId' --output text)"
fi
if [ -z "$TARGET" ] || [ "$TARGET" = "None" ]; then
  echo "No running instance found. Launch one with ./aws/launch.sh" >&2
  exit 1
fi
echo "Instance: $TARGET"

PASSWORD="$(aws_ ssm get-parameter --name "/$PROJECT/RESEARCH_UI_PASSWORD" \
  --with-decryption --query Parameter.Value --output text 2>/dev/null || echo '')"

# The Session Manager plugin is a separate install from the CLI and its absence
# produces a misleading "SessionManagerPlugin is not found" at the worst moment.
if ! command -v session-manager-plugin >/dev/null; then
  echo "The Session Manager plugin is missing. Install it with:" >&2
  echo "  brew install --cask session-manager-plugin" >&2
  exit 1
fi

cleanup() { kill %1 %2 2>/dev/null || true; }
trap cleanup EXIT

echo "Opening tunnels…"
aws_ ssm start-session --target "$TARGET" \
  --document-name AWS-StartPortForwardingSession \
  --parameters "{\"portNumber\":[\"3001\"],\"localPortNumber\":[\"$UI_PORT\"]}" >/dev/null &
aws_ ssm start-session --target "$TARGET" \
  --document-name AWS-StartPortForwardingSession \
  --parameters "{\"portNumber\":[\"6080\"],\"localPortNumber\":[\"$VNC_PORT\"]}" >/dev/null &

sleep 4
echo
echo "─────────────────────────────────────────────────────────────"
echo "  UI            http://localhost:${UI_PORT}"
echo "  Chrome view   http://localhost:${VNC_PORT}/vnc.html?autoconnect=1&resize=scale"
echo
echo "  user          adi"
if [ -n "$PASSWORD" ]; then
  echo "  password      stored in SSM; print it with:"
  echo "                aws ssm get-parameter --name /$PROJECT/RESEARCH_UI_PASSWORD \\"
  echo "                  --with-decryption --profile $PROFILE --query Parameter.Value --output text"
fi
echo
echo "Press the Watch button on the Run page, then open the Chrome view."
echo "Ctrl-C closes both tunnels."
wait

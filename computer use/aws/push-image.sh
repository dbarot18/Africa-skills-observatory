#!/usr/bin/env bash
#
# Build the image and push it to ECR.
#
#   ./aws/push-image.sh
#
# --platform linux/arm64 is explicit rather than implied. On an Apple Silicon
# Mac the default already matches, but on any x86 machine the default would
# produce an image the Graviton instance cannot run — and the failure appears
# only at launch, as an "exec format error" buried in cloud-init logs.
set -euo pipefail

PROFILE="${AWS_PROFILE_NAME:-asu-ev}"
REGION="${AWS_REGION:-us-east-1}"
PROJECT="employer-verification"
EXPECTED_ACCOUNT="${EXPECTED_ACCOUNT:-126679582787}"

aws_() { aws --profile "$PROFILE" --region "$REGION" "$@"; }
ACCOUNT_ID="$(aws_ sts get-caller-identity --query Account --output text)"
[ "$ACCOUNT_ID" = "$EXPECTED_ACCOUNT" ] || { echo "REFUSING: wrong account $ACCOUNT_ID" >&2; exit 1; }

ECR="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${PROJECT}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "Building linux/arm64…"
docker build --platform linux/arm64 -t "${PROJECT}:latest" "$REPO_ROOT"

aws_ ecr get-login-password | docker login --username AWS --password-stdin "$ECR"

# Tagged with the git SHA as well as :latest, so a running instance can be
# traced back to an exact commit. ":latest" alone makes "which code is this?"
# unanswerable the moment a second build exists.
SHA="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo nogit)"
docker tag "${PROJECT}:latest" "${ECR}:latest"
docker tag "${PROJECT}:latest" "${ECR}:${SHA}"
docker push "${ECR}:latest"
docker push "${ECR}:${SHA}"

echo
echo "Pushed ${ECR}:latest and :${SHA}"

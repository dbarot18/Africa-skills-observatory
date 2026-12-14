#!/usr/bin/env bash
#
# Build the image and push it to ECR.
#
#   ./aws/push-image.sh
#
# The platform is explicit rather than implied, and MUST match the instance
# type's architecture. A mismatch fails only at launch, as an "exec format
# error" buried in cloud-init logs, hours after the build looked fine.
#
#   linux/arm64  Graviton: t4g.*, c7g.*
#   linux/amd64  Intel/AMD: m7i-flex.*, c7i-flex.*, t3.*
#
# Override with PLATFORM=linux/amd64. Building the non-native platform on an
# Apple Silicon Mac goes through QEMU emulation and takes roughly ten times as
# long, which is expected rather than a hang.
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

# Default matches launch.sh, whose default instance (m7i-flex.large) is x86.
# These two MUST agree; an arm64 image on an Intel instance fails at boot.
PLATFORM="${PLATFORM:-linux/amd64}"
echo "Building ${PLATFORM}…"
docker buildx build --platform "$PLATFORM" --load -t "${PROJECT}:latest" "$REPO_ROOT"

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

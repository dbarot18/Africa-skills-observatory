#!/usr/bin/env bash
#
# One-time infrastructure for the Employer Verification deployment.
#
#   ./aws/provision.sh
#
# Creates: an ECR repository, an SSM parameter for each secret, an instance
# role, a security group with NO inbound rules, and a launch template.
# Creates no instance and costs essentially nothing (ECR storage is ~$0.21/mo
# for this image; everything else is free).
#
# ── Two decisions worth understanding ────────────────────────────────────────
#
# NO INBOUND PORTS. Access goes through SSM Session Manager port forwarding,
# which dials OUT from the instance to AWS and needs no open port, no public
# web listener, and no TLS certificate to manage. The alternative — a public
# 443 behind nginx basic auth — means a machine holding unreviewed allegations
# about named companies is reachable from the internet and protected by one
# shared password. Port forwarding removes that surface entirely, and AWS
# authenticates the tunnel with the same IAM identity as everything else.
#
# ARM64 (GRAVITON), NOT x86. The image is built on an Apple Silicon Mac, so
# arm64 builds natively in seconds while x86 would be emulated and slow. It is
# also ~20% cheaper per vCPU-hour, and both instance roles below are then the
# same architecture, so ONE image serves both. Debian's chromium has a
# first-class arm64 build, which is the thing that would otherwise block this.
set -euo pipefail

PROFILE="${AWS_PROFILE_NAME:-asu-ev}"
REGION="${AWS_REGION:-us-east-1}"
PROJECT="employer-verification"
EXPECTED_ACCOUNT="${EXPECTED_ACCOUNT:-126679582787}"

aws_() { aws --profile "$PROFILE" --region "$REGION" "$@"; }

ACCOUNT_ID="$(aws_ sts get-caller-identity --query Account --output text)"
if [ "$ACCOUNT_ID" != "$EXPECTED_ACCOUNT" ]; then
  echo "REFUSING: expected account $EXPECTED_ACCOUNT, got $ACCOUNT_ID." >&2
  exit 1
fi
echo "Account $ACCOUNT_ID in $REGION"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# ── 1. Secrets into SSM Parameter Store ──────────────────────────────────────
#
# SecureString parameters are free (Secrets Manager is $0.40/secret/month) and
# are read by the instance role at boot. They are NEVER baked into the image or
# written into user-data: user-data is readable by anything that can reach the
# instance metadata service, so a key placed there is a key disclosed to every
# process on the box.
put_secret() {
  local name="$1" value="$2"
  if [ -z "$value" ]; then
    echo "  skip $name (not found locally)"
    return
  fi
  aws_ ssm put-parameter --name "/$PROJECT/$name" --type SecureString \
    --value "$value" --overwrite >/dev/null
  echo "  stored /$PROJECT/$name"
}

echo "Secrets:"
# Read from the local .env files rather than asking, so no secret is ever typed
# into a shell history or a terminal transcript.
read_env() {
  local key="$1" file="$2"
  [ -f "$file" ] || return 0
  grep -h "^${key}=" "$file" 2>/dev/null | tail -1 | sed "s/^${key}=//; s/^\"//; s/\"$//"
}
put_secret RESEARCH_API_KEY "$(read_env RESEARCH_API_KEY "$REPO_ROOT/.env")"

# DATABASE_URL is deliberately NOT copied from the local .env.
#
# The repository root's .env points at a developer Postgres on localhost:5433.
# An instance storing that would boot, fail every query, and report an empty
# database rather than an error — the worst kind of failure, because it looks
# like "no data" instead of "wrong data source". The production Neon string
# lives only in the GitHub Actions secret used by .github/workflows/sync.yml,
# so it has to be supplied deliberately, once.
LOCAL_DB="$(read_env DATABASE_URL "$REPO_ROOT/../.env")"
case "$LOCAL_DB" in
  *localhost*|*127.0.0.1*)
    echo "  skip DATABASE_URL (local .env points at localhost — not usable from EC2)" ;;
  "") echo "  skip DATABASE_URL (not found locally)" ;;
  *)  put_secret DATABASE_URL "$LOCAL_DB" ;;
esac

if ! aws_ ssm get-parameter --name "/$PROJECT/DATABASE_URL" >/dev/null 2>&1; then
  echo
  echo "  ACTION REQUIRED — the production database string is not stored yet."
  echo "  Get it from Neon or from the repo's GitHub Actions secret, then run:"
  echo
  echo "    aws ssm put-parameter --name /$PROJECT/DATABASE_URL --type SecureString \\"
  echo "      --profile $PROFILE --region $REGION --overwrite --value '<neon connection string>'"
  echo
  echo "  Prefix the command with a space so it stays out of your shell history."
  echo
fi

# The UI password is generated here rather than chosen, and stored only in SSM.
if ! aws_ ssm get-parameter --name "/$PROJECT/RESEARCH_UI_PASSWORD" >/dev/null 2>&1; then
  put_secret RESEARCH_UI_PASSWORD "$(openssl rand -base64 24)"
  echo "  (generated — read it with: aws ssm get-parameter --name /$PROJECT/RESEARCH_UI_PASSWORD --with-decryption --profile $PROFILE --query Parameter.Value --output text)"
fi

# ── 2. ECR repository ────────────────────────────────────────────────────────
if ! aws_ ecr describe-repositories --repository-names "$PROJECT" >/dev/null 2>&1; then
  aws_ ecr create-repository --repository-name "$PROJECT" \
    --image-scanning-configuration scanOnPush=true \
    --tags "Key=Project,Value=$PROJECT" >/dev/null
  echo "ECR repository created."
fi
# Keep only the last 3 images. Without this every rebuild accumulates ~2 GB
# forever, and storage is the one ECR charge that grows without being noticed.
aws_ ecr put-lifecycle-policy --repository-name "$PROJECT" --lifecycle-policy-text '{
  "rules": [{
    "rulePriority": 1,
    "description": "Keep only the 3 most recent images",
    "selection": { "tagStatus": "any", "countType": "imageCountMoreThan", "countNumber": 3 },
    "action": { "type": "expire" }
  }]
}' >/dev/null
ECR_URI="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${PROJECT}"
echo "ECR: $ECR_URI"

# ── 3. Instance role ─────────────────────────────────────────────────────────
ROLE="${PROJECT}-instance"
if ! aws_ iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws_ iam create-role --role-name "$ROLE" \
    --description "Employer Verification backfill instance" \
    --tags "Key=Project,Value=$PROJECT" \
    --assume-role-policy-document '{
      "Version": "2012-10-17",
      "Statement": [{
        "Effect": "Allow",
        "Principal": { "Service": "ec2.amazonaws.com" },
        "Action": "sts:AssumeRole"
      }]
    }' >/dev/null
  echo "Role created: $ROLE"
fi

# SSM core gives Session Manager (the tunnel) and patching. ECR read-only lets
# the instance pull the image. Nothing else: this role cannot launch instances,
# touch billing, or read any parameter outside its own prefix.
aws_ iam attach-role-policy --role-name "$ROLE" \
  --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
aws_ iam attach-role-policy --role-name "$ROLE" \
  --policy-arn arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly

# Read ONLY this project's parameters, and decrypt them. Scoped to the prefix
# so a compromised instance cannot read another workload's secrets.
aws_ iam put-role-policy --role-name "$ROLE" --policy-name "read-own-secrets" \
  --policy-document "{
    \"Version\": \"2012-10-17\",
    \"Statement\": [
      {
        \"Effect\": \"Allow\",
        \"Action\": [\"ssm:GetParameter\", \"ssm:GetParameters\", \"ssm:GetParametersByPath\"],
        \"Resource\": \"arn:aws:ssm:${REGION}:${ACCOUNT_ID}:parameter/${PROJECT}/*\"
      },
      {
        \"Effect\": \"Allow\",
        \"Action\": \"kms:Decrypt\",
        \"Resource\": \"*\",
        \"Condition\": { \"StringEquals\": { \"kms:ViaService\": \"ssm.${REGION}.amazonaws.com\" } }
      }
    ]
  }"

# Let the instance end its own life. This is the guardrail that actually bounds
# the bill: budgets react in hours, an instance that terminates itself reacts
# immediately. Scoped by tag so it can only stop THIS project's instances.
aws_ iam put-role-policy --role-name "$ROLE" --policy-name "self-terminate" \
  --policy-document "{
    \"Version\": \"2012-10-17\",
    \"Statement\": [{
      \"Effect\": \"Allow\",
      \"Action\": [\"ec2:TerminateInstances\", \"ec2:StopInstances\"],
      \"Resource\": \"arn:aws:ec2:${REGION}:${ACCOUNT_ID}:instance/*\",
      \"Condition\": { \"StringEquals\": { \"aws:ResourceTag/Project\": \"${PROJECT}\" } }
    }]
  }"

if ! aws_ iam get-instance-profile --instance-profile-name "$ROLE" >/dev/null 2>&1; then
  aws_ iam create-instance-profile --instance-profile-name "$ROLE" >/dev/null
  aws_ iam add-role-to-instance-profile --instance-profile-name "$ROLE" --role-name "$ROLE"
  echo "Instance profile created."
  # IAM is eventually consistent; a launch immediately after this can fail with
  # "Invalid IAM Instance Profile name".
  sleep 10
fi

# ── 4. Security group: egress only ───────────────────────────────────────────
VPC_ID="$(aws_ ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text)"
if [ "$VPC_ID" = "None" ]; then
  echo "No default VPC in $REGION. Create one, or set VPC_ID." >&2
  exit 1
fi

SG_ID="$(aws_ ec2 describe-security-groups \
  --filters "Name=group-name,Values=${PROJECT}-egress-only" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null || echo None)"
if [ "$SG_ID" = "None" ] || [ -z "$SG_ID" ]; then
  SG_ID="$(aws_ ec2 create-security-group --group-name "${PROJECT}-egress-only" \
    --description "Employer Verification: outbound only, no inbound. Access via SSM." \
    --vpc-id "$VPC_ID" \
    --tag-specifications "ResourceType=security-group,Tags=[{Key=Project,Value=$PROJECT}]" \
    --query GroupId --output text)"
  # A new SG has no inbound rules and allow-all outbound, which is exactly
  # right. Nothing is added: SSM needs only outbound 443.
  echo "Security group created (no inbound rules): $SG_ID"
fi

SUBNET_ID="$(aws_ ec2 describe-subnets --filters "Name=vpc-id,Values=$VPC_ID" \
  "Name=default-for-az,Values=true" --query 'Subnets[0].SubnetId' --output text)"

# ── 5. Launch template ───────────────────────────────────────────────────────
#
# Graviton. Debian's chromium has a proper arm64 build, the image is built
# natively on Apple Silicon, and it is cheaper per vCPU-hour than x86.
AMI_ID="$(aws_ ssm get-parameter \
  --name /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id \
  --query Parameter.Value --output text)"
echo "AMI (Ubuntu 24.04 arm64): $AMI_ID"

USER_DATA_B64="$(base64 < "$REPO_ROOT/aws/user-data.sh" | tr -d '\n')"

TEMPLATE_DATA="$(cat <<JSON
{
  "ImageId": "${AMI_ID}",
  "IamInstanceProfile": { "Name": "${ROLE}" },
  "SecurityGroupIds": ["${SG_ID}"],
  "UserData": "${USER_DATA_B64}",
  "InstanceInitiatedShutdownBehavior": "terminate",
  "MetadataOptions": { "HttpTokens": "required", "HttpEndpoint": "enabled" },
  "Monitoring": { "Enabled": false },
  "BlockDeviceMappings": [{
    "DeviceName": "/dev/sda1",
    "Ebs": { "VolumeSize": 30, "VolumeType": "gp3", "DeleteOnTermination": true, "Encrypted": true }
  }],
  "TagSpecifications": [
    { "ResourceType": "instance", "Tags": [{ "Key": "Project", "Value": "${PROJECT}" }, { "Key": "Name", "Value": "${PROJECT}" }] },
    { "ResourceType": "volume",   "Tags": [{ "Key": "Project", "Value": "${PROJECT}" }] }
  ]
}
JSON
)"

# InstanceInitiatedShutdownBehavior=terminate is the pair to
# RESEARCH_SHUTDOWN_WHEN_DONE=1 in the runner: the backfill powers the machine
# off when the queue empties, and that shutdown DELETES the instance and its
# volume rather than leaving a stopped instance with a billable disk.
if aws_ ec2 describe-launch-templates --launch-template-names "$PROJECT" >/dev/null 2>&1; then
  aws_ ec2 create-launch-template-version --launch-template-name "$PROJECT" \
    --launch-template-data "$TEMPLATE_DATA" --query 'LaunchTemplateVersion.VersionNumber' --output text >/dev/null
  aws_ ec2 modify-launch-template --launch-template-name "$PROJECT" --default-version '$Latest' >/dev/null
  echo "Launch template updated."
else
  aws_ ec2 create-launch-template --launch-template-name "$PROJECT" \
    --launch-template-data "$TEMPLATE_DATA" \
    --tag-specifications "ResourceType=launch-template,Tags=[{Key=Project,Value=$PROJECT}]" >/dev/null
  echo "Launch template created."
fi

echo
echo "─────────────────────────────────────────────────────────────"
echo "Provisioned. Nothing is running and nothing is being billed yet."
echo
echo "Next:  ./aws/push-image.sh      build and push the image to ECR"
echo "       ./aws/launch.sh backfill start the spot backfill"
echo "       ./aws/tunnel.sh          open the UI and the Chrome view locally"

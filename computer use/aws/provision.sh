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
# x86_64 (amd64) BY DEFAULT. The account is on the AWS Free Plan, which accepts
# only free-tier-eligible instance types; the largest is m7i-flex.large, which
# is Intel. ARCH here, PLATFORM in push-image.sh and the instance type in
# launch.sh must agree, or the instance boots and dies with "exec format error".
# Set ARCH=arm64 only together with a Graviton type and an arm64 image.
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
# The ASU gateway key. All three apps share one: LP_ASSISTANT_API_KEY in the
# repository-root .env. A RESEARCH_API_KEY in computer use/.env still wins, so this
# app can be given its own. The parameter keeps its name either way, because the
# instance reads RESEARCH_API_KEY.
GATEWAY_KEY="$(read_env RESEARCH_API_KEY "$REPO_ROOT/.env")"
[ -n "$GATEWAY_KEY" ] || GATEWAY_KEY="$(read_env LP_ASSISTANT_API_KEY "$REPO_ROOT/../.env")"
put_secret RESEARCH_API_KEY "$GATEWAY_KEY"

# DATABASE_URL is NOT stored, and is no longer needed.
#
# Research output goes to a Postgres container on the instance, dumped to S3 —
# see db-backup.sh. user-data builds its own connection string for that
# container with a freshly generated password, so nothing here has to hold one.
#
# The employer list, the other thing that used to require the production
# database, ships in the image as data/employers.seed.json (run.ts export-seed).
#
# If you later point this at production Neon instead, put the string here:
#   aws ssm put-parameter --name /PROJECT/DATABASE_URL --type SecureString ...
# and change user-data.sh to read it. Do NOT copy the repository root's .env
# value — it points at a developer Postgres on localhost:5433, and an instance
# using that would boot, fail every query, and look like an empty database
# rather than a misconfiguration.
if aws_ ssm get-parameter --name "/$PROJECT/DATABASE_URL" >/dev/null 2>&1; then
  echo "  note: /$PROJECT/DATABASE_URL exists but is UNUSED by the current design."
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

# ── 2b. S3 bucket for database dumps ─────────────────────────────────────────
#
# Research output lives in Postgres ON the instance, and a self-terminating spot
# instance destroys its volume. S3 is where the data actually survives.
BUCKET="${PROJECT}-${ACCOUNT_ID}"
if ! aws_ s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  # us-east-1 is the one region that rejects a LocationConstraint.
  if [ "$REGION" = "us-east-1" ]; then
    aws_ s3api create-bucket --bucket "$BUCKET" >/dev/null
  else
    aws_ s3api create-bucket --bucket "$BUCKET" \
      --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
  fi
  echo "S3 bucket created: $BUCKET"
fi

# This bucket holds unreviewed research about named real companies, including
# risk_flagged findings. It must never be public, and "never" is enforced at the
# account-of-record level rather than left to a policy nobody re-reads.
aws_ s3api put-public-access-block --bucket "$BUCKET" \
  --public-access-block-configuration \
  "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
aws_ s3api put-bucket-encryption --bucket "$BUCKET" \
  --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true}]}'

# Versioning, because the failure this guards against is a CORRUPT dump
# overwriting a good one — which a plain overwrite makes unrecoverable.
aws_ s3api put-bucket-versioning --bucket "$BUCKET" \
  --versioning-configuration Status=Enabled

# A 10-hour backfill writes a checkpoint every 20 minutes, so intermediates
# accumulate fast. Checkpoints are disposable once a run finishes; finals are
# the actual dataset and are kept. Old versions expire so versioning cannot
# quietly become the thing that grows the bill.
aws_ s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration '{
  "Rules": [
    {
      "ID": "expire-checkpoints",
      "Status": "Enabled",
      "Filter": { "Prefix": "checkpoints/" },
      "Expiration": { "Days": 7 },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 }
    },
    {
      "ID": "expire-old-versions",
      "Status": "Enabled",
      "Filter": { "Prefix": "" },
      "NoncurrentVersionExpiration": { "NoncurrentDays": 30 }
    }
  ]
}' >/dev/null
echo "S3: s3://$BUCKET (private, encrypted, versioned)"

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

# Read and write its own dumps, and nothing else in the account.
#
# No s3:DeleteObject: the instance can add dumps and read them back, but cannot
# destroy them. A bug in a backup script that deletes its own history is a
# well-worn way to lose data, and nothing on the instance has any reason to
# remove a dump — the lifecycle rules handle expiry.
aws_ iam put-role-policy --role-name "$ROLE" --policy-name "dump-to-s3" \
  --policy-document "{
    \"Version\": \"2012-10-17\",
    \"Statement\": [
      {
        \"Effect\": \"Allow\",
        \"Action\": [\"s3:PutObject\", \"s3:GetObject\", \"s3:AbortMultipartUpload\"],
        \"Resource\": \"arn:aws:s3:::${BUCKET}/*\"
      },
      {
        \"Effect\": \"Allow\",
        \"Action\": [\"s3:ListBucket\", \"s3:GetBucketLocation\"],
        \"Resource\": \"arn:aws:s3:::${BUCKET}\"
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
# The AMI architecture MUST match both the instance type and the image built by
# push-image.sh. All three are the same knob, and getting them out of step fails
# only at boot: a mismatched AMI refuses the instance type outright, while a
# mismatched container image starts and dies with "exec format error".
#
#   ARCH=arm64   Graviton: t4g.*, c7g.*         (PLATFORM=linux/arm64)
#   ARCH=amd64   Intel:    m7i-flex.*, t3.*     (PLATFORM=linux/amd64)
ARCH="${ARCH:-amd64}"
AMI_ID="$(aws_ ssm get-parameter \
  --name "/aws/service/canonical/ubuntu/server/24.04/stable/current/${ARCH}/hvm/ebs-gp3/ami-id" \
  --query Parameter.Value --output text)"
echo "AMI (Ubuntu 24.04 ${ARCH}): $AMI_ID"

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

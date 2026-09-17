#!/usr/bin/env bash
#
# Cost guardrails for the Employer Verification deployment.
#
# Run this BEFORE launching anything. It creates no compute and costs nothing.
#
#   ./aws/guardrails.sh
#
# WHAT THIS CANNOT DO
# ===================
# AWS Budgets refreshes roughly three times a day. A budget notification or
# budget action can therefore fire 8-12 HOURS after the spend that triggered it.
# Nothing in this file is a kill switch, and treating it as one is the mistake
# this comment exists to prevent.
#
# The protections that actually hold are structural and live in the launch
# template and the runner, not here:
#   - the backfill instance terminates itself when it finishes
#   - an idle CloudWatch alarm terminates it if the process dies
#   - spot with an explicit max price, so a price spike cannot run away
#   - no NAT Gateway, no load balancer, no unattached Elastic IP
#
# That last one matters most in practice. A NAT Gateway is about $32/month and
# is the single most common way a "free tier" account quietly starts billing.
set -euo pipefail

PROFILE="${AWS_PROFILE_NAME:-asu-ev}"
REGION="${AWS_REGION:-us-east-1}"
# The AWS account's own registered address, which is where AWS already sends
# billing mail. Deliberately NOT any other address the operator happens to use:
# cost alerts should land in the same inbox as the invoice they relate to.
# Override with ALERT_EMAIL=... for a shared or team address.
EMAIL="${ALERT_EMAIL:-gradishesh@gmail.com}"
PROJECT="employer-verification"
# NOTE: an UNCONFIRMED email subscription survives `sns delete-topic` and is
# re-attached when a topic of the same name is recreated — AWS keys pending
# subscriptions to the topic ARN, which is derived from the name. So a wrong
# address cannot be removed by deleting and recreating the topic; the only
# reliable fix is a new NAME. If you ever need to retire an address here,
# change this rather than assuming a delete cleaned up after itself.
TOPIC_NAME="${PROJECT}-billing-alerts"

# The free credit on this account. The second budget tracks consumption of it.
CREDIT_TOTAL="${CREDIT_TOTAL:-100}"

aws_() { aws --profile "$PROFILE" --region "$REGION" "$@"; }

ACCOUNT_ID="$(aws_ sts get-caller-identity --query Account --output text)"
CALLER_ARN="$(aws_ sts get-caller-identity --query Arn --output text)"

echo "Account:  $ACCOUNT_ID"
echo "Identity: $CALLER_ARN"
echo "Region:   $REGION"
echo "Alerts:   $EMAIL"
echo

# Guard against the single most expensive mistake available here: running this
# against the wrong account. This machine has another profile pointing at a
# different account entirely.
EXPECTED_ACCOUNT="${EXPECTED_ACCOUNT:-126679582787}"
if [ "$ACCOUNT_ID" != "$EXPECTED_ACCOUNT" ]; then
  echo "REFUSING: expected account $EXPECTED_ACCOUNT but the '$PROFILE' profile is $ACCOUNT_ID." >&2
  echo "Set EXPECTED_ACCOUNT=$ACCOUNT_ID if this is deliberate." >&2
  exit 1
fi

case "$CALLER_ARN" in
  *:root)
    echo "WARNING: running as the account root user. Root cannot be scoped down or"
    echo "         revoked individually. Prefer an IAM admin; see DEPLOY.md."
    echo
    ;;
esac

# ── 1. SNS topic for every cost alert ────────────────────────────────────────
TOPIC_ARN="$(aws_ sns create-topic --name "$TOPIC_NAME" \
  --tags "Key=Project,Value=$PROJECT" --query TopicArn --output text)"
echo "SNS topic: $TOPIC_ARN"

# Budgets and CloudWatch publish to this topic on our behalf, which the topic
# policy must permit explicitly. Without it the budget is created successfully
# and then silently never notifies — a failure mode that looks exactly like
# "nothing has been spent".
POLICY=$(cat <<JSON
{
  "Version": "2012-10-17",
  "Id": "${PROJECT}-cost-alerts-policy",
  "Statement": [
    {
      "Sid": "AllowBudgets",
      "Effect": "Allow",
      "Principal": { "Service": "budgets.amazonaws.com" },
      "Action": "SNS:Publish",
      "Resource": "${TOPIC_ARN}",
      "Condition": { "StringEquals": { "aws:SourceAccount": "${ACCOUNT_ID}" } }
    },
    {
      "Sid": "AllowCloudWatch",
      "Effect": "Allow",
      "Principal": { "Service": "cloudwatch.amazonaws.com" },
      "Action": "SNS:Publish",
      "Resource": "${TOPIC_ARN}",
      "Condition": { "StringEquals": { "aws:SourceAccount": "${ACCOUNT_ID}" } }
    },
    {
      "Sid": "AllowCostAnomalyDetection",
      "Effect": "Allow",
      "Principal": { "Service": "costalerts.amazonaws.com" },
      "Action": "SNS:Publish",
      "Resource": "${TOPIC_ARN}"
    },
    {
      "Sid": "AllowOwnerManage",
      "Effect": "Allow",
      "Principal": { "AWS": "${ACCOUNT_ID}" },
      "Action": [
        "SNS:Subscribe", "SNS:SetTopicAttributes", "SNS:GetTopicAttributes",
        "SNS:ListSubscriptionsByTopic", "SNS:DeleteTopic", "SNS:Publish"
      ],
      "Resource": "${TOPIC_ARN}"
    }
  ]
}
JSON
)
aws_ sns set-topic-attributes --topic-arn "$TOPIC_ARN" \
  --attribute-name Policy --attribute-value "$POLICY"

# Subscribing does not activate: AWS emails a confirmation link that a human
# must click. An unconfirmed subscription delivers nothing, so this is checked
# and reported at the end rather than assumed.
if ! aws_ sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" \
     --query "Subscriptions[?Endpoint=='$EMAIL'].SubscriptionArn" --output text | grep -q .; then
  aws_ sns subscribe --topic-arn "$TOPIC_ARN" --protocol email --notification-endpoint "$EMAIL" >/dev/null
  echo "Subscribed $EMAIL — CHECK YOUR EMAIL and click the confirmation link."
fi

# ── 2. Budgets ───────────────────────────────────────────────────────────────
#
# The two budgets ask opposite questions, and the CostTypes flags are what
# separate them. Getting these backwards makes both budgets useless, so:
#
#   IncludeCredit: true   -> credits are applied, so the tracked figure is what
#                            you actually OWE. While credit covers usage this
#                            stays at ~0. This is the card-charge alarm.
#   IncludeCredit: false  -> credits are ignored, so the tracked figure is gross
#                            usage cost. This is how fast the credit is burning.
put_budget() {
  local name="$1" amount="$2" include_credit="$3"; shift 3
  local notifications="$1"

  local budget
  budget=$(cat <<JSON
{
  "BudgetName": "${name}",
  "BudgetLimit": { "Amount": "${amount}", "Unit": "USD" },
  "TimeUnit": "MONTHLY",
  "BudgetType": "COST",
  "CostTypes": {
    "IncludeCredit": ${include_credit},
    "IncludeRefund": false,
    "IncludeTax": true,
    "IncludeSubscription": true,
    "IncludeUpfront": true,
    "IncludeRecurring": true,
    "IncludeOtherSubscription": true,
    "IncludeSupport": true,
    "IncludeDiscount": true,
    "UseBlended": false,
    "UseAmortized": false
  }
}
JSON
)
  if aws_ budgets describe-budget --account-id "$ACCOUNT_ID" --budget-name "$name" >/dev/null 2>&1; then
    aws_ budgets update-budget --account-id "$ACCOUNT_ID" --new-budget "$budget"
    echo "Budget updated: $name (\$$amount)"
  else
    aws_ budgets create-budget --account-id "$ACCOUNT_ID" --budget "$budget" \
      --notifications-with-subscribers "$notifications"
    echo "Budget created: $name (\$$amount)"
  fi
}

subscribers="[{\"SubscriptionType\":\"SNS\",\"Address\":\"${TOPIC_ARN}\"},{\"SubscriptionType\":\"EMAIL\",\"Address\":\"${EMAIL}\"}]"
notify() {  # threshold-percent  ACTUAL|FORECASTED
  echo "{\"Notification\":{\"NotificationType\":\"$2\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":$1,\"ThresholdType\":\"PERCENTAGE\"},\"Subscribers\":${subscribers}}"
}

# The card-charge alarm. A $0.01 limit with a 100% threshold trips on the first
# cent that credits do not cover.
put_budget "${PROJECT}-zero-real-spend" "0.01" "true" \
  "[$(notify 100 ACTUAL),$(notify 100 FORECASTED)]"

# Credit consumption, so the $100 draining is visible long before it is gone.
put_budget "${PROJECT}-credit-burn" "$CREDIT_TOTAL" "false" \
  "[$(notify 10 ACTUAL),$(notify 50 ACTUAL),$(notify 80 ACTUAL),$(notify 95 ACTUAL),$(notify 100 FORECASTED)]"

# ── 3. Execution role for budget ACTIONS ─────────────────────────────────────
#
# Created now so it is ready, but no action is attached yet: the only action
# worth having (STOP_EC2_INSTANCES) needs concrete instance IDs, which do not
# exist until the first launch. `attach-stop-action.sh` wires it up then.
ROLE_NAME="${PROJECT}-budgets-action-role"
if ! aws_ iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  aws_ iam create-role --role-name "$ROLE_NAME" \
    --description "Lets AWS Budgets stop this project's EC2 instances" \
    --tags "Key=Project,Value=$PROJECT" \
    --assume-role-policy-document "{
      \"Version\": \"2012-10-17\",
      \"Statement\": [{
        \"Effect\": \"Allow\",
        \"Principal\": { \"Service\": \"budgets.amazonaws.com\" },
        \"Action\": \"sts:AssumeRole\",
        \"Condition\": { \"StringEquals\": { \"aws:SourceAccount\": \"${ACCOUNT_ID}\" } }
      }]
    }" >/dev/null
  echo "IAM role created: $ROLE_NAME"
fi
aws_ iam attach-role-policy --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/AWSBudgetsActionsWithAWSResourceControlAccess

# ── 4. CloudWatch billing alarm ──────────────────────────────────────────────
#
# Reacts faster than Budgets when it works, but AWS/Billing metrics only exist
# once "Receive billing alerts" is enabled in Billing preferences, which has no
# API. Until then the alarm sits in INSUFFICIENT_DATA — harmless, and it starts
# working by itself once the checkbox is ticked.
aws --profile "$PROFILE" --region us-east-1 cloudwatch put-metric-alarm \
  --alarm-name "${PROJECT}-any-estimated-charge" \
  --alarm-description "Estimated charges rose above zero" \
  --namespace "AWS/Billing" --metric-name "EstimatedCharges" \
  --dimensions Name=Currency,Value=USD \
  --statistic Maximum --period 21600 --evaluation-periods 1 \
  --threshold 0 --comparison-operator GreaterThanThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" \
  --tags "Key=Project,Value=$PROJECT"
echo "CloudWatch billing alarm created."

# ── 5. Cost Anomaly Detection ────────────────────────────────────────────────
# Needs Cost Explorer, which a brand-new account has not enabled. Attempted, and
# skipped with an explanation rather than failing the whole script.
if aws_ ce get-anomaly-monitors >/dev/null 2>&1; then
  # AWS creates a "Default-Services-Monitor" by itself, and an account is
  # allowed only ONE dimensional SERVICE monitor — creating our own fails with
  # "Limit exceeded on dimensional spend monitor creation". So reuse whatever
  # SERVICE monitor exists and attach our own subscription to it. The default
  # subscription that comes with it is DAILY and goes to the account's sign-up
  # address; ours is IMMEDIATE, thresholded at $1, and goes to the SNS topic.
  #
  # It must be SNS, not EMAIL: an IMMEDIATE subscription rejects email
  # subscribers outright ("Immediate frequencies only support SNSTopic
  # subscriptions"). Publishing to the topic reaches $EMAIL anyway, via the
  # confirmed email subscription created above.
  MONITOR_ARN="$(aws_ ce get-anomaly-monitors \
    --query "AnomalyMonitors[?MonitorDimension=='SERVICE'].MonitorArn | [0]" --output text)"
  if [ -z "$MONITOR_ARN" ] || [ "$MONITOR_ARN" = "None" ]; then
    MONITOR_ARN="$(aws_ ce create-anomaly-monitor --anomaly-monitor \
      "{\"MonitorName\":\"${PROJECT}-anomalies\",\"MonitorType\":\"DIMENSIONAL\",\"MonitorDimension\":\"SERVICE\"}" \
      --query MonitorArn --output text)"
    echo "Cost anomaly monitor created."
  else
    echo "Reusing existing SERVICE anomaly monitor."
  fi
  if ! aws_ ce get-anomaly-subscriptions \
       --query "AnomalySubscriptions[?SubscriptionName=='${PROJECT}-anomaly-alerts'].SubscriptionArn" \
       --output text | grep -q .; then
    aws_ ce create-anomaly-subscription --anomaly-subscription "{
      \"SubscriptionName\": \"${PROJECT}-anomaly-alerts\",
      \"MonitorArnList\": [\"${MONITOR_ARN}\"],
      \"Subscribers\": [{\"Type\":\"SNS\",\"Address\":\"${TOPIC_ARN}\",\"Status\":\"CONFIRMED\"}],
      \"Frequency\": \"IMMEDIATE\",
      \"ThresholdExpression\": {\"Dimensions\":{\"Key\":\"ANOMALY_TOTAL_IMPACT_ABSOLUTE\",\"MatchOptions\":[\"GREATER_THAN_OR_EQUAL\"],\"Values\":[\"1\"]}}
    }" >/dev/null
    echo "Cost anomaly subscription created (immediate, >= \$1)."
  fi
else
  echo
  echo "SKIPPED cost anomaly detection: Cost Explorer is not enabled on this account."
  echo "  Enable it once (no CLI exists for this) at:"
  echo "  https://console.aws.amazon.com/cost-management/home#/cost-explorer"
  echo "  Data takes up to 24h to appear. Then re-run this script."
fi

# ── Report ───────────────────────────────────────────────────────────────────
echo
echo "─────────────────────────────────────────────────────────────"
CONFIRMED="$(aws_ sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" \
  --query "Subscriptions[?Endpoint=='$EMAIL'].SubscriptionArn" --output text)"
case "$CONFIRMED" in
  *PendingConfirmation*|"")
    echo "ACTION REQUIRED: the $EMAIL subscription is NOT confirmed."
    echo "Until you click the link in the AWS confirmation email, these alerts"
    echo "go nowhere. Budgets will still email directly, but the SNS path — which"
    echo "is what any automation hangs off — stays dead."
    ;;
  *) echo "Email subscription confirmed." ;;
esac
echo
echo "Remember: budget data refreshes ~3x/day. These are a backstop, not a"
echo "kill switch. The real limits are in the launch template."

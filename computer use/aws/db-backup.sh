#!/usr/bin/env bash
#
# Keep the research database alive in S3 while the instance is not.
#
#   db-backup.sh dump <checkpoint|final>   write one dump to S3
#   db-backup.sh restore                   load the newest dump, if any
#   db-backup.sh watch                     periodic dumps + spot-reclaim handler
#
# WHY THIS IS NOT JUST A DUMP AT THE END
# ======================================
# Research output lives in a Postgres container on the instance, and a spot
# instance can be reclaimed with about TWO MINUTES of warning. A backup that
# only ran on clean completion would therefore lose up to ten hours of work in
# exactly the situation it was written for. So there are three triggers:
#
#   - every CHECKPOINT_MINUTES, so the most that can ever be lost is that
#   - on a spot interruption notice, immediately
#   - on clean completion, as `final/`
#
# The instance can write and read dumps but cannot delete them (see the IAM
# policy in provision.sh), so nothing here can destroy its own history.
set -uo pipefail

PROJECT="employer-verification"
BUCKET="${DUMP_BUCKET:?DUMP_BUCKET is required}"
PGC="${PG_CONTAINER:-ev-postgres}"
PGUSER="${PGUSER:-research}"
PGDB="${PGDATABASE:-research}"
CHECKPOINT_MINUTES="${CHECKPOINT_MINUTES:-20}"
REGION="${AWS_REGION:-us-east-1}"

log() { logger -t "${PROJECT}-backup" -s "$*" 2>&1; }

# Where the fingerprint of the last uploaded dump is kept.
STATE_DIR="${STATE_DIR:-/var/lib/${PROJECT}}"
FINGERPRINT_FILE="${STATE_DIR}/last-dump-fingerprint"

# How much has been WRITTEN to the research schema, ever.
#
# Every checkpoint used to dump the whole database whether or not anything had
# changed. With nothing running, an hourly watcher on a 4 GB database uploaded
# 181 byte-identical 4.1 GB dumps - 738 GiB of S3, about $18/month, protecting
# nothing that the first copy did not already protect.
#
# This counts inserts, updates and deletes from Postgres's own statistics. It
# moves only when data is written: the UI polling the database is reads, and
# reads do not move it. A server restart resets the counters, which costs at
# most one redundant dump - the safe direction to be wrong in.
fingerprint() {
  docker exec "$PGC" psql -U "$PGUSER" -d "$PGDB" -At -c \
    "SELECT COALESCE(sum(n_tup_ins + n_tup_upd + n_tup_del), 0) FROM pg_stat_user_tables WHERE schemaname = 'research'" \
    2>/dev/null
}

instance_id() {
  local t
  t="$(curl -sf -X PUT http://169.254.169.254/latest/api/token \
        -H 'X-aws-ec2-metadata-token-ttl-seconds: 300' 2>/dev/null)" || return 1
  curl -sf -H "X-aws-ec2-metadata-token: $t" \
    http://169.254.169.254/latest/meta-data/instance-id 2>/dev/null
}

dump() {
  local kind="${1:-checkpoint}"
  local stamp; stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  local iid; iid="$(instance_id || echo unknown)"
  local file="/tmp/${PROJECT}-${stamp}.dump"
  local key

  if [ "$kind" = "final" ]; then
    key="final/${stamp}-${iid}.dump"
  else
    key="checkpoints/${iid}/${stamp}.dump"
  fi

  # -Fc is the custom format: compressed, and restorable with pg_restore in
  # parallel. Plain SQL would be several times larger, and this database is
  # mostly bytea screenshots.
  #
  # Dumping from INSIDE the container avoids needing a client on the host and
  # guarantees the pg_dump version matches the server, which a host-installed
  # client often does not.
  if ! docker exec "$PGC" pg_dump -U "$PGUSER" -d "$PGDB" -Fc --no-owner --no-acl > "$file" 2>/tmp/pgdump.err; then
    log "pg_dump FAILED: $(tail -3 /tmp/pgdump.err)"
    rm -f "$file"
    return 1
  fi

  # wc -c rather than stat: BSD stat (macOS) uses -f%z and GNU uses -c%s, and a
  # failed stat here would report 0 bytes and trip the guard below on a
  # perfectly good dump. wc is identical on both.
  local bytes; bytes="$(wc -c < "$file" | tr -d " ")"
  # A dump far too small to be real is worse than no dump: uploaded, it becomes
  # the newest object and would be what a later restore picks up. pg_dump's
  # custom-format header alone is larger than this.
  if [ "$bytes" -lt 5000 ]; then
    log "REFUSING to upload: dump is only ${bytes} bytes, which cannot be a real database"
    rm -f "$file"
    return 1
  fi

  if aws s3 cp "$file" "s3://${BUCKET}/${key}" --region "$REGION" --only-show-errors; then
    log "uploaded ${key} ($(( bytes / 1000000 )) MB)"
    rm -f "$file"
    mkdir -p "$STATE_DIR" && printf '%s' "${DUMP_FINGERPRINT:-}" > "$FINGERPRINT_FILE"
    return 0
  fi
  log "upload FAILED for ${key}"
  rm -f "$file"
  return 1
}

restore() {
  # Newest object wins across both prefixes: a checkpoint from an interrupted
  # run is newer, and more complete, than the final dump of the run before it.
  local latest
  latest="$(aws s3 ls "s3://${BUCKET}/" --recursive --region "$REGION" 2>/dev/null \
            | grep -E '\.dump$' | sort -k1,2 | tail -1 | awk '{print $4}')"
  if [ -z "$latest" ]; then
    log "no dump in s3://${BUCKET} — starting from an empty database"
    return 0
  fi

  log "restoring from ${latest}"
  if ! aws s3 cp "s3://${BUCKET}/${latest}" /tmp/restore.dump --region "$REGION" --only-show-errors; then
    log "download FAILED — starting empty rather than guessing"
    return 1
  fi

  docker cp /tmp/restore.dump "${PGC}:/tmp/restore.dump"
  # --clean --if-exists so a re-restore onto a partially-populated database is
  # idempotent. Exit status is reported but not fatal: pg_restore warns about
  # objects that already exist, and those warnings are not failures.
  docker exec "$PGC" pg_restore -U "$PGUSER" -d "$PGDB" --clean --if-exists --no-owner --no-acl \
    /tmp/restore.dump >/tmp/pgrestore.log 2>&1
  log "restore finished (rc=$?); $(grep -c 'error' /tmp/pgrestore.log 2>/dev/null || echo 0) error line(s)"
  docker exec "$PGC" rm -f /tmp/restore.dump
  rm -f /tmp/restore.dump
}

watch() {
  log "watching: checkpoint every ${CHECKPOINT_MINUTES} min, plus spot-reclaim handler"
  local token elapsed=0
  local interval=5
  local checkpoint_seconds=$(( CHECKPOINT_MINUTES * 60 ))

  while true; do
    # The spot interruption notice appears at this path about two minutes before
    # the instance is taken. Polling every 5s costs nothing and is the only
    # warning there is. A 404 (the normal case) means no interruption pending.
    token="$(curl -sf -X PUT http://169.254.169.254/latest/api/token \
             -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' 2>/dev/null)"
    if [ -n "$token" ] && curl -sf -o /dev/null \
         -H "X-aws-ec2-metadata-token: $token" \
         http://169.254.169.254/latest/meta-data/spot/instance-action 2>/dev/null; then
      log "SPOT INTERRUPTION NOTICE — dumping now"
      dump final
      log "dump complete; the instance may be reclaimed at any moment"
      return 0
    fi

    sleep "$interval"
    elapsed=$(( elapsed + interval ))
    if [ "$elapsed" -ge "$checkpoint_seconds" ]; then
      elapsed=0
      local now; now="$(fingerprint)"
      if [ -n "$now" ] && [ -f "$FINGERPRINT_FILE" ] && [ "$now" = "$(cat "$FINGERPRINT_FILE")" ]; then
        log "checkpoint skipped: nothing written since the last dump"
      else
        DUMP_FINGERPRINT="$now" dump checkpoint
      fi
    fi
  done
}

case "${1:-}" in
  dump)    DUMP_FINGERPRINT="$(fingerprint)" dump "${2:-checkpoint}" ;;
  restore) restore ;;
  watch)   watch ;;
  *) echo "Usage: $0 dump [checkpoint|final] | restore | watch" >&2; exit 2 ;;
esac

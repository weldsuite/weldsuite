#!/bin/sh
# Reads every bucket in OFFSITE_SOURCE_BUCKETS back from the offsite copy,
# decrypts it and compares it byte for byte with the original: the proof
# that the copy restores. Changes nothing. Objects from the last two days
# are left out, as the daily copy may not have them yet.
set -u

# shellcheck source=../remotes.sh
. /opt/offsite-copy/remotes.sh

if [ -z "$OFFSITE_SOURCE_BUCKETS" ] || [ -z "$OFFSITE_BUCKET" ]; then
  echo "OFFSITE_SOURCE_BUCKETS and OFFSITE_BUCKET must be set" >&2
  exit 2
fi

failed=""
for bucket in $OFFSITE_SOURCE_BUCKETS; do
  echo "comparing source:$bucket with destination:$OFFSITE_BUCKET/$bucket"
  # OFFSITE_VERIFY_FLAGS is a list of flags, split into words on purpose.
  # shellcheck disable=SC2086
  if ! rclone check "source:$bucket" "destination:$OFFSITE_BUCKET/$bucket" \
    --download --one-way --use-server-modtime --min-age 48h $OFFSITE_VERIFY_FLAGS \
    --stats 10m --stats-one-line --stats-log-level NOTICE; then
    failed="$failed $bucket"
  fi
done

if [ -n "$failed" ]; then
  echo "not equal:$failed" >&2
  exit 1
fi
echo "equal: $OFFSITE_SOURCE_BUCKETS"

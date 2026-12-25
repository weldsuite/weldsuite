#!/bin/sh
# Sourced by copy.sh and storage-box/verify.sh. rclone takes a crypt remote's
# passwords only in its own obscured form, so the Secret holds them as they
# are and they are obscured here (through stdin, never an argument).
if [ -n "${OFFSITE_CRYPT_PASSWORD:-}" ]; then
  if [ -z "${OFFSITE_CRYPT_SALT:-}" ]; then
    echo "OFFSITE_CRYPT_SALT must be set with OFFSITE_CRYPT_PASSWORD" >&2
    exit 2
  fi
  RCLONE_CONFIG_DESTINATION_PASSWORD="$(printf '%s' "$OFFSITE_CRYPT_PASSWORD" | rclone obscure -)" || exit 2
  RCLONE_CONFIG_DESTINATION_PASSWORD2="$(printf '%s' "$OFFSITE_CRYPT_SALT" | rclone obscure -)" || exit 2
  export RCLONE_CONFIG_DESTINATION_PASSWORD RCLONE_CONFIG_DESTINATION_PASSWORD2
  unset OFFSITE_CRYPT_PASSWORD OFFSITE_CRYPT_SALT
fi

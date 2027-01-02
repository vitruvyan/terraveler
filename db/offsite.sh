#!/bin/bash
# Terraveler — ship a verified backup off this VPS, encrypted, with rotation.
#
# The OFFSITE_CMD target for db/backup.sh and db/backup_env.sh (both pass the
# finished file as $1):
#
#   OFFSITE_CMD='$HOME/terraveler/db/offsite.sh "$1"'
#
# REMOTE is an rclone *crypt* remote (default terraveler-crypt:) layered over a
# dedicated folder of the storage provider (Google Drive with scope drive.file
# today). Contents and file names are encrypted before they leave the VPS; the
# crypt password lives only in rclone.conf (0600) and in the owner's password
# manager. Losing it makes every off-site copy unreadable: that is the point,
# and also the risk. See docs/SECRETS.md.
#
# Layout and retention on the remote:
#   daily/   every backup, kept 7 days
#   weekly/  Sunday's backups, kept 4 weeks
# Pruning runs only after this run's upload was verified, so a failing remote
# never deletes the last good copies.
#
#   db/offsite.sh FILE            upload FILE, verify, prune
#   db/offsite.sh --verify-latest download the newest dump from daily/ into a
#                                 temp dir and check it is a usable dump
#                                 (gzip intact, COPY blocks present, and equal
#                                 to the local copy when one still exists)

set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
RCLONE="${RCLONE:-rclone}"
REMOTE="${OFFSITE_REMOTE:-terraveler-crypt:}"
DAILY_KEEP="${OFFSITE_DAILY_KEEP:-6d12h}"     # rclone --min-age: older than this is pruned -> 7 nightly copies
WEEKLY_KEEP="${OFFSITE_WEEKLY_KEEP:-27d12h}"  # -> 4 Sunday copies
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups/terraveler}"

log() { echo "$(date '+%F %T') offsite: $*"; }
die() { log "FAILED: $*"; exit 1; }

command -v "$RCLONE" >/dev/null || die "rclone not found (expected in ~/.local/bin)"

verify_latest() {
  local name tmpd local_copy tables
  name=$("$RCLONE" lsf "${REMOTE}daily/" --include 'terraveler_[0-9]*.sql.gz' | sort | tail -n 1)
  [ -n "$name" ] || die "no dump found in ${REMOTE}daily/"
  tmpd=$(mktemp -d)
  trap 'rm -rf "$tmpd"' RETURN
  log "restore check: downloading $name"
  "$RCLONE" copyto "${REMOTE}daily/$name" "$tmpd/$name" || die "download failed"
  gzip -t "$tmpd/$name" || die "downloaded $name fails gzip -t"
  tables=$(zcat "$tmpd/$name" | grep -cE '^COPY ' || true)
  [ "$tables" -ge 4 ] || die "downloaded $name has only $tables COPY blocks"
  local_copy="$BACKUP_DIR/$name"
  if [ -f "$local_copy" ]; then
    cmp -s "$local_copy" "$tmpd/$name" || die "downloaded $name differs from the local copy"
    log "restore check OK: $name ($tables tables), byte-identical to the local copy"
  else
    log "restore check OK: $name ($tables tables); no local copy left to compare"
  fi
}

if [ "${1:-}" = "--verify-latest" ]; then
  verify_latest
  exit 0
fi

file="${1:?usage: offsite.sh FILE | --verify-latest}"
[ -f "$file" ] || die "$file does not exist"
name=$(basename "$file")
dir=$(dirname "$file")

upload() {  # $1 = subfolder
  "$RCLONE" copyto "$file" "${REMOTE}$1/$name" || return 1
  # cryptcheck re-encrypts the local file with the remote's nonce and compares hashes:
  # proves the remote copy decrypts to exactly these bytes, without downloading it.
  "$RCLONE" cryptcheck "$dir" "${REMOTE}$1/" --one-way --include "/$name" 2>&1 | tail -n 2
  [ "${PIPESTATUS[0]}" -eq 0 ]
}

log "uploading $name to ${REMOTE}daily/"
upload daily || die "upload or verification of $name to daily/ failed; nothing pruned"
if [ "$(date +%u)" = "7" ]; then
  log "Sunday: also to ${REMOTE}weekly/"
  upload weekly || die "upload or verification of $name to weekly/ failed; nothing pruned"
fi

log "pruning daily/ older than $DAILY_KEEP and weekly/ older than $WEEKLY_KEEP"
"$RCLONE" delete "${REMOTE}daily/" --min-age "$DAILY_KEEP" || log "WARNING: prune of daily/ failed"
"$RCLONE" delete "${REMOTE}weekly/" --min-age "$WEEKLY_KEEP" || log "WARNING: prune of weekly/ failed"
log "done: $name"

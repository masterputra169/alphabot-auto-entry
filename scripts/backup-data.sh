#!/usr/bin/env bash
set -euo pipefail
umask 077

DATA_DIR="${DATA_DIR:-/opt/alphabot/data}"
BACKUP_DIR="${BACKUP_DIR:-/opt/alphabot/backups}"
KEEP_DAYS="${KEEP_DAYS:-7}"

if [ ! -d "$DATA_DIR" ]; then
  echo "DATA_DIR $DATA_DIR does not exist; skipping backup."
  exit 0
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

shopt -s nullglob
files=("$DATA_DIR"/*.json)
if [ ${#files[@]} -eq 0 ]; then
  echo "No JSON state files found in $DATA_DIR; skipping backup."
  exit 0
fi

stamp="$(date -u +%Y%m%d-%H%M%S)"
archive="$BACKUP_DIR/alphabot-data-$stamp.tar.gz"
tar -czf "$archive" -C "$DATA_DIR" "${files[@]##*/}"
chmod 600 "$archive"

find "$BACKUP_DIR" -name 'alphabot-data-*.tar.gz' -type f -mtime "+$KEEP_DAYS" -delete
echo "Backup written to $archive"

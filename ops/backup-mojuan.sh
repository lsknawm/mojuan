#!/usr/bin/env bash
set -euo pipefail

# Daily WAL-safe hot backup for MoJuan SQLite DB & uploaded media.
# Keeps 14 days of verified compressed snapshots under /opt/quiz-apps/backups.

DB_PATH="${MOJUAN_DB_PATH:-/opt/quiz-apps/kaoshibao-data/mojuan.db}"
UPLOADS_DIR="${MOJUAN_UPLOADS_DIR:-/opt/quiz-apps/kaoshibao-data/uploads}"
BACKUP_DIR="${MOJUAN_BACKUP_DIR:-/opt/quiz-apps/backups}"
RETENTION_DAYS="${MOJUAN_BACKUP_RETENTION_DAYS:-14}"

if [ ! -f "$DB_PATH" ]; then
  echo "ERROR: SQLite database not found at $DB_PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%F-%H%M%S)"
STAGE_DIR="$(mktemp -d /tmp/mojuan-backup-XXXXXX)"
trap 'rm -rf "$STAGE_DIR"' EXIT

# 1. WAL-safe consistent snapshot via SQLite .backup
sqlite3 "$DB_PATH" ".backup '$STAGE_DIR/mojuan.db'"

# 2. Strict integrity check on the backed-up copy
INTEGRITY="$(sqlite3 "$STAGE_DIR/mojuan.db" "PRAGMA integrity_check;")"
if [ "$INTEGRITY" != "ok" ]; then
  echo "ERROR: backup SQLite integrity_check failed: $INTEGRITY" >&2
  exit 1
fi

# 3. Copy uploaded images/audio if present
if [ -d "$UPLOADS_DIR" ]; then
  cp -a "$UPLOADS_DIR" "$STAGE_DIR/uploads"
fi

# 4. Write compressed tarball + sha256
ARCHIVE_NAME="mojuan-backup-${STAMP}.tar.gz"
ARCHIVE_PATH="${BACKUP_DIR}/${ARCHIVE_NAME}"
tar -czf "$ARCHIVE_PATH" -C "$STAGE_DIR" .
sha256sum "$ARCHIVE_PATH" > "${ARCHIVE_PATH}.sha256"

# 5. Prune backups older than retention window
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mojuan-backup-*.tar.gz*' -mtime "+${RETENTION_DAYS}" -delete

echo "BACKUP_OK archive=$ARCHIVE_PATH size=$(du -h "$ARCHIVE_PATH" | cut -f1) integrity=$INTEGRITY"

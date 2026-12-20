#!/usr/bin/env bash
set -euo pipefail

# Daily encrypted-permission Postgres backup script (schedule via cron on the VPS)
# Crontab example (runs daily at 03:15 UTC):
#   15 3 * * * /opt/do-note-ts/deploy/backup-db.sh >> /var/log/donote-backup.log 2>&1

umask 077

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/donote}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"

cd "$REPO_DIR"
# shellcheck disable=SC1091
source .env

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/donote_${TIMESTAMP}.sql.gz"

docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-donote}" -d "${POSTGRES_DB:-donote}" --clean --if-exists \
  | gzip -9 > "$OUT_FILE"

find "$BACKUP_DIR" -type f -name "donote_*.sql.gz" -mtime +"$RETENTION_DAYS" -delete
echo "[$(date -u +%FT%TZ)] Backup written to $OUT_FILE"

#!/bin/sh
# Nightly PostgreSQL backup for a Docker Compose deployment.
#
# Usage:
#   ./scripts/backup.sh
#
# Environment (typically exported by cron/systemd or the shell):
#   BACKUP_DIR          destination directory (default: ./backups)
#   BACKUP_KEEP_DAILY   daily dumps to keep (default: 14)
#   BACKUP_KEEP_WEEKLY  Sunday dumps to keep (default: 8)
#   BACKUP_REMOTE       optional rclone/restic destination, e.g. b2:itadhesive-backups
#   BACKUP_HOOK         optional command invoked with the dump path as $1 (e.g. restic)
#
# The dump includes users, audit history, and application data. The .env file is
# copied only when BACKUP_INCLUDE_ENV=1 (mode 600); store the master key in a
# password manager as well — losing it makes encrypted secrets unrecoverable.

set -eu

cd "$(dirname "$0")/.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
BACKUP_KEEP_DAILY="${BACKUP_KEEP_DAILY:-14}"
BACKUP_KEEP_WEEKLY="${BACKUP_KEEP_WEEKLY:-8}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%d-%H%M%S)"
dump="$BACKUP_DIR/itadhesive-$stamp.dump"

echo "Dumping database to $dump ..."
if ! docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$dump"; then
    rm -f "$dump"
    echo "ERROR: pg_dump failed" >&2
    exit 1
fi

if [ ! -s "$dump" ]; then
    rm -f "$dump"
    echo "ERROR: dump is empty" >&2
    exit 1
fi

sha256sum "$dump" > "$dump.sha256" 2>/dev/null || shasum -a 256 "$dump" > "$dump.sha256"

if [ "${BACKUP_INCLUDE_ENV:-0}" = "1" ] && [ -f .env ]; then
    cp .env "$dump.env"
    chmod 600 "$dump.env"
fi

if [ -n "${BACKUP_HOOK:-}" ]; then
    echo "Running backup hook ..."
    # shellcheck disable=SC2086
    $BACKUP_HOOK "$dump"
fi

if [ -n "${BACKUP_REMOTE:-}" ] && command -v rclone >/dev/null 2>&1; then
    echo "Uploading to $BACKUP_REMOTE ..."
    rclone copy "$dump" "$BACKUP_REMOTE/"
    rclone copy "$dump.sha256" "$BACKUP_REMOTE/"
fi

# Retention: the daily window plus the weekly window (safe upper bound).
# Keeping 14 daily + 8 weekly windows means roughly 70 days of restore points.
max_age_days=$((BACKUP_KEEP_DAILY + (BACKUP_KEEP_WEEKLY * 7)))
find "$BACKUP_DIR" -type f \
    \( -name 'itadhesive-*.dump' -o -name 'itadhesive-*.dump.sha256' -o -name 'itadhesive-*.dump.env' \) \
    -mtime +"$max_age_days" -delete 2>/dev/null || true

echo "Backup complete: $dump ($(du -h "$dump" | awk '{print $1}'))"

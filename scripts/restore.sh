#!/bin/sh
# Restore a pg_dump created by scripts/backup.sh into the Compose database.
#
# DANGER: this drops and recreates the application database.
#
# Usage:
#   CONFIRM_RESTORE=yes ./scripts/restore.sh backups/itadhesive-20260101-020000.dump
#
# The script stops web/worker/frontend, restores into a fresh database, starts
# the stack, and waits for /api/healthz.

set -eu

cd "$(dirname "$0")/.."

if [ "${CONFIRM_RESTORE:-}" != "yes" ]; then
    echo "Refusing to restore without CONFIRM_RESTORE=yes." >&2
    echo "Usage: CONFIRM_RESTORE=yes $0 <dump-file>" >&2
    exit 1
fi

dump="${1:-}"
if [ -z "$dump" ] || [ ! -f "$dump" ]; then
    echo "Usage: CONFIRM_RESTORE=yes $0 <dump-file>" >&2
    exit 1
fi

HEALTH_URL="${HEALTH_URL:-http://localhost:8080/api/healthz}"

echo "Verifying archive ..."
if ! docker compose exec -T db sh -c 'pg_restore --list' < "$dump" >/dev/null; then
    echo "ERROR: $dump is not a readable pg_dump archive" >&2
    exit 1
fi

echo "Stopping application containers ..."
docker compose stop worker web frontend

echo "Recreating database ..."
docker compose exec -T db sh -c '
    dropdb -U "$POSTGRES_USER" --if-exists "$POSTGRES_DB" &&
    createdb -U "$POSTGRES_USER" "$POSTGRES_DB"
'

echo "Restoring $dump ..."
if ! docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges' < "$dump"; then
    echo "WARNING: pg_restore reported errors; inspect the output above." >&2
fi

echo "Starting application containers ..."
docker compose up -d

echo "Waiting for health ..."
i=0
while [ "$i" -lt 60 ]; do
    if curl -fsS "$HEALTH_URL" >/tmp/itadhesive-health.json 2>/dev/null; then
        cat /tmp/itadhesive-health.json
        echo
        echo "Restore complete."
        exit 0
    fi
    i=$((i + 1))
    sleep 2
done

echo "ERROR: health check did not pass after 120s; inspect: docker compose logs web" >&2
exit 1

#!/bin/sh
set -e

echo "Waiting for database..."
python - <<'PY'
import os, time, sys
import psycopg

host = os.environ.get("DATABASE_HOST", "db")
port = os.environ.get("DATABASE_PORT", "5432")
user = os.environ.get("POSTGRES_USER", "itadhesive")
password = os.environ.get("POSTGRES_PASSWORD", "itadhesive")
db = os.environ.get("POSTGRES_DB", "itadhesive")

for i in range(60):
    try:
        psycopg.connect(host=host, port=port, user=user, password=password, dbname=db).close()
        print("Database is up.")
        sys.exit(0)
    except psycopg.OperationalError:
        time.sleep(1)
print("Database never became ready.", file=sys.stderr)
sys.exit(1)
PY

# Serialize migrate/seed across web + worker containers with a Postgres advisory lock.
python - <<'PY'
import os, subprocess, sys
import psycopg

conn = psycopg.connect(
    host=os.environ.get("DATABASE_HOST", "db"),
    port=os.environ.get("DATABASE_PORT", "5432"),
    user=os.environ.get("POSTGRES_USER", "itadhesive"),
    password=os.environ.get("POSTGRES_PASSWORD", "itadhesive"),
    dbname=os.environ.get("POSTGRES_DB", "itadhesive"),
    autocommit=True,
)
LOCK_KEY = 872346219
with conn.cursor() as cur:
    cur.execute("SELECT pg_advisory_lock(%s)", (LOCK_KEY,))
try:
    subprocess.run([sys.executable, "manage.py", "migrate", "--noinput"], check=True)
    subprocess.run([sys.executable, "manage.py", "createcachetable"], check=True)
    subprocess.run([sys.executable, "manage.py", "seed"], check=True)
    # One-time bootstrap; no-op once the index has rows.
    subprocess.run([sys.executable, "manage.py", "search_reindex", "--if-empty"], check=True)
    subprocess.run(
        [sys.executable, "manage.py", "shell", "-c",
         "from apps.governance.tasks import ensure_schedules; ensure_schedules(); print('Governance schedules ensured.')"],
        check=True,
    )
finally:
    with conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_unlock(%s)", (LOCK_KEY,))
    conn.close()
PY

# Only the web role serves static files; the qcluster worker does not need them.
if [ "${ROLE:-web}" = "web" ]; then
    python manage.py collectstatic --noinput 2>/dev/null || true
fi

exec "$@"

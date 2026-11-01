# Backup & restore runbook

Two layers protect an IT-Adhesive deployment:

1. **PostgreSQL dumps (required)** — everything lives in Postgres: users, audit
   history, attachments, settings, and encrypted vault ciphertext.
2. **Organization export (optional, per customer)** — a portable ZIP for
   migrations or hand-over. See the application export section in the plan.

## Nightly dump

```bash
# From the repository root
BACKUP_DIR=/var/backups/itadhesive ./scripts/backup.sh
```

Recommended schedule (host cron, 02:00 UTC):

```cron
0 2 * * * cd /opt/itadhesive && BACKUP_DIR=/var/backups/itadhesive ./scripts/backup.sh >> /var/log/itadhesive-backup.log 2>&1
```

systemd alternative:

```ini
# /etc/systemd/system/itadhesive-backup.service
[Unit]
Description=IT-Adhesive PostgreSQL backup
After=docker.service

[Service]
Type=oneshot
WorkingDirectory=/opt/itadhesive
Environment=BACKUP_DIR=/var/backups/itadhesive
ExecStart=/opt/itadhesive/scripts/backup.sh

# /etc/systemd/system/itadhesive-backup.timer
[Unit]
Description=Nightly IT-Adhesive backup

[Timer]
OnCalendar=*-*-* 02:00:00
Persistent=true

[Install]
WantedBy=timers.target
```

Copy dumps off the host (S3/B2/NAS). Either set `BACKUP_REMOTE` for `rclone`:

```bash
BACKUP_REMOTE=b2:my-itadhesive-backups ./scripts/backup.sh
```

or point `BACKUP_HOOK` at a restic wrapper:

```bash
BACKUP_HOOK=/usr/local/bin/restic-backup ./scripts/backup.sh
```

Keep at least one copy outside the Docker host. A dump on the same disk is not a
backup.

## Restore drill (monthly)

Restore into a **non-production** stack first:

```bash
# 1. Verify the archive
pg_restore --list backups/itadhesive-YYYYmmdd-HHMMSS.dump | head

# 2. Restore (drops and recreates the database)
CONFIRM_RESTORE=yes ./scripts/restore.sh backups/itadhesive-YYYYmmdd-HHMMSS.dump

# 3. Verify data
curl -fsS http://localhost:8080/api/healthz
# sign in, open an organization, reveal one password, export one document
```

Record the drill date, dump timestamp, restore duration (RTO), and any errors.
Target RTO: **30 minutes**. Target RPO: **24 hours** (1 hour with WAL archiving).

## Master key

`ITADHESIVE_MASTER_KEY` decrypts vault secrets, OIDC client secrets, and webhook
secrets. It is **not** stored in the database. Keep it in a password manager and
in the deployment's secret store. Without it, a restored database has all rows
but encrypted secrets are unreadable.

## What is not included

- Docker images (redeploy from git).
- The `.env` file unless `BACKUP_INCLUDE_ENV=1`; prefer re-creating it from the
  secret store.
- TLS certificates (managed by the reverse proxy).

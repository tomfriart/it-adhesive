# Production Deployment Runbook — IT-Adhesive rebrand + hardening release

Scope: upgrades a pre-rebrand production instance (`wiki-wire` project, `wikiwire`
database, `WIKIWIRE_*` env vars, `wikiwire` crypto AADs) to this release
(`itadhesive` project, `itadhesive` database, `ITADHESIVE_*` env vars, new AADs).

The rename is done **in place** (ALTER ROLE/ALTER DATABASE) — no dump/restore.
Encrypted data is re-encrypted in one shot; until then the app decrypts both
old and new AADs (dual-AD fallback), so there is no data loss window.

Run from the server directory that holds `docker-compose.yml` (referred to as
`$APPDIR`). Adjust `<OLD_PROJECT>` to the old compose project name — identify
it with `docker volume ls --format '{{.Name}}' | grep pgdata`.

> **Exposure warning:** Do not expose this stack directly to the public internet.
> Put a TLS reverse proxy in front, ideally with an additional authentication
> layer (Pangolin access rules, Authentik forward auth, Cloudflare Access or a
> VPN), firewall port 8080, and complete an independent security review first.
> The application's own login is not a substitute for network isolation.

---

## 0. Preconditions

- [ ] You are on the host running the current production stack (nginx →
      frontend container :8080 → web).
- [ ] The instance is **not directly reachable from the internet**; port `8080`
      is firewalled and only the reverse proxy can reach it.
- [ ] A TLS reverse proxy is in front, ideally with an additional authentication
      layer (Pangolin access rules, Authentik forward auth, Cloudflare Access or
      a VPN).
- [ ] An independent security review has been completed for this AI-generated
      reference implementation.
- [ ] You have host root/sudo and the app repo directory.
- [ ] Note current versions for rollback:
      ```bash
      docker compose ps
      docker volume ls --format '{{.Name}}' | grep pgdata   # note <OLD_PROJECT>_pgdata
      ```

## 1. Backups (mandatory)

```bash
cd $APPDIR

# File-level backup of the current release
tar --exclude=node_modules --exclude=.git \
    -czf ~/itadhesive-pre-rebrand-$(date +%F).tar.gz .

# Database dump (full, plain SQL)
docker compose exec -T db pg_dump -U wikiwire wikiwire \
    > ~/itadhesive-pre-rebrand-$(date +%F).sql
ls -lh ~/itadhesive-pre-rebrand-*   # confirm both files exist and are non-trivial
```

## 2. Update `.env`

Rename/keys (keep the **values** unless noted):

| Old key | New key / value |
|---|---|
| `WIKIWIRE_MASTER_KEY` | `ITADHESIVE_MASTER_KEY` (same base64 value — MUST be identical, encrypted data depends on it) |
| `POSTGRES_DB=wikiwire` | `POSTGRES_DB=itadhesive` |
| `POSTGRES_USER=wikiwire` | `POSTGRES_USER=itadhesive` |
| `POSTGRES_PASSWORD` | unchanged |
| `DJANGO_SECRET_KEY` | unchanged (session ids are re-issued on deploy anyway) |
| `DJANGO_DEBUG` | `false` |
| `DJANGO_ALLOWED_HOSTS` | `itadhesive.example.com` |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | `https://itadhesive.example.com` |
| — | add `DJANGO_USE_HTTPS=true` (new: secure cookies, HSTS, https redirect) |
| — | add `DJANGO_TRUSTED_PROXY_CIDRS` (see "Real client IP" below) |
| — | optionally `AUDIT_RETENTION_ENABLED=true` / `AUDIT_RETENTION_DAYS=365` (see README) |
| `PUBLIC_BASE_URL` | `https://itadhesive.example.com` |
| `OIDC_*`, `BREAK_GLASS_PATH` | unchanged |

Remove any other `WIKIWIRE_*` keys (none are read by this release).

### Real client IP

The app sits behind the frontend nginx, which itself sits behind
Pangolin/Traefik (and optionally Cloudflare). `frontend/nginx.conf` trusts
`X-Forwarded-For` only from private/loopback peers and resolves the real
client with `real_ip_recursive`, so `$remote_addr` is the client. Django only
honours `X-Real-IP` / `X-Forwarded-For` when `REMOTE_ADDR` is in
`DJANGO_TRUSTED_PROXY_CIDRS`; narrow that value to the actual
Pangolin/Newt/frontend source ranges in production.

Verify on the server:

```bash
docker compose exec frontend nginx -T | grep -A9 'set_real_ip_from'
# One failed login is enough to create an auth.* audit row; check its `ip`.
docker compose exec web python manage.py shell -c \
  "from apps.activity.models import ActivityLog; print(ActivityLog.objects.order_by('-id').first().ip)"
```

Then from two different client IPs, confirm 10 failed logins from one IP do
not throttle the other. If the audit row still shows the Pangolin/Newt peer,
narrow `set_real_ip_from` to that peer's actual CIDR (check `docker compose
logs frontend`) and ensure Pangolin forwards `X-Forwarded-For`.

Keep the frontend port (`8080`) firewalled: the real-IP trust assumes only
Pangolin/Newt (and the Docker bridge) can reach it. A client that can reach
`8080` directly could spoof `X-Forwarded-For`.

## 3. Stop app containers (keep db running)

```bash
docker compose stop web worker frontend
```

## 4. Rename database + role (in place)

The web containers are stopped, so nothing holds connections to `wikiwire`.

```bash
docker compose exec db psql -U wikiwire -d postgres <<'SQL'
ALTER DATABASE wikiwire RENAME TO itadhesive;
ALTER ROLE wikiwire RENAME TO itadhesive;
SQL
```

Notes:
- `ALTER DATABASE` must run while connected to a different database (`postgres`)
  and with no sessions on the target — step 3 guarantees that.
- The role keeps its password; the official image only runs init scripts on an
  empty data dir, so nothing re-seeds.
- If PostgreSQL refuses the role self-rename, create a throwaway superuser:
  ```bash
  docker compose exec db psql -U wikiwire -d postgres -c "CREATE ROLE migrate LOGIN SUPERUSER PASSWORD 'tmp';"
  docker compose exec db psql -U migrate -d postgres \
    -c "ALTER ROLE wikiwire RENAME TO itadhesive;" \
    -c "DROP ROLE migrate;"
  ```

Verify:

```bash
docker compose exec db psql -U itadhesive -d postgres -c "\l" | grep itadhesive
```

## 5. Stop the old stack and rename the docker volume

```bash
docker compose down                      # old project; volumes survive
docker volume rename <OLD_PROJECT>_pgdata itadhesive_pgdata
```

## 6. Deploy the new release

```bash
# via git (if a remote is configured) or rsync from your workstation;
# the release tag/commit is the main branch of this work.
git pull            # or rsync -a --delete --exclude .git --exclude .env <src> $APPDIR/
docker compose up -d --build
```

On first start the web entrypoint (serialized by a Postgres advisory lock):
waits for db → `migrate` (core 0011–0013, vault 0004, assets 0008, …, drops
the old `integrations_apikey` table) → `createcachetable` (throttling cache)
→ `seed` (break-glass admin, idempotent default sidebar backfill: Core Assets
/ Apps & Services restored; Licensing/Vendors placeholders stay hidden) →
governance schedules.

Wait for healthy:

```bash
docker compose ps            # all services Up/healthy
docker compose logs web | tail -20
```

## 7. Re-encrypt legacy crypto AADs (one shot, idempotent)

Blobs written before the rebrand use `wikiwire:v1` AADs; the app decrypts them
transparently, but convert them now:

```bash
docker compose exec web python manage.py reencrypt_aads
# expected: vault items (secret/otp seed), revisions, webhooks, OIDC configs,
#           backup records -> re-encrypted; Done: N blobs re-encrypted.
```

Run it a second time — it should report `0` re-encrypted (idempotence check).

## 8. OIDC / IdP claim rename

The code now reads only the `itadhesive_role` claim (no `wikiwire_role`
fallback). Existing logged-in users keep their roles (roles are set once at
account creation), but update the IdP before the next new-user SSO login:

- [ ] In Authentik (or your IdP): rename the role property mapper from
      `wikiwire_role` → `itadhesive_role`.
- [ ] Clear a persisted old claim name in the app DB, if present:
      ```bash
      docker compose exec web python manage.py shell -c "
      from apps.accounts.models import OidcConfig
      cfg = OidcConfig.objects.first()
      if cfg and 'wikiwire_role' in str(cfg.claim_map):
          cfg.claim_map = {}; cfg.save(update_fields=['claim_map']); print('claim_map reset')
      else:
          print('claim_map ok:', cfg.claim_map if cfg else None)"
      ```
- [ ] Redirect URI is unchanged (`https://itadhesive.example.com/api/auth/oidc/callback`
      unless overridden) — no IdP redirect change needed.

## 9. Smoke tests

All against `https://itadhesive.example.com`:

- [ ] `GET /api/healthz` → 200 with `status: ok` and a fresh `worker.age_seconds`
- [ ] `docker compose ps` → db/web/worker/frontend all `healthy`
- [ ] Nightly backup exists offsite; checksum verifies; restore drill recorded
- [ ] `GET /api/auth/csrf` → `{"ok": true}`
- [ ] Local login (break-glass): `/login/local` works; `/api/auth/me` → 200
- [ ] Sidebar shows Core Assets (Configurations…Passwords) + Organization Admin;
      no Licensing/Vendors entries
- [ ] Search: type a query — results only from your accessible orgs
- [ ] Documents: open one → edit → close (publish) → versions list grows by 1;
      reload mid-edit keeps the draft banner
- [ ] Documents: authored doc → **Download PDF** yields a PDF (headings/tables/
      images render; WeasyPrint apt libs included in the web image build);
      uploaded docs still download their original file, no PDF button; preview a
      version → "Compare with current" shows a word diff
- [ ] Documents: add a flag on the doc page (kind/note/due), resolve it → badge
      count updates
- [ ] Vault: list items, reveal a secret, copy OTP code (verifies legacy
      blobs decrypt post-rename), create + open a SafeShare link
- [ ] Passwords/domains/SSL list search boxes filter server-side
- [ ] Admin → create a webhook with `https://` public URL → allowed; with
      `http://10.x/…` or `http://127.0.0.1/…` → rejected with reason
- [ ] SSO login as a test user lands with the expected role
- [ ] `/admin/` from a public client → `403`/`404` (not the Django login page)
- [ ] `ActivityLog.ip` for a request is the real client, not the proxy
- [ ] Throttle sanity per client IP: 11 failed logins from one IP → 429;
      another IP can still sign in
- [ ] Audit retention (if enabled): `docker compose exec web python manage.py
      audit_prune --days 90 --dry-run` reports the expected count; a real prune
      writes one `system.audit_pruned` entry and advances the anchor
- [ ] `docker compose exec web python manage.py check` → no issues
- [ ] Browser devtools: responses are HTTPS, cookies have `Secure`,
      no mixed content

## 10. Rollback (if something breaks)

```bash
cd $APPDIR
docker compose down
docker volume rename itadhesive_pgdata <OLD_PROJECT>_pgdata

# Restore DB name/role (from a postgres container on the old volume)
docker run --rm -it -v <OLD_PROJECT>_pgdata:/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=... postgres:16-alpine \
  psql -U wikiwire -d postgres -c "ALTER DATABASE itadhesive RENAME TO wikiwire;" ...
# (or restore the section-1 dump into a fresh volume if the rename path fails)

# Restore old code + old .env from ~/itadhesive-pre-rebrand-*.tar.gz
tar -xzf ~/itadhesive-pre-rebrand-*.tar.gz -C $APPDIR
docker compose up -d --build
```

Old code decrypts old AADs natively; new-code-written blobs do not exist yet
unless you ran step 7 — if you did and must roll back, re-run the old
`reencrypt`-equivalent or restore `~/itadhesive-pre-rebrand-*.sql`.

## 11. Post-deploy notes

- Automated DB/backup rotation (governance schedules) is re-ensured on every
  boot; check Admin → Governance after 24 h.
- Webhook deliveries now run through django-q (worker container) with
  HMAC-SHA256 + `X-ITAdhesive-Timestamp` headers — update receiving endpoints
  that verified the old synchronous format.
- The API-key feature is removed: any external scripts must switch to
  session/OIDC-authenticated access (or call `reset_password`-issued flows);
  the `integrations_apikey` table was dropped by migration `core/0012`.
- Django Q admin/queue: default ORM broker, no extra service required.

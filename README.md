<div align="center">

<img src="frontend/public/icon.png" width="84" alt="IT-Adhesive" />

# IT-Adhesive

**Self-hosted IT documentation, passwords and asset management — one source of truth.**

**Version 1.1.0**

[![Version](https://img.shields.io/badge/version-1.1.0-blue.svg)](https://github.com/tomfriart/it-adhesive/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Django 5](https://img.shields.io/badge/backend-Django%205-0C4B33.svg)](https://www.djangoproject.com/)
[![React 18](https://img.shields.io/badge/frontend-React%2018-61DAFB.svg)](https://react.dev/)
[![PostgreSQL 16](https://img.shields.io/badge/database-PostgreSQL%2016-336791.svg)](https://www.postgresql.org/)

[Live demo](https://tomfriart.github.io/it-adhesive/) · [Screenshots](#screenshots) · [Features](#feature-tour) · [Quick start](#quick-start) · [Architecture](#architecture)

</div>

---

> [!IMPORTANT]
> **AI-generated codebase.** This project — backend, frontend, infrastructure, tests and documentation — was written **entirely by AI**, under human direction and review. It is intended as a serious, working reference implementation, not a certified product. Review the code, threat-model it, and commission an independent security assessment before exposing it to the internet or storing production credentials in it. It is provided **as-is, without warranty** (see [LICENSE](LICENSE)).

> [!WARNING]
> **Deployment safety.** Do **not** expose this stack directly to the public internet. It is an AI-generated reference implementation: run it behind TLS and, ideally, a second authentication layer (Pangolin access rules, Authentik forward auth, Cloudflare Access, or a VPN such as Tailscale/WireGuard), keep port `8080` firewalled, and complete an independent security review first. See [Deployment safety](#deployment-safety).

---

## What is IT-Adhesive?

IT-Adhesive is a **self-hosted IT documentation platform** in the spirit of IT Glue: a single place for an MSP or internal IT team to record everything it needs to know about the environments it supports.

Instead of spreading knowledge across a wiki, a spreadsheet of IP addresses, a shared password sheet, a calendar full of certificate renewals and someone's memory, IT-Adhesive keeps organizations, configurations, contacts, documents, domains, certificates, checklists, passwords and custom assets in one searchable workspace.

It is built as a normal web application you run yourself:

- **Django 5 + Django REST Framework** for the API, permissions and background work
- **PostgreSQL 16** as the single source of truth — including attachments and encrypted secrets
- **React 18 + Vite + Tailwind** for the interface
- **Docker Compose** for a reproducible five-service stack (web, worker, database, cache, frontend)

Everything that makes the product useful — the documentation model, version history, password vault, audit chain, SSO and governance — is implemented in this repository. There is no SaaS dependency and no telemetry.

<br />

<img src="docs/screenshots/configurations.png" alt="IT-Adhesive configuration management in dark mode" />

---

## Table of contents

- [What is IT-Adhesive?](#what-is-it-adhesive)
- [Live demo](#live-demo)
- [Screenshots](#screenshots)
- [Feature tour](#feature-tour)
  - [Organizations & locations](#organizations--locations)
  - [Configurations](#configurations)
  - [Contacts](#contacts)
  - [Documents](#documents)
  - [Domains & SSL certificates](#domains--ssl-certificates)
  - [Flexible assets & templates](#flexible-assets--templates)
  - [Checklists](#checklists)
  - [Password vault](#password-vault)
  - [Search & relationships](#search--relationships)
  - [Governance](#governance)
  - [Notifications & dashboards](#notifications--dashboards)
  - [Audit log](#audit-log)
  - [Authentication & SSO](#authentication--sso)
  - [Theming](#theming)
  - [Mobile](#mobile)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [First boot: a genuinely empty instance](#first-boot-a-genuinely-empty-instance)
- [Configuration reference](#configuration-reference)
- [Development](#development)
- [Testing](#testing)
- [Operations](#operations)
  - [Deployment safety](#deployment-safety)
- [Security model](#security-model)
- [Roles & permissions](#roles--permissions)
- [Backup & restore](#backup--restore)
- [Roadmap](#roadmap)
- [Project structure](#project-structure)
- [FAQ](#faq)
- [License](#license)

---

## Live demo

**Try it:** https://tomfriart.github.io/it-adhesive/

This is the real IT-Adhesive frontend running against a captured, read-only API snapshot. Every organization, person and credential is fictional. Navigation, search, filters, tabs and modals work; edits are simulated and are not saved.

The demo opens signed in. Use the avatar menu → **Sign out** to see the login screen; any credentials work and nothing is sent or stored. You can also open `demo/index.html` locally; it is a single self-contained file.

The static demo is a showcase, not the deployed application: there is no backend, no persistence, no uploads/PDF rendering and no live OIDC. The real platform starts with an empty PostgreSQL database.

---

## Screenshots

All screenshots come from the real application running with a deliberately fictional demo dataset.

> The screenshots were captured on a local HTTP demo instance, so the settings page reports **secure transport** as disabled. Production deployments should run behind TLS with `DJANGO_USE_HTTPS=true`.

### Login

<img src="docs/screenshots/login.png" alt="Login screen with SSO and local email/password sign-in" />

### Dashboard

<img src="docs/screenshots/dashboard.png" alt="My work dashboard with checklist, review, notification and certificate alerts" />

### Organizations

<img src="docs/screenshots/organizations.png" alt="Organization cards with contracts, tags and coverage" />

### Configuration screenshots

<img src="docs/screenshots/configurations.png" alt="Configuration list with operating systems, statuses and IP addresses" />

<img src="docs/screenshots/configuration-detail.png" alt="Configuration detail with interfaces, hardware and related items" />

### Document screenshots

<img src="docs/screenshots/document-editor.png" alt="Rich-text document editor with outline, metadata and version history" />

### Password vault screenshots

**Vault list**

<img src="docs/screenshots/password-vault.png" alt="Password vault list with health indicators and masked credentials" />

**Item detail**

<img src="docs/screenshots/password-detail.png" alt="Password item detail with masked secret, OTP, URL and rotation status" />

**Revealed secret**

<img src="docs/screenshots/password-revealed.png" alt="Password item detail with the secret revealed and the TOTP code visible" />

**New vault item**

<img src="docs/screenshots/password-create.png" alt="New vault item form with title, credentials, OTP seed, rotation and linked records" />

### Domains & SSL

<img src="docs/screenshots/ssl-domains.png" alt="SSL certificate expiry tracking" />

### Administration

<img src="docs/screenshots/settings.png" alt="Platform settings overview" />

<img src="docs/screenshots/security-mfa.png" alt="Security and MFA policy with password rules, lockout, MFA and session controls" />

<img src="docs/screenshots/users-groups.png" alt="Users, roles and MFA coverage" />

<img src="docs/screenshots/sso.png" alt="OIDC single sign-on configuration" />

<img src="docs/screenshots/audit-log.png" alt="Append-only audit log with hash chain" />

---

## Feature tour

### Organizations & locations

Every record belongs to an organization. Organizations can be nested (a parent holding or MSP client with sub-organizations), have a status, contract dates, free-form notes and quick notes, and their own logo/accent identity.

Locations describe physical sites: address, country, timezone, notes and the number of registered assets. Configurations, contacts and other records can point at a location, so “what is at this site?” is one click away.

- Organization switcher in the sidebar
- Favorites for the workspaces you use most
- Contract start/end tracking
- Per-organization branding and password policy
- Parent/child hierarchy for groups of companies

### Configurations

Configurations are the backbone of the platform: servers, workstations, laptops, network gear, storage, printers, virtual machines and anything else you need to document.

Each record can hold:

- Hostname, display name, type and status (active, inactive, in repair, retired)
- Operating system family and version, using a built-in OS catalogue
- Serial number, asset tag, manufacturer, model and position
- Purchase date, warranty expiry and installer
- Primary IP, MAC address and any number of named interfaces with VLANs
- Assigned location and contact
- Free-form notes and a reference to a vault entry
- Related documents, credentials, contacts and other assets

The list view supports search, type/status filters, sortable columns and CSV import/export with dry-run reports.

### Contacts

People and vendors are first-class records: name, title, email, phone, location, tags, a “primary” flag and notes. Contacts can be linked from configurations, documents and organizations, so an escalation path is never buried in a paragraph.

### Documents

Documents are the knowledge base: runbooks, policies, onboarding guides, network diagrams, meeting notes and vendor documentation.

- Rich text editing (TipTap) with headings, tables, task lists, code blocks, callouts and inline images
- Folder tree per organization
- **Version history with diff and rollback**
- Visibility levels and review flags
- Attachments stored as content-addressed blobs with SHA-256 deduplication
- Server-rendered PDF export, queued on the worker and cached per version/theme
- Document templates that instantiate into real records

### Domains & SSL certificates

Track every registered domain and every certificate that faces the internet.

- Registrar, DNS provider, expiry date and auto-renew state
- Certificate issuer, target host/asset, expiry and renewal automation
- Colour-coded expiry status (valid / expiring / critical)
- Dashboard and notification alerts before something lapses

### Flexible assets & templates

Not everything is a server. Flexible assets let you define your own asset types with typed fields and validation — SaaS subscriptions, software licences, applications, contracts, hardware in storage and so on.

The template library ships with system templates for common documents, asset types and checklists, and you can add organization-specific templates. Instantiating a template creates a normal record you can edit like any other.

### Checklists

Recurring operational work lives in checklists: monthly patch verification, new-starter onboarding, quarterly firewall reviews, backup restore tests.

- Sections and items with per-item completion
- Progress bars and due dates
- Assignment to a contact
- Checklist templates for repeatable procedures
- Completion status surfaced on the dashboard

### Password vault

The vault stores credentials encrypted with **AES-256-GCM envelope encryption**; the master key lives in the environment, never in the database.

- Passwords, API keys and TOTP secrets
- One-time-password generation for TOTP entries
- Password generator
- Reveal, copy and rotate actions, all audited
- Rotation policies and a health score: healthy / at risk / overdue
- Reuse detection and stale-password reporting
- **SafeShare** links that expire after a time limit or a number of views
- Per-item ACLs for sensitive entries

### Search & relationships

A single search index covers configurations, documents, contacts, domains, certificates, passwords and flexible assets.

- Header quick-search with keyboard shortcuts (`⌘K` / `Ctrl-K`, `/`, `Q`)
- Full results page grouped by module
- PostgreSQL full-text search with a `pg_trgm` substring fallback
- A denormalized index repaired by a nightly worker job
- Generic related-items links between any two records
- Organization tags on any object

### Governance

The governance module is aimed at teams that need to prove they are doing the boring things correctly.

- **Completion profiles** that score documentation coverage
- **Per-item ACLs** on documents and vault entries
- **IP allowlists** per organization (CIDR), enforced by middleware
- Organization exports
- Scheduled, AES-256-GCM-encrypted JSON backups
- Retention controls for the audit log
- A monthly restore drill is documented in [`docs/backup-restore.md`](docs/backup-restore.md)

### Notifications & dashboards

The dashboard has three lenses:

- **My work** — open checklist items, documents due for review, expiring certificates, secrets at risk and a “needs attention” feed
- **Client portal** — a per-organization home
- **Overview** — platform-wide counts, asset mix, MFA coverage and certificate health

The notification bell carries flag-due, expiry and rotation reminders generated by scheduled worker jobs.

### Audit log

Every authentication event and every write is appended to a **hash-chained audit log**: each row stores the hash of the previous row, so silent edits or deletions are detectable.

- Login, MFA, SSO, brute-force and break-glass events
- Document, vault, configuration, user and governance changes
- Reveal, rotate and SafeShare events
- Retention pruning with a signed anchor so the remaining chain stays verifiable
- Filterable admin view and CSV export

### Authentication & SSO

- **Local accounts** with Argon2 password hashing
- **Configurable local password policy**: minimum length, character classes, common-password blocking, history and optional expiry
- **Login protection**: configurable per-account lockout with an administrator unlock action
- **TOTP MFA** with QR enrolment and one-time backup codes, plus an optional administrator-MFA requirement
- **Session policy**: idle and absolute lifetime, active-session visibility and per-device or global revocation
- **OIDC relying party** for Authentik or any standard IdP:
  - Authorization Code + PKCE (S256)
  - Discovery and JWKS `id_token` validation
  - nonce/state checks, JIT provisioning and claim→role mapping
  - RP-initiated and back-channel logout
  - IdP-asserted MFA (`amr`) recorded and surfaced in coverage reporting
- **Break-glass administrator** at `/login/local`: local-only, never deprovisioned by the IdP, always able to use a password even when SSO is enforced
- Enforce SSO for everyone except the break-glass account
- Session and CSRF cookies are `Secure` when HTTPS is enabled

### Theming

The interface ships with a runtime theme system — no rebuild required.

- **Modes:** light, gray (mid-tone) and dark
- **Accents:** blue, gray, violet, emerald, rose and amber
- All colours flow through CSS custom properties, so every component adapts
- The choice persists per browser and is applied before first paint (no flash)
- The static demo includes the light/dark toggle too

### Mobile

Below 768 px the SPA switches to a **consultation-only** interface: bottom navigation, card lists and read-only detail pages.

Revealing/copying credentials and downloading documents/PDFs remain available. Creating, editing, deleting, uploading, sharing and platform administration are desktop-only by design.

---

## Architecture

```text
                    ┌──────────────────────────────────────────────┐
  Browser  ────────▶│  frontend (nginx)                            │
                    │  React SPA + /api and /admin reverse proxy   │
                    └───────────────┬──────────────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────────────┐
                    │  web (Django + Gunicorn)                     │
                    │  REST API · auth · permissions · migrations  │
                    └───────┬───────────────────────┬──────────────┘
                            │                       │
              ┌─────────────▼─────────┐   ┌─────────▼──────────────┐
              │  PostgreSQL 16        │   │  Redis 7               │
              │  all application data │   │  cache + throttling    │
              │  attachments (bytea)  │   │  sessions stay in PG   │
              │  queue + audit chain  │   └────────────────────────┘
              └─────────────▲─────────┘
                            │
                    ┌───────┴──────────────────────────────────────┐
                    │  worker (django-q2)                          │
                    │  search reindex · PDF renders · backups      │
                    │  notifications · blob GC · audit pruning     │
                    └──────────────────────────────────────────────┘
```

### Services

| Service | Role |
|---|---|
| `db` | PostgreSQL 16 — the only persistent volume (`pgdata`), and the only place application data lives |
| `redis` | Cache and throttling (sessions remain in PostgreSQL) |
| `web` | Django + Gunicorn; runs migrations on boot and seeds the break-glass administrator |
| `worker` | django-q2 cluster for scheduled jobs, search reindexing, PDF renders and backups |
| `frontend` | React SPA served by nginx; proxies `/api` and `/admin` to `web` |

### Data storage

This is the defining design decision: **all application data lives in PostgreSQL**.

- Every record, including document versions
- Every attachment and document image, stored as `bytea` in a content-addressed `Blob` table
- OIDC client secrets and vault entries, encrypted at rest with AES-256-GCM envelope encryption
- The background job queue
- The hash-chained audit log
- Scheduled encrypted backups

There are no media volumes, no object-store buckets and no local file uploads to lose. Backing up the platform means backing up one database (plus the master key, which is deliberately not in the database).

### Request flow

1. nginx serves the SPA and proxies `/api/*` and `/admin/*` to Gunicorn.
2. Django authenticates via session cookie or API key, applies role capabilities and per-item ACLs, then handles the request.
3. Writes append an audit entry; search documents are reindexed synchronously.
4. Long-running work (PDF, reindex, backups) is queued for the worker.
5. `X-Request-ID` is echoed on every response and included in structured logs.

---

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Python 3.12, Django 5, Django REST Framework |
| Auth | django-otp (TOTP), joserfc (OIDC/JWT), Argon2 |
| Crypto | `cryptography` — AES-256-GCM envelope encryption |
| Database | PostgreSQL 16 (`pg_trgm`, full-text search, `bytea` blobs) |
| Queue | django-q2 (queue stored in PostgreSQL) |
| Frontend | React 18, TypeScript, Vite, TanStack Query, React Router |
| Editor | TipTap 3 (tables, tasks, code blocks, images) |
| Styling | Tailwind CSS with CSS-variable theme tokens |
| Server | Gunicorn, nginx |
| Packaging | Docker Compose |
| Tests | Django test runner, Ruff, ESLint, TypeScript, Playwright smoke test |
| CI | GitHub Actions (lint, migrations check, backend tests, frontend build) |

---

## Quick start

### Requirements

- Docker Engine 24+ with Compose v2
- 4 GB RAM available to Docker (the stack limits itself to roughly 3.5 GB)
- A hostname or `localhost`; TLS is recommended for anything beyond local testing

### 1. Configure the environment

```bash
cp .env.example .env
```

Edit `.env` and set at least:

```dotenv
POSTGRES_PASSWORD=<strong-random-password>
DJANGO_SECRET_KEY=<long-random-string>
ITADHESIVE_MASTER_KEY=<base64-encoded-32-byte-key>
ITADHESIVE_ADMIN_PASSWORD=<strong-admin-password>
```

Generate the two cryptographic values:

```bash
# Django signing key
python3 -c "import secrets; print(secrets.token_urlsafe(64))"

# Master key for envelope encryption (base64, 32 bytes)
python3 -c "import os,base64; print(base64.b64encode(os.urandom(32)).decode())"
```

> **Keep `ITADHESIVE_MASTER_KEY` safe and backed up.** It is not stored in the database. If you lose it, every encrypted secret and OIDC client secret becomes unreadable.

### 2. Start the stack

```bash
docker compose up -d
```

The web container runs migrations and seeds the break-glass administrator on first boot. Watch progress with:

```bash
docker compose logs -f web
```

### 3. Sign in

Open **http://localhost:8080** and sign in with `ITADHESIVE_ADMIN_EMAIL` / `ITADHESIVE_ADMIN_PASSWORD`.

For the local-only break-glass page, use **http://localhost:8080/login/local**.

### 4. Create your first organization

The instance starts empty. Create an organization, add a location, then add configurations, contacts and documents. The sidebar adapts to the organization you open.

---

## First boot: a genuinely empty instance

The public repository contains **no database, no seed dataset and no application records**. A fresh `docker compose up -d` produces:

- Schema migrations applied
- System defaults: role definitions, the default sidebar, the built-in configuration types and OS catalogue, and the system template library
- One break-glass administrator created from `ITADHESIVE_ADMIN_EMAIL` / `ITADHESIVE_ADMIN_PASSWORD`
- **Zero organizations, zero configurations, zero documents, zero vault items**

There is no demo tenant and no sample customer. The screenshots and the static demo use a separate, fictional dataset that exists only for documentation and is never part of the application.

---

## Configuration reference

All variables live in `.env`; see [`.env.example`](.env.example) for the full annotated list.

| Variable | Purpose |
|---|---|
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | Database credentials (used by both Postgres and Django) |
| `DJANGO_SECRET_KEY` | Django signing key |
| `DJANGO_DEBUG` | `false` in production |
| `DJANGO_ALLOWED_HOSTS` | Comma-separated hostnames; never `*` in production |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | Origins allowed to submit state-changing requests |
| `DJANGO_USE_HTTPS` | Secure cookies, HSTS and HTTP→HTTPS redirect |
| `DJANGO_TRUSTED_PROXY_CIDRS` | Peers allowed to supply `X-Real-IP` / `X-Forwarded-For` |
| `ITADHESIVE_MASTER_KEY` | Base64 32-byte key for AES-256-GCM envelope encryption |
| `ITADHESIVE_ADMIN_EMAIL` / `ITADHESIVE_ADMIN_PASSWORD` | Bootstrap break-glass administrator |
| `BREAK_GLASS_PATH` | Local-only login path (default `/login/local`) |
| `PUBLIC_BASE_URL` | Externally reachable URL, used for OIDC redirect URIs |
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` / `OIDC_ENFORCE` | Initial OIDC seed (the database is the source of truth afterwards) |
| `REDIS_URL` | Cache/throttle backend |
| `AUDIT_RETENTION_ENABLED` / `AUDIT_RETENTION_DAYS` | Opt-in audit pruning |
| `LOG_FORMAT` / `SLOW_REQUEST_MS` / `SLOW_QUERY_MS` | Logging and slow-query thresholds |
| `SENTRY_DSN` / `SENTRY_ENVIRONMENT` / `SENTRY_TRACES_SAMPLE_RATE` | Optional error reporting |
| `GIT_SHA` | Release identifier shown on the system health page |

---

## Development

### Backend

```bash
docker compose up -d db redis
docker compose up -d web worker
```

Run tests and lint inside the container:

```bash
docker compose exec web python manage.py test --settings=config.settings_test
docker compose exec web ruff check .
```

Generate a migration after changing a model:

```bash
docker compose run --rm --no-deps \
  -v "$(pwd)/backend/apps:/app/apps" --entrypoint "" \
  web python manage.py makemigrations <app>
```

### Frontend

Node **20+** is required (see `frontend/.nvmrc`).

```bash
cd frontend
npm ci
VITE_API_TARGET=http://localhost:8080 npm run dev
```

Rebuild the production bundle:

```bash
npm run build
```

### Full rebuild

```bash
docker compose build web frontend
docker compose up -d
```

---

## Testing

```bash
# Backend
cd backend
python manage.py test --settings=config.settings_test
ruff check .

# Frontend
cd ../frontend
npm ci
npm run typecheck
npm run lint
npm run build
npm run check:bundle

# Browser smoke test against a running stack
BASE_URL=http://localhost:8080 \
ADMIN_EMAIL=admin@itadhesive.local \
ADMIN_PASSWORD=... \
npm run test:e2e
```

The browser test signs in, creates a document, edits it with TipTap, verifies persistence and deletes it.

CI runs the lint, migration check, backend tests, typecheck, lint and production build on every push and pull request.

---

## Operations

### Health and observability

`GET /api/healthz` is unauthenticated and returns `200` when the database and cache are reachable, `503` otherwise. A stale worker is reported as `degraded` with `200`, because restarting the web tier will not fix a queue problem.

- `X-Request-ID` on every API and HTML response
- Slow request and slow query logging, with configurable thresholds
- `LOG_FORMAT=json` for Loki/ELK
- Optional Sentry integration with request-body scrubbing

### Search, blobs and PDFs

- Search reads a denormalized `SearchDocument` table (GIN full-text + `pg_trgm` fallback). Saves reindex synchronously; a nightly job repairs drift.
- `python manage.py search_reindex [--module X] [--clear]` rebuilds manually.
- Attachments and document versions share content-addressed `Blob` rows, so identical bytes are stored once.
- `python manage.py blob_gc --dry-run` reports unreferenced blobs; the nightly job deletes them after 24 hours.
- PDF export is queued on the worker and cached for 24 hours per document version/theme.

### Audit retention

Retention is opt-in:

```dotenv
AUDIT_RETENTION_ENABLED=true
AUDIT_RETENTION_DAYS=365
```

Pruning runs oldest-first in batches and stores a hash anchor so the retained chain remains verifiable. Preview safely:

```bash
docker compose exec web python manage.py audit_prune --days 90 --dry-run
```

### Deployment safety

This is an AI-generated reference implementation. **Do not expose the stack directly to the public internet.** Treat it as an internal tool until an independent security review is complete.

- Put a TLS-terminating reverse proxy in front: nginx, Caddy, Traefik or Pangolin.
- Add a **second authentication layer** at the front door where possible: Pangolin access rules, an Authentik forward-auth outpost, Cloudflare Access, or a private VPN such as Tailscale or WireGuard.
- Keep the application's own OIDC, MFA, per-item ACLs and per-organization IP allowlists enabled as **defense in depth**. The front-door layer does not replace them.
- Firewall port `8080` so only the proxy can reach it, and set `DJANGO_TRUSTED_PROXY_CIDRS` to the proxy's source range.
- Keep `/admin/` restricted to private networks.
- Never publish the real instance as a demo. The static `demo/index.html` is the only artifact intended for public hosting.

### Reverse proxy and TLS

Run the frontend behind nginx, Caddy, Traefik or Pangolin. Prefer a proxy that also enforces authentication (Pangolin access rules, Authentik forward auth or Cloudflare Access), not TLS alone. Set:

- `DJANGO_ALLOWED_HOSTS` to the real hostnames
- `DJANGO_CSRF_TRUSTED_ORIGINS` to the HTTPS origins
- `DJANGO_USE_HTTPS=true`
- `DJANGO_TRUSTED_PROXY_CIDRS` to the proxy's source range
- `PUBLIC_BASE_URL` to the external URL

Keep port 8080 firewalled so clients cannot bypass the proxy and spoof forwarding headers.

See [`DEPLOYMENT.md`](DEPLOYMENT.md) for a production runbook and [`docs/backup-restore.md`](docs/backup-restore.md) for backup, restore and the monthly restore drill.

---

## Security model

- **All secrets encrypted at rest** with AES-256-GCM envelope encryption; the master key is environment-only.
- **Argon2** password hashing; TOTP MFA with backup codes.
- **Local password policy** with configurable length, complexity, history and optional expiry; **login lockout** is configurable and can be cleared by an administrator.
- **Session management** with idle/absolute timeouts, a session registry, per-device revocation and global sign-out.
- **SSO-only accounts stay under IdP control**: the platform does not reset their passwords, enrol their MFA or manage their IdP lockout. If administrator MFA is required, an SSO login must carry an MFA assertion from the IdP.
- **OIDC** uses Authorization Code + PKCE, nonce/state validation, JWKS signature verification and JIT provisioning.
- **Break-glass** account is an application administrator, not a Django superuser. `/admin/` is restricted to private networks and rate-limited; it is not part of the normal workflow.
- **Per-item ACLs** on documents and vault reveals.
- **IP allowlists** per organization, enforced by middleware, with superuser exemption.
- **Audit hash chain** makes tampering detectable; retention keeps a signed anchor.
- **Uploads** are MIME-sniffed server-side. Only raster images and PDFs are served inline; everything else is forced to download. PDF rendering refuses non-`data:` resource fetches.
- **SSO JIT provisioning** defaults to a read-only role; elevation requires explicit claim mappings.
- **Rate limiting** on login and other sensitive endpoints.
- **CSRF and secure cookies** when HTTPS is enabled.

> **Defense in depth:** application authentication is not a substitute for network isolation or a front-door authentication layer. See [Deployment safety](#deployment-safety).

> This is a reference implementation written by AI. Treat the list above as the design intent, verify it in code, and commission a security review before production use.

---

## Roles & permissions

| Role | Capabilities |
|---|---|
| `administrator` | Everything (`*`) — platform settings, users, SSO, security, audit and all organizations |
| `editor` | Read organizations; create/edit documents, assets, checklists and vault items; view reports |
| `reader` | Read organizations, reports and vault metadata |

Groups can grant additional capabilities on top of a user's base role, and per-item ACLs can further restrict sensitive documents and vault entries. Break-glass administrators have full capabilities.

The capability matrix lives in `backend/apps/accounts/models.py` (`ROLE_CAPABILITIES`). Legacy role names from older installs are migrated to these three roles by data migrations.

---

## Backup & restore

```bash
# Encrypted logical backup
BACKUP_DIR=/var/backups/itadhesive ./scripts/backup.sh

# Restore (destructive; requires confirmation)
CONFIRM_RESTORE=yes ./scripts/restore.sh backups/itadhesive-YYYYmmdd-HHMMSS.dump
```

Back up **both** the database dump and the master key. The dump alone cannot decrypt vault entries or the OIDC client secret.

The platform also supports scheduled encrypted JSON snapshots from the governance page. See [`docs/backup-restore.md`](docs/backup-restore.md) for cron/systemd examples, offsite copies and the restore drill.

---

## Roadmap

| Phase | Status | Scope |
|---|---|---|
| 0 | ✅ | Compose stack, local auth + MFA + OIDC + break-glass, organizations, locations, sidebar, audit log, SPA shell, theming |
| 1 | ✅ | Configurations, interfaces, contacts, documents (TipTap, folders, versions, attachments), domains, SSL tracking |
| 2 | ✅ | Flexible assets, custom types and fields, template library, CSV import/export with dry-run |
| 3 | ✅ | Related items, organization tags, global search, sidebar customization |
| 4 | ✅ | Password vault, TOTP, generator, SafeShare, rotation tracking, health reporting |
| 5 | ✅ | Per-item ACLs, IP allowlists, notifications, completion profiles, encrypted scheduled backups |
| 6 | 🚧 | REST API + API keys, outbound webhooks, sync endpoints, runboards, dashboards, offline password cache |

---

## Project structure

```text
.
├── backend/
│   ├── apps/
│   │   ├── accounts/      users, roles, groups, MFA, OIDC, crypto
│   │   ├── activity/      append-only hash-chained audit log
│   │   ├── assets/        configurations, contacts, documents, domains, SSL, assets, templates
│   │   ├── checklists/    recurring operational checklists
│   │   ├── core/          organizations, locations, sidebar, search, dashboard
│   │   ├── governance/    ACLs, IP allowlists, completion profiles, backups
│   │   └── vault/         encrypted password vault, rotation, SafeShare
│   ├── config/            Django settings, URLs, WSGI/ASGI
│   ├── requirements*.txt  locked dependencies
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── components/    shell, editor, lists, dialogs
│   │   ├── pages/         dashboard, org modules, settings
│   │   ├── lib/           API client, auth, theme, icons
│   │   ├── theme.css      light/gray/dark + accent tokens
│   │   └── styles.css
│   ├── e2e/               Playwright smoke test
│   ├── public/            brand assets and theme bootstrap
│   └── Dockerfile
├── demo/
│   └── index.html         single-file interactive demo (fictional data)
├── docs/
│   ├── screenshots/       documentation images
│   └── backup-restore.md
├── scripts/
│   ├── backup.sh
│   └── restore.sh
├── .github/workflows/     CI + GitHub Pages demo deployment
├── docker-compose.yml
├── .env.example
├── DEPLOYMENT.md
├── LICENSE
└── README.md
```

---

## FAQ

**Does this replace IT Glue?**
It covers the same core workflow — organizations, configurations, contacts, documents, domains, SSL, passwords and flexible assets — with a modern self-hosted stack. It is smaller than a mature commercial product and should be evaluated against your requirements.

**Where is the data stored?**
In PostgreSQL. Attachments are `bytea` blobs, the queue is in PostgreSQL, and backups are encrypted JSON snapshots. There is no media volume.

**Can I run it without Docker?**
Yes, with Python 3.12, Node 20+, PostgreSQL 16 and Redis installed. Docker Compose is simply the supported path and the one CI uses.

**Is there a hosted demo?**
The repository ships a static, interactive demo at [`demo/index.html`](demo/index.html) with fictional data. It is not connected to a backend. The screenshots in this README come from the real application.

**How do I check my version?**
Open the avatar menu → **About IT-Adhesive**, or go to **Admin → System health**. The About dialog shows the version, commit and build date.

**Does the public repo contain any customer data?**
No. The export process excludes `.env`, database dumps, build artifacts, caches, internal mockups and git history. A fresh instance starts with zero organizations and zero documents. See [First boot](#first-boot-a-genuinely-empty-instance).

**How do I update?**
Pull the new source, run `docker compose build`, then `docker compose up -d`. Migrations run automatically in the web container. Back up first.

**Why is `/admin/` restricted?**
Django admin bypasses the application's MFA, throttling and audit controls. It is available only from private networks and is not needed for normal administration; platform settings live under `/settings`.

**Is the code really AI-generated?**
Yes — fully, under human direction and review. Read the disclaimer at the top of this file.

---

## License

[MIT](LICENSE) © 2026 IT-Adhesive contributors.

You may use, modify, distribute and self-host this software, including commercially. It comes with no warranty; see the license text.

---

<div align="center">
<sub>Built for small IT teams who are tired of six places to look.</sub>
</div>

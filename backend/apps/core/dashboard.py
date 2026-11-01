"""Shared aggregates for the role-aware dashboard views.

The dashboard has three surfaces:

* work     — the technician cockpit (existing /api/dashboard/)
* home     — the reader/client portal
* overview — cross-organization health for managers/admins
"""

from datetime import timedelta

from django.db.models import Count, Max
from django.db.models.functions import Coalesce
from django.utils import timezone

from apps.activity.models import ActivityLog
from apps.assets.models import (
    Configuration,
    Contact,
    Document,
    DocumentFlag,
    Domain,
    SslCertificate,
)
from apps.checklists.models import ChecklistTask
from apps.core.models import Organization
from apps.governance.models import CompletionProfile
from apps.vault.models import VaultItem

ACTIVITY_PREFIXES = (
    "document.",
    "vault.",
    "checklist.",
    "configuration.",
    "contact.",
    "domain.",
    "ssl.",
    "ssl_certificate.",
    "flexible-asset.",
    "flexible_asset.",
)
ACTIVITY_SKIP_ACTIONS = {
    "document.version_attachment_downloaded",
    "document.version_attachment_viewed",
    "vault.viewed",
    "vault.revealed",
    "vault.otp_revealed",
    "vault.share_viewed",
}
ACTIVITY_PATHS = {
    "document": "documents",
    "configuration": "configurations",
    "contact": "contacts",
    "domain": "domains",
    "ssl": "ssl",
    "ssl_certificate": "ssl",
    "vault": "passwords",
    "checklist": "checklists",
    "flexible-asset": "assets",
    "flexible_asset": "assets",
    "asset": "assets",
}

SEVERITY_ORDER = {"danger": 0, "warning": 1, "info": 2}


def accessible_org_ids(user) -> list[int]:
    accessible = user.accessible_org_ids()
    qs = Organization.objects.filter(status=Organization.Status.ACTIVE)
    if accessible is not None:
        qs = qs.filter(pk__in=accessible)
    return list(qs.order_by("name").values_list("pk", flat=True))


def _count_by_org(model, org_ids, **filters) -> dict[int, int]:
    rows = (
        model.objects.filter(organization_id__in=org_ids, **filters)
        .values("organization_id")
        .annotate(n=Count("id"))
    )
    return {row["organization_id"]: row["n"] for row in rows}


def _activity_filter():
    from django.db.models import Q

    allowed = Q(pk__in=[])
    for prefix in ACTIVITY_PREFIXES:
        allowed |= Q(action__startswith=prefix)
    return allowed


def activity_entries(org_ids, limit=10) -> list[dict]:
    if not org_ids:
        return []
    qs = (
        ActivityLog.objects.filter(organization_id__in=org_ids)
        .filter(_activity_filter())
        .exclude(action__in=ACTIVITY_SKIP_ACTIONS)
        .select_related("user", "organization")
        .order_by("-created_at", "-id")[:limit]
    )
    entries = []
    for entry in qs:
        segment = ACTIVITY_PATHS.get(entry.object_type)
        path = ""
        if segment and entry.organization_id and entry.object_id:
            path = f"/organizations/{entry.organization_id}/{segment}/{entry.object_id}"
        entries.append({
            "id": entry.pk,
            "created_at": entry.created_at,
            "user_email": entry.user.email if entry.user else None,
            "organization": entry.organization_id,
            "organization_name": entry.organization.name if entry.organization else "",
            "action": entry.action,
            "object_type": entry.object_type,
            "object_id": entry.object_id,
            "object_label": entry.object_label,
            "path": path,
        })
    return entries


def expiring_items(org_ids, days=90) -> list[dict]:
    """Domains and SSL certificates expiring within ``days`` (or already expired)."""
    if not org_ids:
        return []
    today = timezone.localdate()
    cutoff = today + timedelta(days=days)
    out = []
    domains = (
        Domain.objects.filter(
            organization_id__in=org_ids,
            archived=False,
            expiration_date__isnull=False,
            expiration_date__lte=cutoff,
        )
        .select_related("organization")
    )
    for obj in domains:
        days_left = (obj.expiration_date - today).days
        out.append({
            "kind": "domain",
            "id": obj.pk,
            "label": obj.domain,
            "organization": obj.organization_id,
            "organization_name": obj.organization.name,
            "expires": obj.expiration_date,
            "days": days_left,
            "path": f"/organizations/{obj.organization_id}/domains/{obj.pk}",
        })
    certs = (
        SslCertificate.objects.filter(
            organization_id__in=org_ids,
            archived=False,
            expiration_date__isnull=False,
            expiration_date__lte=cutoff,
        )
        .select_related("organization")
    )
    for obj in certs:
        days_left = (obj.expiration_date - today).days
        out.append({
            "kind": "ssl",
            "id": obj.pk,
            "label": obj.common_name,
            "organization": obj.organization_id,
            "organization_name": obj.organization.name,
            "expires": obj.expiration_date,
            "days": days_left,
            "path": f"/organizations/{obj.organization_id}/ssl/{obj.pk}",
        })
    out.sort(key=lambda row: (row["days"], row["label"]))
    return out


def _completion_for(profile, counts) -> tuple[int, int, int]:
    require_config = getattr(profile, "require_configurations", True)
    require_contacts = getattr(profile, "require_contacts", True)
    require_docs = getattr(profile, "require_documents", True)
    require_domains = getattr(profile, "require_domains", True)
    require_ssl = getattr(profile, "require_ssl", True)
    checks = [
        (require_config, getattr(profile, "min_configurations", 1), counts["configurations"]),
        (require_contacts, getattr(profile, "min_contacts", 1), counts["contacts"]),
        (require_docs, getattr(profile, "min_documents", 1), counts["documents"]),
        (require_domains, 1, counts["domains"]),
        (require_ssl, 1, counts["ssl"]),
    ]
    met = sum(1 for required, minimum, count in checks if not required or count >= minimum)
    return round(100 * met / len(checks)), met, len(checks)


def org_metrics(org_ids) -> dict[int, dict]:
    ids = list(org_ids)
    if not ids:
        return {}
    orgs = list(Organization.objects.filter(pk__in=ids).order_by("name"))
    today = timezone.localdate()

    configs = _count_by_org(Configuration, ids, archived=False)
    documents = _count_by_org(Document, ids, archived=False)
    contacts = _count_by_org(Contact, ids, archived=False)
    domains = _count_by_org(Domain, ids, archived=False)
    ssl_certs = _count_by_org(SslCertificate, ids, archived=False)
    passwords = _count_by_org(VaultItem, ids, archived=False)

    tasks = ChecklistTask.objects.filter(
        checklist__organization_id__in=ids,
        checklist__archived=False,
        completed=False,
    ).annotate(display_due=Coalesce("due_date", "checklist__due_date"))
    open_tasks = {
        row["checklist__organization_id"]: row["n"]
        for row in tasks.values("checklist__organization_id").annotate(n=Count("id"))
    }
    overdue_tasks = {
        row["checklist__organization_id"]: row["n"]
        for row in tasks.filter(display_due__lt=today)
        .values("checklist__organization_id")
        .annotate(n=Count("id"))
    }
    open_flags = {
        row["document__organization_id"]: row["n"]
        for row in DocumentFlag.objects.filter(
            document__organization_id__in=ids,
            document__archived=False,
            resolved=False,
        )
        .values("document__organization_id")
        .annotate(n=Count("id"))
    }

    profiles = {
        profile.organization_id: profile
        for profile in CompletionProfile.objects.filter(organization_id__in=ids)
    }

    last_activity = {
        row["organization_id"]: row["last"]
        for row in ActivityLog.objects.filter(organization_id__in=ids)
        .values("organization_id")
        .annotate(last=Max("created_at"))
    }

    vault_total = {pk: 0 for pk in ids}
    vault_overdue = {pk: 0 for pk in ids}
    for item in VaultItem.objects.filter(organization_id__in=ids, archived=False).only(
        "organization_id", "password_changed_at", "rotation_period_days"
    ):
        vault_total[item.organization_id] += 1
        if item.rotation_status == "overdue":
            vault_overdue[item.organization_id] += 1

    expiring_90 = expiring_items(ids, days=90)
    expiring_by_org: dict[int, list] = {pk: [] for pk in ids}
    for item in expiring_90:
        expiring_by_org[item["organization"]].append(item)

    metrics = {}
    for org in orgs:
        counts = {
            "configurations": configs.get(org.pk, 0),
            "documents": documents.get(org.pk, 0),
            "contacts": contacts.get(org.pk, 0),
            "domains": domains.get(org.pk, 0),
            "ssl": ssl_certs.get(org.pk, 0),
        }
        profile = profiles.get(org.pk)
        completion, done, total = _completion_for(profile, counts)
        expiring = expiring_by_org.get(org.pk, [])
        expiring_30 = [row for row in expiring if row["days"] <= 30]
        last = last_activity.get(org.pk)
        overdue = overdue_tasks.get(org.pk, 0)
        if expiring_30 or overdue:
            health = "warning"
        elif completion < 70:
            health = "warning"
        elif last is None or (timezone.now() - last).days > 14:
            health = "stale"
        else:
            health = "ok"
        metrics[org.pk] = {
            "id": org.pk,
            "name": org.name,
            "slug": org.slug,
            "path": f"/organizations/{org.pk}",
            "config_count": counts["configurations"],
            "document_count": counts["documents"],
            "contact_count": counts["contacts"],
            "domain_count": counts["domains"],
            "ssl_count": counts["ssl"],
            "password_count": passwords.get(org.pk, 0),
            "completion_percent": completion,
            "completion_done": done,
            "completion_total": total,
            "open_tasks": open_tasks.get(org.pk, 0),
            "overdue_tasks": overdue,
            "open_flags": open_flags.get(org.pk, 0),
            "vault_total": vault_total.get(org.pk, 0),
            "vault_overdue": vault_overdue.get(org.pk, 0),
            "expiring_count": len(expiring),
            "expiring_30": len(expiring_30),
            "expiring_items": expiring,
            "last_activity": last,
            "health": health,
        }
    return metrics


def organization_cards(metrics) -> list[dict]:
    return [
        {
            "id": row["id"],
            "name": row["name"],
            "slug": row["slug"],
            "path": row["path"],
            "config_count": row["config_count"],
            "document_count": row["document_count"],
            "expiring_count": row["expiring_count"],
            "completion_percent": row["completion_percent"],
            "last_activity": row["last_activity"],
            "health": row["health"],
        }
        for row in metrics.values()
    ]


def work_pulse(org_ids, metrics, since_hours=24) -> dict:
    rows = list(metrics.values())
    expiring = expiring_items(org_ids, days=30)
    completion = round(sum(row["completion_percent"] for row in rows) / len(rows)) if rows else 0
    gaps = sum(row["completion_total"] - row["completion_done"] for row in rows)
    vault_total = sum(row["vault_total"] for row in rows)
    vault_overdue = sum(row["vault_overdue"] for row in rows)
    vault_score = max(0, round(100 - (100 * vault_overdue / vault_total))) if vault_total else 100
    since = timezone.now() - timedelta(hours=since_hours)
    documents_since = Document.objects.filter(
        organization_id__in=org_ids, archived=False, updated_at__gte=since
    ).count()
    configs_since = Configuration.objects.filter(
        organization_id__in=org_ids, archived=False, updated_at__gte=since
    ).count()
    return {
        "expiring_30": len(expiring),
        "expiring_items": expiring[:3],
        "documentation_percent": completion,
        "documentation_gaps": gaps,
        "vault_score": vault_score,
        "vault_overdue": vault_overdue,
        "documents_since": documents_since,
        "configurations_since": configs_since,
    }


def reader_home(user, organization_id=None) -> dict:
    org_ids = accessible_org_ids(user)
    if not org_ids:
        # Keep the empty payload shape-compatible with the populated one: the
        # dashboard renders counts/collections even while showing the "no
        # organization" card, and older clients assume these keys exist.
        return {
            "organization": None,
            "organizations": [],
            "empty": True,
            "counts": {
                "documents": 0,
                "configurations": 0,
                "contacts": 0,
                "passwords": 0,
            },
            "changes": [],
            "documents": [],
            "contacts": [],
            "expiring": {"count": 0, "items": []},
        }
    if organization_id and organization_id not in org_ids:
        raise PermissionError("You do not have access to this organization.")
    org_id = organization_id or org_ids[0]
    org = Organization.objects.get(pk=org_id)
    all_metrics = org_metrics(org_ids)
    metrics = all_metrics[org_id]

    documents = (
        Document.objects.filter(organization_id=org_id, archived=False)
        .select_related("updated_by")
        .order_by("-updated_at")[:6]
    )
    contacts = (
        Contact.objects.filter(organization_id=org_id, archived=False)
        .order_by("-is_important", "last_name", "first_name")[:6]
    )
    return {
        "organization": {
            "id": org.pk,
            "name": org.name,
            "slug": org.slug,
            "path": f"/organizations/{org.pk}",
        },
        "organizations": [
            {"id": row["id"], "name": row["name"], "slug": row["slug"]}
            for row in all_metrics.values()
        ],
        "counts": {
            "documents": metrics["document_count"],
            "configurations": metrics["config_count"],
            "contacts": metrics["contact_count"],
            "passwords": metrics["password_count"],
        },
        "changes": activity_entries([org_id], limit=8),
        "documents": [
            {
                "id": doc.pk,
                "title": doc.title,
                "updated_at": doc.updated_at,
                "updated_by_name": doc.updated_by.email if doc.updated_by else "",
                "is_uploaded": doc.is_uploaded,
                "path": f"/organizations/{org_id}/documents/{doc.pk}",
            }
            for doc in documents
        ],
        "contacts": [
            {
                "id": contact.pk,
                "name": contact.full_name,
                "title": contact.title,
                "email": contact.email,
                "phone": contact.phone or contact.mobile,
                "is_important": contact.is_important,
                "path": f"/organizations/{org_id}/contacts/{contact.pk}",
            }
            for contact in contacts
        ],
        "expiring": {
            "count": metrics["expiring_count"],
            "items": metrics["expiring_items"],
        },
    }


def overview_payload(user) -> dict:
    org_ids = accessible_org_ids(user)
    metrics = org_metrics(org_ids)
    rows = list(metrics.values())
    total = len(rows)
    completion = round(sum(row["completion_percent"] for row in rows) / total) if total else 0
    vault_total = sum(row["vault_total"] for row in rows)
    vault_overdue = sum(row["vault_overdue"] for row in rows)
    vault_score = max(0, round(100 - (100 * vault_overdue / vault_total))) if vault_total else 100

    attention = []
    for row in rows:
        if row["completion_percent"] < 70:
            missing = row["completion_total"] - row["completion_done"]
            attention.append({
                "severity": "danger" if row["completion_percent"] < 60 else "warning",
                "title": f"{row['name']} documentation is {row['completion_percent']}% complete",
                "detail": f"{missing} required section{'s' if missing != 1 else ''} missing",
                "badge": "Completion",
                "path": row["path"],
            })
        if row["vault_overdue"]:
            attention.append({
                "severity": "warning",
                "title": f"{row['vault_overdue']} password{'s' if row['vault_overdue'] != 1 else ''} overdue for rotation",
                "detail": f"{row['name']} · vault health",
                "badge": "Vault",
                "path": f"{row['path']}/passwords",
            })
        last = row["last_activity"]
        if last is None:
            attention.append({
                "severity": "info",
                "title": f"{row['name']} has no recorded activity",
                "detail": "No updates or logins have been recorded",
                "badge": "Activity",
                "path": row["path"],
            })
        elif (timezone.now() - last).days > 7:
            attention.append({
                "severity": "info",
                "title": f"{row['name']} has been inactive for {(timezone.now() - last).days} days",
                "detail": f"Last activity {last.date().isoformat()}",
                "badge": "Activity",
                "path": row["path"],
            })

    for item in expiring_items(org_ids, days=30):
        attention.append({
            "severity": "danger" if item["days"] <= 7 else "warning",
            "title": f"{item['label']} expires in {item['days']} days" if item["days"] >= 0 else f"{item['label']} is expired",
            "detail": f"{item['organization_name']} · {'SSL certificate' if item['kind'] == 'ssl' else 'Domain'}",
            "badge": "Expiry",
            "path": item["path"],
        })

    attention.sort(key=lambda row: SEVERITY_ORDER.get(row["severity"], 9))
    attention = attention[:8]

    return {
        "generated_at": timezone.now(),
        "totals": {
            "organizations": total,
            "completion_percent": completion,
            "open_tasks": sum(row["open_tasks"] for row in rows),
            "overdue_tasks": sum(row["overdue_tasks"] for row in rows),
            "open_flags": sum(row["open_flags"] for row in rows),
            "expiring_30": sum(row["expiring_30"] for row in rows),
            "vault_overdue": vault_overdue,
            "vault_score": vault_score,
            "documents": sum(row["document_count"] for row in rows),
            "configurations": sum(row["config_count"] for row in rows),
        },
        "organizations": [
            {
                **{key: row[key] for key in (
                    "id", "name", "slug", "path", "completion_percent", "completion_done",
                    "completion_total", "config_count", "document_count", "open_tasks",
                    "overdue_tasks", "expiring_30", "vault_overdue", "last_activity", "health",
                )},
            }
            for row in rows
        ],
        "attention": attention,
        "activity": activity_entries(org_ids, limit=8),
    }

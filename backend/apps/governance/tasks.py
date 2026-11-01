"""Scheduled governance jobs (django-q2 cluster tasks)."""

from datetime import timedelta

from django.utils import timezone

from apps.assets.pdf_tasks import cleanup_pdf_exports
from apps.assets.tasks import cleanup_blobs
from apps.core.search_index import rebuild_search_index
from apps.core.tasks import worker_heartbeat


def check_expiries():
    """Warn org managers about domains/SSL certs expiring within 30 days."""
    from apps.assets.models import Domain, SslCertificate
    soon = timezone.now().date() + timedelta(days=30)
    warned_kind = "expiry"

    for domain in Domain.objects.filter(archived=False, expiration_date__lte=soon, expiration_date__isnull=False):
        _warn_manager(domain.organization_id, warned_kind,
                      f"Domain {domain.domain} expires {domain.expiration_date}",
                      f"Domain {domain.domain} expires on {domain.expiration_date}.",
                      f"/organizations/{domain.organization_id}/domains")

    for cert in SslCertificate.objects.filter(archived=False, expiration_date__lte=soon, expiration_date__isnull=False):
        _warn_manager(cert.organization_id, warned_kind,
                      f"SSL {cert.common_name} expires {cert.expiration_date}",
                      f"Certificate {cert.common_name} expires on {cert.expiration_date}.",
                      f"/organizations/{cert.organization_id}/ssl")


def _warn_manager(org_id, kind, title, body, link):
    from apps.accounts.models import Role, User
    from apps.governance.models import Notification

    managers = User.objects.filter(role__in=[Role.ADMINISTRATOR, Role.EDITOR], is_active=True)
    for user in managers:
        # de-dup: skip if identical unread title already pending
        if not Notification.objects.filter(user=user, title=title, read=False).exists():
            Notification.objects.create(user=user, kind=kind, title=title[:255], body=body, link=link, organization_id=org_id)


def check_document_flags():
    """Notify flag assignees (or org admins) about due/open flags."""
    from apps.assets.models import DocumentFlag
    from apps.governance.views import notify

    today = timezone.now().date()
    flags = DocumentFlag.objects.filter(resolved=False).select_related("document", "assigned_to")
    for flag in flags:
        target = flag.assigned_to
        if not target:
            continue
        if flag.due_date and flag.due_date <= today:
            notify(target, "flag_due",
                   f"Flag due: {flag.document.title}",
                   f"{flag.get_kind_display()} on '{flag.document.title}'"
                   + (f" (due {flag.due_date})" if flag.due_date else ""),
                   f"/organizations/{flag.document.organization_id}/documents/{flag.document.pk}")


def check_checklist_due():
    """Send 7-day and 1-day reminders for open checklists and assigned tasks."""
    from apps.checklists.models import Checklist, ChecklistTask
    from apps.governance.models import Notification

    today = timezone.localdate()

    def send(user, title, body, link, organization_id):
        if user is None:
            return
        if Notification.objects.filter(
            user=user, kind="checklist_due", title=title, link=link, read=False
        ).exists():
            return
        Notification.objects.create(
            user=user,
            kind="checklist_due",
            title=title[:255],
            body=body,
            link=link,
            organization_id=organization_id,
        )

    for days in (7, 1):
        due = today + timedelta(days=days)
        checklists = Checklist.objects.filter(
            archived=False,
            completed_at__isnull=True,
            due_date=due,
        ).select_related("organization", "owner")
        for checklist in checklists:
            if checklist.owner:
                send(
                    checklist.owner,
                    f"Checklist due in {days} day{'s' if days != 1 else ''}: {checklist.name}",
                    checklist.description or f"Due {checklist.due_date}.",
                    f"/organizations/{checklist.organization_id}/checklists/{checklist.pk}",
                    checklist.organization_id,
                )

        tasks = ChecklistTask.objects.filter(
            checklist__archived=False,
            checklist__completed_at__isnull=True,
            completed=False,
            assigned_to__isnull=False,
            due_date=due,
        ).select_related("checklist", "checklist__owner", "assigned_to")
        for task in tasks:
            if task.assigned_to_id == task.checklist.owner_id:
                continue
            send(
                task.assigned_to,
                f"Task due in {days} day{'s' if days != 1 else ''}: {task.name}",
                f"{task.checklist.name} · due {task.due_date}",
                f"/organizations/{task.checklist.organization_id}/checklists/{task.checklist_id}?task={task.pk}",
                task.checklist.organization_id,
            )


def nightly_backups():
    """Create a nightly backup for every active organization."""
    import json

    from apps.accounts import crypto
    from apps.core.models import Organization
    from apps.governance.models import BackupRecord
    from apps.governance.views import _snapshot

    for org in Organization.objects.filter(status=Organization.Status.ACTIVE):
        rec = BackupRecord.objects.create(organization=org, status=BackupRecord.Status.PENDING)
        try:
            plaintext = json.dumps(_snapshot(org.pk), default=str)
            rec.data = crypto.encrypt(plaintext)
            rec.size = len(plaintext.encode())
            rec.status = BackupRecord.Status.COMPLETE
        except Exception as exc:  # noqa: BLE001
            rec.status = BackupRecord.Status.FAILED
            rec.error = str(exc)[:2000]
        rec.save()


def prune_activity_log():
    """Daily audit retention (opt-in via AUDIT_RETENTION_ENABLED)."""
    from django.conf import settings

    from apps.activity.retention import prune_activity_log as prune

    if not settings.AUDIT_RETENTION_ENABLED:
        return "disabled"
    return prune(
        days=settings.AUDIT_RETENTION_DAYS,
        batch_size=settings.AUDIT_RETENTION_BATCH_SIZE,
    )


SCHEDULED_TASKS = [
    # Interval ("I") minutes run the job every N minutes; daily ("D") uses
    # minutes as the minute-of-day. 90/100 are intervals, not minute-of-day.
    ("worker_heartbeat", worker_heartbeat, {"schedule_type": "I", "minutes": 1}),
    # Nightly drift repair; saves are indexed synchronously, but bulk imports
    # and manual SQL can bypass signals.
    ("rebuild_search_index", rebuild_search_index, {"schedule_type": "D", "minutes": 180}),
    ("cleanup_blobs", cleanup_blobs, {"schedule_type": "D", "minutes": 240}),
    ("cleanup_pdf_exports", cleanup_pdf_exports, {"schedule_type": "I", "minutes": 60}),
    ("check_expiries", check_expiries, {"schedule_type": "I", "minutes": 90}),
    ("check_document_flags", check_document_flags, {"schedule_type": "I", "minutes": 100}),
    ("check_checklist_due", check_checklist_due, {"schedule_type": "D", "minutes": 480}),
    ("nightly_backups", nightly_backups, {"schedule_type": "D", "minutes": 0}),
    ("prune_activity_log", prune_activity_log, {"schedule_type": "D", "minutes": 210}),
]


def ensure_schedules():
    from django_q.models import Schedule

    for name, _func, opts in SCHEDULED_TASKS:
        Schedule.objects.update_or_create(
            name=name,
            defaults={"func": f"apps.governance.tasks.{name}", **opts},
        )

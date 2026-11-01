"""Opt-in audit-log retention.

The audit trail is an append-only hash chain. Retention therefore removes only
a contiguous, oldest-first prefix and stores the hash of the last removed row
in ``ActivityLogAnchor``. The retained chain can still be verified from that
anchor, and new entries continue from it after a full prune.

The job is disabled unless ``AUDIT_RETENTION_ENABLED`` is true (or a caller
passes an explicit ``days`` to the management command). Deleting audit data is
intentionally explicit.
"""

from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.activity.models import ActivityLog, ActivityLogAnchor, log_action


def prune_activity_log(*, days=None, batch_size=None, dry_run=False, actor=None) -> dict:
    """Delete audit rows older than ``days``, oldest first, in batches.

    Returns a small summary dict. ``dry_run`` reports the number of rows that
    would be removed without touching data or the anchor.
    """
    days = settings.AUDIT_RETENTION_DAYS if days is None else int(days)
    batch_size = (
        settings.AUDIT_RETENTION_BATCH_SIZE if batch_size is None else int(batch_size)
    )
    if days <= 0:
        return {"skipped": "retention disabled (days <= 0)", "pruned": 0}
    if batch_size < 1:
        batch_size = 1

    cutoff = timezone.now() - timedelta(days=days)

    # Find the first row still inside the window. Pruning everything with a
    # lower id keeps the deleted range contiguous in chain (id) order, even if
    # a clock skew put an old created_at on a later row.
    first_kept = (
        ActivityLog.objects.filter(created_at__gte=cutoff)
        .order_by("id")
        .values_list("id", flat=True)
        .first()
    )
    if first_kept is None:
        max_id = (
            ActivityLog.objects.order_by("-id").values_list("id", flat=True).first()
        )
    else:
        max_id = first_kept - 1

    if not max_id:
        return {
            "pruned": 0,
            "would_prune": 0,
            "cutoff": cutoff,
            "through_id": 0,
            "anchor": ActivityLogAnchor.get_solo().anchor_hash,
            "dry_run": dry_run,
        }

    if dry_run:
        return {
            "would_prune": ActivityLog.objects.filter(id__lte=max_id).count(),
            "cutoff": cutoff,
            "through_id": max_id,
            "dry_run": True,
        }

    total = 0
    last_id = 0
    last_hash = ""
    while True:
        with transaction.atomic():
            # Same lock order as log_action(): anchor first, then activity rows.
            anchor, _ = ActivityLogAnchor.objects.select_for_update().get_or_create(pk=1)
            batch = list(
                ActivityLog.objects.filter(id__lte=max_id).order_by("id")[:batch_size]
            )
            if not batch:
                break
            last = batch[-1]
            ActivityLog.objects.filter(pk__in=[row.pk for row in batch]).delete()
            anchor.pruned_through_id = last.pk
            anchor.anchor_hash = last.entry_hash
            anchor.cutoff = cutoff
            anchor.pruned_at = timezone.now()
            anchor.rows_pruned += len(batch)
            anchor.save(
                update_fields=[
                    "pruned_through_id",
                    "anchor_hash",
                    "cutoff",
                    "pruned_at",
                    "rows_pruned",
                ]
            )
            total += len(batch)
            last_id = last.pk
            last_hash = last.entry_hash

    if total:
        # Record the deletion itself. This row is newer than the cutoff and is
        # retained; after a full prune it links to the anchor via log_action().
        log_action(
            "system.audit_pruned",
            user=actor,
            object_type="activity_log",
            object_id=str(last_id),
            object_label=f"pruned {total} entries",
            changes={
                "rows": str(total),
                "cutoff": cutoff.isoformat(),
                "anchor": last_hash,
                "through_id": str(last_id),
            },
        )

    return {
        "pruned": total,
        "cutoff": cutoff,
        "through_id": last_id,
        "anchor": ActivityLogAnchor.get_solo().anchor_hash,
        "dry_run": False,
    }

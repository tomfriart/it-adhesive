import hashlib
import json

from django.db import models


class ActivityLog(models.Model):
    """Append-only, hash-chained audit trail. Rows are never updated or deleted."""

    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    user = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="activity_entries")
    organization = models.ForeignKey("core.Organization", null=True, blank=True, on_delete=models.SET_NULL, related_name="activity_entries")
    action = models.CharField(max_length=120, db_index=True)
    object_type = models.CharField(max_length=120, blank=True, default="", db_index=True)
    object_id = models.CharField(max_length=64, blank=True, default="")
    object_label = models.CharField(max_length=255, blank=True, default="")
    changes = models.JSONField(default=dict, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    prev_hash = models.CharField(max_length=64, blank=True, default="")
    entry_hash = models.CharField(max_length=64, blank=True, default="", db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["organization", "created_at"], name="activity_org_created"),
        ]

    def compute_hash(self) -> str:
        payload = json.dumps(
            {
                "created_at": self.created_at.isoformat() if self.created_at else None,
                "user_id": self.user_id,
                "org_id": self.organization_id,
                "action": self.action,
                "object_type": self.object_type,
                "object_id": self.object_id,
                "changes": self.changes,
                "prev_hash": self.prev_hash,
            },
            sort_keys=True,
        )
        return hashlib.sha256(payload.encode()).hexdigest()


class ActivityLogAnchor(models.Model):
    """Checkpoint for the pruned prefix of the audit hash chain.

    Retention deletes only a contiguous, oldest-first prefix. The hash of the
    last pruned entry is kept here, so verification can start from the anchor
    instead of the original empty genesis hash.
    """

    pruned_through_id = models.BigIntegerField(default=0)
    anchor_hash = models.CharField(max_length=64, blank=True, default="")
    cutoff = models.DateTimeField(null=True, blank=True)
    pruned_at = models.DateTimeField(null=True, blank=True)
    rows_pruned = models.BigIntegerField(default=0)

    class Meta:
        verbose_name = "activity log anchor"

    def __str__(self):
        return f"anchor through #{self.pruned_through_id} ({self.anchor_hash[:12] or 'empty'})"

    @classmethod
    def get_solo(cls) -> "ActivityLogAnchor":
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


def log_action(action: str, *, user=None, organization=None, object_type="", object_id="", object_label="", changes=None, ip=None):
    """Append an audit entry. The hash chain is computed with the previous entry."""
    from django.db import transaction

    with transaction.atomic():
        # Lock the anchor first so appends serialize even when every row has
        # been pruned, and so a concurrent retention batch cannot race us.
        anchor, _ = ActivityLogAnchor.objects.select_for_update().get_or_create(pk=1)
        # Serialize chain writes: without skip_locked, concurrent appends wait for
        # the current row lock so every entry links to the true previous hash.
        last = ActivityLog.objects.select_for_update().order_by("-id").first()
        entry = ActivityLog(
            user=user,
            organization=organization,
            action=action,
            object_type=object_type,
            object_id=str(object_id) if object_id is not None else "",
            object_label=object_label[:255],
            changes=changes or {},
            ip=ip,
            # After a full prune there is no row to link to; continue from the
            # retained anchor hash so the chain remains consistent.
            prev_hash=last.entry_hash if last else anchor.anchor_hash,
        )
        # created_at is set on INSERT by auto_now_add; compute hash after an initial
        # insert-and-rehash using update to keep it immutable afterwards.
        entry.save()
        entry.entry_hash = entry.compute_hash()
        # Use queryset update to bypass save() and keep the chain append-only.
        ActivityLog.objects.filter(pk=entry.pk).update(entry_hash=entry.entry_hash)
        return entry

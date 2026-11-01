from datetime import UTC

from django.conf import settings
from django.db import models


class VaultItem(models.Model):
    class Category(models.TextChoices):
        PASSWORD = "password", "Password"
        SSH_KEY = "ssh_key", "SSH key"
        API_KEY = "api_key", "API key"
        CERTIFICATE = "certificate", "Certificate"
        OTHER = "other", "Other"

    organization = models.ForeignKey("core.Organization", on_delete=models.CASCADE, related_name="vault_items")
    title = models.CharField(max_length=255)
    category = models.CharField(max_length=16, choices=Category.choices, default=Category.PASSWORD)
    username = models.CharField(max_length=255, blank=True, default="")
    url = models.CharField(max_length=500, blank=True, default="")
    # direct links to documented assets (IT Glue style)
    document = models.ForeignKey(
        "assets.Document", null=True, blank=True, on_delete=models.SET_NULL, related_name="vault_items"
    )
    configuration = models.ForeignKey(
        "assets.Configuration", null=True, blank=True, on_delete=models.SET_NULL, related_name="vault_items"
    )
    # envelope-encrypted blobs (see apps.accounts.crypto)
    secret = models.BinaryField(null=True, blank=True)
    otp_seed = models.BinaryField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    password_changed_at = models.DateTimeField(null=True, blank=True)
    rotation_period_days = models.PositiveIntegerField(default=0, help_text="0 = no rotation policy")
    archived = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["title"]

    def __str__(self):
        return self.title

    @property
    def has_secret(self) -> bool:
        return bool(self.secret)

    @property
    def has_otp(self) -> bool:
        return bool(self.otp_seed)

    @property
    def rotation_status(self) -> str:
        """ok | due | overdue | unknown"""
        if not self.rotation_period_days or not self.password_changed_at:
            return "unknown"
        from datetime import datetime, timedelta

        due = self.password_changed_at + timedelta(days=self.rotation_period_days)
        now = datetime.now(UTC)
        if due.tzinfo is None:
            due = due.replace(tzinfo=UTC)
        if now >= due:
            return "overdue"
        if (due - now).days <= 7:
            return "due"
        return "ok"


class SafeShare(models.Model):
    """Time-limited, view-limited share link for a vault secret (no login required)."""

    item = models.ForeignKey(VaultItem, on_delete=models.CASCADE, related_name="shares")
    token = models.CharField(max_length=64, unique=True, db_index=True)
    expires_at = models.DateTimeField()
    max_views = models.PositiveIntegerField(default=5)
    views = models.PositiveIntegerField(default=0)
    revoked = models.BooleanField(default=False)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"share:{self.token[:8]}…"

    @property
    def is_valid(self) -> bool:
        from datetime import datetime

        return (
            not self.revoked
            and self.views < self.max_views
            and self.expires_at > datetime.now(UTC)
        )


class Webhook(models.Model):
    """Outbound webhook subscriptions for platform events."""

    organization = models.ForeignKey(
        "core.Organization", null=True, blank=True, on_delete=models.CASCADE, related_name="webhooks"
    )
    url = models.CharField(max_length=500)
    events = models.CharField(
        max_length=255,
        default="*",
        help_text="Comma-separated event names, or * for all events.",
    )
    active = models.BooleanField(default=True)
    secret = models.BinaryField(null=True, blank=True, help_text="Optional HMAC signing secret (encrypted).")
    created_at = models.DateTimeField(auto_now_add=True)
    last_fired_at = models.DateTimeField(null=True, blank=True)
    last_status = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.url

    @property
    def events_list(self):
        return [e.strip() for e in self.events.split(",") if e.strip()]


class VaultItemRevision(models.Model):
    """A point-in-time snapshot of a vault item, created on explicit save/rotate/restore only."""

    class Kind(models.TextChoices):
        CREATE = "create", "Created"
        SAVE = "save", "Saved"
        ROTATE = "rotate", "Rotated"
        RESTORE = "restore", "Restored"

    item = models.ForeignKey(VaultItem, on_delete=models.CASCADE, related_name="revisions")
    kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.SAVE)
    # non-secret snapshot
    title = models.CharField(max_length=255)
    category = models.CharField(max_length=16)
    username = models.CharField(max_length=255, blank=True, default="")
    url = models.CharField(max_length=500, blank=True, default="")
    notes = models.TextField(blank=True, default="")
    rotation_period_days = models.PositiveIntegerField(default=0)
    document = models.ForeignKey("assets.Document", null=True, blank=True, on_delete=models.SET_NULL)
    configuration = models.ForeignKey("assets.Configuration", null=True, blank=True, on_delete=models.SET_NULL)
    password_changed_at = models.DateTimeField(null=True, blank=True)
    # encrypted secret copies (same envelope encryption as the live item)
    secret = models.BinaryField(null=True, blank=True)
    otp_seed = models.BinaryField(null=True, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.item.title} r{self.pk} ({self.kind})"

    @classmethod
    def snapshot_from(cls, item: VaultItem, kind: str, user=None) -> "VaultItemRevision":
        return cls.objects.create(
            item=item, kind=kind, title=item.title, category=item.category,
            username=item.username, url=item.url, notes=item.notes,
            rotation_period_days=item.rotation_period_days,
            document=item.document, configuration=item.configuration,
            password_changed_at=item.password_changed_at,
            secret=bytes(item.secret) if item.secret else None,
            otp_seed=bytes(item.otp_seed) if item.otp_seed else None,
            created_by=user,
        )

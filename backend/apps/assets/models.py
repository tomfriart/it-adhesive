import hashlib

from django.conf import settings
from django.db import models

from apps.assets.os_catalog import FAMILY_LABELS, compose_os


class ConfigurationType(models.Model):
    """Customizable configuration categories (Managed Workstation, ...)."""

    organization = models.ForeignKey(
        "core.Organization", null=True, blank=True, on_delete=models.CASCADE, related_name="configuration_types"
    )
    name = models.CharField(max_length=120)
    is_system = models.BooleanField(default=False, help_text="Built-in type; cannot be deleted.")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        unique_together = [("organization", "name")]

    def __str__(self):
        return self.name


class OperatingSystemVersion(models.Model):
    """Selectable OS versions: built-in (organization null) or org-specific."""

    organization = models.ForeignKey(
        "core.Organization", null=True, blank=True, on_delete=models.CASCADE, related_name="os_versions"
    )
    family = models.CharField(max_length=64)
    version = models.CharField(max_length=120)
    is_system = models.BooleanField(default=False, help_text="Built-in version; cannot be edited or deleted.")
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["family", "sort_order", "version"]
        constraints = [
            models.UniqueConstraint(
                fields=["organization", "family", "version"],
                condition=models.Q(organization__isnull=False),
                name="uniq_org_os_version",
            ),
            models.UniqueConstraint(
                fields=["family", "version"],
                condition=models.Q(organization__isnull=True),
                name="uniq_system_os_version",
            ),
        ]

    def __str__(self):
        return f"{self.family} {self.version}"


class Configuration(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        INACTIVE = "inactive", "Inactive"
        IN_REPAIR = "in_repair", "In Repair"
        RETIRED = "retired", "Retired"

    organization = models.ForeignKey("core.Organization", on_delete=models.CASCADE, related_name="configurations")
    configuration_type = models.ForeignKey(
        ConfigurationType, null=True, blank=True, on_delete=models.SET_NULL, related_name="configurations"
    )
    location = models.ForeignKey(
        "core.Location", null=True, blank=True, on_delete=models.SET_NULL, related_name="configurations"
    )
    contact = models.ForeignKey(
        "Contact", null=True, blank=True, on_delete=models.SET_NULL, related_name="configurations"
    )
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    hostname = models.CharField(max_length=255)
    display_name = models.CharField(max_length=255, blank=True, default="")
    operating_system = models.CharField(max_length=255, blank=True, default="")
    os_family = models.CharField(max_length=64, blank=True, default="")
    os_version = models.CharField(max_length=120, blank=True, default="")
    os_notes = models.TextField(blank=True, default="")
    serial_number = models.CharField(max_length=120, blank=True, default="")
    asset_tag = models.CharField(max_length=120, blank=True, default="")
    model = models.CharField(max_length=255, blank=True, default="")
    manufacturer = models.CharField(max_length=255, blank=True, default="")
    position = models.CharField(max_length=120, blank=True, default="")
    installed_by = models.CharField(max_length=255, blank=True, default="")
    installed_at = models.DateField(null=True, blank=True)
    purchased_by = models.CharField(max_length=255, blank=True, default="")
    purchase_date = models.DateField(null=True, blank=True)
    warranty_expires = models.DateField(null=True, blank=True)
    username = models.CharField(max_length=255, blank=True, default="")
    password_ref = models.CharField(
        max_length=255, blank=True, default="",
        help_text="Reference label for a linked password vault entry.",
    )
    notes = models.TextField(blank=True, default="")
    archived = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["hostname"]
        indexes = [
            models.Index(fields=["organization", "archived", "hostname"], name="config_org_arch_host"),
            models.Index(fields=["organization", "archived", "updated_at"], name="config_org_arch_upd"),
        ]

    def save(self, *args, **kwargs):
        # Keep the legacy display string in sync whenever a known family is set.
        if self.os_family in FAMILY_LABELS:
            self.operating_system = compose_os(self.os_family, self.os_version)
            update_fields = kwargs.get("update_fields")
            if update_fields is not None and "operating_system" not in update_fields:
                kwargs["update_fields"] = set(update_fields) | {"operating_system"}
        super().save(*args, **kwargs)

    def __str__(self):
        return self.hostname

    def snapshot_extras(self) -> dict:
        """Include interfaces so revisions/restore cover them too."""
        return {
            "interfaces": [
                {
                    "name": i.name,
                    "mac_address": i.mac_address,
                    "ip_address": i.ip_address,
                    "subnet": i.subnet,
                    "vlan": i.vlan,
                    "port": i.port,
                    "notes": i.notes,
                    "position": i.position,
                }
                for i in self.interfaces.all()
            ]
        }


class ConfigurationInterface(models.Model):
    configuration = models.ForeignKey(Configuration, on_delete=models.CASCADE, related_name="interfaces")
    name = models.CharField(max_length=120, blank=True, default="")
    mac_address = models.CharField(max_length=32, blank=True, default="")
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    subnet = models.CharField(max_length=64, blank=True, default="")
    vlan = models.CharField(max_length=64, blank=True, default="")
    port = models.CharField(max_length=64, blank=True, default="")
    notes = models.CharField(max_length=255, blank=True, default="")
    # Manual order; the first interface's IP is the configuration's "primary" IP.
    position = models.PositiveIntegerField(default=0, db_index=True)

    class Meta:
        ordering = ["position", "id"]  # manual order — first interface is the "primary" IP

    def __str__(self):
        return f"{self.configuration.hostname} · {self.name or self.ip_address}"


class Contact(models.Model):
    organization = models.ForeignKey("core.Organization", on_delete=models.CASCADE, related_name="contacts")
    location = models.ForeignKey(
        "core.Location", null=True, blank=True, on_delete=models.SET_NULL, related_name="contacts"
    )
    first_name = models.CharField(max_length=120)
    last_name = models.CharField(max_length=120, blank=True, default="")
    title = models.CharField(max_length=150, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    email_2 = models.EmailField(blank=True, default="")
    phone = models.CharField(max_length=40, blank=True, default="")
    mobile = models.CharField(max_length=40, blank=True, default="")
    notes = models.TextField(blank=True, default="")
    is_important = models.BooleanField(
        default=False,
        help_text="Shown in the organization home page's Important Contacts panel.",
    )
    archived = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["last_name", "first_name"]

    def __str__(self):
        return f"{self.first_name} {self.last_name}".strip()

    @property
    def full_name(self):
        return str(self)


class DocumentFolder(models.Model):
    organization = models.ForeignKey("core.Organization", on_delete=models.CASCADE, related_name="document_folders")
    name = models.CharField(max_length=255)
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="children")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "document folders"

    def __str__(self):
        return self.name


class Document(models.Model):
    class Visibility(models.TextChoices):
        INTERNAL = "internal", "Internal"
        EXTERNAL = "external", "External (shareable link)"

    organization = models.ForeignKey("core.Organization", on_delete=models.CASCADE, related_name="documents")
    folder = models.ForeignKey(
        DocumentFolder, null=True, blank=True, on_delete=models.SET_NULL, related_name="documents"
    )
    title = models.CharField(max_length=255)
    body = models.TextField(blank=True, default="", help_text="Rich text HTML.")
    visibility = models.CharField(max_length=16, choices=Visibility.choices, default=Visibility.INTERNAL)
    is_uploaded = models.BooleanField(
        default=False,
        help_text="True for uploaded files (not authored in the platform) — content is read-only.",
    )
    archived = models.BooleanField(default=False)
    version = models.PositiveIntegerField(default=1)
    draft_body = models.TextField(
        blank=True, default="",
        help_text="In-progress editing session content. Published to `body` (with a version bump) when the editor closes.",
    )
    draft_updated_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["title"]
        indexes = [
            models.Index(fields=["organization", "archived", "folder", "title"], name="doc_org_arch_folder"),
            models.Index(fields=["organization", "updated_at"], name="doc_org_updated"),
        ]

    def __str__(self):
        return self.title


class DocumentVersion(models.Model):
    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="versions")
    version = models.PositiveIntegerField()
    title = models.CharField(max_length=255)
    body = models.TextField(blank=True, default="")
    # False on legacy rows from before attachment snapshots existed. Distinguishes
    # "this version had no attachments" from "we never captured attachments".
    attachments_snapshotted = models.BooleanField(default=False)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-version"]
        unique_together = [("document", "version")]

    def __str__(self):
        return f"{self.document.title} v{self.version}"

    def snapshot_attachments(self):
        """Copy the document's current attachment bytes (files and inline images).

        Only inline images referenced by this version's body are captured; draft
        images uploaded while writing the next version belong to that version,
        not this one.
        """
        import re

        from django.contrib.contenttypes.models import ContentType

        ct = ContentType.objects.get_for_model(Document)
        live = list(Attachment.objects.filter(content_type=ct, object_id=self.document_id))
        referenced = {int(m.group(1)) for m in re.finditer(r"/api/attachments/(\d+)/", self.body or "")}
        live = [a for a in live if not a.is_inline or a.pk in referenced]
        self.attachments.all().delete()
        DocumentVersionAttachment.objects.bulk_create([
            DocumentVersionAttachment(
                version=self,
                source_attachment_id=a.pk,
                filename=a.filename,
                mime_type=a.mime_type,
                size=a.size,
                sha256=a.sha256,
                blob=a.blob if a.blob_id else get_or_create_blob(a.sha256, bytes(a.data)),
                data=None,
                is_inline=a.is_inline,
                uploaded_by=a.uploaded_by,
            )
            for a in live
        ])
        self.attachments_snapshotted = True
        self.save(update_fields=["attachments_snapshotted"])

    def restore_attachments_to(self, doc, user=None):
        """Replace the document's live attachments with this snapshot.

        Returns a mapping of original attachment id -> recreated attachment id so
        inline image URLs in the restored body can be rewritten.
        """
        if not self.attachments_snapshotted:
            return {}
        from django.contrib.contenttypes.models import ContentType

        ct = ContentType.objects.get_for_model(Document)
        Attachment.objects.filter(content_type=ct, object_id=doc.pk).delete()
        mapping = {}
        for snap in self.attachments.all():
            created = Attachment.objects.create(
                organization=doc.organization,
                content_type=ct,
                object_id=doc.pk,
                filename=snap.filename,
                mime_type=snap.mime_type,
                size=snap.size,
                sha256=snap.sha256,
                blob=snap.blob if snap.blob_id else get_or_create_blob(snap.sha256, bytes(snap.data)),
                data=None,
                is_inline=snap.is_inline,
                uploaded_by=snap.uploaded_by or user,
            )
            if snap.source_attachment_id:
                mapping[snap.source_attachment_id] = created.pk
        return mapping


class DocumentFlag(models.Model):
    class Kind(models.TextChoices):
        FOLLOW_UP = "follow_up", "Follow up"
        REVIEW = "review", "Needs review"
        OUTDATED = "outdated", "Outdated"
        CUSTOM = "custom", "Custom"

    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="flags")
    kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.FOLLOW_UP)
    note = models.CharField(max_length=255, blank=True, default="")
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="document_flags"
    )
    due_date = models.DateField(null=True, blank=True)
    resolved = models.BooleanField(default=False)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["resolved", "-created_at"]

    def __str__(self):
        return f"{self.get_kind_display()} · {self.document.title}"


class Blob(models.Model):
    """Content-addressed binary payload shared by attachments and versions."""

    sha256 = models.CharField(max_length=64, unique=True)
    size = models.PositiveBigIntegerField(default=0)
    data = models.BinaryField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"blob {self.sha256[:12]} ({self.size} bytes)"


def get_or_create_blob(sha256: str, data: bytes) -> Blob:
    payload = bytes(data)
    blob, _ = Blob.objects.get_or_create(
        sha256=sha256,
        defaults={"size": len(payload), "data": payload},
    )
    return blob


class Attachment(models.Model):
    """A named attachment pointing at a deduplicated Blob."""

    organization = models.ForeignKey("core.Organization", null=True, blank=True, on_delete=models.CASCADE, related_name="attachments")
    content_type = models.ForeignKey("contenttypes.ContentType", on_delete=models.CASCADE)
    object_id = models.PositiveIntegerField()
    filename = models.CharField(max_length=255)
    mime_type = models.CharField(max_length=120, blank=True, default="application/octet-stream")
    size = models.PositiveIntegerField(default=0)
    sha256 = models.CharField(max_length=64, db_index=True)
    blob = models.ForeignKey(Blob, null=True, blank=True, on_delete=models.PROTECT, related_name="attachments")
    # Kept for one release so a rollback can still serve old rows; new writes
    # set only `blob`.
    data = models.BinaryField(null=True, blank=True)
    is_inline = models.BooleanField(
        default=False,
        help_text="Image embedded in rich-text content — hidden from file lists.",
    )
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["content_type", "object_id"], name="attach_ct_obj"),
            models.Index(fields=["organization", "created_at"], name="attach_org_created"),
        ]

    def __str__(self):
        return self.filename

    @staticmethod
    def compute_hash(data: bytes) -> str:
        return hashlib.sha256(data).hexdigest()

    def payload(self):
        """Binary payload, preferring the shared blob over legacy inline data."""
        if self.blob_id:
            return self.blob.data
        return self.data



class DocumentVersionAttachment(models.Model):
    """Immutable copy of an attachment as it existed when a version was saved."""

    version = models.ForeignKey(DocumentVersion, on_delete=models.CASCADE, related_name="attachments")
    source_attachment_id = models.PositiveIntegerField(null=True, blank=True, db_index=True)
    filename = models.CharField(max_length=255)
    mime_type = models.CharField(max_length=120, blank=True, default="application/octet-stream")
    size = models.PositiveIntegerField(default=0)
    sha256 = models.CharField(max_length=64, db_index=True)
    blob = models.ForeignKey(Blob, null=True, blank=True, on_delete=models.PROTECT, related_name="versions")
    data = models.BinaryField(null=True, blank=True)
    is_inline = models.BooleanField(default=False)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.filename

    def payload(self):
        if self.blob_id:
            return self.blob.data
        return self.data


class Domain(models.Model):
    organization = models.ForeignKey("core.Organization", on_delete=models.CASCADE, related_name="domains")
    # Unique per organization, not globally: different client orgs may both
    # legitimately track the same domain name.
    domain = models.CharField(max_length=255)
    registrar = models.CharField(max_length=255, blank=True, default="")
    register_nameserver = models.CharField(max_length=255, blank=True, default="", verbose_name="Registration nameserver")
    expiration_date = models.DateField(null=True, blank=True)
    auto_renew = models.BooleanField(default=False)
    lock_enabled = models.BooleanField(default=False, verbose_name="Registrar lock")
    notes = models.TextField(blank=True, default="")
    archived = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["domain"]
        constraints = [
            models.UniqueConstraint(fields=["organization", "domain"], name="unique_domain_per_org"),
        ]

    def __str__(self):
        return self.domain

    @property
    def expiry_status(self) -> str:
        if not self.expiration_date:
            return "unknown"
        from datetime import date

        days = (self.expiration_date - date.today()).days
        if days < 0:
            return "expired"
        if days <= 30:
            return "critical"
        if days <= 90:
            return "warning"
        return "ok"


class SslCertificate(models.Model):
    organization = models.ForeignKey("core.Organization", on_delete=models.CASCADE, related_name="ssl_certificates")
    common_name = models.CharField(max_length=255)
    issuer = models.CharField(max_length=255, blank=True, default="")
    subject_alternative_names = models.TextField(blank=True, default="", help_text="Comma-separated SANs.")
    key_size = models.CharField(max_length=32, blank=True, default="")
    signature_algorithm = models.CharField(max_length=120, blank=True, default="")
    expiration_date = models.DateField(null=True, blank=True)
    installation_date = models.DateField(null=True, blank=True)
    installed_on = models.ManyToManyField("assets.Configuration", blank=True, related_name="ssl_certificates")
    notes = models.TextField(blank=True, default="")
    archived = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["common_name"]

    def __str__(self):
        return self.common_name

    @property
    def expiry_status(self) -> str:
        if not self.expiration_date:
            return "unknown"
        from datetime import date

        days = (self.expiration_date - date.today()).days
        if days < 0:
            return "expired"
        if days <= 30:
            return "critical"
        if days <= 90:
            return "warning"
        return "ok"


class FlexibleAssetType(models.Model):
    """User-defined asset types with custom fields (IT Glue 'flexible assets')."""

    organization = models.ForeignKey(
        "core.Organization", on_delete=models.CASCADE, related_name="flexible_asset_types"
    )
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    icon = models.CharField(max_length=32, blank=True, default="")
    archived = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]
        unique_together = [("organization", "name")]

    def __str__(self):
        return self.name


class FlexibleAssetField(models.Model):
    class FieldType(models.TextChoices):
        TEXT = "text", "Text"
        LONG_TEXT = "long_text", "Long text"
        NUMBER = "number", "Number"
        DATE = "date", "Date"
        BOOLEAN = "boolean", "Yes/No"
        SELECT = "select", "Select"
        URL = "url", "URL"
        EMAIL = "email", "Email"
        IP = "ip", "IP address"

    asset_type = models.ForeignKey(FlexibleAssetType, on_delete=models.CASCADE, related_name="fields")
    organization = models.ForeignKey(
        "core.Organization", on_delete=models.CASCADE, related_name="flexible_asset_fields"
    )
    label = models.CharField(max_length=120)
    key = models.SlugField(max_length=120, help_text="Column key used in CSV import/export.")
    field_type = models.CharField(max_length=16, choices=FieldType.choices, default=FieldType.TEXT)
    required = models.BooleanField(default=False)
    options = models.TextField(blank=True, default="", help_text="Comma-separated options for select fields.")
    help_text = models.CharField(max_length=255, blank=True, default="")
    order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["order", "id"]
        unique_together = [("asset_type", "key")]

    def __str__(self):
        return f"{self.asset_type.name} · {self.label}"

    @property
    def options_list(self):
        return [o.strip() for o in self.options.split(",") if o.strip()]


class FlexibleAsset(models.Model):
    organization = models.ForeignKey("core.Organization", on_delete=models.CASCADE, related_name="flexible_assets")
    asset_type = models.ForeignKey(FlexibleAssetType, on_delete=models.PROTECT, related_name="assets")
    location = models.ForeignKey(
        "core.Location", null=True, blank=True, on_delete=models.SET_NULL, related_name="flexible_assets"
    )
    name = models.CharField(max_length=255)
    values = models.JSONField(default=dict, blank=True, help_text="field key -> value")
    notes = models.TextField(blank=True, default="")
    archived = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return f"{self.name} ({self.asset_type})"


class Template(models.Model):
    """Template library: reusable document bodies and flexible-asset definitions."""

    class Kind(models.TextChoices):
        DOCUMENT = "document", "Document"
        ASSET_TYPE = "asset_type", "Flexible asset type"

    organization = models.ForeignKey(
        "core.Organization", null=True, blank=True, on_delete=models.CASCADE, related_name="templates"
    )
    kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.DOCUMENT)
    name = models.CharField(max_length=255)
    category = models.CharField(max_length=120, blank=True, default="", db_index=True)
    description = models.TextField(blank=True, default="")
    body = models.TextField(blank=True, default="", help_text="Rich text HTML for document templates.")
    data = models.JSONField(default=dict, blank=True, help_text="Asset-type definition for asset_type templates.")
    is_system = models.BooleanField(default=False)
    system_key = models.CharField(
        max_length=64, null=True, blank=True, unique=True,
        help_text="Stable identifier for seeded system templates (edits never re-seed).",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["category", "name"]

    def __str__(self):
        return self.name


SYSTEM_CONFIGURATION_TYPES = [
    "Managed Workstation",
    "Managed Server",
    "Network Device",
    "Firewall",
    "Switch",
    "Router",
    "Access Point",
    "Printer",
    "Camera",
    "VM Host",
    "Other",
]


def ensure_system_configuration_types(organization=None):
    for name in SYSTEM_CONFIGURATION_TYPES:
        ConfigurationType.objects.get_or_create(
            organization=organization, name=name, defaults={"is_system": organization is None}
        )


def ensure_system_os_versions():
    from apps.assets.os_catalog import ensure_system_os_versions as _ensure

    _ensure()


class PdfExport(models.Model):
    """Queued/cached server-side PDF render of an authored document."""

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        RUNNING = "running", "Running"
        DONE = "done", "Done"
        FAILED = "failed", "Failed"

    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="pdf_exports")
    version = models.PositiveIntegerField(default=0)
    theme = models.CharField(max_length=16, default="light")
    accent = models.CharField(max_length=16, default="blue")
    width = models.PositiveIntegerField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PENDING)
    blob = models.ForeignKey(Blob, null=True, blank=True, on_delete=models.PROTECT, related_name="pdf_exports")
    error = models.TextField(blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["document", "version", "status"], name="pdf_export_lookup"),
        ]

    def __str__(self):
        return f"pdf:{self.document_id}:v{self.version} ({self.status})"

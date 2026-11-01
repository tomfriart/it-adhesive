from django.conf import settings
from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVectorField
from django.db import models


class Organization(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        ARCHIVED = "archived", "Archived"

    name = models.CharField(max_length=255)
    slug = models.SlugField(max_length=255, unique=True)
    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.CASCADE, related_name="children"
    )
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.ACTIVE)
    notes = models.TextField(blank=True, default="")
    quick_notes = models.TextField(
        blank=True, default="",
        help_text="Notes shown on the organization home page (Quick Notes box).",
    )
    contract_start = models.DateField(null=True, blank=True)
    contract_end = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    archived_at = models.DateTimeField(null=True, blank=True)

    # Per-org policy for password/secret reveal throttling.
    password_reveal_throttle_enabled = models.BooleanField(
        default=False,
        help_text="Rate-limit password/secret reveals for this organization.",
    )
    password_reveal_limit = models.PositiveIntegerField(
        default=30,
        help_text="Number of allowed reveals before further reveals are blocked.",
    )
    password_reveal_block_minutes = models.PositiveIntegerField(
        default=1,
        help_text="How long reveals stay blocked once the limit is reached (minutes).",
    )

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class Location(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="locations")
    name = models.CharField(max_length=255)
    address1 = models.CharField(max_length=255, blank=True, default="")
    address2 = models.CharField(max_length=255, blank=True, default="")
    city = models.CharField(max_length=120, blank=True, default="")
    state = models.CharField(max_length=120, blank=True, default="")
    postal_code = models.CharField(max_length=32, blank=True, default="")
    country = models.CharField(max_length=120, blank=True, default="")
    notes = models.TextField(blank=True, default="")
    is_primary = models.BooleanField(default=False)
    archived = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return f"{self.organization.name} — {self.name}"


class SidebarSection(models.Model):
    """Sections of the organization sidebar (Core Assets, Apps & Services, ...)."""

    name = models.CharField(max_length=120)
    order = models.PositiveIntegerField(default=0)
    visible = models.BooleanField(default=True)

    class Meta:
        ordering = ["order", "name"]

    def __str__(self):
        return self.name


class SidebarItem(models.Model):
    """An entry in the sidebar: a built-in module or a flexible-asset shortcut."""

    section = models.ForeignKey(SidebarSection, on_delete=models.CASCADE, related_name="items")
    label = models.CharField(max_length=120)
    item_type = models.CharField(
        max_length=64,
        default="module",
        help_text="module key (configurations, documents, ...) or flex:<type_id>",
    )
    ref = models.CharField(max_length=255, blank=True, default="")
    icon = models.CharField(max_length=64, blank=True, default="")
    order = models.PositiveIntegerField(default=0)
    visible = models.BooleanField(default=True)
    admin_only = models.BooleanField(
        default=False,
        help_text="Only shown to administrators (e.g. Organization Admin).",
    )

    class Meta:
        ordering = ["order", "label"]

    def __str__(self):
        return self.label


DEFAULT_SIDEBAR = [
    ("Core Assets", ["Configurations", "Contacts", "Documents", "Checklists", "Domains", "SSL Certificates", "Locations", "Passwords"]),
    ("Apps & Services", []),
    ("Administration", ["Organization Admin"]),
    # "Licensing" and "Vendors" are intentionally omitted: no pages/content
    # models exist for them, so they rendered as dead entries. Existing
    # installs are cleaned by core migration 0013 (items hidden, not deleted —
    # re-enable from sidebar admin if/when content ships).
]

# Default icons per sidebar ref (users can override per item in sidebar admin).
# Values are lucide icon names (see frontend src/lib/icons.tsx vocabulary).
DEFAULT_SIDEBAR_ICONS = {
    "configurations": "monitor",
    "contacts": "user",
    "documents": "file-text",
    "checklists": "clipboard-list",
    "domains": "globe",
    "ssl-certificates": "lock",
    "locations": "map-pin",
    "passwords": "key-round",
    "asset-types": "puzzle",
    "assets": "package",
    "templates": "scroll-text",
    "licensing": "coins",
    "vendors": "building-2",
    "organization-admin": "settings",
}


def default_icon_for(ref: str) -> str:
    return DEFAULT_SIDEBAR_ICONS.get(ref, "file-text")


def ensure_default_sidebar():
    """Create any missing default sections/items without clobbering admin
    customizations.

    The old whole-table existence check let migration 0010 (which seeds an
    'Administration' section into an empty table) short-circuit seeding on
    fresh installs, leaving the sidebar with only Organization Admin.
    """
    for order, (section_name, items) in enumerate(DEFAULT_SIDEBAR):
        section, _ = SidebarSection.objects.get_or_create(
            name=section_name, defaults={"order": order}
        )
        for i, label in enumerate(items):
            ref = label.lower().replace(" ", "-")
            SidebarItem.objects.get_or_create(
                section=section,
                ref=ref,
                defaults={
                    "label": label,
                    "item_type": "module",
                    "icon": default_icon_for(ref),
                    "order": i,
                    "admin_only": (ref == "organization-admin"),
                },
            )


class RelatedItem(models.Model):
    """Directed relationship between two content objects (e.g. config → document)."""

    organization = models.ForeignKey(
        "core.Organization", null=True, blank=True, on_delete=models.CASCADE, related_name="related_items"
    )
    from_content_type = models.ForeignKey("contenttypes.ContentType", on_delete=models.CASCADE, related_name="relations_from")
    from_object_id = models.PositiveIntegerField()
    to_content_type = models.ForeignKey("contenttypes.ContentType", on_delete=models.CASCADE, related_name="relations_to")
    to_object_id = models.PositiveIntegerField()
    label = models.CharField(max_length=64, default="related to", help_text="e.g. depends on, hosted on, documented by")
    notes = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["label", "id"]
        unique_together = [
            ("from_content_type", "from_object_id", "to_content_type", "to_object_id", "label")
        ]

    def __str__(self):
        return f"{self.from_content_type}:{self.from_object_id} —{self.label}→ {self.to_content_type}:{self.to_object_id}"


class OrganizationLogo(models.Model):
    """Profile picture for an organization, stored in Postgres (bytea)."""

    organization = models.OneToOneField(Organization, on_delete=models.CASCADE, related_name="logo")
    filename = models.CharField(max_length=255, blank=True, default="")
    mime_type = models.CharField(max_length=100, default="image/png")
    size = models.PositiveIntegerField(default=0)
    data = models.BinaryField()
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"logo:{self.organization.slug}"


class UserFavorite(models.Model):
    """An organization starred by a user (shown in the sidebar Favorites section)."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="favorites")
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="favorited_by")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("user", "organization")]
        ordering = ["organization__name"]

    def __str__(self):
        return f"{self.user} ★ {self.organization}"


class Revision(models.Model):
    """Generic point-in-time snapshot of any content object (non-binary fields).

    Used for configurations, contacts, domains, SSL certificates, flexible
    assets and locations. Vault items keep their own encrypted revision model
    and documents keep DocumentVersion history.
    """

    class Kind(models.TextChoices):
        CREATE = "create", "Created"
        SAVE = "save", "Saved"
        RESTORE = "restore", "Restored"

    organization = models.ForeignKey(Organization, null=True, blank=True, on_delete=models.CASCADE, related_name="revisions")
    content_type = models.ForeignKey("contenttypes.ContentType", on_delete=models.CASCADE)
    object_id = models.PositiveIntegerField()
    kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.SAVE)
    snapshot = models.JSONField(default=dict, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["content_type", "object_id"])]

    def __str__(self):
        return f"{self.content_type} #{self.object_id} ({self.kind})"


def snapshot_model(obj) -> dict:
    """Serialize an object's concrete non-binary fields to a JSON-safe dict."""
    data = {}
    for f in obj._meta.concrete_fields:
        if isinstance(f, (models.BinaryField, models.FileField)):
            continue
        v = getattr(obj, f.attname)
        if hasattr(v, "isoformat"):
            v = v.isoformat()
        data[f.attname] = v
    # Models can contribute related rows (e.g. configuration interfaces) so a
    # restore brings the whole item back, not just its own columns.
    if hasattr(obj, "snapshot_extras"):
        data.update(obj.snapshot_extras())
    return data


class RecentlyViewed(models.Model):
    """Per-user trail of items opened — powers the org home 'Recently Viewed' panel."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="recent_views")
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="recent_views")
    content_type = models.ForeignKey("contenttypes.ContentType", on_delete=models.CASCADE)
    object_id = models.PositiveIntegerField()
    label = models.CharField(max_length=255)
    path = models.CharField(max_length=255)
    viewed_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-viewed_at"]

    def __str__(self):
        return f"{self.user} → {self.label}"


def record_revision(obj, kind: str, user=None, organization=None) -> Revision:
    from django.contrib.contenttypes.models import ContentType

    if organization is None:
        organization = getattr(obj, "organization", None)
    return Revision.objects.create(
        organization=organization,
        content_type=ContentType.objects.get_for_model(obj),
        object_id=obj.pk,
        kind=kind,
        snapshot=snapshot_model(obj),
        created_by=user,
    )


DEFAULT_ALLOWED_EXTENSIONS = (
    "pdf,doc,docx,xls,xlsx,ppt,pptx,txt,csv,rtf,odt,ods,md,"
    "png,jpg,jpeg,gif,webp,bmp,ico,"
    "zip,rar,7z,tar,gz,bz2,xz,zst,"
    "iso,img,dmg,exe,msi,deb,rpm,apk,"
    "mp4,mov,avi,mkv,webm,mp3,wav,flac,"
    "json,xml,yaml,yml,log,sql,ini,conf"
)


class DocumentSettings(models.Model):
    """Singleton admin settings for the documents category (upload limits/types)."""

    max_upload_mb = models.PositiveIntegerField(
        default=100,
        help_text="Maximum upload size per file, in megabytes.",
    )
    allowed_extensions = models.TextField(
        blank=True,
        default=DEFAULT_ALLOWED_EXTENSIONS,
        help_text="Comma-separated list of allowed file extensions (blank = allow all).",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Document settings"

    def __str__(self):
        return f"Document settings (≤{self.max_upload_mb} MB)"

    @classmethod
    def get_solo(cls) -> "DocumentSettings":
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def allowed_extension_set(self) -> set[str]:
        return {e.strip().lower().lstrip(".") for e in (self.allowed_extensions or "").split(",") if e.strip()}

    @property
    def max_upload_bytes(self) -> int:
        return int(self.max_upload_mb) * 1024 * 1024


class LoginBranding(models.Model):
    """Singleton login-page appearance (public): heading text + background."""

    title = models.CharField(max_length=120, default="IT-Adhesive")
    tagline = models.CharField(
        max_length=255, blank=True,
        default="Documentation · Passwords · Assets — one source of truth.",
    )
    background = models.CharField(
        max_length=255, default="#1a1d23",
        help_text="Any CSS background value (color, gradient, url(...)) for the login page.",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Login branding"

    def __str__(self):
        return f"Login branding ({self.title})"

    @classmethod
    def get_solo(cls) -> "LoginBranding":
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


class SearchDocument(models.Model):
    """Denormalized, indexed search row for every user-facing object.

    Keeping one table (instead of annotating ``SearchVector`` over a dozen
    source models on every keystroke) lets Postgres use a GIN index and keeps
    the global search query simple and fast.
    """

    organization = models.ForeignKey(
        "core.Organization",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="search_documents",
    )
    module = models.CharField(max_length=32, db_index=True)  # route module
    label = models.CharField(max_length=64)  # human label, e.g. "Configuration"
    object_type = models.CharField(max_length=64)  # "assets.Configuration"
    object_id = models.PositiveBigIntegerField()
    title = models.CharField(max_length=255)
    subtitle = models.CharField(max_length=255, blank=True, default="")
    body = models.TextField(blank=True, default="")
    search_vector = SearchVectorField(null=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        constraints = [
            models.UniqueConstraint(fields=["object_type", "object_id"], name="uniq_search_object"),
        ]
        indexes = [
            GinIndex(fields=["search_vector"], name="search_doc_vector_gin"),
            GinIndex(fields=["title"], name="search_doc_title_trgm", opclasses=["gin_trgm_ops"]),
        ]

    def __str__(self):
        return f"{self.label}: {self.title}"

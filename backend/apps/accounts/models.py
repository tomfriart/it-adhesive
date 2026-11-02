import secrets

from django.contrib.auth.models import AbstractUser
from django.db import models


class Role(models.TextChoices):
    ADMINISTRATOR = "administrator", "Administrator"
    EDITOR = "editor", "Editor"
    READER = "reader", "Reader"


class MfaPolicy(models.TextChoices):
    INHERIT = "inherit", "Inherit platform policy"
    REQUIRED = "required", "Required"
    EXEMPT = "exempt", "Exempt"


# Capability matrix.
#   administrator — everything, all organizations
#   editor        — edit everything inside assigned orgs (but not the org record itself)
#   reader        — read everything inside assigned orgs
ROLE_CAPABILITIES = {
    Role.ADMINISTRATOR: {"*"},
    Role.EDITOR: {
        "org.view", "doc.edit", "asset.edit", "vault.view",
        "vault.edit", "reports.view", "checklist.edit", "checklist.manage_templates",
    },
    Role.READER: {"org.view", "vault.view", "reports.view"},
}

ROLE_RANK = {
    Role.ADMINISTRATOR: 100,
    Role.EDITOR: 50,
    Role.READER: 10,
}


class User(AbstractUser):
    class Meta:
        ordering = ["email"]

    email = models.EmailField(unique=True)
    display_name = models.CharField(max_length=150, blank=True)
    role = models.CharField(max_length=32, choices=Role.choices, default=Role.READER)
    must_change_password = models.BooleanField(
        default=False,
        help_text="Set when an admin invites or resets the user; forced password change on next login.",
    )
    is_break_glass = models.BooleanField(
        default=False,
        help_text="Local-only super admin. Can always use password login, even when OIDC is enforced.",
    )
    mfa_enabled = models.BooleanField(default=False)
    mfa_policy = models.CharField(
        max_length=16,
        choices=MfaPolicy.choices,
        default=MfaPolicy.INHERIT,
        help_text="Per-user override for the platform local-MFA policy.",
    )
    # Last successful SSO login that asserted an MFA method (Authentik amr).
    # Kept separate from mfa_enabled, which means "local TOTP is configured".
    sso_mfa_verified_at = models.DateTimeField(null=True, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    title = models.CharField(max_length=120, blank=True)
    pinned_sidebar = models.JSONField(default=dict, blank=True)
    last_login_ip = models.GenericIPAddressField(null=True, blank=True)
    password_changed_at = models.DateTimeField(null=True, blank=True)
    session_version = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["username"]

    def __str__(self):
        return self.email

    @property
    def effective_display_name(self) -> str:
        return self.display_name or self.get_full_name() or self.email

    def can(self, capability: str) -> bool:
        caps = ROLE_CAPABILITIES.get(self.role, set())
        if "*" in caps or capability in caps:
            return True
        # Group memberships can grant additional capabilities.
        return self.user_groups.filter(capabilities__contains=[capability]).exists()

    def effective_capabilities(self) -> set:
        caps = set(ROLE_CAPABILITIES.get(self.role, set()))
        if "*" in caps:
            return {"*"}
        for group in self.user_groups.all():
            caps.update(group.capabilities or [])
        return caps

    def rank(self) -> int:
        return ROLE_RANK.get(self.role, 0)

    # ---- per-organization access ----

    def is_administrator(self) -> bool:
        return self.role == Role.ADMINISTRATOR or self.is_superuser or self.is_break_glass

    def accessible_org_ids(self) -> set[int]:
        """Organizations this user may see: all for admins, assigned only otherwise."""
        if self.is_administrator():
            return None  # sentinel: all organizations
        ids = set(
            OrganizationMembership.objects.filter(user=self).values_list("organization_id", flat=True)
        )
        for group in self.user_groups.all():
            ids.update(group.organization_memberships.values_list("organization_id", flat=True))
        return ids

    def can_access_org(self, organization_id: int) -> bool:
        orgs = self.accessible_org_ids()
        return orgs is None or organization_id in orgs

    def can_edit_org_content(self, organization_id: int) -> bool:
        """Editor+ with access to the org may edit its content (not the org record)."""
        return self.role in (Role.ADMINISTRATOR, Role.EDITOR) and self.can_access_org(organization_id)

    def can_manage_org(self, organization_id: int) -> bool:
        """Only administrators may edit/patch the organization record itself."""
        return self.is_administrator()


class UserGroup(models.Model):
    """Permission/navigation groups (sidebar visibility, shared ACLs)."""

    name = models.CharField(max_length=120, unique=True)
    description = models.TextField(blank=True)
    members = models.ManyToManyField(User, related_name="user_groups", blank=True)
    capabilities = models.JSONField(
        default=list, blank=True,
        help_text="Extra capability keys granted to members (union with their role caps).",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class OrganizationMembership(models.Model):
    """Grants a user (or a group's members) access to one organization."""

    user = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.CASCADE, related_name="org_memberships"
    )
    group = models.ForeignKey(
        UserGroup, null=True, blank=True, on_delete=models.CASCADE, related_name="organization_memberships"
    )
    organization = models.ForeignKey(
        "core.Organization", on_delete=models.CASCADE, related_name="memberships"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "organization"],
                condition=models.Q(user__isnull=False),
                name="uniq_user_org",
            ),
            models.UniqueConstraint(
                fields=["group", "organization"],
                condition=models.Q(group__isnull=False),
                name="uniq_group_org",
            ),
            models.CheckConstraint(
                check=(
                    models.Q(user__isnull=False, group__isnull=True)
                    | models.Q(user__isnull=True, group__isnull=False)
                ),
                name="membership_exactly_one_subject",
            ),
        ]

    def __str__(self):
        who = self.user or self.group
        return f"{who} → org {self.organization_id}"


class OidcConfig(models.Model):
    """Singleton-ish OIDC relying-party configuration (encrypted secret)."""

    issuer = models.URLField(max_length=500, blank=True, default="")
    client_id = models.CharField(max_length=255, blank=True, default="")
    encrypted_client_secret = models.BinaryField(null=True, blank=True)
    scopes = models.CharField(max_length=255, default="openid profile email")
    enforce_sso = models.BooleanField(
        default=False,
        help_text="Hide password login for all non-break-glass users.",
    )
    backchannel_logout = models.BooleanField(default=False)
    jit_provision = models.BooleanField(default=True)
    default_role = models.CharField(max_length=32, choices=Role.choices, default=Role.READER)
    claim_map = models.JSONField(
        default=dict,
        blank=True,
        help_text='e.g. {"role": "itadhesive_role"} — optional claim used for role mapping.',
    )
    button_label = models.CharField(max_length=80, default="Sign in with SSO")
    trusted_origins = models.TextField(
        blank=True,
        default="",
        help_text="Comma or newline separated origins trusted for CSRF, "
                  "e.g. https://itadhesive.example.com — scheme optional (https assumed).",
    )
    redirect_uri = models.URLField(
        max_length=500,
        blank=True,
        default="",
        help_text="OAuth2 redirect URI registered at the IdP. Leave blank to use "
                  "PUBLIC_BASE_URL + /api/auth/oidc/callback.",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "OIDC configuration"

    @property
    def configured(self) -> bool:
        return bool(self.issuer and self.client_id)

    def set_client_secret(self, plaintext: str):
        from apps.accounts.crypto import encrypt

        self.encrypted_client_secret = encrypt(plaintext) if plaintext else None

    def get_client_secret(self) -> str:
        from apps.accounts.crypto import decrypt

        if not self.encrypted_client_secret:
            return ""
        return decrypt(bytes(self.encrypted_client_secret))


class SecuritySettings(models.Model):
    """Platform-wide authentication policy (singleton)."""

    require_local_mfa = models.BooleanField(
        default=False,
        help_text="Require users with a local password to configure TOTP MFA.",
    )
    require_admin_mfa = models.BooleanField(
        default=False,
        help_text="Require administrators to satisfy MFA. Local admins need TOTP; "
        "SSO-only admins must present an MFA assertion from the identity provider.",
    )
    mfa_grace_days = models.PositiveSmallIntegerField(
        default=0,
        help_text="Days a local user may keep using the app before local MFA enrolment is enforced. 0 = no grace.",
    )

    password_min_length = models.PositiveSmallIntegerField(default=12)
    password_require_upper = models.BooleanField(default=False)
    password_require_lower = models.BooleanField(default=False)
    password_require_number = models.BooleanField(default=False)
    password_require_symbol = models.BooleanField(default=False)
    password_block_common = models.BooleanField(default=True)
    password_history_count = models.PositiveSmallIntegerField(
        default=5,
        help_text="Number of previous passwords that may not be reused. 0 = disabled.",
    )
    password_max_age_days = models.PositiveIntegerField(
        default=0,
        help_text="Force a password change after this many days. 0 = never.",
    )

    lockout_enabled = models.BooleanField(default=True)
    lockout_max_failures = models.PositiveSmallIntegerField(default=10)
    lockout_window_minutes = models.PositiveSmallIntegerField(default=15)
    lockout_minutes = models.PositiveSmallIntegerField(default=15)

    session_idle_hours = models.PositiveSmallIntegerField(default=12)
    session_absolute_hours = models.PositiveIntegerField(
        default=0,
        help_text="Maximum session lifetime regardless of activity. 0 = no absolute limit.",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Security settings"
        verbose_name_plural = "Security settings"

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)

    @classmethod
    def get_solo(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


class PasswordHistory(models.Model):
    """Hashed previous passwords, used to reject reuse."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="password_history")
    password_hash = models.CharField(max_length=256)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["user", "-created_at"], name="pwd_history_user_created")]


class UserSession(models.Model):
    """Platform session registry for active-session display and revocation."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="platform_sessions")
    session_key = models.CharField(max_length=64, unique=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=512, blank=True, default="")
    browser = models.CharField(max_length=80, blank=True, default="")
    os = models.CharField(max_length=80, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(auto_now=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-last_seen_at"]
        indexes = [
            models.Index(fields=["user", "revoked_at"], name="user_session_active"),
            models.Index(fields=["expires_at"], name="user_session_expires"),
        ]


class OidcIdentity(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="oidc_identities")
    issuer = models.URLField(max_length=500)
    sub = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True)
    # Last authentication assurance recorded from the IdP's ID token.
    last_login_at = models.DateTimeField(null=True, blank=True)
    last_mfa_at = models.DateTimeField(null=True, blank=True)
    last_amr = models.JSONField(default=list, blank=True)
    last_acr = models.CharField(max_length=255, blank=True, default="")
    last_auth_time = models.DateTimeField(null=True, blank=True)

    class Meta:
        unique_together = [("issuer", "sub")]

    def __str__(self):
        return f"{self.user.email} @ {self.issuer} ({self.sub})"


class OidcRoleClaim(models.Model):
    """Map an IdP group/claim value to an IT-Adhesive role."""

    claim_value = models.CharField(max_length=255, unique=True)
    role = models.CharField(max_length=32, choices=Role.choices)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["claim_value"]

    def __str__(self):
        return f"{self.claim_value} -> {self.role}"


class OidcBackchannelSession(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="oidc_sessions")
    sid = models.CharField(max_length=255, blank=True, default="")
    session_key = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["session_key"]), models.Index(fields=["sid"])]


class MFABackupCode(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="mfa_backup_codes")
    code_hash = models.CharField(max_length=128)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    @staticmethod
    def generate(user, count: int = 10):
        codes = []
        for _ in range(count):
            raw = secrets.token_hex(4).upper()
            codes.append(raw)
            MFABackupCode.objects.create(user=user, code_hash=_hash_code(raw))
        return codes

    @staticmethod
    def consume(user, raw_code: str) -> bool:
        code = MFABackupCode.objects.filter(user=user, used_at__isnull=True, code_hash=_hash_code(raw_code)).first()
        if not code:
            return False
        from django.utils import timezone

        code.used_at = timezone.now()
        code.save(update_fields=["used_at"])
        return True


def _hash_code(code: str) -> str:
    import hashlib

    return hashlib.sha256(code.encode()).hexdigest()

from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as DjangoUserAdmin

from apps.accounts.models import (
    MFABackupCode,
    OidcBackchannelSession,
    OidcConfig,
    OidcIdentity,
    OidcRoleClaim,
    User,
    UserGroup,
)
from apps.core.admin import AuditedAdminMixin


@admin.register(User)
class UserAdmin(AuditedAdminMixin, DjangoUserAdmin):
    list_display = ("email", "display_name", "role", "is_active", "mfa_enabled", "is_break_glass")
    list_filter = ("role", "is_active", "mfa_enabled", "is_break_glass")
    search_fields = ("email", "display_name", "username")
    ordering = ("email",)
    fieldsets = DjangoUserAdmin.fieldsets + (
        ("IT-Adhesive", {"fields": ("role", "is_break_glass", "mfa_enabled", "phone", "title")}),
    )
    add_fieldsets = (
        (None, {"classes": ("wide",), "fields": ("email", "username", "password1", "password2", "role")}),
    )


admin.site.register(UserGroup)
admin.site.register(OidcIdentity)
admin.site.register(OidcRoleClaim)
admin.site.register(OidcBackchannelSession)
admin.site.register(MFABackupCode)


@admin.register(OidcConfig)
class OidcConfigAdmin(AuditedAdminMixin, admin.ModelAdmin):
    list_display = ("issuer", "client_id", "enforce_sso", "backchannel_logout", "updated_at")

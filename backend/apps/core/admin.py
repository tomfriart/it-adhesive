from django.contrib import admin

from apps.activity.models import log_action
from apps.core.models import Location, Organization, SidebarItem, SidebarSection


class AuditedAdminMixin:
    """Record Django-admin changes in the application's audit chain.

    /admin/ is network-restricted and the break-glass account is not staff, but
    if an operator creates a staff user the admin must not be an audit blind
    spot.
    """

    def _audit(self, request, obj, action: str, fields=None):
        model = obj._meta.model_name
        log_action(
            f"admin.{model}.{action}",
            user=request.user if request.user.is_authenticated else None,
            organization=getattr(obj, "organization", None),
            object_type=model,
            object_id=getattr(obj, "pk", "") or "",
            object_label=str(obj)[:255],
            changes={
                "via": "django-admin",
                "fields": list(fields or []),
            },
        )

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        self._audit(request, obj, "updated" if change else "created", form.changed_data)

    def delete_model(self, request, obj):
        self._audit(request, obj, "deleted")
        super().delete_model(request, obj)

    def delete_queryset(self, request, queryset):
        for obj in queryset:
            self._audit(request, obj, "deleted")
        super().delete_queryset(request, queryset)


@admin.register(Organization)
class OrganizationAdmin(AuditedAdminMixin, admin.ModelAdmin):
    list_display = ("name", "slug", "parent", "status")
    search_fields = ("name", "slug")
    prepopulated_fields = {"slug": ("name",)}


@admin.register(Location)
class LocationAdmin(AuditedAdminMixin, admin.ModelAdmin):
    list_display = ("name", "organization", "city", "country", "is_primary")
    list_filter = ("organization",)


class SidebarItemInline(admin.TabularInline):
    model = SidebarItem
    extra = 0


@admin.register(SidebarSection)
class SidebarSectionAdmin(AuditedAdminMixin, admin.ModelAdmin):
    list_display = ("name", "order", "visible")
    inlines = [SidebarItemInline]

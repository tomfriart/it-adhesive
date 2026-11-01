from django.contrib import admin

from apps.assets.models import (
    Attachment,
    Configuration,
    ConfigurationInterface,
    ConfigurationType,
    Contact,
    Document,
    DocumentFlag,
    DocumentFolder,
    DocumentVersion,
    Domain,
    OperatingSystemVersion,
    SslCertificate,
)


@admin.register(OperatingSystemVersion)
class OperatingSystemVersionAdmin(admin.ModelAdmin):
    list_display = ("family", "version", "organization", "is_system", "sort_order")
    list_filter = ("family", "is_system")
    search_fields = ("family", "version")


@admin.register(ConfigurationType)
class ConfigurationTypeAdmin(admin.ModelAdmin):
    list_display = ("name", "organization", "is_system")
    list_filter = ("is_system",)


class ConfigurationInterfaceInline(admin.TabularInline):
    model = ConfigurationInterface
    extra = 0


@admin.register(Configuration)
class ConfigurationAdmin(admin.ModelAdmin):
    list_display = ("hostname", "organization", "configuration_type", "os_family", "os_version", "archived")
    list_filter = ("configuration_type", "archived")
    search_fields = ("hostname", "serial_number", "operating_system", "os_version")
    inlines = [ConfigurationInterfaceInline]


@admin.register(Contact)
class ContactAdmin(admin.ModelAdmin):
    list_display = ("first_name", "last_name", "organization", "email")
    search_fields = ("first_name", "last_name", "email")


class DocumentVersionInline(admin.TabularInline):
    model = DocumentVersion
    extra = 0
    readonly_fields = ("version", "title", "created_by", "created_at")


@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = ("title", "organization", "folder", "visibility", "version", "archived")
    list_filter = ("visibility", "archived")
    search_fields = ("title", "body")
    inlines = [DocumentVersionInline]


@admin.register(DocumentFolder)
class DocumentFolderAdmin(admin.ModelAdmin):
    list_display = ("name", "organization", "parent")


@admin.register(DocumentFlag)
class DocumentFlagAdmin(admin.ModelAdmin):
    list_display = ("document", "kind", "assigned_to", "due_date", "resolved")


@admin.register(Domain)
class DomainAdmin(admin.ModelAdmin):
    list_display = ("domain", "organization", "registrar", "expiration_date", "auto_renew")
    search_fields = ("domain",)


@admin.register(SslCertificate)
class SslCertificateAdmin(admin.ModelAdmin):
    list_display = ("common_name", "organization", "issuer", "expiration_date")
    search_fields = ("common_name", "issuer")


@admin.register(Attachment)
class AttachmentAdmin(admin.ModelAdmin):
    list_display = ("filename", "organization", "size", "mime_type", "uploaded_by", "created_at")
    readonly_fields = ("sha256", "data", "size")

import re

from rest_framework import serializers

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
    DocumentVersionAttachment,
    Domain,
    FlexibleAsset,
    FlexibleAssetField,
    FlexibleAssetType,
    OperatingSystemVersion,
    PdfExport,
    SslCertificate,
    Template,
)
from apps.assets.os_catalog import FAMILY_LABELS, compose_os, parse_os, resolve_family


class OrganizationImmutableMixin:
    """Keep `organization` writable on create but frozen on update.

    Moving records between organizations via PATCH would bypass write-access
    checks on the target org; re-parenting is intentionally not supported.
    """

    def update(self, instance, validated_data):
        validated_data.pop("organization", None)
        return super().update(instance, validated_data)


class OrganizationScopedFKValidationMixin:
    """Reject foreign keys that point at a different tenant.

    ModelSerializer's default PrimaryKeyRelatedField querysets contain every
    row, so without this an editor can link their record to another
    organization's location/contact/folder and read its name back.
    """

    org_scoped_fk_fields: tuple[str, ...] = ()

    def _request_organization(self, attrs):
        # On update the organization field is frozen (OrganizationImmutableMixin),
        # so validate against the instance's real organization, not a value the
        # caller supplied in the same PATCH.
        org = getattr(self.instance, "organization", None) or attrs.get("organization")
        if org is not None:
            return org
        request = self.context.get("request")
        if request is None:
            return None
        raw = request.query_params.get("organization") or request.data.get("organization")
        if raw in (None, ""):
            return None
        from apps.core.models import Organization

        try:
            return Organization.objects.filter(pk=int(raw)).first()
        except (TypeError, ValueError):
            return None

    def validate(self, attrs):
        attrs = super().validate(attrs)
        org = self._request_organization(attrs)
        if org is None:
            return attrs
        for field in self.org_scoped_fk_fields:
            value = attrs.get(field, getattr(self.instance, field, None))
            if value is not None and getattr(value, "organization_id", None) != org.pk:
                raise serializers.ValidationError({field: "Must belong to this organization."})
        return attrs


class ConfigurationTypeSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    class Meta:
        model = ConfigurationType
        fields = ["id", "name", "is_system", "organization"]
        read_only_fields = ["is_system"]


class ConfigurationInterfaceSerializer(serializers.ModelSerializer):
    class Meta:
        model = ConfigurationInterface
        fields = "__all__"


class OperatingSystemVersionSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    class Meta:
        model = OperatingSystemVersion
        fields = ["id", "organization", "family", "version", "is_system", "sort_order", "created_at"]
        read_only_fields = ["is_system", "sort_order", "created_at"]

    def validate_family(self, value):
        slug = resolve_family(value)
        if not slug:
            raise serializers.ValidationError("Unknown operating system family.")
        return slug

    def validate_version(self, value):
        value = (value or "").strip()
        if not value:
            raise serializers.ValidationError("Version is required.")
        return value


class ConfigurationOsMixin:
    """Normalise the OS family/version pair and keep the legacy display string."""

    def validate(self, attrs):
        attrs = super().validate(attrs)
        instance = self.instance
        family_supplied = "os_family" in attrs
        os_supplied = "operating_system" in attrs

        family = attrs.get("os_family", getattr(instance, "os_family", "") if instance else "")
        version = attrs.get("os_version", getattr(instance, "os_version", "") if instance else "")

        if os_supplied and not family_supplied:
            # Legacy clients (and CSV imports) only send operating_system.
            parsed_family, parsed_version = parse_os(attrs.get("operating_system") or "")
            family = parsed_family
            version = parsed_version
            attrs["os_family"] = parsed_family
            attrs["os_version"] = parsed_version
        elif family_supplied:
            if family:
                resolved = resolve_family(family)
                family = resolved if resolved in FAMILY_LABELS else ""
                attrs["os_family"] = family
            if family and "os_version" not in attrs and instance and instance.os_family != family:
                # Switching distros should not carry the previous version over.
                version = ""
                attrs["os_version"] = ""

        if family in FAMILY_LABELS:
            version = (version or "").strip()
            attrs["os_family"] = family
            attrs["os_version"] = version
            attrs["operating_system"] = compose_os(family, version)
        elif "os_version" in attrs:
            attrs["os_version"] = (attrs.get("os_version") or "").strip()
        return attrs


class ConfigurationListSerializer(ConfigurationOsMixin, serializers.ModelSerializer):
    configuration_type_name = serializers.CharField(source="configuration_type.name", read_only=True, default="")
    location_name = serializers.CharField(source="location.name", read_only=True, default="")
    contact_name = serializers.CharField(source="contact.full_name", read_only=True, default="")
    name = serializers.SerializerMethodField()
    primary_ip = serializers.SerializerMethodField()
    primary_mac = serializers.SerializerMethodField()

    class Meta:
        model = Configuration
        fields = [
            "id", "organization", "hostname", "display_name", "name", "primary_ip", "primary_mac",
            "configuration_type", "configuration_type_name", "location", "location_name",
            "contact", "contact_name", "status",
            "operating_system", "os_family", "os_version", "os_notes",
            "serial_number", "position", "installed_by", "installed_at", "purchased_by",
            "manufacturer", "model", "notes", "purchase_date", "warranty_expires", "archived",
            "created_at", "updated_at",
        ]

    def get_name(self, obj):
        return obj.display_name or obj.hostname

    def get_primary_ip(self, obj):
        """IP of the first (earliest-added) interface."""
        for i in obj.interfaces.all():
            return i.ip_address
        return None

    def get_primary_mac(self, obj):
        """MAC of the first (earliest-added) interface."""
        for i in obj.interfaces.all():
            return i.mac_address
        return ""


class ConfigurationDetailSerializer(
    OrganizationScopedFKValidationMixin, ConfigurationOsMixin, OrganizationImmutableMixin, serializers.ModelSerializer
):
    org_scoped_fk_fields = ("location", "contact")
    configuration_type_name = serializers.CharField(source="configuration_type.name", read_only=True, default="")
    location_name = serializers.CharField(source="location.name", read_only=True, default="")
    contact_name = serializers.CharField(source="contact.full_name", read_only=True, default="")
    name = serializers.SerializerMethodField()
    interfaces = ConfigurationInterfaceSerializer(many=True, read_only=True)
    primary_ip = serializers.SerializerMethodField()
    primary_mac = serializers.SerializerMethodField()

    class Meta:
        model = Configuration
        fields = "__all__"
        read_only_fields = ["created_at", "updated_at", "created_by"]

    def get_name(self, obj):
        return obj.display_name or obj.hostname

    def get_primary_ip(self, obj):
        """IP of the first (earliest-added) interface."""
        for i in obj.interfaces.all():
            return i.ip_address
        return None

    def get_primary_mac(self, obj):
        """MAC of the first (earliest-added) interface."""
        for i in obj.interfaces.all():
            return i.mac_address
        return ""


class ContactSerializer(OrganizationScopedFKValidationMixin, OrganizationImmutableMixin, serializers.ModelSerializer):
    org_scoped_fk_fields = ("location",)
    full_name = serializers.CharField(read_only=True)
    location_name = serializers.CharField(source="location.name", read_only=True, default="")

    class Meta:
        model = Contact
        fields = "__all__"
        read_only_fields = ["created_at", "updated_at"]


class DocumentFolderSerializer(
    OrganizationScopedFKValidationMixin, OrganizationImmutableMixin, serializers.ModelSerializer
):
    org_scoped_fk_fields = ("parent",)
    document_count = serializers.IntegerField(source="documents.count", read_only=True)
    child_count = serializers.IntegerField(source="children.count", read_only=True)

    class Meta:
        model = DocumentFolder
        fields = ["id", "organization", "name", "parent", "document_count", "child_count", "created_at"]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        parent = attrs.get("parent", getattr(self.instance, "parent", None))
        if self.instance is not None and parent is not None:
            if parent.pk == self.instance.pk:
                raise serializers.ValidationError({"parent": "A folder cannot be its own parent."})
            cursor = parent
            while cursor is not None:
                if cursor.pk == self.instance.pk:
                    raise serializers.ValidationError({"parent": "This move would create a folder cycle."})
                cursor = cursor.parent
        return attrs


class AttachmentBriefSerializer(serializers.ModelSerializer):
    class Meta:
        model = Attachment
        fields = ["id", "filename", "mime_type", "size", "is_inline"]


class DocumentListSerializer(serializers.ModelSerializer):
    folder_name = serializers.CharField(source="folder.name", read_only=True, default="")
    updated_by_name = serializers.CharField(source="updated_by.email", read_only=True, default="")
    owner_name = serializers.CharField(source="created_by.email", read_only=True, default="")
    open_flags = serializers.SerializerMethodField()
    attachments = serializers.SerializerMethodField()
    has_body = serializers.SerializerMethodField()
    has_draft = serializers.SerializerMethodField()

    class Meta:
        model = Document
        fields = [
            "id", "organization", "folder", "folder_name", "title", "visibility",
            "is_uploaded", "archived", "version", "updated_at", "updated_by", "updated_by_name",
            "owner_name", "open_flags", "attachments", "has_body", "has_draft",
        ]

    def get_open_flags(self, obj):
        return obj.flags.filter(resolved=False).count()

    def get_has_body(self, obj):
        import re

        return bool(re.sub(r"<[^>]+>", "", obj.body or "").strip())

    def get_has_draft(self, obj):
        return bool(obj.draft_updated_at)

    def get_attachments(self, obj):
        from django.contrib.contenttypes.models import ContentType

        ct = ContentType.objects.get_for_model(Document)
        qs = Attachment.objects.filter(content_type=ct, object_id=obj.pk, is_inline=False)
        return AttachmentBriefSerializer(qs, many=True).data


class DocumentDetailSerializer(
    OrganizationScopedFKValidationMixin, OrganizationImmutableMixin, serializers.ModelSerializer
):
    org_scoped_fk_fields = ("folder",)
    folder_name = serializers.CharField(source="folder.name", read_only=True, default="")
    updated_by_name = serializers.CharField(source="updated_by.email", read_only=True, default="")

    class Meta:
        model = Document
        fields = "__all__"
        read_only_fields = ["version", "created_at", "updated_at", "created_by", "updated_by", "draft_updated_at"]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if self.instance:
            # Immutable after creation; uploaded files keep their flag.
            attrs.pop("is_uploaded", None)
            # Uploaded files are read-only: their content lives in the attachment.
            if self.instance.is_uploaded:
                if "body" in attrs and (attrs.get("body") or "") != (self.instance.body or ""):
                    raise serializers.ValidationError(
                        {"body": "Uploaded files cannot be edited. Replace the file instead."}
                    )
                attrs.pop("draft_body", None)
        return attrs

    def update(self, instance, validated_data):
        if "draft_body" in validated_data:
            from django.utils import timezone

            instance.draft_updated_at = timezone.now()
        return super().update(instance, validated_data)


class DocumentVersionAttachmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = DocumentVersionAttachment
        fields = ["id", "filename", "mime_type", "size", "is_inline"]


ATTACHMENT_URL_RE = re.compile(r"/api/attachments/(\d+)/(view|download)/")


class DocumentVersionSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.email", read_only=True, default="")
    body = serializers.SerializerMethodField()
    attachments = DocumentVersionAttachmentSerializer(many=True, read_only=True)

    class Meta:
        model = DocumentVersion
        fields = [
            "id", "version", "title", "body", "attachments", "attachments_snapshotted",
            "created_by", "created_by_name", "created_at",
        ]

    def get_body(self, obj):
        """Point inline images at the version's own snapshot blobs."""
        body = obj.body or ""
        if not obj.attachments_snapshotted:
            return body
        mapping = {
            a.source_attachment_id: a.pk
            for a in obj.attachments.all()
            if a.source_attachment_id
        }
        if not mapping:
            return body

        def replace(match):
            attachment_id = int(match.group(1))
            snapshot_id = mapping.get(attachment_id)
            if not snapshot_id:
                return match.group(0)
            return (
                f"/api/documents/{obj.document_id}/versions/{obj.pk}"
                f"/attachments/{snapshot_id}/{match.group(2)}/"
            )

        return ATTACHMENT_URL_RE.sub(replace, body)


class DocumentVersionSummarySerializer(DocumentVersionSerializer):
    """List view: version metadata without the (potentially huge) body."""

    class Meta(DocumentVersionSerializer.Meta):
        fields = ["id", "version", "title", "created_by", "created_by_name", "created_at"]


class DocumentFlagSerializer(serializers.ModelSerializer):
    assigned_to_name = serializers.CharField(source="assigned_to.email", read_only=True, default="")
    kind_display = serializers.CharField(source="get_kind_display", read_only=True)

    class Meta:
        model = DocumentFlag
        fields = "__all__"
        read_only_fields = ["created_at", "created_by"]


class AttachmentSerializer(serializers.ModelSerializer):
    uploaded_by_name = serializers.CharField(source="uploaded_by.email", read_only=True, default="")

    class Meta:
        model = Attachment
        fields = [
            "id", "filename", "mime_type", "size", "sha256", "is_inline",
            "uploaded_by", "uploaded_by_name", "created_at",
            "content_type", "object_id",
        ]


class DomainSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    expiry_status = serializers.CharField(read_only=True)

    class Meta:
        model = Domain
        fields = "__all__"
        read_only_fields = ["created_at", "updated_at"]


class SslCertificateSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    expiry_status = serializers.CharField(read_only=True)
    installed_on_names = serializers.SlugRelatedField(
        source="installed_on", slug_field="hostname", many=True, read_only=True
    )

    class Meta:
        model = SslCertificate
        fields = "__all__"
        read_only_fields = ["created_at", "updated_at"]


class FlexibleAssetFieldSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    options_list = serializers.ListField(read_only=True)

    class Meta:
        model = FlexibleAssetField
        fields = [
            "id", "asset_type", "organization", "label", "key", "field_type",
            "required", "options", "options_list", "help_text", "order",
        ]

    def validate_key(self, value):
        if not value or not value.replace("_", "").replace("-", "").isalnum():
            raise serializers.ValidationError("Key must be alphanumeric (dashes/underscores allowed).")
        return value

    def validate(self, attrs):
        atype = attrs.get("asset_type") or getattr(self.instance, "asset_type", None)
        key = attrs.get("key") or getattr(self.instance, "key", None)
        if atype and key:
            qs = FlexibleAssetField.objects.filter(asset_type=atype, key=key)
            if self.instance is not None:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError(
                    {"key": "A field with this key already exists on this asset type."}
                )
        return attrs


class FlexibleAssetTypeSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    field_count = serializers.IntegerField(source="fields.count", read_only=True)
    fields = FlexibleAssetFieldSerializer(many=True, read_only=True)

    class Meta:
        model = FlexibleAssetType
        fields = ["id", "organization", "name", "description", "icon", "archived",
                  "field_count", "fields", "created_at", "updated_at"]
        read_only_fields = ["created_at", "updated_at"]


class FlexibleAssetListSerializer(serializers.ModelSerializer):
    asset_type_name = serializers.CharField(source="asset_type.name", read_only=True, default="")
    location_name = serializers.CharField(source="location.name", read_only=True, default="")

    class Meta:
        model = FlexibleAsset
        fields = ["id", "organization", "asset_type", "asset_type_name", "name", "location",
                  "location_name", "values", "archived", "created_at", "updated_at"]


class FlexibleAssetDetailSerializer(
    OrganizationScopedFKValidationMixin, OrganizationImmutableMixin, serializers.ModelSerializer
):
    org_scoped_fk_fields = ("location", "asset_type")
    asset_type_name = serializers.CharField(source="asset_type.name", read_only=True, default="")
    location_name = serializers.CharField(source="location.name", read_only=True, default="")
    typed_fields = serializers.SerializerMethodField()

    class Meta:
        model = FlexibleAsset
        fields = ["id", "organization", "asset_type", "asset_type_name", "location", "location_name",
                  "name", "values", "typed_fields", "notes", "archived",
                  "created_at", "updated_at", "created_by", "updated_by"]
        read_only_fields = ["created_at", "updated_at", "created_by", "updated_by"]

    def get_typed_fields(self, obj):
        """Field definitions merged with this asset's values, for form rendering."""
        out = []
        for f in obj.asset_type.fields.all():
            out.append({
                "id": f.id,
                "key": f.key,
                "label": f.label,
                "field_type": f.field_type,
                "required": f.required,
                "options": f.options_list,
                "help_text": f.help_text,
                "value": obj.values.get(f.key),
            })
        return out


class TemplateSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    class Meta:
        model = Template
        fields = ["id", "organization", "kind", "name", "category", "description",
                  "body", "data", "is_system", "created_at", "updated_at"]
        read_only_fields = ["is_system", "created_at", "updated_at"]

    def validate(self, attrs):
        kind = attrs.get("kind") or getattr(self.instance, "kind", None)
        body = attrs.get("body", getattr(self.instance, "body", "")) or ""
        data = attrs.get("data", getattr(self.instance, "data", {}))
        if kind == Template.Kind.DOCUMENT:
            if not body.strip():
                raise serializers.ValidationError({"body": "Document templates need a body."})
        elif kind == Template.Kind.ASSET_TYPE:
            fields = data.get("fields") if isinstance(data, dict) else None
            if not fields:
                raise serializers.ValidationError(
                    {"data": "Asset-type templates need at least one field."}
                )
            keys = [f.get("key") for f in fields if isinstance(f, dict)]
            if any(not k for k in keys):
                raise serializers.ValidationError({"data": "Every field needs a key."})
            if len(keys) != len(set(keys)):
                raise serializers.ValidationError({"data": "Field keys must be unique."})
            valid_types = set(FlexibleAssetField.FieldType.values)
            for f in fields:
                if isinstance(f, dict) and f.get("field_type") and f["field_type"] not in valid_types:
                    raise serializers.ValidationError(
                        {"data": f"Unknown field type “{f['field_type']}”."}
                    )
        return attrs


class PdfExportSerializer(serializers.ModelSerializer):
    class Meta:
        model = PdfExport
        fields = [
            "id", "document", "version", "theme", "accent", "width",
            "status", "error", "created_at", "expires_at", "created_by",
        ]
        read_only_fields = fields

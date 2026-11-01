from django.contrib.contenttypes.models import ContentType
from rest_framework import serializers

from apps.core.models import Location, Organization, RelatedItem, Revision, SidebarItem, SidebarSection, UserFavorite


class LocationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Location
        fields = "__all__"


class OrganizationListSerializer(serializers.ModelSerializer):
    child_count = serializers.IntegerField(source="children.count", read_only=True)
    location_count = serializers.IntegerField(source="locations.count", read_only=True)
    has_logo = serializers.SerializerMethodField()
    favorited = serializers.SerializerMethodField()
    parent_name = serializers.SerializerMethodField()

    class Meta:
        model = Organization
        fields = [
            "id", "name", "slug", "parent", "parent_name", "status", "child_count",
            "location_count", "has_logo", "favorited", "created_at", "updated_at",
        ]

    def get_has_logo(self, obj):
        return getattr(obj, "_has_logo", False)

    def get_favorited(self, obj):
        return obj.pk in set(self.context.get("favorite_ids", []))

    def get_parent_name(self, obj):
        return obj.parent.name if obj.parent else None


class OrganizationDetailSerializer(serializers.ModelSerializer):
    locations = LocationSerializer(many=True, read_only=True)
    children = serializers.SerializerMethodField()
    has_logo = serializers.SerializerMethodField()
    favorited = serializers.SerializerMethodField()
    parent_name = serializers.SerializerMethodField()

    class Meta:
        model = Organization
        fields = [
            "id", "name", "slug", "parent", "parent_name", "status", "notes", "quick_notes",
            "contract_start", "contract_end", "created_at", "updated_at",
            "archived_at", "locations", "children", "has_logo", "favorited",
            "password_reveal_throttle_enabled", "password_reveal_limit", "password_reveal_block_minutes",
        ]

    def validate(self, attrs):
        enabled = attrs.get(
            "password_reveal_throttle_enabled",
            getattr(self.instance, "password_reveal_throttle_enabled", False),
        )
        if enabled:
            limit = attrs.get("password_reveal_limit", getattr(self.instance, "password_reveal_limit", 30))
            block = attrs.get(
                "password_reveal_block_minutes",
                getattr(self.instance, "password_reveal_block_minutes", 1),
            )
            if not limit or limit < 1:
                raise serializers.ValidationError(
                    {"password_reveal_limit": "Must be at least 1 when throttling is enabled."}
                )
            if not block or block < 1:
                raise serializers.ValidationError(
                    {"password_reveal_block_minutes": "Must be at least 1 minute when throttling is enabled."}
                )
        return attrs

    def get_has_logo(self, obj):
        return getattr(obj, "_has_logo", False)

    def get_favorited(self, obj):
        return obj.pk in set(self.context.get("favorite_ids", []))

    def get_parent_name(self, obj):
        return obj.parent.name if obj.parent else None

    def get_children(self, obj):
        return OrganizationListSerializer(obj.children.all(), many=True).data


class SidebarItemSerializer(serializers.ModelSerializer):
    count = serializers.SerializerMethodField()

    class Meta:
        model = SidebarItem
        fields = "__all__"

    def get_count(self, obj):
        counts = self.context.get("counts") or {}
        return counts.get(obj.ref)


class SidebarSectionSerializer(serializers.ModelSerializer):
    items = SidebarItemSerializer(many=True, read_only=True)

    class Meta:
        model = SidebarSection
        fields = ["id", "name", "order", "visible", "items"]


class ContentTypeField(serializers.Field):
    """Accepts a ContentType pk OR an 'app_label.model' string."""

    def to_internal_value(self, data):
        if isinstance(data, str) and "." in data:
            app_label, model = data.split(".", 1)
            try:
                return ContentType.objects.get(app_label=app_label, model=model)
            except ContentType.DoesNotExist:
                raise serializers.ValidationError("Unknown content type")
        try:
            return ContentType.objects.get(pk=int(data))
        except (ValueError, ContentType.DoesNotExist):
            raise serializers.ValidationError("Invalid content type")

    def to_representation(self, value):
        return value.pk


class RelatedItemSerializer(serializers.ModelSerializer):
    from_label = serializers.SerializerMethodField()
    to_label = serializers.SerializerMethodField()
    from_content_type = ContentTypeField()
    to_content_type = ContentTypeField()
    from_type = serializers.CharField(source="from_content_type.model", read_only=True)
    to_type = serializers.CharField(source="to_content_type.model", read_only=True)

    class Meta:
        model = RelatedItem
        fields = ["id", "organization", "from_content_type", "from_object_id", "from_type", "from_label",
                  "to_content_type", "to_object_id", "to_type", "to_label", "label", "notes", "created_at"]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if self.instance is not None:
            # Relationships cannot be re-parented between organizations.
            attrs.pop("organization", None)
        org = getattr(self.instance, "organization", None) or attrs.get("organization")
        if org is not None:
            for prefix in ("from", "to"):
                ct = attrs.get(f"{prefix}_content_type") or getattr(
                    self.instance, f"{prefix}_content_type", None
                )
                oid = attrs.get(f"{prefix}_object_id") or getattr(
                    self.instance, f"{prefix}_object_id", None
                )
                if not ct or not oid:
                    continue
                try:
                    obj = ct.get_object_for_this_type(pk=oid)
                except Exception:  # noqa: BLE001 - stale generic target
                    continue
                obj_org = getattr(obj, "organization_id", None)
                if obj_org is not None and obj_org != org.pk:
                    raise serializers.ValidationError(
                        {f"{prefix}_object_id": "Must belong to this organization."}
                    )
        return attrs

    def get_from_label(self, obj):
        return _object_label(obj.from_content_type, obj.from_object_id)

    def get_to_label(self, obj):
        return _object_label(obj.to_content_type, obj.to_object_id)


def _object_label(ct, oid):
    try:
        instance = ct.get_object_for_this_type(pk=oid)
    except Exception:
        return "(deleted)"
    return str(instance)


class UserFavoriteSerializer(serializers.ModelSerializer):
    organization_name = serializers.CharField(source="organization.name", read_only=True)
    organization_slug = serializers.CharField(source="organization.slug", read_only=True)
    has_logo = serializers.SerializerMethodField()

    class Meta:
        model = UserFavorite
        fields = ["id", "organization", "organization_name", "organization_slug", "has_logo", "created_at"]

    def get_has_logo(self, obj):
        return getattr(obj.organization, "_has_logo", False)


class RevisionSerializer(serializers.ModelSerializer):
    content_type = ContentTypeField()
    content_type_str = serializers.CharField(source="content_type.model", read_only=True)
    created_by_name = serializers.CharField(source="created_by.email", read_only=True, default="")
    object_label = serializers.SerializerMethodField()

    class Meta:
        model = Revision
        fields = [
            "id", "organization", "content_type", "content_type_str", "object_id",
            "object_label", "kind", "snapshot", "created_by", "created_by_name", "created_at",
        ]
        read_only_fields = fields

    def get_object_label(self, obj):
        try:
            return str(obj.content_type.get_object_for_this_type(pk=obj.object_id))[:200]
        except Exception:
            return ""

from rest_framework import serializers

from apps.vault.models import SafeShare, VaultItem, VaultItemRevision, Webhook


class _OrganizationImmutableMixin:
    """Keep `organization` writable on create but frozen on update.

    Re-parenting a vault item via PATCH would bypass target-org write checks.
    """

    def update(self, instance, validated_data):
        validated_data.pop("organization", None)
        return super().update(instance, validated_data)


class _OrganizationScopedFKValidationMixin:
    """Reject document/configuration links that belong to another tenant."""

    org_scoped_fk_fields: tuple[str, ...] = ()

    def _request_organization(self, attrs):
        # On update the organization field is frozen, so use the instance's
        # real organization rather than a caller-supplied replacement.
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
        if org is not None:
            for field in self.org_scoped_fk_fields:
                value = attrs.get(field, getattr(self.instance, field, None))
                if value is not None and getattr(value, "organization_id", None) != org.pk:
                    raise serializers.ValidationError({field: "Must belong to this organization."})
        return attrs


class VaultItemListSerializer(serializers.ModelSerializer):
    has_secret = serializers.BooleanField(read_only=True)
    has_otp = serializers.BooleanField(read_only=True)
    rotation_status = serializers.CharField(read_only=True)
    created_by_name = serializers.CharField(source="created_by.email", read_only=True, default="")
    document_title = serializers.CharField(source="document.title", read_only=True, default="")
    configuration_title = serializers.SerializerMethodField()

    class Meta:
        model = VaultItem
        fields = [
            "id", "organization", "title", "category", "username", "url", "notes",
            "document", "document_title", "configuration", "configuration_title",
            "has_secret", "has_otp", "password_changed_at",
            "rotation_period_days", "rotation_status", "archived",
            "created_at", "updated_at", "created_by", "created_by_name",
        ]

    def get_configuration_title(self, obj):
        if not obj.configuration_id:
            return ""
        return obj.configuration.display_name or obj.configuration.hostname


class VaultItemDetailSerializer(
    _OrganizationScopedFKValidationMixin, _OrganizationImmutableMixin, serializers.ModelSerializer
):
    org_scoped_fk_fields = ("document", "configuration")
    has_secret = serializers.BooleanField(read_only=True)
    has_otp = serializers.BooleanField(read_only=True)
    rotation_status = serializers.CharField(read_only=True)
    created_by_name = serializers.CharField(source="created_by.email", read_only=True, default="")
    document_title = serializers.CharField(source="document.title", read_only=True, default="")
    configuration_title = serializers.SerializerMethodField()

    class Meta:
        model = VaultItem
        fields = [
            "id", "organization", "title", "category", "username", "url", "notes",
            "document", "document_title", "configuration", "configuration_title",
            "has_secret", "has_otp", "password_changed_at", "rotation_period_days",
            "rotation_status", "archived", "created_at", "updated_at",
            "created_by", "created_by_name",
        ]

    def get_configuration_title(self, obj):
        if not obj.configuration_id:
            return ""
        return obj.configuration.display_name or obj.configuration.hostname


class SafeShareSerializer(serializers.ModelSerializer):
    item_title = serializers.CharField(source="item.title", read_only=True)
    is_valid = serializers.BooleanField(read_only=True)
    expires_at = serializers.DateTimeField(required=False, allow_null=True)
    token = serializers.SerializerMethodField()

    class Meta:
        model = SafeShare
        fields = ["id", "item", "item_title", "token", "expires_at", "max_views",
                  "views", "revoked", "is_valid", "created_by", "created_at"]
        # A share is permanently bound to the item it was created for. Allowing
        # `item` to change on update lets an editor re-point a link at another
        # tenant's secret (the public reveal endpoint trusts share.item).
        read_only_fields = ["item", "token", "views", "created_by", "created_at"]

    def get_token(self, obj):
        """Only expose the bearer token to its creator and administrators.

        Readers can see that a share exists, but a token is equivalent to the
        secret for the public reveal endpoint.
        """
        request = self.context.get("request")
        if request is None:
            return None
        user = getattr(request, "user", None)
        if not user or not user.is_authenticated:
            return None
        if user.is_administrator() or user.is_break_glass or obj.created_by_id == user.pk:
            return obj.token
        return None


class WebhookSerializer(serializers.ModelSerializer):
    has_secret = serializers.SerializerMethodField()

    class Meta:
        model = Webhook
        fields = ["id", "organization", "url", "events", "active", "has_secret",
                  "created_at", "last_fired_at", "last_status"]

    def get_has_secret(self, obj):
        return bool(obj.secret)


class VaultItemRevisionSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.email", read_only=True, default="")
    document_title = serializers.CharField(source="document.title", read_only=True, default="")
    configuration_title = serializers.SerializerMethodField()
    has_secret = serializers.SerializerMethodField()

    class Meta:
        model = VaultItemRevision
        fields = [
            "id", "item", "kind", "title", "category", "username", "url", "notes",
            "rotation_period_days", "document", "document_title",
            "configuration", "configuration_title", "password_changed_at",
            "has_secret", "created_by", "created_by_name", "created_at",
        ]

    def get_has_secret(self, obj):
        return bool(obj.secret)

    def get_configuration_title(self, obj):
        if not obj.configuration_id:
            return ""
        return obj.configuration.display_name or obj.configuration.hostname

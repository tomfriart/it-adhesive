from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django_otp.plugins.otp_totp.models import TOTPDevice
from rest_framework import serializers

from apps.accounts.models import MFABackupCode, Role, SecuritySettings, UserGroup
from apps.accounts.password_policy import record_password_change

User = get_user_model()


class MFASourceMixin:
    """Describe whether MFA is local, asserted by SSO, both, or absent."""

    mfa_source = serializers.SerializerMethodField()
    mfa_grace_until = serializers.SerializerMethodField()
    password_expired = serializers.SerializerMethodField()

    def get_mfa_grace_until(self, obj):
        from apps.accounts.security import mfa_grace_until

        return mfa_grace_until(obj)

    def get_password_expired(self, obj):
        from apps.accounts.password_policy import password_expired

        return password_expired(obj)

    def get_mfa_source(self, obj):
        local = bool(obj.mfa_enabled)
        sso = bool(obj.sso_mfa_verified_at)
        if local and sso:
            return "local+sso"
        if local:
            return "local"
        if sso:
            return "sso"
        return "none"


class UserSerializer(MFASourceMixin, serializers.ModelSerializer):
    """Self-service serializer. Privileged fields are read-only — role changes,
    activation and MFA toggles go through the admin endpoints only."""

    capabilities = serializers.SerializerMethodField()
    organization_ids = serializers.SerializerMethodField()
    mfa_source = serializers.SerializerMethodField()
    mfa_required = serializers.SerializerMethodField()
    mfa_setup_required = serializers.SerializerMethodField()
    mfa_grace_until = serializers.SerializerMethodField()
    password_expired = serializers.SerializerMethodField()
    has_usable_password = serializers.SerializerMethodField()
    sso_linked = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id", "email", "username", "display_name", "first_name", "last_name",
            "role", "is_break_glass", "mfa_enabled", "mfa_policy",
            "sso_mfa_verified_at", "mfa_source", "mfa_required",
            "mfa_setup_required", "mfa_grace_until", "password_expired",
            "has_usable_password", "sso_linked", "phone", "title",
            "is_active", "last_login", "must_change_password", "capabilities",
            "organization_ids",
        ]
        read_only_fields = [
            "is_break_glass", "last_login", "must_change_password",
            "role", "is_active", "mfa_enabled", "mfa_policy",
            "sso_mfa_verified_at", "mfa_source", "mfa_required",
            "mfa_setup_required", "mfa_grace_until", "password_expired",
            "has_usable_password", "sso_linked", "organization_ids",
        ]

    def get_mfa_required(self, obj):
        from apps.accounts.security import mfa_required_for

        return mfa_required_for(obj)

    def get_mfa_setup_required(self, obj):
        from apps.accounts.security import mfa_setup_required_for

        return mfa_setup_required_for(obj)

    def get_has_usable_password(self, obj):
        return obj.has_usable_password()

    def get_sso_linked(self, obj):
        return obj.oidc_identities.exists()

    def get_capabilities(self, obj):
        caps = obj.effective_capabilities()
        return ["*"] if "*" in caps else sorted(caps)

    def get_organization_ids(self, instance):
        # Admins = all organizations (null); others get their assigned ids.
        # Exposed on the list serializer too — the admin edit modal seeds its
        # org checkboxes from this field, and a missing field used to collapse
        # to [] and wipe memberships on save.
        if instance.is_administrator():
            return None
        from apps.accounts.models import OrganizationMembership

        return sorted(
            set(OrganizationMembership.objects.filter(user=instance).values_list("organization_id", flat=True))
        )


class UserAdminSerializer(MFASourceMixin, serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, allow_blank=True)
    username = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    capabilities = serializers.SerializerMethodField()
    mfa_source = serializers.SerializerMethodField()
    mfa_required = serializers.SerializerMethodField()
    mfa_setup_required = serializers.SerializerMethodField()
    mfa_grace_until = serializers.SerializerMethodField()
    password_expired = serializers.SerializerMethodField()
    has_usable_password = serializers.SerializerMethodField()
    sso_linked = serializers.SerializerMethodField()
    organization_ids = serializers.ListField(
        child=serializers.IntegerField(), required=False, write_only=True
    )

    class Meta:
        model = User
        fields = [
            "id", "email", "username", "display_name", "first_name", "last_name",
            "role", "password", "is_active", "mfa_enabled", "mfa_policy",
            "sso_mfa_verified_at", "mfa_source", "mfa_required",
            "mfa_setup_required", "mfa_grace_until", "password_expired",
            "has_usable_password", "sso_linked", "phone", "title",
            "must_change_password", "capabilities", "organization_ids",
            "is_break_glass", "last_login",
        ]
        read_only_fields = [
            "must_change_password", "is_break_glass", "last_login",
            "sso_mfa_verified_at", "mfa_source", "mfa_required",
            "mfa_setup_required", "mfa_grace_until", "password_expired",
            "has_usable_password", "sso_linked",
        ]

    def get_mfa_required(self, obj):
        from apps.accounts.security import mfa_required_for

        return mfa_required_for(obj)

    def get_mfa_setup_required(self, obj):
        from apps.accounts.security import mfa_setup_required_for

        return mfa_setup_required_for(obj)

    def get_has_usable_password(self, obj):
        return obj.has_usable_password()

    def get_sso_linked(self, obj):
        return obj.oidc_identities.exists()

    def get_capabilities(self, obj):
        caps = obj.effective_capabilities()
        return ["*"] if "*" in caps else sorted(caps)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # Admins = all organizations (null); others get their assigned ids.
        if instance.is_administrator():
            data["organization_ids"] = None
        else:
            from apps.accounts.models import OrganizationMembership

            data["organization_ids"] = sorted(
                set(OrganizationMembership.objects.filter(user=instance).values_list("organization_id", flat=True))
            )
        return data

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if self.instance is not None and "mfa_policy" in attrs:
            if self.instance.is_break_glass:
                raise serializers.ValidationError(
                    {"mfa_policy": "Break-glass accounts are exempt from local MFA policy."}
                )
            # A user with no usable password cannot use local password login;
            # MFA for SSO-only users is enforced by the identity provider.
            if not self.instance.has_usable_password() and not attrs.get("password"):
                raise serializers.ValidationError(
                    {"mfa_policy": "Local MFA policy only applies to users with a local password."}
                )
        return attrs

    def validate_role(self, value):
        if value not in Role.values:
            raise serializers.ValidationError("Invalid role")
        request = self.context.get("request")
        if request and request.user.is_authenticated and not request.user.is_administrator():
            if value == Role.ADMINISTRATOR and not request.user.is_break_glass:
                raise serializers.ValidationError("Only administrators can grant this role")
        return value

    def create(self, validated_data):
        password = validated_data.pop("password", "")
        username = (validated_data.pop("username", "") or validated_data.get("email", "").split("@")[0])
        validated_data["username"] = username
        org_ids = validated_data.pop("organization_ids", None)
        user = User(**validated_data)
        if password:
            try:
                validate_password(password, user=user)
            except DjangoValidationError as exc:
                raise serializers.ValidationError({"password": list(exc.messages)})
            user.set_password(password)
            record_password_change(user)
        else:
            # Invite flow: no password yet — user must set one via reset.
            user.set_unusable_password()
            user.must_change_password = True
        user.save()
        if org_ids is not None:
            self._set_memberships(user, org_ids)
        return user

    def update(self, instance, validated_data):
        password = validated_data.pop("password", None)
        username = validated_data.pop("username", None)
        org_ids = validated_data.pop("organization_ids", None)
        for k, v in validated_data.items():
            setattr(instance, k, v)
        if username:
            instance.username = username
        if password:
            try:
                validate_password(password, user=instance)
            except DjangoValidationError as exc:
                raise serializers.ValidationError({"password": list(exc.messages)})
            previous_hash = instance.password
            instance.set_password(password)
            record_password_change(instance, previous_hash)
        instance.save()
        if org_ids is not None:
            self._set_memberships(instance, org_ids)
        return instance

    @staticmethod
    def _set_memberships(user, org_ids):
        """Replace the user's direct organization memberships."""
        from apps.accounts.models import OrganizationMembership

        wanted = {int(i) for i in org_ids or []}
        existing = OrganizationMembership.objects.filter(user=user)
        current = set(existing.values_list("organization_id", flat=True))
        existing.filter(organization_id__in=current - wanted).delete()
        for oid in wanted - current:
            OrganizationMembership.objects.create(user=user, organization_id=oid)


class UserGroupSerializer(serializers.ModelSerializer):
    members = UserSerializer(many=True, read_only=True)
    member_ids = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.all(), many=True, write_only=True, source="members", required=False
    )

    class Meta:
        model = UserGroup
        fields = ["id", "name", "description", "capabilities", "members", "member_ids"]

    def validate_capabilities(self, value):
        if not isinstance(value, list) or not all(isinstance(c, str) for c in value):
            raise serializers.ValidationError("Must be a list of capability strings.")
        return value


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(trim_whitespace=False, write_only=True)

    def validate(self, attrs):
        user = authenticate(
            request=self.context.get("request"),
            username=attrs["email"],
            password=attrs["password"],
        )
        if not user:
            raise serializers.ValidationError("Invalid email or password")
        if not user.is_active:
            raise serializers.ValidationError("Account is disabled")
        attrs["user"] = user
        return attrs


class MfaVerifySerializer(serializers.Serializer):
    otp = serializers.CharField(required=False, allow_blank=True)
    backup_code = serializers.CharField(required=False, allow_blank=True)

    def validate(self, attrs):
        pending_id = self.context.get("pending_user_id")
        if not pending_id:
            raise serializers.ValidationError("No MFA challenge pending")
        try:
            user = User.objects.get(pk=pending_id, is_active=True)
        except User.DoesNotExist:
            raise serializers.ValidationError("Invalid MFA challenge")

        otp = (attrs.get("otp") or "").strip()
        backup_code = (attrs.get("backup_code") or "").strip().replace(" ", "")

        if backup_code:
            if not MFABackupCode.consume(user, backup_code):
                raise serializers.ValidationError("Invalid backup code")
        elif otp:
            devices = TOTPDevice.objects.filter(user=user, confirmed=True)
            if not devices.exists():
                raise serializers.ValidationError("MFA is not set up for this account")
            if not any(device.verify_token(otp) for device in devices):
                raise serializers.ValidationError("Invalid authentication code")
        else:
            raise serializers.ValidationError("Provide an authentication code or backup code")

        attrs["user"] = user
        return attrs


class TotpSetupSerializer(serializers.Serializer):
    otp = serializers.CharField()

    def validate(self, attrs):
        request = self.context["request"]
        user = self.context.get("user") or request.user
        device = TOTPDevice.objects.filter(user=user, confirmed=False).first()
        if not device:
            raise serializers.ValidationError("No pending MFA setup. Request a new QR code first.")
        if not device.verify_token(attrs["otp"]):
            raise serializers.ValidationError("Invalid code. Scan the QR and try again.")
        # Keep a single active TOTP device per user
        TOTPDevice.objects.filter(user=user, confirmed=True).exclude(pk=device.pk).delete()
        device.confirmed = True
        device.save(update_fields=["confirmed"])
        user.mfa_enabled = True
        user.save(update_fields=["mfa_enabled"])
        backup_codes = MFABackupCode.generate(user)
        return {"backup_codes": backup_codes}


class SecurityPolicySerializer(serializers.ModelSerializer):
    """Validated platform authentication policy."""

    class Meta:
        model = SecuritySettings
        fields = [
            "require_local_mfa", "require_admin_mfa", "mfa_grace_days",
            "password_min_length", "password_require_upper",
            "password_require_lower", "password_require_number",
            "password_require_symbol", "password_block_common",
            "password_history_count", "password_max_age_days",
            "lockout_enabled", "lockout_max_failures",
            "lockout_window_minutes", "lockout_minutes",
            "session_idle_hours", "session_absolute_hours", "updated_at",
        ]
        read_only_fields = ["updated_at"]
        extra_kwargs = {
            "password_min_length": {"min_value": 8, "max_value": 64},
            "password_history_count": {"min_value": 0, "max_value": 24},
            "password_max_age_days": {"min_value": 0, "max_value": 3650},
            "mfa_grace_days": {"min_value": 0, "max_value": 90},
            "lockout_max_failures": {"min_value": 3, "max_value": 100},
            "lockout_window_minutes": {"min_value": 5, "max_value": 1440},
            "lockout_minutes": {"min_value": 5, "max_value": 1440},
            "session_idle_hours": {"min_value": 1, "max_value": 168},
            "session_absolute_hours": {"min_value": 0, "max_value": 8760},
        }

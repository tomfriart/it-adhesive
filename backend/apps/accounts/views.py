from django.conf import settings
from django.contrib.auth import get_user_model, update_session_auth_hash
from django.contrib.auth import logout as django_logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.http import JsonResponse
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django_otp.plugins.otp_totp.models import TOTPDevice
from rest_framework import status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts import oidc as oidc_service
from apps.accounts.middleware import enforce_local_password_allowed
from apps.accounts.models import (
    MFABackupCode,
    OidcBackchannelSession,
    OidcIdentity,
    OidcRoleClaim,
    Role,
    UserGroup,
)
from apps.accounts.password_policy import mark_password_expired, record_password_change
from apps.accounts.security import (
    clear_failures,
    is_locked,
    mfa_setup_required_for,
    record_failure,
)
from apps.accounts.sessions import (
    delete_session_record,
    establish_session,
    revoke_user_sessions,
)
from apps.accounts.serializers import (
    LoginSerializer,
    MfaVerifySerializer,
    TotpSetupSerializer,
    UserAdminSerializer,
    UserGroupSerializer,
    UserSerializer,
)
from apps.activity.models import log_action

User = get_user_model()


def _client_ip(request):
    from apps.core.request import client_ip

    return client_ip(request)


_SENSITIVE_AUDIT_FIELDS = {
    "password",
    "current_password",
    "new_password",
    "secret",
    "client_secret",
    "token",
    "otp_seed",
    "api_key",
}


def _redact_changes(data) -> dict:
    """Never persist plaintext credentials in the audit trail."""
    return {
        key: ("<redacted>" if key in _SENSITIVE_AUDIT_FIELDS else str(value))
        for key, value in (data or {}).items()
    }


MFA_SETUP_PENDING_TTL = 15 * 60


def _mfa_setup_user(request):
    """Resolve the user for setup/confirm.

    Returns (user, pending). `pending` means the user authenticated with a
    password but must enrol before receiving an application session.
    """
    if request.user.is_authenticated:
        return request.user, False
    pending_id = request.session.get("mfa_setup_pending_user_id")
    pending_ts = request.session.get("mfa_setup_pending_ts")
    if not pending_id or not pending_ts:
        raise PermissionDenied("MFA setup is not available. Sign in again.")
    try:
        age = __import__("time").time() - float(pending_ts)
    except (TypeError, ValueError):
        age = None
    if age is None or age > MFA_SETUP_PENDING_TTL:
        request.session.pop("mfa_setup_pending_user_id", None)
        request.session.pop("mfa_setup_pending_ts", None)
        raise PermissionDenied("MFA setup session expired. Sign in again.")
    user = User.objects.filter(pk=pending_id, is_active=True).first()
    if user is None:
        raise PermissionDenied("MFA setup is not available. Sign in again.")
    return user, True


def _user_payload(user):
    cfg = oidc_service.get_config()
    return {
        "user": UserSerializer(user).data,
        "oidc": {
            "configured": cfg.configured,
            "enforced": cfg.enforce_sso,
            "button_label": cfg.button_label,
        },
        "break_glass_path": settings.BREAK_GLASS_PATH if user.is_break_glass or user.is_superuser else None,
    }


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def csrf(request):
    return JsonResponse({"ok": True})


@method_decorator(csrf_protect, name="dispatch")
class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = "login"

    def post(self, request):
        email = str(request.data.get("email") or "").strip().lower()
        if email and is_locked("login", email):
            log_action("auth.login_locked", ip=_client_ip(request), changes={"email": email[:255]})
            return Response(
                {"detail": "Too many sign-in attempts. Try again later."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        serializer = LoginSerializer(data=request.data, context={"request": request})
        try:
            serializer.is_valid(raise_exception=True)
        except ValidationError:
            if email:
                record_failure("login", email)
            raise
        user = serializer.validated_data["user"]

        try:
            enforce_local_password_allowed(user)
        except Exception as exc:
            log_action(
                "auth.password_blocked_sso_enforced",
                user=user,
                ip=_client_ip(request),
                changes={"email": user.email},
            )
            return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)

        from apps.governance.ip_allowlist import allowed_for_user

        if not allowed_for_user(user, _client_ip(request)):
            log_action(
                "auth.ip_blocked",
                user=user,
                ip=_client_ip(request),
                changes={"stage": "login"},
            )
            return Response(
                {"detail": "Your IP is not on the allowlist."},
                status=status.HTTP_403_FORBIDDEN,
            )

        clear_failures("login", email or user.email)
        mark_password_expired(user)

        if user.mfa_enabled and not user.is_break_glass:
            request.session.flush()
            request.session.create()
            request.session["mfa_pending_user_id"] = user.pk
            request.session["mfa_pending_ts"] = str(__import__("time").time())
            return Response({"requires_mfa": True})

        if mfa_setup_required_for(user):
            request.session.flush()
            request.session.create()
            request.session["mfa_setup_pending_user_id"] = user.pk
            request.session["mfa_setup_pending_ts"] = str(__import__("time").time())
            log_action("auth.mfa_setup_required", user=user, ip=_client_ip(request))
            return Response({"requires_mfa_setup": True})

        establish_session(request, user)
        user.last_login_ip = _client_ip(request)
        user.save(update_fields=["last_login_ip"])
        log_action("auth.login", user=user, ip=_client_ip(request))
        return Response(_user_payload(user))


class MfaVerifyView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = "mfa"

    def post(self, request):
        pending = request.session.get("mfa_pending_user_id")
        # Challenges expire: without this the pending state lives for the full
        # (sliding) session lifetime and 6-digit codes are brute-forceable.
        pending_ts = request.session.get("mfa_pending_ts")
        if pending and pending_ts:
            try:
                age = __import__("time").time() - float(pending_ts)
            except (TypeError, ValueError):
                age = None
            if age is None or age > 600:
                request.session.pop("mfa_pending_user_id", None)
                request.session.pop("mfa_pending_ts", None)
                return Response({"detail": "MFA challenge expired. Sign in again."}, status=400)
        if pending and is_locked("mfa", pending):
            return Response(
                {"detail": "Too many verification attempts. Try again later."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        serializer = MfaVerifySerializer(data=request.data, context={"request": request, "pending_user_id": pending})
        try:
            serializer.is_valid(raise_exception=True)
        except ValidationError:
            if pending:
                record_failure("mfa", pending)
            raise
        user = serializer.validated_data["user"]
        from apps.governance.ip_allowlist import allowed_for_user

        if not allowed_for_user(user, _client_ip(request)):
            log_action(
                "auth.ip_blocked",
                user=user,
                ip=_client_ip(request),
                changes={"stage": "mfa"},
            )
            return Response(
                {"detail": "Your IP is not on the allowlist."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if pending:
            clear_failures("mfa", pending)
        request.session.pop("mfa_pending_user_id", None)
        request.session.pop("mfa_pending_ts", None)
        establish_session(request, user)
        user.last_login_ip = _client_ip(request)
        user.save(update_fields=["last_login_ip"])
        log_action("auth.login_mfa", user=user, ip=_client_ip(request))
        return Response(_user_payload(user))


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        key = request.session.session_key
        log_action("auth.logout", user=user, ip=_client_ip(request))
        django_logout(request)
        delete_session_record(key)
        return Response({"ok": True})


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(_user_payload(request.user))

    def patch(self, request):
        user = request.user
        allowed = {"display_name", "first_name", "last_name", "phone", "title"}
        updated = []
        for field in allowed:
            if field in request.data:
                setattr(user, field, request.data[field])
                updated.append(field)
        if updated:
            user.save(update_fields=updated)
        return Response(UserSerializer(user).data)

    def put(self, request):
        """Self-service password change (also clears must_change_password)."""
        user = request.user
        current = request.data.get("current_password") or ""
        new_password = request.data.get("new_password") or ""
        try:
            validate_password(new_password, user=user)
        except DjangoValidationError as exc:
            raise ValidationError({"new_password": list(exc.messages)})
        # Break-glass, SSO (unusable pw), and forced-change users can set without current.
        if user.has_usable_password() and not user.is_break_glass and not user.must_change_password:
            if not user.check_password(current):
                raise ValidationError({"current_password": "Current password is incorrect."})
        previous_hash = user.password
        user.set_password(new_password)
        record_password_change(user, previous_hash)
        user.must_change_password = False
        user.save(update_fields=["password", "must_change_password", "password_changed_at"])
        # Keep the current session valid after rotating the password hash; other
        # sessions are invalidated by Django's session auth hash check.
        update_session_auth_hash(request, user)
        revoke_user_sessions(user, except_key=request.session.session_key)
        log_action("auth.password_changed", user=user, ip=_client_ip(request))
        return Response({"ok": True, "detail": "Password changed."})


@method_decorator(csrf_protect, name="dispatch")
class MfaSetupView(APIView):
    """Start TOTP enrolment: returns a fresh unconfirmed device + otpauth URL."""

    permission_classes = [AllowAny]
    throttle_scope = "mfa"

    def post(self, request):
        user, _pending = _mfa_setup_user(request)
        if user.is_break_glass:
            return Response({"detail": "Break-glass accounts use local-only auth."}, status=400)
        TOTPDevice.objects.filter(user=user, confirmed=False).delete()
        device = TOTPDevice.objects.create(user=user, confirmed=False)
        import base64
        from urllib.parse import quote

        secret_b32 = base64.b32encode(device.bin_key).decode()
        label = quote(f"IT-Adhesive ({user.email})")
        otpauth = f"otpauth://totp/{label}?secret={secret_b32}&issuer=IT-Adhesive&digits={device.digits}&period={device.step}"
        return Response({"secret": secret_b32, "otpauth_url": otpauth, "device_id": device.pk})


@method_decorator(csrf_protect, name="dispatch")
class MfaConfirmView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = "mfa"

    def post(self, request):
        user, pending = _mfa_setup_user(request)
        serializer = TotpSetupSerializer(data=request.data, context={"request": request, "user": user})
        serializer.is_valid(raise_exception=True)
        payload = {"backup_codes": serializer.validated_data["backup_codes"]}
        if pending:
            request.session.pop("mfa_setup_pending_user_id", None)
            request.session.pop("mfa_setup_pending_ts", None)
            establish_session(request, user)
            user.last_login_ip = _client_ip(request)
            user.save(update_fields=["last_login_ip"])
            log_action("auth.login_mfa_setup", user=user, ip=_client_ip(request))
            payload["session"] = _user_payload(user)
        else:
            log_action("auth.mfa_enabled", user=user, ip=_client_ip(request))
        return Response(payload)


class MfaDisableView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        if not user.mfa_enabled:
            return Response({"detail": "MFA is not enabled."}, status=400)
        otp = (request.data.get("otp") or "").strip()
        backup_code = (request.data.get("backup_code") or "").strip().replace(" ", "")
        device = TOTPDevice.objects.filter(user=user, confirmed=True).first()
        ok = False
        if backup_code:
            ok = MFABackupCode.consume(user, backup_code)
        elif otp and device:
            ok = device.verify_token(otp)
        if not ok:
            return Response({"detail": "Verification failed"}, status=400)
        TOTPDevice.objects.filter(user=user).delete()
        user.mfa_enabled = False
        user.save(update_fields=["mfa_enabled"])
        log_action("auth.mfa_disabled", user=user, ip=_client_ip(request))
        return Response({"ok": True})


# ---------------------------------------------------------------- OIDC views


def _oidc_public_state():
    cfg = oidc_service.get_config()
    return {
        "configured": cfg.configured,
        "enforced": cfg.enforce_sso,
        "button_label": cfg.button_label,
    }


@api_view(["GET"])
@permission_classes([AllowAny])
def oidc_public_config(request):
    return Response(_oidc_public_state())


@api_view(["GET"])
@permission_classes([AllowAny])
def oidc_login(request):
    try:
        return oidc_service.start_login(request)
    except oidc_service.OidcError as exc:
        return Response({"detail": str(exc)}, status=exc.status_code)


@api_view(["GET"])
@permission_classes([AllowAny])
def oidc_callback(request):
    from urllib.parse import urlencode

    from django.http import HttpResponseRedirect

    error = request.GET.get("error")
    if error:
        params = urlencode({"error": request.GET.get("error_description") or error})
        return HttpResponseRedirect(f"/login?{params}")
    code = request.GET.get("code")
    state = request.GET.get("state")
    if not code or not state:
        return HttpResponseRedirect("/login?error=missing_code")
    try:
        user, claims, assurance = oidc_service.complete_login(request, code, state)
    except oidc_service.OidcError as exc:
        log_action("auth.oidc_failed", ip=_client_ip(request), changes={"error": str(exc)})
        code = "mfa_required" if "MFA is required" in str(exc) else exc.status_code
        return HttpResponseRedirect(f"/login?error={code}")
    request.session["oidc_last_id_token"] = claims.get("id_token", "")
    log_action(
        "auth.oidc_login",
        user=user,
        ip=_client_ip(request),
        changes={
            "sub": claims.get("sub"),
            "mfa": assurance["asserted"],
            "amr": assurance["amr"],
            "acr": assurance["acr"],
            "auth_time": assurance["auth_time"].isoformat() if assurance["auth_time"] else None,
        },
    )
    if not assurance["asserted"]:
        log_action(
            "auth.oidc_mfa_missing",
            user=user,
            ip=_client_ip(request),
            changes={"amr": assurance["amr"], "acr": assurance["acr"]},
        )
    return HttpResponseRedirect("/")


class OidcLogoutView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        end_url = oidc_service.rp_initiated_logout_url(request)
        key = request.session.session_key
        django_logout(request)
        delete_session_record(key)
        return Response({"ok": True, "redirect": end_url})


@api_view(["POST"])
@permission_classes([AllowAny])
def oidc_backchannel_logout(request):
    cfg = oidc_service.get_config()
    if not cfg.configured or not cfg.backchannel_logout:
        return Response({"detail": "Back-channel logout is not enabled"}, status=404)
    logout_token = request.data.get("logout_token") or request.POST.get("logout_token")
    if not logout_token:
        return Response({"detail": "Missing logout_token"}, status=400)
    try:
        claims = oidc_service.validate_logout_token(cfg, logout_token)
    except oidc_service.OidcError as exc:
        return Response({"detail": str(exc)}, status=exc.status_code)

    sub = claims.get("sub") or ""
    sid = str(claims.get("sid", ""))
    sessions = OidcBackchannelSession.objects.filter(user__oidc_identities__sub=sub, user__oidc_identities__issuer=cfg.issuer.rstrip("/"))
    if sid:
        by_sid = OidcBackchannelSession.objects.filter(sid=sid)
        sessions = by_sid if by_sid.exists() else sessions

    from django.contrib.sessions.models import Session

    from apps.accounts.models import UserSession

    for rec in sessions.select_related("user"):
        Session.objects.filter(session_key=rec.session_key).delete()
        UserSession.objects.filter(session_key=rec.session_key).delete()
        log_action("auth.oidc_backchannel_logout", user=rec.user, ip=_client_ip(request), changes={"sub": sub})
        rec.delete()
    return Response({"ok": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def oidc_unlink(request):
    identity = OidcIdentity.objects.filter(user=request.user).first()
    if not identity:
        return Response({"detail": "No linked identity"}, status=404)
    local_usable = request.user.has_usable_password()
    if not local_usable:
        return Response({"detail": "Set a local password before unlinking SSO"}, status=400)
    identity.delete()
    remaining = (
        OidcIdentity.objects.filter(user=request.user, last_mfa_at__isnull=False)
        .order_by("-last_mfa_at")
        .first()
    )
    request.user.sso_mfa_verified_at = remaining.last_mfa_at if remaining else None
    request.user.save(update_fields=["sso_mfa_verified_at"])
    log_action("auth.oidc_unlinked", user=request.user, ip=_client_ip(request))
    return Response({"ok": True})


# ------------------------------------------------------------- admin: SSO cfg


class OidcConfigView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not request.user.can("admin.settings") and not request.user.is_break_glass:
            return Response({"detail": "Not allowed."}, status=403)
        cfg = oidc_service.get_config()
        return Response(
            {
                "issuer": cfg.issuer,
                "client_id": cfg.client_id,
                "scopes": cfg.scopes,
                "enforce_sso": cfg.enforce_sso,
                "backchannel_logout": cfg.backchannel_logout,
                "jit_provision": cfg.jit_provision,
                "default_role": cfg.default_role,
                "claim_map": cfg.claim_map,
                "button_label": cfg.button_label,
                "trusted_origins": cfg.trusted_origins,
                "has_secret": bool(cfg.encrypted_client_secret),
                "redirect_uri": cfg.redirect_uri,
                "redirect_uri_effective": oidc_service.effective_redirect_uri(cfg),
                "configured": cfg.configured,
                "break_glass_path": settings.BREAK_GLASS_PATH,
            }
        )

    def put(self, request):
        if not request.user.can("admin.settings") and not request.user.is_break_glass:
            return Response({"detail": "Not allowed."}, status=403)
        cfg = oidc_service.get_config()
        data = request.data
        cfg.issuer = (data.get("issuer") or "").strip().rstrip("/")
        cfg.client_id = (data.get("client_id") or "").strip()
        cfg.redirect_uri = (data.get("redirect_uri") or "").strip().rstrip("/")
        if "client_secret" in data and data.get("client_secret"):
            cfg.set_client_secret(data["client_secret"])
        cfg.scopes = data.get("scopes") or "openid profile email"
        cfg.enforce_sso = bool(data.get("enforce_sso"))
        cfg.backchannel_logout = bool(data.get("backchannel_logout"))
        cfg.jit_provision = bool(data.get("jit_provision", True))
        default_role = data.get("default_role") or Role.READER
        if default_role not in Role.values:
            return Response({"detail": f"default_role must be one of: {', '.join(Role.values)}."}, status=400)
        cfg.default_role = default_role
        cfg.claim_map = data.get("claim_map") or {}
        cfg.button_label = data.get("button_label") or "Sign in with SSO"
        cfg.trusted_origins = data.get("trusted_origins") or ""
        cfg.save()
        from apps.core.csrf import invalidate_trusted_origins_cache

        invalidate_trusted_origins_cache()
        log_action(
            "admin.oidc_config_updated",
            user=request.user,
            ip=_client_ip(request),
            changes={"issuer": cfg.issuer, "enforce_sso": cfg.enforce_sso},
        )
        return Response({"ok": True, "configured": cfg.configured})

class OidcConfigTestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not request.user.can("admin.settings") and not request.user.is_break_glass:
            return Response(status=403)
        cfg = oidc_service.get_config()
        if not cfg.configured:
            return Response({"detail": "Not configured"}, status=400)
        try:
            disc = oidc_service.discover(cfg.issuer)
        except oidc_service.OidcError as exc:
            return Response({"ok": False, "detail": str(exc)}, status=502)
        try:
            oidc_service._jwks(disc, cfg)
        except oidc_service.OidcError as exc:
            return Response({"ok": False, "detail": str(exc)}, status=502)
        return Response(
            {
                "ok": True,
                "authorization_endpoint": disc.get("authorization_endpoint"),
                "token_endpoint": disc.get("token_endpoint"),
                "end_session_endpoint": disc.get("end_session_endpoint"),
                "jwks_uri": disc.get("jwks_uri"),
            }
        )


class OidcRoleClaimViewSet(viewsets.ModelViewSet):
    serializer_class = None
    permission_classes = [IsAuthenticated]
    pagination_class = None

    @staticmethod
    def _require_admin_settings(user):
        if not user.can("admin.settings") and not user.is_break_glass:
            raise PermissionDenied("Not allowed.")

    def get_queryset(self):
        if not self.request.user.can("admin.settings") and not self.request.user.is_break_glass:
            return OidcRoleClaim.objects.none()
        return OidcRoleClaim.objects.all()

    def list(self, request, *args, **kwargs):
        return Response(
            [{"id": m.pk, "claim_value": m.claim_value, "role": m.role} for m in self.get_queryset()]
        )

    def create(self, request, *args, **kwargs):
        self._require_admin_settings(request.user)
        claim_value = (request.data.get("claim_value") or "").strip()
        role = request.data.get("role")
        if not claim_value:
            return Response({"claim_value": "Required."}, status=400)
        if role not in Role.values:
            return Response({"role": f"Must be one of: {', '.join(Role.values)}."}, status=400)
        mapper = OidcRoleClaim.objects.update_or_create(
            claim_value=claim_value, defaults={"role": role}
        )[0]
        return Response({"id": mapper.pk, "claim_value": mapper.claim_value, "role": mapper.role})

    def update(self, request, pk=None, *args, **kwargs):
        self._require_admin_settings(request.user)
        mapper = self.get_object()
        role = request.data.get("role", mapper.role)
        if role not in Role.values:
            return Response({"role": f"Must be one of: {', '.join(Role.values)}."}, status=400)
        mapper.claim_value = request.data.get("claim_value", mapper.claim_value)
        mapper.role = role
        mapper.save()
        return Response({"id": mapper.pk, "claim_value": mapper.claim_value, "role": mapper.role})

    def destroy(self, request, pk=None):
        self._require_admin_settings(request.user)
        OidcRoleClaim.objects.filter(pk=pk).delete()
        return Response({"ok": True})


# ------------------------------------------------------------- user admin


class UserViewSet(viewsets.ModelViewSet):
    queryset = User.objects.all().order_by("email")
    pagination_class = None

    def get_serializer_class(self):
        if self.request.user.is_authenticated and (
            self.request.user.can("user.invite") or self.request.user.is_break_glass
        ):
            return UserAdminSerializer
        return UserSerializer

    def get_queryset(self):
        user = self.request.user
        if user.is_authenticated and (user.can("user.invite") or user.is_break_glass):
            return User.objects.all().order_by("email")
        return User.objects.filter(pk=user.pk)

    def create(self, request, *args, **kwargs):
        if not (request.user.can("user.invite") or request.user.is_break_glass):
            raise PermissionDenied("Not allowed.")
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        user = serializer.save()
        log_action("admin.user_created", user=self.request.user, object_type="user", object_id=user.pk, object_label=user.email, ip=_client_ip(self.request))

    def perform_update(self, serializer):
        target = self.get_object()
        actor = self.request.user
        role = serializer.validated_data.get("role", target.role)
        is_active = serializer.validated_data.get("is_active", target.is_active)
        # Admins cannot strip their own admin role or deactivate themselves.
        if target.pk == actor.pk:
            if role != Role.ADMINISTRATOR:
                raise ValidationError("You cannot change your own administrator role.")
            if not is_active:
                raise ValidationError("You cannot deactivate your own account.")
        # Removing the last active administrator would lock everyone out.
        losing_admin = target.role == Role.ADMINISTRATOR and target.is_active and (role != Role.ADMINISTRATOR or not is_active)
        if losing_admin and not User.objects.exclude(pk=target.pk).filter(role=Role.ADMINISTRATOR, is_active=True).exists():
            raise ValidationError("This is the last active administrator; promote another admin first.")
        user = serializer.save()
        log_action(
            "admin.user_updated", user=actor, object_type="user", object_id=user.pk, object_label=user.email,
            changes=_redact_changes(serializer.validated_data), ip=_client_ip(self.request),
        )

    def perform_destroy(self, instance):
        actor = self.request.user
        if instance.pk == actor.pk:
            raise ValidationError("You cannot delete your own account.")
        if instance.is_break_glass:
            raise ValidationError("The break-glass account cannot be deleted.")
        if instance.role == Role.ADMINISTRATOR and instance.is_active and not User.objects.exclude(
            pk=instance.pk
        ).filter(role=Role.ADMINISTRATOR, is_active=True).exists():
            raise ValidationError("This is the last active administrator; promote another admin first.")
        log_action("admin.user_deleted", user=actor, object_type="user", object_id=instance.pk, object_label=instance.email, ip=_client_ip(self.request))
        instance.delete()

    @action(detail=True, methods=["post"])
    def reset_password(self, request, pk=None):
        """Admin sets/rotates a user's password. Returns a one-time temp password.

        Self-service resets require the current password.
        """
        target = self.get_object()
        if target.pk == request.user.pk and not (request.user.can("user.invite") or request.user.is_break_glass):
            current = request.data.get("current_password") or ""
            if not target.has_usable_password() or not target.check_password(current):
                raise ValidationError({"current_password": "Current password is incorrect."})
        elif not (request.user.can("user.invite") or request.user.is_break_glass):
            raise PermissionDenied("Not allowed.")
        if target.is_break_glass and target.pk != request.user.pk:
            raise ValidationError("The break-glass account password is managed locally.")
        import secrets as _secrets
        import string as _string

        alphabet = _string.ascii_letters + _string.digits + "!@#$%^&*"
        temp = request.data.get("password") or "".join(_secrets.choice(alphabet) for _ in range(14))
        try:
            validate_password(temp, user=target)
        except DjangoValidationError as exc:
            raise ValidationError({"password": list(exc.messages)})
        previous_hash = target.password
        target.set_password(temp)
        record_password_change(target, previous_hash)
        target.must_change_password = True
        target.save(update_fields=["password", "must_change_password", "password_changed_at"])
        revoke_user_sessions(target, except_key=request.session.session_key)
        log_action("admin.password_reset", user=request.user, object_type="user", object_id=target.pk,
                   object_label=target.email, ip=_client_ip(request))
        return Response({"detail": "Password reset. Communicate the temporary password securely; the user must change it at next login.", "password": temp})

    @action(detail=True, methods=["post"])
    def reset_mfa(self, request, pk=None):
        """Lockout recovery: clears all MFA devices/backup codes for a user.

        Self-service is intentionally blocked — use the MFA settings flow
        (which requires a live OTP/backup code) to disable your own MFA.
        """
        target = self.get_object()
        if target.pk == request.user.pk and not (request.user.can("user.invite") or request.user.is_break_glass):
            raise PermissionDenied("Use the MFA settings flow to disable MFA on your own account.")
        if not (request.user.can("user.invite") or request.user.is_break_glass):
            raise PermissionDenied("Not allowed.")
        if target.is_break_glass:
            raise ValidationError("Break-glass accounts do not use MFA.")
        devices = TOTPDevice.objects.filter(user=target).count()
        TOTPDevice.objects.filter(user=target).delete()
        codes = MFABackupCode.objects.filter(user=target).count()
        MFABackupCode.objects.filter(user=target).delete()
        target.mfa_enabled = False
        target.save(update_fields=["mfa_enabled"])
        log_action("admin.mfa_reset", user=request.user, object_type="user", object_id=target.pk,
                   object_label=target.email,
                   changes={"devices_removed": str(devices), "backup_codes_removed": str(codes)},
                   ip=_client_ip(request))
        return Response({"detail": f"MFA reset ({devices} device(s), {codes} backup code(s) removed).", "ok": True})


class UserGroupViewSet(viewsets.ModelViewSet):
    serializer_class = UserGroupSerializer
    queryset = UserGroup.objects.all()
    pagination_class = None

    def get_queryset(self):
        if not self.request.user.can("user.invite") and not self.request.user.is_break_glass:
            return UserGroup.objects.none()
        return UserGroup.objects.all()

    def create(self, request, *args, **kwargs):
        if not (request.user.can("user.invite") or request.user.is_break_glass):
            raise PermissionDenied("Not allowed.")
        return super().create(request, *args, **kwargs)

    def destroy(self, request, pk=None):
        if not (request.user.can("user.invite") or request.user.is_break_glass):
            raise PermissionDenied("Not allowed.")
        return super().destroy(request, pk=pk)

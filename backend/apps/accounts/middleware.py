"""Authentication policy middleware (local password / SSO enforcement)."""

from django.conf import settings


class OidcEnforced(Exception):
    pass


def _is_enforced():
    from apps.accounts.models import OidcConfig

    cfg = OidcConfig.objects.filter(issuer__gt="").first()
    if cfg and cfg.enforce_sso:
        return True
    return bool(settings.OIDC_ENFORCE and settings.OIDC_ISSUER)


class LocalPasswordPolicyMiddleware:
    """Converts OidcEnforced raised by password login into a 403 JSON response."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)


def enforce_local_password_allowed(user):
    if _is_enforced() and not (user and getattr(user, "is_break_glass", False)):
        raise OidcEnforced(
            "Single sign-on is enforced for this account. "
            "Break-glass administrators can use the local login URL."
        )


class MfaPolicyMiddleware:
    """Block app APIs for authenticated users who must enrol in local MFA.

    The browser is redirected by /api/auth/me, but this ensures an existing
    session cannot bypass the policy by calling APIs directly.
    """

    ALLOWED_PREFIXES = (
        "/api/auth/me",
        "/api/auth/mfa/setup",
        "/api/auth/mfa/confirm",
        "/api/auth/mfa/disable",
        "/api/auth/logout",
        "/api/auth/csrf",
    )

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = getattr(request, "user", None)
        if user and user.is_authenticated:
            from apps.accounts.security import mfa_setup_required_for

            if mfa_setup_required_for(user):
                path = request.path
                if not any(path == prefix or path.startswith(prefix + "/") for prefix in self.ALLOWED_PREFIXES):
                    from django.http import JsonResponse

                    return JsonResponse(
                        {
                            "detail": "MFA setup is required before using the application.",
                            "code": "mfa_setup_required",
                        },
                        status=403,
                    )
        return self.get_response(request)


class MustChangePasswordMiddleware:
    """Block app APIs until an admin-reset/invited user changes their password."""

    ALLOWED_PREFIXES = (
        "/api/auth/me",
        "/api/auth/csrf",
        "/api/auth/logout",
        "/api/auth/mfa/setup",
        "/api/auth/mfa/confirm",
        "/api/auth/mfa/disable",
    )

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = getattr(request, "user", None)
        if user and user.is_authenticated and user.must_change_password:
            path = request.path
            if not any(path == prefix or path.startswith(prefix + "/") for prefix in self.ALLOWED_PREFIXES):
                from django.http import JsonResponse

                return JsonResponse(
                    {
                        "detail": "You must change your password before using the application.",
                        "code": "password_change_required",
                    },
                    status=403,
                )
        return self.get_response(request)

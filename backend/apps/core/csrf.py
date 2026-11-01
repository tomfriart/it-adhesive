"""CSRF middleware honoring admin-configured trusted origins.

Django's stock CsrfViewMiddleware freezes CSRF_TRUSTED_ORIGINS into cached
properties at process start, so origins added in the SSO admin panel never
take effect. This subclass resolves the origin set at request time from
settings + the OidcConfig row. No process-level caching is used on purpose:
gunicorn runs several workers and a cache would keep stale origins alive on
peers after an admin save — one small indexed query per unsafe request is the
correct trade-off here.
"""
from collections import defaultdict
from urllib.parse import urlparse

from django.conf import settings
from django.middleware.csrf import CsrfViewMiddleware

try:
    from rest_framework.authentication import SessionAuthentication as BaseAuthenticationMixin
except Exception:  # pragma: no cover — DRF always present in this project
    BaseAuthenticationMixin = object


def _normalize(raw: str) -> str:
    origin = (raw or "").strip().rstrip("/")
    if origin and "://" not in origin:
        origin = "https://" + origin
    return origin


def invalidate_trusted_origins_cache():
    """Kept for call-site compatibility; origins are read live so nothing to clear."""


def get_trusted_origins() -> list[str]:
    """settings.CSRF_TRUSTED_ORIGINS (env) + PUBLIC_BASE_URL + admin-configured DB origins."""
    origins: list[str] = [o for o in (settings.CSRF_TRUSTED_ORIGINS or []) if o]

    base = _normalize(getattr(settings, "PUBLIC_BASE_URL", "") or "")
    if base and base not in origins:
        origins.append(base)

    try:
        from apps.accounts.models import OidcConfig

        cfg = OidcConfig.objects.order_by("id").first()
        raw = (cfg.trusted_origins or "") if cfg else ""
    except Exception:  # noqa: BLE001 — DB may be unavailable during early boot
        raw = ""

    for part in raw.replace("\n", ",").split(","):
        origin = _normalize(part)
        if origin and origin not in origins:
            origins.append(origin)

    return origins


class TrustedOriginsCsrfMiddleware(CsrfViewMiddleware):
    """Stock CSRF middleware with runtime-resolved trusted origins."""

    @property
    def csrf_trusted_origins_hosts(self):
        return [urlparse(origin).netloc.lstrip("*") for origin in get_trusted_origins()]

    @property
    def allowed_origins_exact(self):
        return {origin for origin in get_trusted_origins() if "*" not in origin}

    @property
    def allowed_origin_subdomains(self):
        allowed = defaultdict(list)
        for parsed in (urlparse(origin) for origin in get_trusted_origins() if "*" in origin):
            allowed[parsed.scheme].append(parsed.netloc.lstrip("*"))
        return allowed


class TrustedOriginsCsrfCheck(TrustedOriginsCsrfMiddleware):
    """Like DRF's internal CSRFCheck: reports the failure reason instead of a response."""

    def _reject(self, request, reason):
        return reason


def csrf_failure(request, reason=""):
    """Return a JSON CSRF error so API clients can refresh and retry."""
    from django.http import JsonResponse

    return JsonResponse({"detail": f"CSRF Failed: {reason}"}, status=403)


class TrustedSessionAuthentication(BaseAuthenticationMixin):
    """SessionAuthentication whose CSRF origin check honors admin-configured origins.

    DRF's stock SessionAuthentication builds CSRFCheck from Django's stock
    CsrfViewMiddleware, which only knows settings.CSRF_TRUSTED_ORIGINS frozen at
    process start — bypassing TrustedOriginsCsrfMiddleware entirely.
    """

    def enforce_csrf(self, request):
        def dummy_get_response(request):  # pragma: no cover
            return None

        check = TrustedOriginsCsrfCheck(dummy_get_response)
        check.process_request(request)  # populates CSRF_COOKIE for process_view
        reason = check.process_view(request, None, (), {})
        if reason:
            from rest_framework.exceptions import PermissionDenied

            raise PermissionDenied(f"CSRF Failed: {reason}")

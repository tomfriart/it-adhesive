"""Optional Sentry integration, enabled only when SENTRY_DSN is set."""

import logging
from typing import Any

logger = logging.getLogger(__name__)

SENSITIVE_KEYS = {
    "password",
    "current_password",
    "new_password",
    "secret",
    "otp",
    "backup_code",
    "token",
    "client_secret",
    "authorization",
    "cookie",
}


def _scrub(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: "[Filtered]" if str(key).lower() in SENSITIVE_KEYS else _scrub(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_scrub(item) for item in value]
    return value


def before_send(event: dict, hint: dict) -> dict | None:
    request = event.get("request")
    if isinstance(request, dict):
        # Bodies can contain vault plaintext and document HTML; never ship them.
        request.pop("data", None)
        request.pop("cookies", None)
        request.pop("query_string", None)
    return _scrub(event)


def init_sentry() -> None:
    from django.conf import settings

    dsn = getattr(settings, "SENTRY_DSN", "")
    if not dsn:
        return
    try:
        import sentry_sdk
        from sentry_sdk.integrations.django import DjangoIntegration
    except ImportError:  # pragma: no cover - optional dependency
        logger.warning("SENTRY_DSN is set but sentry-sdk is not installed; skipping Sentry.")
        return

    sentry_sdk.init(
        dsn=dsn,
        release=getattr(settings, "GIT_SHA", "unknown"),
        environment=getattr(settings, "SENTRY_ENVIRONMENT", "production"),
        integrations=[DjangoIntegration()],
        traces_sample_rate=float(getattr(settings, "SENTRY_TRACES_SAMPLE_RATE", 0) or 0),
        send_default_pii=False,
        max_request_body_size="never",
        before_send=before_send,
    )

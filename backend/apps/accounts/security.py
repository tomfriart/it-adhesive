"""Per-account login/MFA failure throttling.

The IP-scoped DRF throttles remain in place; this adds a per-account backoff so
distributed credential stuffing against one account is still slowed down. State
lives in the shared cache (Redis) and is keyed by a hash, not the raw email.
"""

import hashlib

from django.core.cache import cache

from apps.accounts.models import MfaPolicy, SecuritySettings

MAX_FAILURES = 10
FAILURE_WINDOW_SECONDS = 15 * 60
LOCK_SECONDS = 15 * 60


def _digest(value) -> str:
    return hashlib.sha256(str(value).encode("utf-8")).hexdigest()[:32]


def _failure_key(kind: str, value) -> str:
    return f"auth:fail:{kind}:{_digest(value)}"


def _lock_key(kind: str, value) -> str:
    return f"auth:lock:{kind}:{_digest(value)}"


def is_locked(kind: str, value) -> bool:
    return bool(cache.get(_lock_key(kind, value)))


def record_failure(kind: str, value) -> int:
    key = _failure_key(kind, value)
    try:
        count = cache.incr(key)
    except ValueError:
        cache.set(key, 1, FAILURE_WINDOW_SECONDS)
        count = 1
    if count >= MAX_FAILURES:
        cache.set(_lock_key(kind, value), 1, LOCK_SECONDS)
        cache.delete(key)
    return count


def clear_failures(kind: str, value) -> None:
    cache.delete(_failure_key(kind, value))
    cache.delete(_lock_key(kind, value))


def mfa_required_for(user) -> bool:
    """Whether the platform policy requires this user to have MFA configured.

    SSO MFA satisfies the inherited policy for users who also have a local
    password; an explicit per-user `required` override ignores that and forces
    local TOTP.
    """
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if user.is_break_glass:
        return False
    if not user.has_usable_password():
        return False
    if user.mfa_policy == MfaPolicy.EXEMPT:
        return False
    if user.mfa_policy == MfaPolicy.REQUIRED:
        return True
    if not SecuritySettings.get_solo().require_local_mfa:
        return False
    # Inherit: a recorded SSO MFA assertion is enough for users who also have
    # a local password.
    return not bool(user.sso_mfa_verified_at)


def mfa_setup_required_for(user) -> bool:
    return mfa_required_for(user) and not user.mfa_enabled

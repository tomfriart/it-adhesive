"""Per-account login/MFA failure throttling and platform MFA policy.

The IP-scoped DRF throttles remain in place; this adds a per-account backoff so
distributed credential stuffing against one account is still slowed down. State
lives in the shared cache (Redis) and is keyed by a hash, not the raw email.
"""

import hashlib
from datetime import timedelta

from django.core.cache import cache
from django.utils import timezone

from apps.accounts.models import MfaPolicy, SecuritySettings

DEFAULT_MAX_FAILURES = 10
DEFAULT_FAILURE_WINDOW_SECONDS = 15 * 60
DEFAULT_LOCK_SECONDS = 15 * 60


def _policy() -> SecuritySettings | None:
    try:
        return SecuritySettings.get_solo()
    except Exception:
        return None


def _digest(value) -> str:
    return hashlib.sha256(str(value).encode("utf-8")).hexdigest()[:32]


def _failure_key(kind: str, value) -> str:
    return f"auth:fail:{kind}:{_digest(value)}"


def _lock_key(kind: str, value) -> str:
    return f"auth:lock:{kind}:{_digest(value)}"


def lockout_config() -> dict:
    policy = _policy()
    return {
        "enabled": getattr(policy, "lockout_enabled", True) if policy else True,
        "max_failures": max(1, getattr(policy, "lockout_max_failures", DEFAULT_MAX_FAILURES) if policy else DEFAULT_MAX_FAILURES),
        "window_seconds": max(60, (getattr(policy, "lockout_window_minutes", 15) if policy else 15) * 60),
        "lock_seconds": max(60, (getattr(policy, "lockout_minutes", 15) if policy else 15) * 60),
    }


def is_locked(kind: str, value) -> bool:
    if not lockout_config()["enabled"]:
        return False
    return bool(cache.get(_lock_key(kind, value)))


def record_failure(kind: str, value) -> int:
    config = lockout_config()
    if not config["enabled"]:
        return 0
    key = _failure_key(kind, value)
    try:
        count = cache.incr(key)
    except ValueError:
        cache.set(key, 1, config["window_seconds"])
        count = 1
    if count >= config["max_failures"]:
        cache.set(_lock_key(kind, value), 1, config["lock_seconds"])
        cache.delete(key)
    return count


def clear_failures(kind: str, value) -> None:
    cache.delete(_failure_key(kind, value))
    cache.delete(_lock_key(kind, value))


def mfa_grace_until(user, policy=None):
    """When a local user's MFA grace window ends, or None when not applicable."""
    policy = policy or _policy()
    days = int(getattr(policy, "mfa_grace_days", 0) if policy else 0)
    if not user or days <= 0 or not getattr(user, "created_at", None):
        return None
    return user.created_at + timedelta(days=days)


def mfa_required_for(user) -> bool:
    """Whether the platform policy requires this user to have MFA configured.

    Local TOTP policy only applies to users with a local password. SSO-only users
    are managed by the identity provider and are never asked to enrol here. A
    recorded SSO MFA assertion satisfies the inherited and administrator policy
    for users who also have a local password. Break-glass accounts are exempt.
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
    policy = _policy()
    required = bool(
        (policy and policy.require_local_mfa)
        or (policy and policy.require_admin_mfa and user.is_administrator())
    )
    if not required:
        return False
    grace_until = mfa_grace_until(user)
    if grace_until and grace_until > timezone.now():
        return False
    return not bool(user.sso_mfa_verified_at)


def mfa_setup_required_for(user) -> bool:
    return mfa_required_for(user) and not user.mfa_enabled


def sso_mfa_required_for(user, asserted: bool) -> bool:
    """True when an SSO login must be refused because admin MFA was not asserted.

    The platform does not manage SSO credentials or enrolment; it only enforces
    that the identity provider asserted an MFA method for administrator logins.
    """
    if not user or user.is_break_glass:
        return False
    policy = _policy()
    return bool(policy and policy.require_admin_mfa and user.is_administrator() and not asserted)

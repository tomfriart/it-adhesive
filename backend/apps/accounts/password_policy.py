"""Local password policy: validation, history and expiry."""

from datetime import timedelta

from django.contrib.auth.hashers import check_password
from django.contrib.auth.password_validation import CommonPasswordValidator
from django.core.exceptions import ValidationError
from django.utils import timezone

from apps.accounts.models import PasswordHistory, SecuritySettings

HARD_MIN_LENGTH = 8


def get_policy() -> SecuritySettings | None:
    """Return the singleton, tolerating a not-yet-migrated database."""
    try:
        return SecuritySettings.get_solo()
    except Exception:
        return None


def _setting(policy: SecuritySettings | None, name: str, default):
    return getattr(policy, name, default) if policy is not None else default


class PlatformPasswordValidator:
    """Validates local passwords against the configurable platform policy.

    SSO-only accounts never call this with a user because they have an unusable
    password and cannot use the local password flow.
    """

    def validate(self, password, user=None):
        policy = get_policy()
        errors: list[str] = []

        minimum = max(HARD_MIN_LENGTH, int(_setting(policy, "password_min_length", 12)))
        if len(password) < minimum:
            errors.append(f"This password must contain at least {minimum} characters.")

        required = []
        if _setting(policy, "password_require_upper", False):
            required.append(("uppercase letter", any(c.isupper() for c in password)))
        if _setting(policy, "password_require_lower", False):
            required.append(("lowercase letter", any(c.islower() for c in password)))
        if _setting(policy, "password_require_number", False):
            required.append(("number", any(c.isdigit() for c in password)))
        if _setting(policy, "password_require_symbol", False):
            required.append(
                ("symbol", any(not c.isalnum() and not c.isspace() for c in password))
            )
        for label, present in required:
            if not present:
                errors.append(f"This password must contain at least one {label}.")

        if _setting(policy, "password_block_common", True):
            try:
                CommonPasswordValidator().validate(password, user)
            except ValidationError as exc:
                errors.extend(exc.messages)

        if user is not None and getattr(user, "pk", None):
            current = getattr(user, "password", "") or ""
            if current and not current.startswith("!") and check_password(password, current):
                errors.append("You cannot reuse your current password.")
            history_count = int(_setting(policy, "password_history_count", 5))
            if history_count > 0:
                for entry in PasswordHistory.objects.filter(user=user).order_by("-created_at")[:history_count]:
                    if check_password(password, entry.password_hash):
                        errors.append(
                            f"You cannot reuse any of your last {history_count} passwords."
                        )
                        break

        if errors:
            raise ValidationError(errors)

    def get_help_text(self):
        policy = get_policy()
        minimum = max(HARD_MIN_LENGTH, int(_setting(policy, "password_min_length", 12)))
        return f"Your password must contain at least {minimum} characters."


def record_password_change(user, previous_hash: str = "") -> None:
    """Record the previous hash and update the change timestamp.

    Callers still save the user; this helper only writes history rows and sets
    the in-memory timestamp.
    """
    policy = get_policy()
    history_count = int(_setting(policy, "password_history_count", 5))
    if previous_hash and not previous_hash.startswith("!") and history_count > 0:
        PasswordHistory.objects.create(user=user, password_hash=previous_hash)
        keep = list(
            PasswordHistory.objects.filter(user=user)
            .order_by("-created_at")
            .values_list("id", flat=True)[:history_count]
        )
        PasswordHistory.objects.filter(user=user).exclude(id__in=keep).delete()
    user.password_changed_at = timezone.now()


def password_expired(user, policy=None) -> bool:
    policy = policy or get_policy()
    if policy is None or not user or not user.has_usable_password():
        return False
    max_age = int(_setting(policy, "password_max_age_days", 0))
    if max_age <= 0 or not user.password_changed_at:
        return False
    return user.password_changed_at + timedelta(days=max_age) <= timezone.now()


def mark_password_expired(user) -> bool:
    """Force a change when the password has aged out. Returns True if changed."""
    if user.must_change_password or not password_expired(user):
        return False
    user.must_change_password = True
    user.save(update_fields=["must_change_password"])
    return True

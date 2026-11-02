"""Platform session establishment, tracking and enforcement."""

from datetime import datetime, timedelta

from django.contrib.auth import login as django_login
from django.contrib.auth import logout as django_logout
from django.http import JsonResponse
from django.utils import timezone

from apps.accounts.models import SecuritySettings, UserSession
from apps.core.request import client_ip


def _policy() -> SecuritySettings | None:
    try:
        return SecuritySettings.get_solo()
    except Exception:
        return None


def parse_user_agent(user_agent: str) -> tuple[str, str]:
    """Best-effort browser and OS labels for the active-session list."""
    ua = user_agent or ""
    browser = "Browser"
    if "Edg/" in ua:
        browser = "Edge"
    elif "OPR/" in ua or "Opera" in ua:
        browser = "Opera"
    elif "Chrome/" in ua or "CriOS/" in ua:
        browser = "Chrome"
    elif "Firefox/" in ua or "FxiOS/" in ua:
        browser = "Firefox"
    elif "Safari/" in ua:
        browser = "Safari"

    os_name = "Unknown"
    if "iPhone" in ua or "iPad" in ua:
        os_name = "iOS"
    elif "Android" in ua:
        os_name = "Android"
    elif "Windows" in ua:
        os_name = "Windows"
    elif "Mac OS X" in ua or "Macintosh" in ua:
        os_name = "macOS"
    elif "Linux" in ua:
        os_name = "Linux"
    return browser, os_name


def establish_session(request, user) -> None:
    """Log the user in and apply the platform session policy."""
    django_login(request, user)
    policy = _policy()
    idle_hours = max(1, int(getattr(policy, "session_idle_hours", 12) if policy else 12))
    request.session.set_expiry(idle_hours * 3600)
    now = timezone.now()
    request.session["auth_started_at"] = now.isoformat()
    request.session["session_version"] = user.session_version
    request.session["session_seen_ts"] = now.timestamp()

    key = request.session.session_key
    if not key:
        request.session.save()
        key = request.session.session_key
    user_agent = (request.META.get("HTTP_USER_AGENT") or "")[:512]
    browser, os_name = parse_user_agent(user_agent)
    UserSession.objects.update_or_create(
        session_key=key,
        defaults={
            "user": user,
            "ip": client_ip(request),
            "user_agent": user_agent,
            "browser": browser,
            "os": os_name,
            "expires_at": request.session.get_expiry_date(),
            "revoked_at": None,
        },
    )


def delete_session_record(session_key: str | None) -> None:
    if session_key:
        UserSession.objects.filter(session_key=session_key).delete()


def revoke_session_record(session_key: str) -> None:
    """Mark a platform session revoked; middleware rejects it on the next request."""
    UserSession.objects.filter(session_key=session_key).update(revoked_at=timezone.now())


def revoke_user_sessions(user, except_key: str | None = None) -> int:
    """Terminate all platform sessions for a user, optionally keeping one."""
    return (
        UserSession.objects.filter(user=user, revoked_at__isnull=True)
        .exclude(session_key=except_key or "")
        .update(revoked_at=timezone.now())
    )


def update_last_seen(request) -> None:
    """Refresh the session registry, at most once every five minutes."""
    key = request.session.session_key
    if not key:
        return
    now = timezone.now()
    last = request.session.get("session_seen_ts")
    try:
        fresh = last is not None and now.timestamp() - float(last) < 300
    except (TypeError, ValueError):
        fresh = False
    if fresh:
        return
    request.session["session_seen_ts"] = now.timestamp()
    UserSession.objects.filter(session_key=key).update(
        last_seen_at=now,
        expires_at=request.session.get_expiry_date(),
    )


def _expired_json(detail: str, code: str) -> JsonResponse:
    return JsonResponse({"detail": detail, "code": code}, status=401)


class SessionPolicyMiddleware:
    """Enforce absolute lifetime and global session revocation."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = getattr(request, "user", None)
        if user and user.is_authenticated:
            key = request.session.session_key
            if key:
                revoked = (
                    UserSession.objects.filter(session_key=key)
                    .values_list("revoked_at", flat=True)
                    .first()
                )
                if revoked is not None:
                    django_logout(request)
                    delete_session_record(key)
                    return _expired_json("Your session was revoked.", "session_revoked")

            version = request.session.get("session_version")
            if version is None:
                # Sessions created before this policy existed are adopted once.
                request.session["session_version"] = user.session_version
            elif version != user.session_version:
                key = request.session.session_key
                django_logout(request)
                delete_session_record(key)
                return _expired_json("Your session was signed out.", "session_revoked")

            started = request.session.get("auth_started_at")
            if not started:
                request.session["auth_started_at"] = timezone.now().isoformat()
            else:
                policy = _policy()
                absolute_hours = int(getattr(policy, "session_absolute_hours", 0) if policy else 0)
                if absolute_hours > 0:
                    try:
                        started_at = datetime.fromisoformat(started)
                    except (TypeError, ValueError):
                        started_at = timezone.now()
                    if timezone.now() - started_at >= timedelta(hours=absolute_hours):
                        key = request.session.session_key
                        django_logout(request)
                        delete_session_record(key)
                        return _expired_json("Your session has expired.", "session_expired")

            update_last_seen(request)
        return self.get_response(request)

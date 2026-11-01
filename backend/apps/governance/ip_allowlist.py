"""Per-organization IP allowlist evaluation.

The allowlist is stored per organization. A user is subject to the entries of
the organizations they belong to (not every organization on the platform), so
one tenant's policy cannot lock out another tenant's users. Administrators and
the break-glass account remain exempt for lockout recovery.
"""

import ipaddress

from apps.governance.models import IpAllowlistEntry


def entries_for_user(user):
    """Active allowlist entries that apply to this user, or an empty queryset."""
    if not user or not getattr(user, "is_authenticated", False):
        return IpAllowlistEntry.objects.none()
    if user.is_administrator() or user.is_break_glass or user.is_superuser:
        return IpAllowlistEntry.objects.none()
    orgs = user.accessible_org_ids()
    if orgs is None:
        return IpAllowlistEntry.objects.none()
    if not orgs:
        return IpAllowlistEntry.objects.none()
    return IpAllowlistEntry.objects.filter(active=True, organization_id__in=orgs)


def allowed_for_user(user, ip: str | None) -> bool:
    """True when no applicable allowlist exists, or the IP matches one entry."""
    entries = entries_for_user(user)
    if not entries.exists():
        return True
    if not ip:
        # No usable address (e.g. a direct test client); do not lock the account.
        return True
    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return True
    for entry in entries:
        try:
            if address in ipaddress.ip_network(entry.cidr, strict=False):
                return True
        except ValueError:
            continue
    return False

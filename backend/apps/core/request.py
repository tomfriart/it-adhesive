"""Client IP extraction for audit logs and rate limiting.

The app runs behind one or more reverse proxies (the frontend nginx, then
Pangolin/Traefik and optionally another edge). Forwarded headers are only
meaningful when the immediate peer is a proxy we trust. Otherwise any client
could claim an arbitrary ``X-Real-IP`` / ``X-Forwarded-For`` and bypass
per-IP throttles or IP allowlists.

``DJANGO_TRUSTED_PROXY_CIDRS`` (`settings.TRUSTED_PROXY_CIDRS`) lists the
networks whose forwarded headers are accepted. When ``REMOTE_ADDR`` is not in
that set, the headers are ignored and the direct peer is returned.

When the peer is trusted:

1. ``X-Real-IP`` wins. The frontend nginx sets it from ``$remote_addr`` after
   its own real-IP resolution, so it is the client address (not the proxy).
2. Otherwise walk ``X-Forwarded-For`` right-to-left and return the first
   address that is not itself a trusted proxy. This skips client-supplied
   entries and works across multiple proxy hops.
3. Fall back to ``REMOTE_ADDR``.
"""

import ipaddress
from functools import lru_cache

from django.conf import settings


def _parse(value: str | None):
    if not value:
        return None
    try:
        return ipaddress.ip_address(value.strip())
    except ValueError:
        return None


@lru_cache(maxsize=16)
def _trusted_networks(raw: tuple[str, ...]):
    networks = []
    for cidr in raw:
        try:
            networks.append(ipaddress.ip_network(cidr, strict=False))
        except ValueError:
            continue
    return tuple(networks)


def _trusted_proxy_cidrs() -> tuple[str, ...]:
    raw = getattr(settings, "TRUSTED_PROXY_CIDRS", ())
    if isinstance(raw, str):
        raw = raw.split(",")
    return tuple(str(cidr).strip() for cidr in raw if str(cidr).strip())


def _is_trusted_proxy(address) -> bool:
    if address is None:
        return False
    for network in _trusted_networks(_trusted_proxy_cidrs()):
        if address.version == network.version and address in network:
            return True
    return False


def client_ip(request) -> str:
    remote = (request.META.get("REMOTE_ADDR") or "").strip()
    if not _is_trusted_proxy(_parse(remote)):
        # Direct client, or a peer we do not trust: never use forwarded headers.
        return remote

    real = _parse(request.META.get("HTTP_X_REAL_IP"))
    if real is not None:
        return str(real)

    forwarded = request.META.get("HTTP_X_FORWARDED_FOR") or ""
    for candidate in reversed([part.strip() for part in forwarded.split(",") if part.strip()]):
        address = _parse(candidate)
        if address is not None and not _is_trusted_proxy(address):
            return str(address)

    return remote

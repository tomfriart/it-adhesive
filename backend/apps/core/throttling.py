from rest_framework.throttling import ScopedRateThrottle


class ClientIPScopedRateThrottle(ScopedRateThrottle):
    """Scoped throttle keyed on the real client IP.

    ``apps.core.request.client_ip`` resolves the address from forwarded headers
    only when the immediate peer is in ``DJANGO_TRUSTED_PROXY_CIDRS``; direct
    clients keep their ``REMOTE_ADDR``. Without this, every user behind the
    reverse proxy would share one bucket.
    """

    def get_ident(self, request):
        from apps.core.request import client_ip

        return client_ip(request) or super().get_ident(request)

"""Core scheduled jobs (run by the django-q worker)."""

from django.core.cache import cache
from django.utils import timezone

from apps.core.health import WORKER_HEARTBEAT_KEY, WORKER_HEARTBEAT_TIMEOUT


def worker_heartbeat():
    """Prove the qcluster worker is alive; /api/healthz reads this key."""
    cache.set(WORKER_HEARTBEAT_KEY, timezone.now().isoformat(), timeout=WORKER_HEARTBEAT_TIMEOUT)

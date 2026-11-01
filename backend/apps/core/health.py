"""Liveness/readiness checks used by /api/healthz and the worker heartbeat."""

import time
import uuid
from datetime import datetime

from django.conf import settings
from django.core.cache import cache
from django.db import connection
from django.utils import timezone

WORKER_HEARTBEAT_KEY = "worker:heartbeat"
WORKER_HEARTBEAT_TIMEOUT = 300
WORKER_STALE_AFTER_SECONDS = 180

_STARTED_AT = time.monotonic()


def check_database() -> dict:
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
        return {"status": "ok"}
    except Exception as exc:  # noqa: BLE001 - health checks must never raise
        return {"status": "error", "detail": type(exc).__name__}


def check_cache() -> dict:
    # A unique key per probe avoids a stale/racing key when several workers run
    # their first health check at the same time after a deploy.
    key = f"health:probe:{uuid.uuid4().hex}"
    try:
        cache.set(key, "ok", timeout=10)
        if cache.get(key) != "ok":
            return {"status": "error", "detail": "cache read did not return the probe value"}
        return {"status": "ok"}
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "detail": type(exc).__name__}
    finally:
        try:
            cache.delete(key)
        except Exception:  # noqa: BLE001
            pass


def check_worker() -> dict:
    try:
        raw = cache.get(WORKER_HEARTBEAT_KEY)
    except Exception as exc:  # noqa: BLE001
        return {"status": "unknown", "detail": type(exc).__name__}
    if not raw:
        return {"status": "unknown", "detail": "no heartbeat recorded yet"}
    try:
        beat = datetime.fromisoformat(str(raw))
        if timezone.is_naive(beat):
            beat = timezone.make_aware(beat, timezone.get_current_timezone())
        age = max(0, int((timezone.now() - beat).total_seconds()))
    except (TypeError, ValueError):
        return {"status": "unknown", "detail": "malformed heartbeat"}
    if age <= WORKER_STALE_AFTER_SECONDS:
        return {"status": "ok", "age_seconds": age}
    return {"status": "stale", "age_seconds": age}


def health_report() -> tuple[dict, int]:
    checks = {
        "database": check_database(),
        "cache": check_cache(),
        "worker": check_worker(),
    }
    critical_ok = checks["database"]["status"] == "ok" and checks["cache"]["status"] == "ok"
    worker_ok = checks["worker"]["status"] == "ok"
    if not critical_ok:
        status = "error"
    elif not worker_ok:
        status = "degraded"
    else:
        status = "ok"

    payload = {
        "status": status,
        "checks": checks,
        "version": getattr(settings, "APP_VERSION", "0.0.0"),
        "commit": getattr(settings, "GIT_SHA", "unknown"),
        "uptime_seconds": int(time.monotonic() - getattr(settings, "PROCESS_STARTED_AT", _STARTED_AT)),
    }
    return payload, (200 if critical_ok else 503)

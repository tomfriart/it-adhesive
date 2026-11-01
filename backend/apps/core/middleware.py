"""Request-scoped context: correlation IDs, request timing, slow-query logging."""

import logging
import re
import time
import uuid
from contextlib import contextmanager
from contextvars import ContextVar

from django.conf import settings
from django.db import connection

request_id_var: ContextVar[str] = ContextVar("request_id", default="-")

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
logger = logging.getLogger("itadhesive.request")
sql_logger = logging.getLogger("itadhesive.sql")


class RequestIDLogFilter(logging.Filter):
    """Attach the current request id to every log record."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get("-")
        return True


@contextmanager
def _timed_queries(threshold_ms: int):
    """Wrap DB execution for the current thread while a request is handled."""
    if threshold_ms <= 0:
        yield
        return

    def wrapper(execute, sql, params, many, context):
        started = time.perf_counter()
        try:
            return execute(sql, params, many, context)
        finally:
            elapsed_ms = (time.perf_counter() - started) * 1000
            if elapsed_ms >= threshold_ms:
                sql_logger.warning(
                    "slow query %.1fms: %s",
                    elapsed_ms,
                    " ".join(str(sql).split())[:2000],
                )

    with connection.execute_wrapper(wrapper):
        yield


class RequestContextMiddleware:
    """Correlate logs, echo ``X-Request-ID``, and flag slow requests/queries.

    ``SLOW_REQUEST_MS`` (default 1000) and ``SLOW_QUERY_MS`` (default 0/off)
    control when warnings are emitted. Health checks are excluded so they do
    not fill the logs.
    """

    def __init__(self, get_response):
        self.get_response = get_response
        self.slow_request_ms = int(getattr(settings, "SLOW_REQUEST_MS", 1000) or 0)
        self.slow_query_ms = int(getattr(settings, "SLOW_QUERY_MS", 0) or 0)

    def __call__(self, request):
        incoming = (request.headers.get("X-Request-ID") or "").strip()
        request_id = incoming if _REQUEST_ID_RE.fullmatch(incoming) else uuid.uuid4().hex
        token = request_id_var.set(request_id)
        request.request_id = request_id

        started = time.perf_counter()
        try:
            with _timed_queries(self.slow_query_ms):
                response = self.get_response(request)
        finally:
            elapsed_ms = (time.perf_counter() - started) * 1000
            path = request.path
            if (
                self.slow_request_ms > 0
                and elapsed_ms >= self.slow_request_ms
                and path != "/api/healthz"
            ):
                logger.warning(
                    "slow request %.1fms %s %s status=%s user=%s",
                    elapsed_ms,
                    request.method,
                    path,
                    getattr(response, "status_code", "error") if "response" in locals() else "error",
                    getattr(getattr(request, "user", None), "pk", None),
                )
            request_id_var.reset(token)

        response["X-Request-ID"] = request_id
        return response

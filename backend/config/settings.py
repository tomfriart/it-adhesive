import os
import time
from pathlib import Path

PROCESS_STARTED_AT = time.monotonic()

BASE_DIR = Path(__file__).resolve().parent.parent


def env_bool(name: str, default: str = "false") -> bool:
    return os.environ.get(name, default).strip().lower() in {"1", "true", "yes", "on"}


def env_int(name: str, default: int = 0) -> int:
    try:
        return int(os.environ.get(name, str(default)) or default)
    except (TypeError, ValueError):
        return default


def env_float(name: str, default: float = 0.0) -> float:
    try:
        return float(os.environ.get(name, str(default)) or default)
    except (TypeError, ValueError):
        return default


SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "insecure-dev-key-change-me")
DEBUG = env_bool("DJANGO_DEBUG", "false")
ALLOWED_HOSTS = [
    h.strip()
    for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
    if h.strip()
]
CSRF_TRUSTED_ORIGINS = [
    o.strip() for o in os.environ.get("DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:8080,http://localhost").split(",")
    if o.strip()
]
CSRF_FAILURE_VIEW = "apps.core.csrf.csrf_failure"

# Networks allowed to supply X-Real-IP / X-Forwarded-For. Only the immediate
# proxy peers may set these; requests from anywhere else use REMOTE_ADDR.
# Defaults cover the Docker network and private reverse proxies; narrow this in
# production to the frontend / Pangolin / Newt source ranges.
TRUSTED_PROXY_CIDRS = [
    c.strip()
    for c in os.environ.get(
        "DJANGO_TRUSTED_PROXY_CIDRS",
        "127.0.0.1/32,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1/128,fc00::/7,fe80::/10",
    ).split(",")
    if c.strip()
]

# Transport hardening — enable with DJANGO_USE_HTTPS=true in production
# (nginx terminates TLS and forwards X-Forwarded-Proto; see frontend/nginx.conf).
USE_HTTPS = env_bool("DJANGO_USE_HTTPS", "false")
if USE_HTTPS:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 31536000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "SAMEORIGIN"

# Reject oversized JSON/body payloads before Django buffers them. File uploads
# use FILE_UPLOAD_MAX_MEMORY_SIZE (spooled to disk) and the per-file limit in
# DocumentSettings; nginx enforces the outer request cap.
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "django_otp",
    "django_otp.plugins.otp_totp",
    "django_q",
    "apps.accounts",
    "apps.core",
    "apps.activity",
    "apps.assets",
    "apps.vault",
    "apps.governance",
    "apps.checklists",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "apps.core.middleware.RequestContextMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "apps.core.csrf.TrustedOriginsCsrfMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django_otp.middleware.OTPMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "apps.accounts.sessions.SessionPolicyMiddleware",
    "apps.accounts.middleware.LocalPasswordPolicyMiddleware",
    "apps.accounts.middleware.MfaPolicyMiddleware",
    "apps.accounts.middleware.MustChangePasswordMiddleware",
    "apps.governance.views.IpAllowlistMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.environ.get("POSTGRES_DB", "itadhesive"),
        "USER": os.environ.get("POSTGRES_USER", "itadhesive"),
        "PASSWORD": os.environ.get("POSTGRES_PASSWORD", "itadhesive"),
        "HOST": os.environ.get("DATABASE_HOST", "localhost"),
        "PORT": os.environ.get("DATABASE_PORT", "5432"),
        "CONN_MAX_AGE": 60,
    }
}

AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    # Hard floor; PlatformPasswordValidator enforces the configurable policy.
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
    {"NAME": "apps.accounts.password_policy.PlatformPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Shared cache for DRF throttling across gunicorn workers (LocMem is per-process
# and would multiply every rate by the worker count).
REDIS_URL = os.environ.get("REDIS_URL", "").strip()
if REDIS_URL:
    CACHES = {
        "default": {
            "BACKEND": "django_redis.cache.RedisCache",
            "LOCATION": REDIS_URL,
            "OPTIONS": {
                "CLIENT_CLASS": "django_redis.client.DefaultClient",
                # Cache outages must not take down the app; throttles fail open.
                "IGNORE_EXCEPTIONS": True,
                "SOCKET_CONNECT_TIMEOUT": 2,
                "SOCKET_TIMEOUT": 2,
            },
        }
    }
else:
    # Development/CI fallback when Redis is not configured.
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.db.DatabaseCache",
            "LOCATION": "itadhesive_cache_table",
        }
    }

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "apps.core.csrf.TrustedSessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    # Opt-in pagination: full arrays remain the default for old clients, while
    # callers that pass ?limit=/?offset= get {count,next,previous,results}.
    "DEFAULT_PAGINATION_CLASS": "apps.core.pagination.OptionalLimitOffsetPagination",
    "EXCEPTION_HANDLER": "apps.core.exceptions.api_exception_handler",
    "DEFAULT_THROTTLE_CLASSES": ["apps.core.throttling.ClientIPScopedRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {
        "login": "10/min",
        "mfa": "10/min",
        "share": "20/min",
    },
}

SESSION_ENGINE = "django.contrib.sessions.backends.db"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 60 * 60 * 12  # 12h
SESSION_SAVE_EVERY_REQUEST = True

# --- Audit retention (opt-in) ---
# When enabled, the daily job prunes audit rows older than the window, oldest
# first, and stores a hash-chain anchor. Set AUDIT_RETENTION_DAYS=0 to keep
# everything; the scheduled job is a no-op unless AUDIT_RETENTION_ENABLED=true.
AUDIT_RETENTION_ENABLED = env_bool("AUDIT_RETENTION_ENABLED", "false")
AUDIT_RETENTION_DAYS = env_int("AUDIT_RETENTION_DAYS", 365)
AUDIT_RETENTION_BATCH_SIZE = env_int("AUDIT_RETENTION_BATCH_SIZE", 5000)

# django-q (queue lives in Postgres)
Q_CLUSTER = {
    "name": "itadhesive",
    "workers": 2,
    "timeout": 90,
    "retry": 120,
    "max_attempts": 3,
    "orm": "default",
}

# django-otp
OTP_TOTP_SYNC = True

# --- IT-Adhesive settings ---
PUBLIC_BASE_URL = os.environ.get("PUBLIC_BASE_URL", "http://localhost:8080").rstrip("/")
ITADHESIVE_MASTER_KEY = os.environ.get("ITADHESIVE_MASTER_KEY", "")
ITADHESIVE_ADMIN_EMAIL = os.environ.get("ITADHESIVE_ADMIN_EMAIL", "admin@itadhesive.local")
ITADHESIVE_ADMIN_PASSWORD = os.environ.get("ITADHESIVE_ADMIN_PASSWORD", "")
BREAK_GLASS_PATH = os.environ.get("BREAK_GLASS_PATH", "/login/local")

OIDC_ISSUER = os.environ.get("OIDC_ISSUER", "")
OIDC_CLIENT_ID = os.environ.get("OIDC_CLIENT_ID", "")
OIDC_CLIENT_SECRET = os.environ.get("OIDC_CLIENT_SECRET", "")
OIDC_ENFORCE = env_bool("OIDC_ENFORCE", "false")

if not ITADHESIVE_MASTER_KEY:
    if not DEBUG:
        raise RuntimeError(
            "ITADHESIVE_MASTER_KEY must be set in production "
            "(DEBUG is false; refusing the deterministic dev fallback key)."
        )
    # Deterministic dev-only fallback key so the stack boots without .env.
    import base64
    import hashlib

    ITADHESIVE_MASTER_KEY = base64.b64encode(hashlib.sha256(b"itadhesive-dev-only").digest()).decode()

# --- Observability -----------------------------------------------------------

GIT_SHA = os.environ.get("GIT_SHA", "unknown")
APP_VERSION = os.environ.get("APP_VERSION", "1.1.0")
BUILD_DATE = os.environ.get("BUILD_DATE", "")
APP_CHANNEL = os.environ.get("APP_CHANNEL", "production")
SLOW_REQUEST_MS = env_int("SLOW_REQUEST_MS", 1000)
SLOW_QUERY_MS = env_int("SLOW_QUERY_MS", 0)
LOG_FORMAT = os.environ.get("LOG_FORMAT", "text").strip().lower()
SENTRY_DSN = os.environ.get("SENTRY_DSN", "")
SENTRY_ENVIRONMENT = os.environ.get("SENTRY_ENVIRONMENT", "production")
SENTRY_TRACES_SAMPLE_RATE = env_float("SENTRY_TRACES_SAMPLE_RATE", 0.0)

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {
        "request_id": {"()": "apps.core.middleware.RequestIDLogFilter"},
    },
    "formatters": {
        "simple": {
            "format": "%(asctime)s %(levelname)s [%(request_id)s] %(name)s %(message)s",
        },
        "json": {"()": "config.logging.JsonFormatter"},
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "json" if LOG_FORMAT == "json" else "simple",
            "filters": ["request_id"],
        },
    },
    "root": {"handlers": ["console"], "level": "INFO"},
    "loggers": {
        "itadhesive.request": {"handlers": ["console"], "level": "INFO", "propagate": False},
        "itadhesive.sql": {"handlers": ["console"], "level": "WARNING", "propagate": False},
    },
}

from config.sentry import init_sentry  # noqa: E402

init_sentry()

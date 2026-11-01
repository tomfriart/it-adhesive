"""Test settings: fast hashers, local caches, no external services.

Usage: python manage.py test --settings=config.settings_test
"""

import base64
import os

# The base settings refuse to boot in production without a master key. Tests
# never touch real secrets, so seed deterministic throwaways before importing.
os.environ.setdefault("DJANGO_DEBUG", "false")
os.environ.setdefault("DJANGO_SECRET_KEY", "itadhesive-test-only-secret-key")
os.environ.setdefault("ITADHESIVE_MASTER_KEY", base64.b64encode(b"itadhesive-test-master-key-32b!").decode())
os.environ.setdefault("ITADHESIVE_ADMIN_PASSWORD", "test-admin-password-123")

from .settings import *  # noqa: F401,F403
from .settings import LOGGING as BASE_LOGGING

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "itadhesive-tests",
    }
}

# MD5 keeps the suite fast; password policy is covered by dedicated tests.
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]

EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"

# Tests should not spam the console with INFO logs from every request.
LOGGING = {
    **BASE_LOGGING,
    "root": {**BASE_LOGGING["root"], "level": "WARNING"},
}

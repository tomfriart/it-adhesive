"""Envelope-style symmetric encryption for secrets stored in the database.

Every secret is encrypted with a random data-key (AES-256-GCM); the data key
is itself encrypted with the account master key. This allows rotating the
master key later without re-encrypting every row individually.
"""

import base64
import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

NONCE_SIZE = 12
KEY_SIZE = 32

AAD = b"itadhesive:v1"
WRAP_AAD = b"itadhesive-wrap:v1"
# Pre-rebrand AADs — decrypt still accepts blobs written under the old brand
# so a one-shot `manage.py reencrypt_aads` can migrate them in place.
LEGACY_AAD = b"wikiwire:v1"
LEGACY_WRAP_AAD = b"wikiwire-wrap:v1"


class DecryptionError(Exception):
    pass


def _master_key() -> bytes:
    from django.conf import settings

    raw = settings.ITADHESIVE_MASTER_KEY
    key = base64.b64decode(raw)
    if len(key) != KEY_SIZE:
        raise ValueError("ITADHESIVE_MASTER_KEY must decode to 32 bytes")
    return key


def encrypt(plaintext: str) -> bytes:
    """Returns: version(1) | wrapped_key_len(2) | wrapped_key | nonce | ciphertext"""
    if plaintext is None:
        plaintext = ""
    data_key = AESGCM.generate_key(bit_length=256)
    nonce = os.urandom(NONCE_SIZE)
    ct = AESGCM(data_key).encrypt(nonce, plaintext.encode("utf-8"), AAD)

    wrapping_nonce = os.urandom(NONCE_SIZE)
    wrapped = AESGCM(_master_key()).encrypt(wrapping_nonce, data_key, WRAP_AAD)

    wrapped_blob = wrapping_nonce + wrapped
    return b"\x01" + len(wrapped_blob).to_bytes(2, "big") + wrapped_blob + nonce + ct


def decrypt(blob: bytes) -> str:
    if not blob or blob[0:1] != b"\x01":
        raise DecryptionError("Unknown blob format")
    wrapped_len = int.from_bytes(blob[1:3], "big")
    wrapped_blob = blob[3 : 3 + wrapped_len]
    nonce = blob[3 + wrapped_len : 3 + wrapped_len + NONCE_SIZE]
    ct = blob[3 + wrapped_len + NONCE_SIZE :]

    wrapping_nonce, wrapped = wrapped_blob[:NONCE_SIZE], wrapped_blob[NONCE_SIZE:]
    for wrap_aad, data_aad in ((WRAP_AAD, AAD), (LEGACY_WRAP_AAD, LEGACY_AAD)):
        try:
            data_key = AESGCM(_master_key()).decrypt(wrapping_nonce, wrapped, wrap_aad)
            pt = AESGCM(data_key).decrypt(nonce, ct, data_aad)
            return pt.decode("utf-8")
        except InvalidTag:
            continue
    raise DecryptionError("Failed to decrypt secret")


def is_legacy_blob(blob: bytes) -> bool:
    """True if the blob decrypts only under the pre-rebrand AADs."""
    if not blob or blob[0:1] != b"\x01":
        return False
    wrapped_len = int.from_bytes(blob[1:3], "big")
    wrapped_blob = blob[3 : 3 + wrapped_len]
    nonce = blob[3 + wrapped_len : 3 + wrapped_len + NONCE_SIZE]
    ct = blob[3 + wrapped_len + NONCE_SIZE :]
    wrapping_nonce, wrapped = wrapped_blob[:NONCE_SIZE], wrapped_blob[NONCE_SIZE:]
    try:
        data_key = AESGCM(_master_key()).decrypt(wrapping_nonce, wrapped, AAD)
        AESGCM(data_key).decrypt(nonce, ct, AAD)
        return False
    except InvalidTag:
        pass
    try:
        data_key = AESGCM(_master_key()).decrypt(wrapping_nonce, wrapped, LEGACY_WRAP_AAD)
        AESGCM(data_key).decrypt(nonce, ct, LEGACY_AAD)
        return True
    except InvalidTag:
        return False

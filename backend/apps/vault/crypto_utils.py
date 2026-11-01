"""RFC 6238 TOTP + password generation (stdlib only)."""

import base64
import hashlib
import hmac
import secrets
import struct
import time


def totp_code(seed_b32: str, at: int | None = None, digits: int = 6, period: int = 30) -> str:
    """Generate the current TOTP code for a base32-encoded seed."""
    at = at if at is not None else int(time.time())
    key = base64.b32decode(seed_b32.upper() + "=" * (-len(seed_b32) % 8))
    counter = at // period
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(value % (10**digits)).zfill(digits)


def generate_password(
    length: int = 20,
    upper: bool = True,
    lower: bool = True,
    digits: bool = True,
    symbols: bool = True,
    exclude_ambiguous: bool = False,
) -> str:
    upper_set = "ABCDEFGHJKLMNPQRSTUVWXYZ" if exclude_ambiguous else "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    lower_set = "abcdefghijkmnopqrstuvwxyz" if exclude_ambiguous else "abcdefghijklmnopqrstuvwxyz"
    digit_set = "23456789" if exclude_ambiguous else "0123456789"
    symbol_set = "!@#$%^&*()-_=+[]{};:,.?/"

    pools = []
    if upper:
        pools.append(upper_set)
    if lower:
        pools.append(lower_set)
    if digits:
        pools.append(digit_set)
    if symbols:
        pools.append(symbol_set)
    if not pools:
        pools = [lower_set]
    alphabet = "".join(pools)
    length = max(4, min(128, length))

    # guarantee at least one char from each selected pool
    chars = [secrets.choice(p) for p in pools]
    chars += [secrets.choice(alphabet) for _ in range(length - len(chars))]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars[:length])


def generate_otp_seed() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")

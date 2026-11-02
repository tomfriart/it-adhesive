"""OIDC relying-party implementation (Authorization Code + PKCE).

Standards-focused so Authentik works out of the box, but any discovery-
capable OIDC IdP will work. id_token is validated against the IdP JWKS.
"""

import base64
import hashlib
import secrets
from datetime import UTC, datetime

import requests
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.shortcuts import redirect
from django.urls import reverse
from django.utils import timezone
from django_otp.plugins.otp_totp.models import TOTPDevice
from joserfc import jwt as jose_jwt
from joserfc.jwk import KeySet

from apps.accounts.models import OidcConfig, OidcIdentity, OidcRoleClaim

User = get_user_model()

OIDC_STATE_PREFIX = "oidc:state:"
OIDC_VERIFIER_PREFIX = "oidc:verifier:"
DISCOVERY_CACHE_KEY = "oidc:discovery:{issuer}"
DISCOVERY_TTL = 60 * 60

# RFC 8176 / OpenID Connect authentication method references that represent a
# second factor (or a passwordless factor). Authentik emits ["pwd", "mfa"] for
# an MFA-protected login and ["pwd"] for password-only.
MFA_AMR_VALUES = frozenset(
    {"mfa", "otp", "hwk", "swk", "fpt", "face", "iris", "vbm"}
)


def mfa_assertion(claims: dict) -> dict:
    """Extract the IdP's authentication assurance from ID-token claims.

    This records what the identity provider asserted; it is not an independent
    verification of the factor. The ID token signature/issuer/audience/nonce
    have already been validated by `_validate_id_token`.
    """
    raw_amr = claims.get("amr") or []
    if isinstance(raw_amr, str):
        amr = [raw_amr]
    elif isinstance(raw_amr, (list, tuple)):
        amr = [str(value) for value in raw_amr]
    else:
        amr = []
    asserted = any(value.lower() in MFA_AMR_VALUES for value in amr)

    auth_time = None
    raw_auth_time = claims.get("auth_time")
    if raw_auth_time is not None:
        try:
            auth_time = datetime.fromtimestamp(float(raw_auth_time), tz=UTC)
        except (TypeError, ValueError, OverflowError):
            auth_time = None

    acr = claims.get("acr")
    if isinstance(acr, (list, tuple)):
        acr = ",".join(str(value) for value in acr)
    return {
        "asserted": asserted,
        "amr": amr,
        "acr": str(acr or ""),
        "auth_time": auth_time,
    }


def record_login_assurance(user, cfg: OidcConfig, claims: dict, now=None) -> dict:
    """Persist the latest SSO assurance on the identity and the user.

    `sso_mfa_verified_at` is deliberately separate from `mfa_enabled`: the
    latter means a local TOTP device is configured, while this records that
    the IdP asserted MFA on the most recent SSO login.
    """
    assurance = mfa_assertion(claims)
    now = now or timezone.now()
    identity = OidcIdentity.objects.filter(
        issuer=cfg.issuer.rstrip("/"),
        sub=str(claims.get("sub") or ""),
    ).first()
    if identity is not None:
        identity.last_login_at = now
        identity.last_mfa_at = now if assurance["asserted"] else None
        identity.last_amr = assurance["amr"]
        identity.last_acr = assurance["acr"]
        identity.last_auth_time = assurance["auth_time"]
        identity.save(
            update_fields=[
                "last_login_at",
                "last_mfa_at",
                "last_amr",
                "last_acr",
                "last_auth_time",
            ]
        )

    user.sso_mfa_verified_at = now if assurance["asserted"] else None
    user.save(update_fields=["sso_mfa_verified_at"])
    return assurance


class OidcError(Exception):
    def __init__(self, message, status_code=400):
        super().__init__(message)
        self.status_code = status_code


def get_config() -> OidcConfig:
    cfg, _ = OidcConfig.objects.get_or_create(pk=1)
    return cfg


def get_or_bootstrap_config() -> OidcConfig:
    """Create config from env vars on first run (Admin UI remains source of truth after)."""
    cfg = get_config()
    if not cfg.configured and settings.OIDC_ISSUER:
        cfg.issuer = settings.OIDC_ISSUER.rstrip("/")
        cfg.client_id = settings.OIDC_CLIENT_ID
        if settings.OIDC_CLIENT_SECRET:
            cfg.set_client_secret(settings.OIDC_CLIENT_SECRET)
        cfg.enforce_sso = settings.OIDC_ENFORCE
        cfg.save()
    return cfg


def discover(issuer: str) -> dict:
    issuer = issuer.rstrip("/")
    cached = cache.get(DISCOVERY_CACHE_KEY.format(issuer=issuer))
    if cached:
        return cached
    url = f"{issuer}/.well-known/openid-configuration"
    try:
        resp = requests.get(url, timeout=10)
        resp.raise_for_status()
        doc = resp.json()
    except requests.RequestException as exc:
        raise OidcError(f"OIDC discovery failed: {exc}", 502)
    cache.set(DISCOVERY_CACHE_KEY.format(issuer=issuer), doc, DISCOVERY_TTL)
    return doc


def _jwks(discovery: dict, cfg: OidcConfig):
    jwks_uri = discovery.get("jwks_uri")
    if not jwks_uri:
        raise OidcError("IdP discovery document has no jwks_uri", 502)
    cache_key = f"oidc:jwks:{cfg.issuer}"
    cached = cache.get(cache_key)
    if cached is None:
        try:
            resp = requests.get(jwks_uri, timeout=10)
            resp.raise_for_status()
            cached = resp.json()
        except requests.RequestException as exc:
            raise OidcError(f"Failed to fetch JWKS: {exc}", 502)
        cache.set(cache_key, cached, DISCOVERY_TTL)
    return KeySet.import_key_set(cached)


def effective_redirect_uri(cfg: OidcConfig) -> str:
    """Redirect URI registered at the IdP — admin-configured or derived from PUBLIC_BASE_URL."""
    override = (cfg.redirect_uri or "").strip().rstrip("/")
    if override:
        return override
    return f"{settings.PUBLIC_BASE_URL}{reverse('oidc-callback')}"


def _redirect_uri(cfg: OidcConfig) -> str:
    return effective_redirect_uri(cfg)


def _pkce_pair():
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def _basic_auth(client_id: str, secret: str) -> dict:
    token = base64.b64encode(f"{client_id}:{secret}".encode()).decode()
    return {"Authorization": f"Basic {token}"}


def start_login(request) -> redirect:
    cfg = get_or_bootstrap_config()
    if not cfg.configured:
        raise OidcError("OIDC is not configured", 404)

    disc = discover(cfg.issuer)
    authorize_endpoint = disc.get("authorization_endpoint")
    if not authorize_endpoint:
        raise OidcError("IdP discovery document has no authorization_endpoint", 502)

    verifier, challenge = _pkce_pair()
    state = secrets.token_urlsafe(32)
    request.session[OIDC_STATE_PREFIX + state] = True
    request.session[OIDC_VERIFIER_PREFIX + state] = verifier

    scopes = cfg.scopes or "openid profile email"
    params = {
        "response_type": "code",
        "client_id": cfg.client_id,
        "redirect_uri": _redirect_uri(cfg),
        "scope": scopes,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "nonce": secrets.token_urlsafe(16),
    }
    request.session["oidc_nonce"] = params["nonce"]
    from urllib.parse import urlencode

    return redirect(f"{authorize_endpoint}?{urlencode(params)}")


def _exchange_code(cfg: OidcConfig, disc: dict, code: str, verifier: str) -> dict:
    token_endpoint = disc.get("token_endpoint")
    if not token_endpoint:
        raise OidcError("IdP discovery document has no token_endpoint", 502)
    data = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": _redirect_uri(cfg),
        "code_verifier": verifier,
    }
    secret = cfg.get_client_secret()
    try:
        resp = requests.post(
            token_endpoint,
            data=data,
            headers=_basic_auth(cfg.client_id, secret),
            timeout=15,
        )
        if resp.status_code >= 400:
            # some IdPs require client_secret_post
            resp = requests.post(token_endpoint, data={**data, "client_id": cfg.client_id, "client_secret": secret}, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as exc:
        detail = getattr(exc.response, "text", "") if getattr(exc, "response", None) else str(exc)
        raise OidcError(f"Token exchange failed: {detail}", 502)
    return resp.json()


def _validate_id_token(cfg: OidcConfig, disc: dict, token_response: dict, expected_nonce: str) -> dict:
    id_token = token_response.get("id_token")
    if not id_token:
        raise OidcError("Token response missing id_token", 502)
    key_set = _jwks(disc, cfg)
    try:
        claims = jose_jwt.decode(id_token, key_set).claims
    except Exception as exc:  # joserfc raises various jose errors
        raise OidcError(f"id_token validation failed: {exc}", 401)

    import time as _time

    if claims.get("exp") and _time.time() > float(claims["exp"]):
        raise OidcError("id_token expired", 401)

    if (claims.get("iss") or "").rstrip("/") != cfg.issuer.rstrip("/"):
        raise OidcError("id_token issuer mismatch", 401)
    aud = claims.get("aud")
    auds = aud if isinstance(aud, list) else [aud]
    if cfg.client_id not in auds:
        raise OidcError("id_token audience mismatch", 401)
    azp = claims.get("azp")
    if azp and azp != cfg.client_id:
        raise OidcError("id_token azp mismatch", 401)
    if expected_nonce and claims.get("nonce") != expected_nonce:
        raise OidcError("id_token nonce mismatch", 401)
    return claims


def _groups_from_claims(claims: dict, token_response: dict) -> list[str]:
    groups = claims.get("groups") or claims.get("group") or []
    if isinstance(groups, str):
        groups = [groups]
    return [str(g) for g in groups]


def _map_role(cfg: OidcConfig, claims: dict, token_response: dict) -> str:
    values = set(_groups_from_claims(claims, token_response))
    for claim_name in cfg.claim_map.values():
        val = claims.get(claim_name)
        if val:
            values.add(str(val))
    # Default claim name: itadhesive_role.
    for default_claim in ("itadhesive_role",):
        role_claim = claims.get(cfg.claim_map.get("role", default_claim))
        if role_claim:
            values.add(str(role_claim))
    if values:
        mappings = OidcRoleClaim.objects.filter(claim_value__in=list(values))
        if mappings.exists():
            # highest-ranked matching role wins
            best = max(mappings, key=lambda m: _rank(m.role))
            return best.role
    return cfg.default_role


def _rank(role: str) -> int:
    from apps.accounts.models import ROLE_RANK

    return ROLE_RANK.get(role, 0)


def provision_user(cfg: OidcConfig, claims: dict, token_response: dict):
    sub = claims.get("sub")
    if not sub:
        raise OidcError("id_token missing sub", 401)

    identity = OidcIdentity.objects.filter(issuer=cfg.issuer.rstrip("/"), sub=sub).select_related("user").first()
    if identity:
        user = identity.user
        if not user.is_active:
            raise OidcError("Account is disabled", 403)
        # Role is set once at account creation and never changed at logon —
        # administrators manage roles explicitly afterwards.
        return user

    email = (claims.get("email") or "").strip().lower()
    if not email:
        raise OidcError("IdP did not provide an email claim", 401)

    email_verified = claims.get("email_verified") in (True, "true", "True", "1", 1)

    user = User.objects.filter(email__iexact=email).first()
    if user is None:
        if not cfg.jit_provision:
            raise OidcError("User is not provisioned and JIT provisioning is disabled", 403)
        username = email.split("@")[0]
        base = username
        i = 1
        while User.objects.filter(username=username).exists():
            username = f"{base}{i}"
            i += 1
        user = User.objects.create_user(
            username=username,
            email=email,
            role=_map_role(cfg, claims, token_response),
            display_name=claims.get("name") or "",
            first_name=(claims.get("given_name") or claims.get("name") or "").split(" ")[0][:150],
            last_name=(claims.get("family_name") or ""),
        )
        user.set_unusable_password()
        user.save()
    else:
        if not user.is_active:
            raise OidcError("Account is disabled", 403)
        # Linking an IdP identity to an existing local account by email alone
        # would let any IdP that can assert this address (misconfigured or
        # malicious upstream) take over the account. Only link when JIT
        # provisioning is enabled AND the IdP asserts a verified email.
        if not (cfg.jit_provision and email_verified):
            raise OidcError(
                "An account with this email already exists, but the identity could not be linked: "
                "JIT provisioning must be enabled and the IdP must assert email_verified=true. "
                "Sign in with your password, or ask an administrator to enable verified-email linking.",
                403,
            )

    OidcIdentity.objects.get_or_create(issuer=cfg.issuer.rstrip("/"), sub=sub, defaults={"user": user})
    return user


def complete_login(request, code: str, state: str):
    stored = request.session.pop(OIDC_STATE_PREFIX + state, None)
    if not stored:
        raise OidcError("Invalid or expired OIDC state", 400)
    verifier = request.session.pop(OIDC_VERIFIER_PREFIX + state, None)
    if not verifier:
        raise OidcError("Missing PKCE verifier", 400)

    cfg = get_config()
    disc = discover(cfg.issuer)
    token_response = _exchange_code(cfg, disc, code, verifier)
    claims = _validate_id_token(cfg, disc, token_response, request.session.pop("oidc_nonce", ""))

    user = provision_user(cfg, claims, token_response)
    assurance = record_login_assurance(user, cfg, claims)

    from apps.accounts.security import sso_mfa_required_for

    if sso_mfa_required_for(user, assurance["asserted"]):
        from apps.activity.models import log_action
        from apps.core.request import client_ip

        log_action(
            "auth.oidc_mfa_required",
            user=user,
            ip=client_ip(request),
            changes={"amr": assurance["amr"], "acr": assurance["acr"]},
        )
        raise OidcError(
            "MFA is required for administrator accounts. Enable MFA at your identity provider.",
            403,
        )

    from apps.accounts.sessions import establish_session

    establish_session(request, user)
    if not user.is_break_glass:
        user.last_login_ip = _client_ip(request)
        user.save(update_fields=["last_login_ip"])

    request.session["sso_mfa"] = {
        "asserted": assurance["asserted"],
        "amr": assurance["amr"],
        "acr": assurance["acr"],
        "auth_time": assurance["auth_time"].isoformat() if assurance["auth_time"] else None,
    }

    if cfg.backchannel_logout:
        from apps.accounts.models import OidcBackchannelSession

        OidcBackchannelSession.objects.create(
            user=user,
            sid=str(claims.get("sid", "")),
            session_key=request.session.session_key or "",
        )
    return user, claims, assurance


def rp_initiated_logout_url(request) -> str | None:
    cfg = get_config()
    if not cfg.configured:
        return None
    try:
        disc = discover(cfg.issuer)
    except OidcError:
        return None
    end_session = disc.get("end_session_endpoint")
    if not end_session:
        return None
    from urllib.parse import urlencode, urlparse

    origin = "{0.scheme}://{0.netloc}".format(urlparse(effective_redirect_uri(cfg)))
    params = {
        "post_logout_redirect_uri": f"{origin}/login",
        "client_id": cfg.client_id,
    }
    id_token_hint = request.session.get("oidc_last_id_token")
    if id_token_hint:
        params["id_token_hint"] = id_token_hint
    return f"{end_session}?{urlencode(params)}"


def validate_logout_token(cfg: OidcConfig, logout_token: str) -> dict:
    disc = discover(cfg.issuer)
    key_set = _jwks(disc, cfg)
    try:
        claims = jose_jwt.decode(logout_token, key_set).claims
    except Exception as exc:
        raise OidcError(f"logout_token validation failed: {exc}", 401)
    if (claims.get("iss") or "").rstrip("/") != cfg.issuer.rstrip("/"):
        raise OidcError("logout_token issuer mismatch", 401)
    aud = claims.get("aud")
    auds = aud if isinstance(aud, list) else [aud]
    if cfg.client_id not in auds:
        raise OidcError("logout_token audience mismatch", 401)
    import time as _time

    now = _time.time()
    iat = claims.get("iat")
    if iat is not None:
        try:
            iat = float(iat)
        except (TypeError, ValueError):
            raise OidcError("logout_token iat is invalid", 401)
        if now - iat > 300 or iat > now + 60:
            raise OidcError("logout_token is stale", 401)
    exp = claims.get("exp")
    if exp is not None:
        try:
            if now > float(exp):
                raise OidcError("logout_token expired", 401)
        except (TypeError, ValueError):
            raise OidcError("logout_token exp is invalid", 401)
    jti = claims.get("jti")
    if jti:
        replay_key = f"oidc:logout:jti:{cfg.issuer.rstrip('/')}:{jti}"
        if cache.get(replay_key):
            raise OidcError("logout_token replay detected", 401)
        cache.set(replay_key, 1, 600)
    events = claims.get("events", {})
    if not isinstance(events, dict) or "http://schemas.openid.net/event/backchannel-logout" not in events:
        raise OidcError("logout_token missing backchannel-logout event", 401)
    return claims


def _client_ip(request) -> str | None:
    from apps.core.request import client_ip

    return client_ip(request)


def disable_totp_for(user):
    TOTPDevice.objects.filter(user=user).delete()
    user.mfa_enabled = False
    user.save(update_fields=["mfa_enabled"])

import hashlib
import hmac
import ipaddress
import json
import socket
import time
from urllib.parse import urlparse

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import (
    action,
    api_view,
    authentication_classes,
    permission_classes,
    throttle_classes,
)
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from apps.accounts import crypto
from apps.activity.models import log_action
from apps.core.ordering import OrderingMixin
from apps.core.permissions import OrgAccessMixin
from apps.vault.crypto_utils import generate_otp_seed, generate_password, totp_code
from apps.vault.models import SafeShare, VaultItem, VaultItemRevision, Webhook
from apps.vault.serializers import (
    SafeShareSerializer,
    VaultItemDetailSerializer,
    VaultItemListSerializer,
    VaultItemRevisionSerializer,
    WebhookSerializer,
)


def _ip(request):
    from apps.core.request import client_ip

    return client_ip(request)


def _webhook_url_safe(url: str) -> tuple[bool, str]:
    """SSRF guard for outbound webhooks: public http(s) endpoints only.

    Best-effort: resolves the host and rejects private/loopback/link-local/
    multicast/reserved/unspecified addresses (covers cloud metadata endpoints).
    DNS rebinding between check and delivery is out of scope for this hook
    mechanism; delivery also re-checks via the same resolution.
    """
    try:
        parsed = urlparse(url)
    except ValueError:
        return False, "Invalid URL."
    if parsed.scheme not in ("http", "https"):
        return False, "Only http/https URLs are allowed."
    host = parsed.hostname
    if not host:
        return False, "URL must include a host."
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False, "Could not resolve host."
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            return False, "Could not resolve host."
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            return False, f"Host resolves to a non-public address ({ip})."
    return True, ""


def _deliver_webhook(hook_id: int, event: str, body: str, headers: dict):
    """Async delivery worker (django-q). Runs off the request path."""
    import requests

    try:
        hook = Webhook.objects.get(pk=hook_id)
    except Webhook.DoesNotExist:
        return
    if not hook.active:
        return
    # Re-validate at delivery time: DNS can change between save and fire, and a
    # redirect must never be followed into the private network.
    ok, reason = _webhook_url_safe(hook.url or "")
    if not ok:
        hook.last_status = f"blocked: {reason}"[:64]
        hook.last_fired_at = timezone.now()
        hook.save(update_fields=["last_status", "last_fired_at"])
        return
    try:
        resp = requests.post(
            hook.url,
            data=body.encode("utf-8"),
            headers=headers,
            timeout=5,
            allow_redirects=False,
        )
        if 300 <= resp.status_code < 400:
            hook.last_status = f"blocked: redirect {resp.status_code}"[:64]
        else:
            hook.last_status = f"{resp.status_code}"
    except Exception as exc:  # noqa: BLE001
        hook.last_status = f"error: {exc}"[:64]
    hook.last_fired_at = timezone.now()
    hook.save(update_fields=["last_status", "last_fired_at"])


def fire_webhooks(event: str, organization_id, payload: dict):
    """Deliver an event to matching webhooks asynchronously (django-q).

    Subscribes org-scoped hooks plus global (organization IS NULL) hooks.
    Signs the body with the hook secret (HMAC-SHA256) and includes a timestamp.
    """
    hooks = Webhook.objects.filter(active=True).filter(
        organization_id=organization_id
    ) | Webhook.objects.filter(active=True, organization__isnull=True)
    body = json.dumps({"event": event, **payload}).encode()
    from django_q.tasks import async_task

    for hook in hooks.distinct():
        events = hook.events_list
        if "*" not in events and event not in events:
            continue
        headers = {
            "Content-Type": "application/json",
            "X-ITAdhesive-Event": event,
            "X-ITAdhesive-Timestamp": timezone.now().isoformat(),
        }
        if hook.secret:
            sig = hmac.new(crypto.decrypt(bytes(hook.secret)).encode(), body, hashlib.sha256).hexdigest()
            headers["X-ITAdhesive-Signature"] = f"sha256={sig}"
        async_task("apps.vault.views._deliver_webhook", hook.pk, event, body.decode("utf-8"), headers)


# Generic alias so any app can fire platform-wide webhook events without
# importing vault internals by name.
fire_event = fire_webhooks


class VaultItemViewSet(OrderingMixin, OrgAccessMixin, viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]
    default_ordering = "title"

    @property
    def ordering_map(self):
        from django.db.models.functions import Lower

        return {
            "title": Lower("title"),
            "username": Lower("username"),
            "category": Lower("category"),
            "updated": "updated_at",
            "created": "created_at",
        }

    def get_serializer_class(self):
        if self.action in ("retrieve", "update", "partial_update", "create"):
            return VaultItemDetailSerializer
        return VaultItemListSerializer

    def _enforce_reveal_throttle(self, request, item):
        """Per-org "limit then block" throttle for secret reveals.

        Counts a user's reveals within the item's organization; once the org's
        configured limit is reached, further reveals are blocked for the org's
        configured duration. No-op unless the org enables it.
        """
        from django.core.cache import cache
        from rest_framework.exceptions import Throttled

        org = item.organization
        if org is None or not org.password_reveal_throttle_enabled:
            return
        limit = int(org.password_reveal_limit or 0)
        block_seconds = int(org.password_reveal_block_minutes or 0) * 60
        if limit < 1 or block_seconds < 1:
            return

        base = f"vaultreveal:{org.pk}:{request.user.pk}"
        now = time.time()
        until = cache.get(base + ":until")
        if until and now < until:
            raise Throttled(
                wait=int(until - now) + 1,
                detail="Too many password reveals. Try again later.",
            )

        count = (cache.get(base + ":count") or 0) + 1
        if count >= limit:
            # This (limit-th) reveal is allowed; arm the block for the next one
            # and restart the count so a fresh allowance follows the block.
            cache.set(base + ":until", now + block_seconds, block_seconds)
            cache.delete(base + ":count")
        else:
            cache.set(base + ":count", count, None)

    def _archived_object(self, pk):
        """Fetch a vault item ignoring the archived filter so unarchive works."""
        qs = VaultItem.objects.all()
        org = self.request.query_params.get("organization") or self.request.data.get("organization")
        if org:
            try:
                qs = qs.filter(organization_id=int(org))
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
        return get_object_or_404(qs, pk=pk)

    def get_object(self):
        """Reach items even when archived — detail pages must keep working.

        get_queryset() hides archived rows unless ?include_archived=true, which
        made archived items 404 on detail endpoints such as OTP, reveal, and
        revisions. Every detail action must keep working; only list filtering
        hides archived rows. Object-level org checks still run for every path.
        """
        lookup = self.lookup_url_kwarg or self.lookup_field
        if self.action != "list" and lookup in self.kwargs:
            obj = self._archived_object(self.kwargs[lookup])
            self.check_object_permissions(self.request, obj)
        else:
            obj = super().get_object()
        return obj

    def get_queryset(self):
        qs = VaultItem.objects.select_related("organization", "created_by", "document", "configuration")
        org = self.request.query_params.get("organization")
        if org:
            try:
                qs = qs.filter(organization_id=int(org))
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
        user = self.request.user
        if user.is_authenticated and not user.is_administrator():
            orgs = user.accessible_org_ids()
            if orgs is not None:
                qs = qs.filter(organization_id__in=orgs)
        doc = self.request.query_params.get("document")
        if doc:
            qs = qs.filter(document_id=doc)
        cfg = self.request.query_params.get("configuration")
        if cfg:
            qs = qs.filter(configuration_id=cfg)
        if self.request.query_params.get("include_archived") != "true":
            qs = qs.filter(archived=False)
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q

            qs = qs.filter(Q(title__icontains=search) | Q(username__icontains=search) | Q(url__icontains=search))
        category = self.request.query_params.get("category")
        if category:
            qs = qs.filter(category=category)
        return self.apply_ordering(qs)

    def _write_secret(self, item, plaintext: str | None, otp_seed: str | None = None):
        if plaintext is not None:
            if plaintext == "":
                item.secret = None
            else:
                item.secret = crypto.encrypt(plaintext)
        if otp_seed is not None:
            item.otp_seed = crypto.encrypt(otp_seed) if otp_seed else None

    def perform_create(self, serializer):
        data = self.request.data
        org_id = data.get("organization")
        if org_id:
            self.check_org_access(org_id, need_edit=True)
        item = serializer.save(
            organization_id=data.get("organization"),
            created_by=self.request.user,
            updated_by=self.request.user,
            password_changed_at=timezone.now() if data.get("secret") else None,
        )
        self._write_secret(item, data.get("secret"), data.get("otp_seed") or None)
        item.save()
        VaultItemRevision.snapshot_from(item, VaultItemRevision.Kind.CREATE, self.request.user)
        log_action("vault.created", user=self.request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(self.request))

    def perform_update(self, serializer):
        data = self.request.data
        item = serializer.save(updated_by=self.request.user)
        if "secret" in data:
            self._write_secret(item, data.get("secret"))
            if data.get("secret"):
                item.password_changed_at = timezone.now()
        if "otp_seed" in data:
            self._write_secret(item, None, data.get("otp_seed") or "")
        item.save()
        VaultItemRevision.snapshot_from(item, VaultItemRevision.Kind.SAVE, self.request.user)
        log_action("vault.updated", user=self.request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(self.request))

    def perform_destroy(self, instance):
        log_action("vault.deleted", user=self.request.user, organization=instance.organization,
                   object_type="vault_item", object_id=instance.pk, object_label=instance.title, ip=_ip(self.request))
        instance.delete()

    def retrieve(self, request, *args, **kwargs):
        """Detail page view — the one audited "viewed" event (field polls are not)."""
        item = self.get_object()
        log_action("vault.viewed", user=request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(request))
        return Response(self.get_serializer(item).data)

    @action(detail=True, methods=["get"])
    def reveal(self, request, pk=None):
        """Return the decrypted secret (audited)."""
        item = self.get_object()
        self._enforce_reveal_throttle(request, item)
        if not item.secret:
            return Response({"detail": "No secret stored"}, status=404)
        try:
            plaintext = crypto.decrypt(bytes(item.secret))
        except crypto.DecryptionError:
            return Response({"detail": "Decryption failed (master key mismatch?)"}, status=400)
        log_action("vault.revealed", user=request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(request))
        return Response({"secret": plaintext})

    @action(detail=True, methods=["get"])
    def otp(self, request, pk=None):
        """Current TOTP code + remaining seconds."""
        item = self.get_object()
        if not item.otp_seed:
            return Response({"detail": "No OTP seed stored"}, status=404)
        seed = crypto.decrypt(bytes(item.otp_seed))
        period = 30
        import time as _time

        # Not audited: this endpoint is polled by the countdown UI (every
        # code rollover). Viewing the item itself is audited via retrieve().
        now = int(_time.time())
        return Response({
            "code": totp_code(seed, at=now, period=period),
            "period": period,
            "remaining": period - (now % period),
        })

    @action(detail=True, methods=["post"])
    def rotate(self, request, pk=None):
        """Set a new secret (generated if not provided) and record rotation."""
        item = self.get_object()
        secret = request.data.get("secret") or generate_password(
            length=int(request.data.get("length") or 20)
        )
        item.secret = crypto.encrypt(secret)
        item.password_changed_at = timezone.now()
        item.updated_by = request.user
        item.save()
        VaultItemRevision.snapshot_from(item, VaultItemRevision.Kind.ROTATE, request.user)
        log_action("vault.rotated", user=request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(request))
        fire_webhooks("vault.rotated", item.organization_id,
                      {"item_id": item.pk, "title": item.title, "organization": item.organization_id})
        resp = {"rotated": True, "password_changed_at": item.password_changed_at}
        if request.data.get("return_secret"):
            resp["secret"] = secret
        return Response(resp)

    @action(detail=True, methods=["post"])
    def archive(self, request, pk=None):
        """Soft-hide an item (IT Glue style); it stays reachable via include_archived."""
        item = self.get_object()
        item.archived = True
        item.updated_by = request.user
        item.save()
        VaultItemRevision.snapshot_from(item, VaultItemRevision.Kind.SAVE, request.user)
        log_action("vault.archived", user=request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(request))
        return Response({"id": item.pk, "archived": True})

    @action(detail=True, methods=["post"])
    def unarchive(self, request, pk=None):
        """Restore an archived item to the normal lists."""
        item = self.get_object()
        item.archived = False
        item.updated_by = request.user
        item.save()
        VaultItemRevision.snapshot_from(item, VaultItemRevision.Kind.SAVE, request.user)
        log_action("vault.unarchived", user=request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(request))
        return Response({"id": item.pk, "archived": False})

    @action(detail=True, methods=["get"])
    def reveal_otp(self, request, pk=None):
        """Return the decrypted OTP seed (audited) so it can be viewed/re-entered."""
        item = self.get_object()
        if not item.otp_seed:
            return Response({"detail": "No OTP seed stored"}, status=404)
        seed = crypto.decrypt(bytes(item.otp_seed))
        log_action("vault.otp_revealed", user=request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(request))
        return Response({"otp_seed": seed})

    @action(detail=True, methods=["post"])
    def regenerate_otp(self, request, pk=None):
        """Store a new random OTP seed (show the secret once for authenticator setup)."""
        item = self.get_object()
        seed = generate_otp_seed()
        item.otp_seed = crypto.encrypt(seed)
        item.save(update_fields=["otp_seed"])
        log_action("vault.otp_reset", user=request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title, ip=_ip(self.request))
        return Response({"otp_seed": seed, "otpauth_uri": _otpauth_uri(item.title, seed)})

    @action(detail=True, methods=["get"])
    def revisions(self, request, pk=None):
        """Snapshot history for this item (newest first, secrets never exposed)."""
        item = self.get_object()
        revs = item.revisions.all()[:100]
        return Response(VaultItemRevisionSerializer(revs, many=True).data)

    @action(detail=True, methods=["get"], url_path="revisions/(?P<revision_id>[0-9]+)/reveal")
    def revision_reveal(self, request, pk=None, revision_id=None):
        """Return the decrypted secret as it was at this revision (audited)."""
        item = self.get_object()
        self._enforce_reveal_throttle(request, item)
        rev = get_object_or_404(VaultItemRevision, pk=revision_id, item=item)
        if not rev.secret:
            return Response({"detail": "No secret stored in this revision"}, status=404)
        try:
            plaintext = crypto.decrypt(bytes(rev.secret))
        except crypto.DecryptionError:
            return Response({"detail": "Decryption failed (master key mismatch?)"}, status=400)
        log_action("vault.revealed", user=request.user, organization=item.organization,
                   object_type="vault_item_revision", object_id=rev.pk,
                   object_label=f"{item.title} @ {rev.created_at.isoformat()}", ip=_ip(request))
        return Response({"secret": plaintext})

    @action(detail=True, methods=["get"], url_path="revisions/(?P<revision_id>[0-9]+)/otp")
    def revision_otp(self, request, pk=None, revision_id=None):
        """Current TOTP code from the OTP seed stored at this revision."""
        item = self.get_object()
        rev = get_object_or_404(VaultItemRevision, pk=revision_id, item=item)
        if not rev.otp_seed:
            return Response({"detail": "No OTP seed stored in this revision"}, status=404)
        seed = crypto.decrypt(bytes(rev.otp_seed))
        period = 30
        import time as _time

        # Not audited — polled by the countdown UI; revision previews are
        # already visible in the item's revision list.
        now = int(_time.time())
        return Response({
            "code": totp_code(seed, at=now, period=period),
            "period": period,
            "remaining": period - (now % period),
        })

    @action(detail=True, methods=["post"], url_path="revisions/(?P<revision_id>[0-9]+)/restore")
    def restore_revision(self, request, pk=None, revision_id=None):
        """Restore an older snapshot onto the live item (creates a new 'restore' revision)."""
        item = self.get_object()
        try:
            rev = item.revisions.get(pk=revision_id)
        except VaultItemRevision.DoesNotExist:
            return Response({"detail": "Revision not found"}, status=404)
        item.title = rev.title
        item.category = rev.category
        item.username = rev.username
        item.url = rev.url
        item.notes = rev.notes
        item.rotation_period_days = rev.rotation_period_days
        item.document = rev.document
        item.configuration = rev.configuration
        item.password_changed_at = rev.password_changed_at
        item.secret = bytes(rev.secret) if rev.secret else None
        item.otp_seed = bytes(rev.otp_seed) if rev.otp_seed else None
        item.updated_by = request.user
        item.save()
        VaultItemRevision.snapshot_from(item, VaultItemRevision.Kind.RESTORE, request.user)
        log_action("vault.restored", user=request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title,
                   changes={"restored_revision": rev.pk, "kind": rev.kind}, ip=_ip(request))
        return Response({"restored": True, "revision": rev.pk})


def _otpauth_uri(label: str, seed: str) -> str:
    from urllib.parse import quote

    issuer = "IT-Adhesive"
    padded = seed + "=" * (-len(seed) % 8)
    return f"otpauth://totp/{quote(issuer)}:{quote(label)}?secret={padded}&issuer={quote(issuer)}&algorithm=SHA1&digits=6&period=30"


class SafeShareViewSet(viewsets.ModelViewSet):
    serializer_class = SafeShareSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        qs = SafeShare.objects.select_related("item", "item__organization")
        item = self.request.query_params.get("item")
        if item:
            try:
                qs = qs.filter(item_id=int(item))
            except (TypeError, ValueError):
                raise ValidationError({"item": "Must be an integer."})
        org = self.request.query_params.get("organization")
        if org:
            try:
                qs = qs.filter(item__organization_id=int(org))
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
        user = self.request.user
        if user.is_authenticated and not user.is_administrator():
            orgs = user.accessible_org_ids()
            if orgs is not None:
                qs = qs.filter(item__organization_id__in=orgs)
        return qs

    def perform_create(self, serializer):
        import secrets as _secrets

        user = self.request.user
        if not (user.is_administrator() or user.can("vault.edit")):
            raise PermissionDenied("Readers cannot create share links.")
        item = get_object_or_404(VaultItem.objects.all(), pk=self.request.data.get("item"))
        self.check_org_access(item.organization_id, need_edit=True)
        try:
            hours = int(self.request.data.get("hours") or 24)
            max_views = int(self.request.data.get("max_views") or 5)
        except (TypeError, ValueError):
            raise ValidationError({"detail": "hours and max_views must be integers."})
        if not 1 <= hours <= 720:
            raise ValidationError({"hours": "Must be between 1 and 720."})
        if not 1 <= max_views <= 1000:
            raise ValidationError({"max_views": "Must be between 1 and 1000."})
        share = serializer.save(
            item=item,
            token=_secrets.token_urlsafe(32),
            expires_at=timezone.now() + timezone.timedelta(hours=hours),
            max_views=max_views,
            created_by=self.request.user,
        )
        log_action("vault.share_created", user=self.request.user, organization=item.organization,
                   object_type="vault_item", object_id=item.pk, object_label=item.title,
                   changes={"expires_in_hours": hours, "max_views": share.max_views}, ip=_ip(self.request))
        return share

    def perform_update(self, serializer):
        self._require_share_write()
        # The serializer makes `item` read-only, but keep an explicit check so a
        # future serializer change cannot silently re-introduce cross-tenant
        # share re-pointing.
        new_item = serializer.validated_data.get("item")
        if new_item is not None and new_item.pk != serializer.instance.item_id:
            self.check_org_access(new_item.organization_id, need_edit=True)
        item = serializer.instance.item
        self.check_org_access(item.organization_id, need_edit=True)
        serializer.save()

    def perform_destroy(self, instance):
        self._require_share_write()
        self.check_org_access(instance.item.organization_id, need_edit=True)
        instance.delete()

    def _require_share_write(self):
        user = self.request.user
        if not (user.is_administrator() or user.can("vault.edit")):
            raise PermissionDenied("Readers cannot change share links.")

    def check_org_access(self, organization_id, need_edit: bool):
        user = self.request.user
        ok = user.can_edit_org_content(organization_id) if need_edit else user.can_access_org(organization_id)
        if not ok:
            raise PermissionDenied(
                "You do not have write access to this organization." if need_edit
                else "You do not have access to this organization."
            )

    @action(detail=True, methods=["post"])
    def revoke(self, request, pk=None):
        share = self.get_object()
        if not (request.user.is_administrator() or request.user.can("vault.edit")):
            raise PermissionDenied("Readers cannot revoke share links.")
        share.revoked = True
        share.save(update_fields=["revoked"])
        log_action("vault.share_revoked", user=request.user, organization=share.item.organization,
                   object_type="vault_item", object_id=share.item_id, object_label=share.item.title,
                   changes={"share": share.pk}, ip=_ip(request))
        return Response({"revoked": True})


class ShareRevealThrottle(SimpleRateThrottle):
    """IP-scoped throttle for the public share endpoint.

    `ScopedRateThrottle` reads the scope from `view.throttle_scope`, which is
    not set on function-based API views; subclassing `SimpleRateThrottle` keeps
    the configured `share` rate effective.
    """

    scope = "share"

    def get_ident(self, request):
        from apps.core.request import client_ip

        return client_ip(request) or super().get_ident(request)

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


@api_view(["POST"])
@authentication_classes([])
@permission_classes([])
@throttle_classes([ShareRevealThrottle])
def safe_share_reveal(request, token):
    """Public, unauthenticated reveal of a shared secret (rate-limited)."""
    with transaction.atomic():
        try:
            share = (
                SafeShare.objects.select_for_update()
                .select_related("item", "item__organization")
                .get(token=token)
            )
        except SafeShare.DoesNotExist:
            return Response({"detail": "Not found"}, status=404)
        if not share.is_valid:
            return Response(
                {"detail": "This link has expired, been revoked, or reached its view limit."},
                status=410,
            )

        item = share.item
        payload = {"title": item.title, "username": item.username, "url": item.url}
        if item.secret:
            try:
                payload["secret"] = crypto.decrypt(bytes(item.secret))
            except crypto.DecryptionError:
                payload["secret"] = None
        else:
            payload["secret"] = None

        # Increment under the row lock so concurrent requests cannot exceed max_views.
        share.views += 1
        share.save(update_fields=["views"])
        log_action(
            "vault.share_viewed",
            user=None,
            organization=item.organization,
            object_type="vault_item",
            object_id=item.pk,
            object_label=item.title,
            changes={"share": share.pk, "views": share.views, "max_views": share.max_views},
            ip=_ip(request),
        )
        return Response(payload)


@api_view(["GET"])
def vault_report(request):
    """At-risk report: reused, weak, and overdue-rotation secrets.

    Scoped to organizations the requester can access; reuse is detected by
    comparing decrypted values in memory (no secret-derived hashes at rest).
    """
    org = request.query_params.get("organization")
    qs = VaultItem.objects.filter(archived=False)
    if org:
        try:
            qs = qs.filter(organization_id=int(org))
        except (TypeError, ValueError):
            raise ValidationError({"organization": "Must be an integer."})
    user = request.user
    if not user.is_administrator():
        orgs = user.accessible_org_ids()
        if orgs is not None:
            qs = qs.filter(organization_id__in=orgs)

    items = list(qs)
    reused: dict[str, list[VaultItem]] = {}
    overdue, no_rotation = [], []
    for it in items:
        if it.secret:
            try:
                digest = crypto.decrypt(bytes(it.secret))
            except crypto.DecryptionError:
                digest = None
            if digest:
                reused.setdefault(digest, []).append(it)
        if it.rotation_status == "overdue":
            overdue.append(it)
        elif it.rotation_status == "unknown":
            no_rotation.append(it)

    reused_groups = [g for g in reused.values() if len(g) > 1]

    # weak check requires decryption; only flag obviously weak by length via revealed check is skipped —
    # instead use metadata: items with no rotation policy and age > 1 year
    from datetime import timedelta

    year_ago = timezone.now() - timedelta(days=365)
    stale = [it for it in items if it.created_at < year_ago and it.rotation_status == "unknown"]

    def brief(it):
        return {"id": it.pk, "title": it.title, "username": it.username, "organization": it.organization_id}

    return Response({
        "total": len(items),
        "reused": [[brief(i) for i in g] for g in reused_groups],
        "overdue": [brief(i) for i in overdue],
        "no_rotation_policy": [brief(i) for i in no_rotation],
        "stale": [brief(i) for i in stale],
        "score": max(
            0,
            100
            - 10 * len(reused_groups)
            - 5 * len(overdue)
            - 1 * len(stale),
        ),
    })


class WebhookViewSet(viewsets.ModelViewSet):
    """Outbound webhook subscriptions — administrator-managed only."""

    serializer_class = WebhookSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def check_permissions(self, request):
        super().check_permissions(request)
        if not (request.user.can("admin.settings") or request.user.is_break_glass):
            raise PermissionDenied("Webhooks are administrator-managed.")

    def get_queryset(self):
        qs = Webhook.objects.all()
        org = self.request.query_params.get("organization")
        if org:
            qs = qs.filter(organization_id=org)
        return qs

    def _check_url(self, url: str):
        ok, reason = _webhook_url_safe(url or "")
        if not ok:
            raise ValidationError({"url": reason})

    def perform_create(self, serializer):
        data = self.request.data
        self._check_url(data.get("url"))
        hook = serializer.save(organization_id=data.get("organization") or None)
        if data.get("secret"):
            hook.secret = crypto.encrypt(data["secret"])
            hook.save(update_fields=["secret"])
        log_action("webhook.created", user=self.request.user, organization=hook.organization,
                   object_type="webhook", object_id=hook.pk, object_label=hook.url, ip=_ip(self.request))

    def perform_update(self, serializer):
        if "url" in self.request.data:
            self._check_url(self.request.data.get("url"))
        hook = serializer.save()
        if "secret" in self.request.data:
            hook.secret = crypto.encrypt(self.request.data["secret"]) if self.request.data.get("secret") else None
            hook.save(update_fields=["secret"])

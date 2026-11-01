"""Governance: IP allowlist, notifications, completion, backups."""

import ipaddress
import json

from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import PermissionDenied as DRFPermissionDenied
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts import crypto
from apps.activity.models import log_action
from apps.core.permissions import OrgAccessMixin
from apps.governance.models import (
    BackupRecord,
    CompletionProfile,
    IpAllowlistEntry,
    Notification,
)
from apps.governance.serializers import (
    BackupRecordSerializer,
    CompletionProfileSerializer,
    IpAllowlistEntrySerializer,
    NotificationSerializer,
)


def _ip(request):
    from apps.core.request import client_ip

    return client_ip(request)


class IpAllowlistEntryViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    serializer_class = IpAllowlistEntrySerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    admin_only = True

    def get_queryset(self):
        qs = IpAllowlistEntry.objects.all()
        org = self.request.query_params.get("organization")
        if org:
            qs = qs.filter(organization_id=org)
        return self._accessible_org_filter(qs)

    def perform_create(self, serializer):
        cidr = serializer.validated_data.get("cidr") or ""
        try:
            ipaddress.ip_network(cidr, strict=False)
        except ValueError:
            raise DRFValidationError({"cidr": "Enter a valid CIDR network, e.g. 10.0.0.0/24."})
        entry = serializer.save()
        log_action("ip_allowlist.created", user=self.request.user, organization=entry.organization,
                   object_type="ip_allowlist", object_id=entry.pk, object_label=entry.cidr, ip=_ip(self.request))

    def perform_update(self, serializer):
        cidr = serializer.validated_data.get("cidr", serializer.instance.cidr)
        try:
            ipaddress.ip_network(cidr, strict=False)
        except ValueError:
            raise DRFValidationError({"cidr": "Enter a valid CIDR network, e.g. 10.0.0.0/24."})
        entry = serializer.save()
        log_action("ip_allowlist.updated", user=self.request.user, organization=entry.organization,
                   object_type="ip_allowlist", object_id=entry.pk, object_label=entry.cidr, ip=_ip(self.request))


class IpAllowlistMiddleware:
    """Blocks sessions from IPs outside the allowlists that apply to the user.

    Entries are per organization; only the organizations the user belongs to
    are considered. Administrators and break-glass accounts are exempt so a
    bad entry cannot lock out platform recovery.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = getattr(request, "user", None)
        if user and user.is_authenticated:
            from apps.governance.ip_allowlist import allowed_for_user

            remote = _ip(request)
            if not allowed_for_user(user, remote):
                log_action(
                    "auth.ip_blocked",
                    user=user,
                    ip=remote,
                    changes={"path": request.path[:200]},
                )
                from django.http import HttpResponseForbidden

                return HttpResponseForbidden(
                    json.dumps({"detail": "Your IP is not on the allowlist."}),
                    content_type="application/json",
                )
        return self.get_response(request)


class NotificationViewSet(viewsets.ModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        qs = Notification.objects.all()
        user_param = self.request.query_params.get("user")
        if user_param and user_param != "me":
            # Only administrators may read another user's notifications.
            if not self.request.user.is_administrator():
                raise DRFPermissionDenied("You may only read your own notifications.")
            try:
                qs = qs.filter(user_id=int(user_param))
            except (TypeError, ValueError):
                raise DRFValidationError({"user": "Must be an integer."})
        else:
            qs = qs.filter(user=self.request.user)
        if self.request.query_params.get("unread") == "true":
            qs = qs.filter(read=False)
        return qs

    def create(self, request, *args, **kwargs):
        if not request.user.is_administrator():
            raise DRFPermissionDenied("Only administrators may create notifications.")
        return super().create(request, *args, **kwargs)

    @action(detail=False, methods=["post"])
    def mark_read(self, request):
        ids = request.data.get("ids")
        qs = Notification.objects.filter(user=request.user, read=False)
        if ids:
            qs = qs.filter(pk__in=ids)
        updated = qs.update(read=True)
        return Response({"marked_read": updated})


def notify(user, kind, title, body="", link="", organization=None, organization_id=None):
    return Notification.objects.create(
        user=user, kind=kind, title=title[:255], body=body, link=link,
        organization=organization, organization_id=organization_id,
    )


class CompletionProfileViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    serializer_class = CompletionProfileSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    admin_only = True

    def get_queryset(self):
        qs = CompletionProfile.objects.select_related("organization")
        org = self.request.query_params.get("organization")
        if org:
            qs = qs.filter(organization_id=org)
        return self._accessible_org_filter(qs)

    @action(detail=False, methods=["get"])
    def status(self, request):
        """Completion status for one org: counts vs. profile targets."""
        from apps.assets.models import Configuration, Contact, Document, Domain, SslCertificate

        org = request.query_params.get("organization")
        if not org:
            return Response({"detail": "organization is required"}, status=400)
        if not request.user.can_access_org(int(org)):
            return Response({"detail": "You do not have access to this organization."}, status=403)
        profile, _ = CompletionProfile.objects.get_or_create(organization_id=org)
        checks = [
            ("configurations", profile.require_configurations,
             Configuration.objects.filter(organization_id=org, archived=False).count(), profile.min_configurations),
            ("contacts", profile.require_contacts,
             Contact.objects.filter(organization_id=org, archived=False).count(), profile.min_contacts),
            ("documents", profile.require_documents,
             Document.objects.filter(organization_id=org, archived=False).count(), profile.min_documents),
            ("domains", profile.require_domains,
             Domain.objects.filter(organization_id=org, archived=False).count(), 1),
            ("ssl", profile.require_ssl,
             SslCertificate.objects.filter(organization_id=org, archived=False).count(), 1),
        ]
        rows = []
        met = 0
        for name, required, count, minimum in checks:
            ok = (not required) or count >= minimum
            met += int(ok)
            rows.append({"module": name, "required": required, "count": count, "minimum": minimum, "complete": ok})
        return Response({
            "profile": CompletionProfileSerializer(profile).data,
            "modules": rows,
            "percent": round(100 * met / len(checks)),
        })


def _snapshot(org_id) -> dict:
    from apps.assets.models import Configuration, Contact, Document, Domain, SslCertificate
    from apps.vault.models import VaultItem

    def qs_to_rows(qs, fields):
        return [dict(zip(fields, row, strict=False)) for row in qs.values_list(*fields)]

    return {
        "exported_at": timezone.now().isoformat(),
        "organization": org_id,
        "configurations": qs_to_rows(
            Configuration.objects.filter(organization_id=org_id),
            ["id", "hostname", "display_name", "operating_system", "os_family", "os_version",
             "os_notes", "serial_number", "position", "installed_by", "installed_at",
             "purchased_by", "manufacturer", "model", "notes"],
        ),
        "contacts": qs_to_rows(
            Contact.objects.filter(organization_id=org_id),
            ["id", "first_name", "last_name", "title", "email", "phone", "mobile", "notes"],
        ),
        "documents": qs_to_rows(
            Document.objects.filter(organization_id=org_id),
            ["id", "title", "body", "visibility", "version"],
        ),
        "domains": qs_to_rows(
            Domain.objects.filter(organization_id=org_id),
            ["id", "domain", "registrar", "expiration_date", "auto_renew"],
        ),
        "ssl_certificates": qs_to_rows(
            SslCertificate.objects.filter(organization_id=org_id),
            ["id", "common_name", "issuer", "expiration_date"],
        ),
        "vault_metadata": qs_to_rows(
            VaultItem.objects.filter(organization_id=org_id),
            ["id", "title", "category", "username", "url", "password_changed_at", "rotation_period_days"],
        ),
    }


class BackupRecordViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    serializer_class = BackupRecordSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    admin_only = True

    def get_queryset(self):
        qs = BackupRecord.objects.select_related("organization", "created_by")
        org = self.request.query_params.get("organization")
        if org:
            qs = qs.filter(organization_id=org)
        return self._accessible_org_filter(qs)

    def perform_create(self, serializer):
        rec = serializer.save(created_by=self.request.user, organization_id=self.request.data.get("organization"))
        try:
            snapshot = _snapshot(rec.organization_id)
            plaintext = json.dumps(snapshot, default=str)
            rec.data = crypto.encrypt(plaintext)
            rec.size = len(plaintext.encode())
            rec.status = BackupRecord.Status.COMPLETE
        except Exception as exc:  # noqa: BLE001
            rec.status = BackupRecord.Status.FAILED
            rec.error = str(exc)[:2000]
        rec.save()
        log_action("backup.created", user=self.request.user, organization=rec.organization,
                   object_type="backup", object_id=rec.pk,
                   object_label=f"backup #{rec.pk}", changes={"status": rec.status}, ip=_ip(self.request))

    @action(detail=True, methods=["get"])
    def download(self, request, pk=None):
        rec = self.get_object()
        if not rec.data:
            return Response({"detail": "No data"}, status=404)
        try:
            plaintext = crypto.decrypt(bytes(rec.data))
        except crypto.DecryptionError:
            return Response({"detail": "Decryption failed"}, status=400)
        from django.http import HttpResponse

        resp = HttpResponse(plaintext, content_type="application/json")
        resp["Content-Disposition"] = f'attachment; filename="it-adhesive-backup-org{rec.organization_id}-{rec.pk}.json"'
        log_action("backup.downloaded", user=request.user, organization=rec.organization,
                   object_type="backup", object_id=rec.pk, object_label=f"backup #{rec.pk}", ip=_ip(request))
        return resp


@api_view(["GET"])
def governance_overview(request):
    """One-call governance overview for the dashboard."""
    org = request.query_params.get("organization")
    if not org:
        return Response({"detail": "organization is required"}, status=400)
    if not request.user.can_access_org(int(org)):
        return Response({"detail": "You do not have access to this organization."}, status=403)
    unread = Notification.objects.filter(user=request.user, read=False).count()
    allowlist = IpAllowlistEntry.objects.filter(organization_id=org, active=True).count()
    backups = BackupRecord.objects.filter(organization_id=org).count()
    return Response({
        "unread_notifications": unread,
        "allowlist_entries": allowlist,
        "backups": backups,
    })

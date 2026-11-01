import hashlib
import re
import tempfile

from django.contrib.contenttypes.models import ContentType
from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.db.models import OuterRef, Subquery, Value
from django.db.models.functions import Coalesce, Lower, NullIf
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.activity.models import log_action
from apps.assets.models import (
    Attachment,
    Configuration,
    ConfigurationInterface,
    ConfigurationType,
    Contact,
    Document,
    DocumentFlag,
    DocumentFolder,
    DocumentVersion,
    DocumentVersionAttachment,
    Domain,
    FlexibleAsset,
    FlexibleAssetField,
    FlexibleAssetType,
    OperatingSystemVersion,
    PdfExport,
    SslCertificate,
    Template,
    ensure_system_configuration_types,
    ensure_system_os_versions,
    get_or_create_blob,
)
from apps.assets.os_catalog import OS_FAMILIES
from apps.assets.serializers import (
    AttachmentSerializer,
    ConfigurationDetailSerializer,
    ConfigurationInterfaceSerializer,
    ConfigurationListSerializer,
    ConfigurationTypeSerializer,
    ContactSerializer,
    DocumentDetailSerializer,
    DocumentFlagSerializer,
    DocumentFolderSerializer,
    DocumentListSerializer,
    DocumentVersionSerializer,
    DocumentVersionSummarySerializer,
    DomainSerializer,
    FlexibleAssetDetailSerializer,
    FlexibleAssetFieldSerializer,
    FlexibleAssetListSerializer,
    FlexibleAssetTypeSerializer,
    OperatingSystemVersionSerializer,
    PdfExportSerializer,
    SslCertificateSerializer,
    TemplateSerializer,
)
from apps.core.models import Revision, record_revision
from apps.core.ordering import OrderingMixin
from apps.core.permissions import OrgAccessMixin

MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB per file, all stored as bytea


def _notify_flag_assignment(flag, actor=None):
    """Tell a flag's assignee they were handed it, deep-linking to the document.

    The link carries ?flag=<id> so the document page can scroll to and flash
    the specific flag they were assigned.
    """
    from apps.governance.views import notify

    assignee = flag.assigned_to
    if assignee is None or flag.resolved:
        return
    if actor is not None and getattr(actor, "pk", None) == assignee.pk:
        return  # assigning to yourself needs no notification
    doc = flag.document
    body = flag.get_kind_display()
    if flag.note:
        body = f"{body} — {flag.note}"
    if flag.due_date:
        body = f"{body} (due {flag.due_date})"
    notify(
        assignee,
        "assignment",
        f"Flag assigned: {doc.title}",
        body,
        f"/organizations/{doc.organization_id}/documents/{doc.pk}?flag={flag.pk}",
        organization=doc.organization,
    )


# Only these types may be rendered inline by a browser. Everything else is
# forced to download so a crafted upload cannot execute as a same-origin HTML
# or SVG document.
SAFE_INLINE_MIMES = {
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/bmp",
    "image/x-icon",
    "image/vnd.microsoft.icon",
}

_IMAGE_FORMAT_MIMES = {
    "PNG": "image/png",
    "JPEG": "image/jpeg",
    "GIF": "image/gif",
    "WEBP": "image/webp",
    "BMP": "image/bmp",
    "ICO": "image/x-icon",
}


def _detect_attachment_mime(upload) -> str:
    """Derive a safe MIME type from file bytes, not the client's header."""
    upload.seek(0)
    head = upload.read(16)
    upload.seek(0)
    if head.startswith(b"%PDF"):
        return "application/pdf"
    try:
        from PIL import Image

        image = Image.open(upload)
        fmt = (image.format or "").upper()
    except Exception:  # noqa: BLE001 - non-images are stored as opaque bytes
        return "application/octet-stream"
    finally:
        upload.seek(0)
    return _IMAGE_FORMAT_MIMES.get(fmt, "application/octet-stream")


def _stream_payload(payload, mime_type, filename, size, disposition="attachment"):
    """Stream a stored blob without copying it into one large response body."""
    from django.http import StreamingHttpResponse

    view = payload if isinstance(payload, memoryview) else memoryview(payload or b"")
    chunk_size = 1024 * 1024

    def chunks():
        for start in range(0, len(view), chunk_size):
            yield view[start:start + chunk_size]

    resp = StreamingHttpResponse(chunks(), content_type=mime_type)
    safe_filename = (filename or "download").replace('"', "").replace("\r", "").replace("\n", "")
    resp["Content-Disposition"] = f'{disposition}; filename="{safe_filename}"'
    resp["Content-Length"] = str(size or len(view))
    return resp


def _purge_object_attachments(obj):
    """Attachments use a generic FK — they must be removed with their parent."""
    ct = ContentType.objects.get_for_model(obj.__class__)
    Attachment.objects.filter(content_type=ct, object_id=obj.pk).delete()


def _is_document_attachment(content_type):
    return content_type.app_label == "assets" and content_type.model == "document"


def _has_meaningful_body(html):
    body = html or ""
    if re.search(r"<(img|video|audio|iframe|table)\b", body, re.IGNORECASE):
        return True
    return bool(re.sub(r"<[^>]+>", "", body).strip())


def _document_has_prior_state(doc):
    """Whether the document has content/files worth preserving in a version."""
    if doc.version > 1 or _has_meaningful_body(doc.body):
        return True
    ct = ContentType.objects.get_for_model(Document)
    return Attachment.objects.filter(
        content_type=ct, object_id=doc.pk, is_inline=False
    ).exists()


def _snapshot_document_state(doc, user):
    """Save the current document state as a version, then advance the live version.

    Attachment changes call this *before* mutating the file set, so the snapshot
    retains the state being replaced and the live document keeps the new state.
    """
    version, _ = DocumentVersion.objects.update_or_create(
        document=doc,
        version=doc.version,
        defaults={"title": doc.title, "body": doc.body, "created_by": user},
    )
    version.snapshot_attachments()
    doc.version += 1
    doc.updated_by = user
    doc.save(update_fields=["version", "updated_by", "updated_at"])
    return version


def _ip(request):
    from apps.core.request import client_ip

    return client_ip(request)


def _fire(event: str, organization_id, payload: dict):
    """Fire a platform webhook event without importing vault at module load."""
    from apps.vault.views import fire_event

    try:
        fire_event(event, organization_id, payload)
    except Exception:  # noqa: BLE001 - webhooks must never break the request
        pass


class OrganizationScopedMixin(OrgAccessMixin):
    """Filters queryset by ?organization= and stamps organization on create.

    Role enforcement (readers read-only, editors within assigned orgs,
    admins everywhere) is inherited from OrgAccessMixin.
    """

    organization_field = "organization"

    def get_organization(self):
        raw = self.request.query_params.get("organization") or self.request.data.get("organization")
        if raw in (None, ""):
            return None
        try:
            return int(raw)
        except (TypeError, ValueError):
            raise ValidationError({"organization": "Must be an integer."})

    def get_queryset(self):
        qs = super().get_queryset()
        org = self.get_organization()
        if org:
            qs = qs.filter(**{f"{self.organization_field}_id": org})
        qs = self._accessible_org_filter(qs)
        if self.request.query_params.get("include_archived") != "true":
            qs = qs.filter(archived=False) if hasattr(qs.model, "archived") else qs
        search = self.request.query_params.get("search")
        if search and hasattr(qs.model, "search_fields"):
            pass
        return qs

    def perform_create(self, serializer):
        self.check_write_access()
        org = self.get_organization()
        if org:
            self.check_org_access(org, need_edit=True)
        kwargs = {}
        if org and self.organization_field in [f.name for f in serializer.Meta.model._meta.fields]:
            kwargs[f"{self.organization_field}_id"] = org
        obj = serializer.save(**kwargs)
        record_revision(obj, Revision.Kind.CREATE, self.request.user)
        log_action(
            f"{self.basename}.created", user=self.request.user, organization=obj.organization if hasattr(obj, "organization") else None,
            object_type=self.basename, object_id=obj.pk, object_label=str(obj), ip=_ip(self.request),
        )

    def perform_update(self, serializer):
        self.check_write_access()
        instance = serializer.instance
        if hasattr(instance, "organization_id") and instance.organization_id:
            self.check_org_access(instance.organization_id, need_edit=True)
        obj = serializer.save()
        record_revision(obj, Revision.Kind.SAVE, self.request.user)
        log_action(
            f"{self.basename}.updated", user=self.request.user, organization=obj.organization if hasattr(obj, "organization") else None,
            object_type=self.basename, object_id=obj.pk, object_label=str(obj), ip=_ip(self.request),
        )

    def perform_destroy(self, instance):
        self.check_write_access()
        if hasattr(instance, "organization_id") and instance.organization_id:
            self.check_org_access(instance.organization_id, need_edit=True)
        org = instance.organization if hasattr(instance, "organization") else None
        log_action(
            f"{self.basename}.deleted", user=self.request.user, organization=org,
            object_type=self.basename, object_id=instance.pk, object_label=str(instance), ip=_ip(self.request),
        )
        instance.delete()

    def get_object(self):
        """Reach an item even when it is archived (get_queryset hides them).

        Needed so detail pages load and "Restore" works from inside an
        archived item. Applies to every detail lookup (versions, publish,
        rollback, …); list-style actions keep the filtered queryset.
        Archive/unarchive still go through _set_archived.
        """
        lookup = self.lookup_url_kwarg or self.lookup_field
        if lookup in self.kwargs:
            obj = get_object_or_404(self._archiveable_queryset(), pk=self.kwargs[lookup])
            self.check_object_permissions(self.request, obj)
            return obj
        return super().get_object()

    def _archiveable_queryset(self):
        """Bypasses the include_archived filter so archived items stay reachable.

        Each viewset overrides get_queryset() without setting .queryset, so
        super().get_queryset() would assert; use the model manager instead.
        """
        model = self.get_serializer_class().Meta.model
        qs = model._default_manager.all()
        org = self.get_organization()
        if org:
            qs = qs.filter(**{f"{self.organization_field}_id": org})
        return self._accessible_org_filter(qs)

    def _scoped(self, qs):
        """Org param filter + accessible-org filter + archived filter."""
        org = self.get_organization()
        if org:
            qs = qs.filter(**{f"{self.organization_field}_id": org})
        qs = self._accessible_org_filter(qs)
        if self.request.query_params.get("include_archived") != "true" and hasattr(qs.model, "archived"):
            qs = qs.filter(archived=False)
        return qs

    def _set_archived(self, request, pk, value):
        if not hasattr(self.get_queryset().model, "archived"):
            return Response({"detail": "This item type cannot be archived."}, status=status.HTTP_400_BAD_REQUEST)
        obj = get_object_or_404(self._archiveable_queryset(), pk=pk)
        self.check_object_permissions(request, obj)
        obj.archived = value
        obj.save(update_fields=["archived"])
        record_revision(obj, Revision.Kind.SAVE, request.user)
        log_action(
            f"{self.basename}.{'archived' if value else 'unarchived'}", user=request.user,
            organization=obj.organization if hasattr(obj, "organization") else None,
            object_type=self.basename, object_id=obj.pk, object_label=str(obj), ip=_ip(request),
        )
        return Response({"id": obj.pk, "archived": obj.archived})

    @action(detail=True, methods=["post"])
    def archive(self, request, pk=None):
        return self._set_archived(request, pk, True)

    @action(detail=True, methods=["post"])
    def unarchive(self, request, pk=None):
        return self._set_archived(request, pk, False)


class ConfigurationTypeViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = ConfigurationTypeSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def perform_create(self, serializer):
        # Only administrators may add global (organization-less) types; editors
        # must create them inside an organization they can edit.
        if self.get_organization() is None and not self.request.user.is_administrator():
            raise ValidationError({"organization": "organization is required."})
        super().perform_create(serializer)

    def get_queryset(self):
        ensure_system_configuration_types()
        from django.db.models import Q

        # System types (no org) are visible to everyone; org types only where accessible.
        qs = ConfigurationType.objects.filter(organization__isnull=True) | self._accessible_org_filter(
            ConfigurationType.objects.filter(organization__isnull=False)
        )
        org = self.get_organization()
        if org:
            qs = qs.filter(Q(organization_id=org) | Q(organization__isnull=True))
        return qs.distinct().order_by("name")


class OperatingSystemVersionViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = OperatingSystemVersionSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        ensure_system_os_versions()
        from django.db.models import Q

        qs = OperatingSystemVersion.objects.filter(organization__isnull=True) | self._accessible_org_filter(
            OperatingSystemVersion.objects.filter(organization__isnull=False)
        )
        org = self.get_organization()
        if org:
            qs = qs.filter(Q(organization_id=org) | Q(organization__isnull=True))
        family = self.request.query_params.get("family")
        if family:
            qs = qs.filter(family=family)
        return qs.distinct().order_by("family", "sort_order", "version")

    def perform_create(self, serializer):
        self.check_write_access()
        org = self.get_organization()
        if not org:
            raise ValidationError({"organization": "organization is required."})
        self.check_org_access(org, need_edit=True)
        family = serializer.validated_data.get("family")
        version = serializer.validated_data.get("version")
        if OperatingSystemVersion.objects.filter(
            organization__isnull=True, family=family, version__iexact=version
        ).exists():
            raise ValidationError({"version": "This is a built-in version; pick it from the list."})
        if OperatingSystemVersion.objects.filter(
            organization_id=org, family=family, version__iexact=version
        ).exists():
            raise ValidationError({"version": "This version already exists for this organization."})
        serializer.save(organization_id=org, is_system=False)

    def perform_update(self, serializer):
        if serializer.instance.is_system:
            raise PermissionDenied("Built-in OS versions cannot be edited.")
        super().perform_update(serializer)

    def perform_destroy(self, instance):
        if instance.is_system:
            raise PermissionDenied("Built-in OS versions cannot be deleted.")
        super().perform_destroy(instance)


class ConfigurationViewSet(OrderingMixin, OrganizationScopedMixin, viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]
    default_ordering = "hostname"

    @property
    def ordering_map(self):
        def first_interface(field):
            return Subquery(
                ConfigurationInterface.objects.filter(configuration=OuterRef("pk"))
                .order_by("position", "id")
                .values(field)[:1]
            )

        return {
            "name": Lower(Coalesce(NullIf("display_name", Value("")), "hostname")),
            "status": Lower("status"),
            "type": Lower("configuration_type__name"),
            "os": Lower("operating_system"),
            "version": Lower("os_version"),
            "primary_ip": first_interface("ip_address"),
            "primary_mac": first_interface("mac_address"),
            "serial_number": Lower("serial_number"),
            "expires": "warranty_expires",
            "location": Lower("location__name"),
            "contact": Lower("contact__last_name"),
            "updated": "updated_at",
            "created": "created_at",
            "hostname": Lower("hostname"),
            "position": Lower("position"),
            "installed_by": Lower("installed_by"),
            "installed": "installed_at",
            "purchased_by": Lower("purchased_by"),
            "notes": Lower("notes"),
            "os_notes": Lower("os_notes"),
            "purchased": "purchase_date",
            "manufacturer": Lower("manufacturer"),
            "model": Lower("model"),
        }

    def get_serializer_class(self):
        if self.action in ("retrieve", "update", "partial_update", "create"):
            return ConfigurationDetailSerializer
        return ConfigurationListSerializer

    def get_queryset(self):
        qs = self._scoped(
            Configuration.objects.select_related("configuration_type", "location", "organization").prefetch_related("interfaces")
        )
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q

            qs = qs.filter(
                Q(hostname__icontains=search)
                | Q(display_name__icontains=search)
                | Q(serial_number__icontains=search)
                | Q(operating_system__icontains=search)
                | Q(os_version__icontains=search)
                | Q(os_notes__icontains=search)
                | Q(position__icontains=search)
                | Q(installed_by__icontains=search)
                | Q(purchased_by__icontains=search)
                | Q(manufacturer__icontains=search)
                | Q(model__icontains=search)
                | Q(interfaces__name__icontains=search)
                | Q(interfaces__ip_address__icontains=search)
                | Q(interfaces__mac_address__icontains=search)
                | Q(interfaces__vlan__icontains=search)
            ).distinct()
        return self.apply_ordering(qs)

    @action(detail=True, methods=["post"], url_path="copy")
    def copy(self, request, pk=None):
        """Clone this configuration and its interfaces into a new item."""
        src = self.get_object()
        if src.organization_id:
            self.check_org_access(src.organization_id, need_edit=True)
        clone = Configuration.objects.create(
            organization_id=src.organization_id,
            configuration_type_id=src.configuration_type_id,
            location_id=src.location_id,
            hostname=f"{src.hostname} — copy",
            display_name=src.display_name,
            operating_system=src.operating_system,
            os_family=src.os_family,
            os_version=src.os_version,
            os_notes=src.os_notes,
            serial_number=src.serial_number,
            asset_tag=src.asset_tag,
            model=src.model,
            manufacturer=src.manufacturer,
            position=src.position,
            installed_by=src.installed_by,
            installed_at=src.installed_at,
            purchased_by=src.purchased_by,
            purchase_date=src.purchase_date,
            warranty_expires=src.warranty_expires,
            username=src.username,
            password_ref=src.password_ref,
            notes=src.notes,
            status=src.status,
            contact_id=src.contact_id,
            archived=False,
            created_by=request.user,
        )
        ConfigurationInterface.objects.bulk_create([
            ConfigurationInterface(
                configuration=clone,
                name=i.name, mac_address=i.mac_address, ip_address=i.ip_address,
                subnet=i.subnet, vlan=i.vlan, port=i.port, notes=i.notes, position=i.position,
            )
            for i in src.interfaces.all()
        ])
        record_revision(clone, Revision.Kind.CREATE, request.user)
        log_action(
            "configuration.copied", user=request.user, organization=src.organization,
            object_type="configuration", object_id=clone.pk, object_label=str(clone), ip=_ip(request),
        )
        return Response(ConfigurationDetailSerializer(clone).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="interfaces")
    def add_interface(self, request, pk=None):
        config = self.get_object()
        serializer = ConfigurationInterfaceSerializer(data={**request.data, "configuration": config.pk})
        serializer.is_valid(raise_exception=True)
        iface = serializer.save()
        # New interfaces land at the end of the manual order.
        last = config.interfaces.exclude(pk=iface.pk).order_by("-position", "-id").first()
        iface.position = (last.position + 1) if last else 0
        iface.save(update_fields=["position"])
        record_revision(config, Revision.Kind.SAVE, request.user)
        return Response(ConfigurationInterfaceSerializer(iface).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="interfaces/reorder")
    def reorder_interfaces(self, request, pk=None):
        """Persist a new interface order. The first interface becomes the primary IP."""
        config = self.get_object()
        order = request.data.get("order")
        if not isinstance(order, list) or not order:
            raise ValidationError({"order": "Expected a non-empty list of interface ids."})
        try:
            order = [int(x) for x in order]
        except (TypeError, ValueError):
            raise ValidationError({"order": "Interface ids must be integers."})
        current = list(config.interfaces.values_list("id", flat=True))
        if sorted(order) != sorted(current):
            raise ValidationError({"order": "Order must contain exactly this configuration's interface ids."})
        by_id = {i.id: i for i in config.interfaces.all()}
        for idx, iface_id in enumerate(order):
            by_id[iface_id].position = idx
        ConfigurationInterface.objects.bulk_update(by_id.values(), ["position"])
        record_revision(config, Revision.Kind.SAVE, request.user)
        return Response(ConfigurationDetailSerializer(config).data)

    @action(detail=True, methods=["post"], url_path="interfaces/save")
    def save_interfaces(self, request, pk=None):
        """Apply a batch of inline interface edits as a single revision."""
        config = self.get_object()
        updates = request.data.get("updates")
        if not isinstance(updates, list) or not updates:
            raise ValidationError({"updates": "Expected a non-empty list of {id, ...fields} objects."})
        allowed = ("name", "ip_address", "mac_address", "vlan", "subnet", "port", "notes")
        for upd in updates:
            iface = get_object_or_404(ConfigurationInterface, pk=upd.get("id"), configuration=config)
            for field in allowed:
                if field in upd:
                    setattr(iface, field, upd[field])
            iface.save()
        record_revision(config, Revision.Kind.SAVE, request.user)
        return Response(ConfigurationDetailSerializer(config).data)

    @action(detail=True, methods=["delete"], url_path="interfaces/(?P<iface_id>[0-9]+)")
    def delete_interface(self, request, pk=None, iface_id=None):
        config = self.get_object()
        deleted, _ = ConfigurationInterface.objects.filter(pk=iface_id, configuration=config).delete()
        if not deleted:
            return Response(status=status.HTTP_404_NOT_FOUND)
        record_revision(config, Revision.Kind.SAVE, request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ContactViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = ContactSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = self._scoped(Contact.objects.select_related("location", "organization"))
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q

            qs = qs.filter(Q(first_name__icontains=search) | Q(last_name__icontains=search) | Q(email__icontains=search))
        if str(self.request.query_params.get("important", "")).lower() in ("1", "true", "yes"):
            qs = qs.filter(is_important=True)
        return qs


class DocumentFolderViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = DocumentFolderSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return self._scoped(DocumentFolder.objects.select_related("parent"))

    def perform_destroy(self, instance):
        """Delete a folder with a choice of what happens to its contents.

        ?delete_files=true  (default) — delete the folder and the documents in it
        ?delete_files=false — move the documents (and subfolders) to the parent
        """
        delete_files = str(self.request.query_params.get("delete_files", "true")).lower() != "false"
        parent = instance.parent
        docs = Document.objects.filter(folder=instance)
        if delete_files:
            count = docs.count()
            for doc in docs:
                _purge_object_attachments(doc)
            docs.delete()
        else:
            count = docs.update(folder=parent)
        DocumentFolder.objects.filter(parent=instance).update(parent=parent)
        log_action("document-folder.deleted", user=self.request.user,
                   organization=instance.organization, object_type="document_folder",
                   object_id=instance.pk, object_label=instance.name,
                   changes={"delete_files": str(delete_files), "documents": str(count)},
                   ip=_ip(self.request))
        instance.delete()


class DocumentViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]

    def get_serializer_class(self):
        if self.action in ("retrieve", "update", "partial_update", "create"):
            return DocumentDetailSerializer
        return DocumentListSerializer

    def get_queryset(self):
        qs = self._scoped(
            Document.objects.select_related("folder", "organization", "updated_by").prefetch_related("flags")
        )
        folder = self.request.query_params.get("folder")
        if folder == "root":
            qs = qs.filter(folder__isnull=True)
        elif folder:
            try:
                qs = qs.filter(folder_id=int(folder))
            except (TypeError, ValueError):
                raise ValidationError({"folder": "Must be an integer or 'root'."})
        search = self.request.query_params.get("search")
        if search:
            qs = qs.filter(title__icontains=search)
        return qs

    def retrieve(self, request, *args, **kwargs):
        obj = self.get_object()
        serializer = self.get_serializer(obj)
        return Response(serializer.data)

    def perform_create(self, serializer):
        org = self.get_organization()
        doc = serializer.save(
            organization_id=org,
            created_by=self.request.user,
            updated_by=self.request.user,
        )
        log_action("document.created", user=self.request.user, organization=doc.organization,
                   object_type="document", object_id=doc.pk, object_label=doc.title, ip=_ip(self.request))

    def perform_update(self, serializer):
        # Metadata/draft updates never create versions — versioning happens only
        # on `publish` (editor close) and `rollback`.
        doc = serializer.save(updated_by=self.request.user)
        log_action("document.updated", user=self.request.user, organization=doc.organization,
                   object_type="document", object_id=doc.pk, object_label=doc.title, ip=_ip(self.request))

    @action(detail=True, methods=["post"])
    def publish(self, request, pk=None):
        """Finalize an editing session: one version per editor close.

        Snapshots the current title/body into DocumentVersion (the state being
        replaced), applies the new content, bumps `version`, clears the draft.
        A no-op (no version) if the content is unchanged.
        """
        doc = self.get_object()
        new_body = request.data.get("body", doc.body)
        if new_body is None:
            raise ValidationError({"body": "This field is required."})
        if doc.is_uploaded and (new_body or "") != (doc.body or ""):
            raise ValidationError({"detail": "Uploaded files cannot change content. Replace the file instead."})
        new_title = request.data.get("title", doc.title)
        new_visibility = request.data.get("visibility", doc.visibility)
        new_title = (new_title or "").strip()
        if not new_title:
            raise ValidationError({"title": "This field is required."})
        if len(new_title) > 255:
            raise ValidationError({"title": "Must be 255 characters or fewer."})
        if new_visibility not in ("internal", "external"):
            raise ValidationError({"visibility": "Must be 'internal' or 'external'."})

        unchanged = (
            (new_body or "") == (doc.body or "")
            and (new_title or "") == (doc.title or "")
            and new_visibility == doc.visibility
        )
        if unchanged:
            # Nothing changed — just clear any stale draft.
            if doc.draft_body:
                doc.draft_body = ""
                doc.draft_updated_at = None
                doc.save(update_fields=["draft_body", "draft_updated_at"])
            return Response(DocumentDetailSerializer(doc).data)

        from django.db import transaction

        with transaction.atomic():
            if not doc.is_uploaded and ((doc.body or "").strip() or doc.version > 1):
                # Uploaded files keep no body history; version snapshot applies to authored docs.
                # Skip the first snapshot when there is no prior content (avoids a junk
                # "empty v1" at the top of every new document's history).
                version, _ = DocumentVersion.objects.update_or_create(
                    document=doc, version=doc.version,
                    defaults={"title": doc.title, "body": doc.body, "created_by": request.user},
                )
                version.snapshot_attachments()
                doc.version = doc.version + 1
            doc.title = new_title or doc.title
            doc.body = new_body if not doc.is_uploaded else doc.body
            doc.visibility = new_visibility
            doc.updated_by = request.user
            doc.draft_body = ""
            doc.draft_updated_at = None
            doc.save()
        log_action("document.updated", user=request.user, organization=doc.organization,
                   object_type="document", object_id=doc.pk, object_label=doc.title,
                   changes={"published_version": doc.version}, ip=_ip(request))
        return Response(DocumentDetailSerializer(doc).data)

    @action(detail=True, methods=["post"])
    def discard_draft(self, request, pk=None):
        """Drop an in-progress editing session without creating a version."""
        doc = self.get_object()
        doc.draft_body = ""
        doc.draft_updated_at = None
        doc.save(update_fields=["draft_body", "draft_updated_at"])
        return Response(DocumentDetailSerializer(doc).data)

    @action(detail=True, methods=["get"])
    def versions(self, request, pk=None):
        """Version history — summary rows only; fetch a row's body via version_detail."""
        doc = self.get_object()
        versions = DocumentVersion.objects.filter(document=doc).select_related("created_by")
        return Response(DocumentVersionSummarySerializer(versions, many=True).data)

    @action(detail=True, methods=["get"], url_path=r"versions/(?P<version_id>[0-9]+)")
    def version_detail(self, request, pk=None, version_id=None):
        """A single version with its body (for preview/diff)."""
        doc = self.get_object()
        version = get_object_or_404(DocumentVersion, pk=version_id, document=doc)
        return Response(DocumentVersionSerializer(version).data)

    @action(
        detail=True,
        methods=["get"],
        url_path=r"versions/(?P<version_id>[0-9]+)/attachments/(?P<attachment_id>[0-9]+)/(?P<mode>download|view)",
    )
    def version_attachment(self, request, pk=None, version_id=None, attachment_id=None, mode="download"):
        """Serve an attachment byte-for-byte as it existed in a saved version."""

        doc = self.get_object()
        version = get_object_or_404(DocumentVersion, pk=version_id, document=doc)
        snapshot = get_object_or_404(DocumentVersionAttachment, pk=attachment_id, version=version)
        log_action(
            "document.version_attachment_viewed" if mode == "view" else "document.version_attachment_downloaded",
            user=request.user,
            organization=doc.organization,
            object_type="document_version_attachment",
            object_id=snapshot.pk,
            object_label=f"{doc.title} v{version.version} · {snapshot.filename}",
            ip=_ip(request),
        )
        disposition = "inline" if mode == "view" and snapshot.mime_type in SAFE_INLINE_MIMES else "attachment"
        return _stream_payload(
            snapshot.payload(), snapshot.mime_type, snapshot.filename, snapshot.size, disposition
        )

    @action(detail=True, methods=["post"], url_path="pdf-jobs")
    def create_pdf_job(self, request, pk=None):
        """Queue an async PDF render (or return an existing queued/ready job)."""
        from django.db.models import Q
        from django.utils import timezone
        from django_q.tasks import async_task

        doc = self.get_object()
        if doc.is_uploaded:
            raise ValidationError({"detail": "Uploaded files are downloaded as their original file, not PDF."})
        theme = (request.data.get("theme") or "light")[:16]
        accent = (request.data.get("accent") or "blue")[:16]
        try:
            width = int(request.data.get("width")) if request.data.get("width") else None
        except (TypeError, ValueError):
            width = None
        if width is not None:
            width = max(400, min(width, 2000))

        existing = (
            PdfExport.objects.filter(
                document=doc, version=doc.version, theme=theme, accent=accent, width=width
            )
            .filter(
                Q(status__in=[PdfExport.Status.PENDING, PdfExport.Status.RUNNING])
                | Q(status=PdfExport.Status.DONE, expires_at__gt=timezone.now())
            )
            .order_by("-created_at")
            .first()
        )
        if existing:
            status_code = 200 if existing.status == PdfExport.Status.DONE else 202
            return Response(PdfExportSerializer(existing).data, status=status_code)

        job = PdfExport.objects.create(
            document=doc,
            version=doc.version,
            theme=theme,
            accent=accent,
            width=width,
            created_by=request.user,
        )
        async_task("apps.assets.pdf_tasks.render_pdf_job", job.pk, timeout=180)
        log_action(
            "document.pdf_export_queued",
            user=request.user,
            organization=doc.organization,
            object_type="document",
            object_id=doc.pk,
            object_label=doc.title,
            changes={"job": job.pk, "version": doc.version},
            ip=_ip(request),
        )
        return Response(PdfExportSerializer(job).data, status=202)

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """Export the authored document body as a PDF (server-side, WeasyPrint)."""
        import logging

        from django.http import HttpResponse

        from apps.assets.pdf import pdf_filename, render_document_pdf

        doc = self.get_object()
        if doc.is_uploaded:
            raise ValidationError({"detail": "Uploaded files are downloaded as their original file, not PDF."})
        mode = request.query_params.get("theme") or request.query_params.get("mode") or "light"
        accent = request.query_params.get("accent") or "blue"
        raw_width = request.query_params.get("width")
        try:
            content_width = int(raw_width) if raw_width else None
        except (TypeError, ValueError):
            content_width = None
        try:
            payload = render_document_pdf(doc, mode=mode, accent=accent, content_width=content_width)
        except Exception as exc:  # renderer/geometry errors should not 500 the API
            logging.getLogger(__name__).exception("PDF export failed for document %s", doc.pk)
            raise ValidationError({"detail": f"PDF rendering failed: {exc}"}) from exc
        return HttpResponse(
            payload,
            content_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{pdf_filename(doc.title)}"'},
        )

    @action(detail=True, methods=["post"])
    def move(self, request, pk=None):
        """Move a document to a folder (or root) — no version churn, unlike PATCH."""
        doc = self.get_object()
        folder_id = request.data.get("folder")
        if folder_id:
            folder = get_object_or_404(DocumentFolder, pk=folder_id, organization_id=doc.organization_id)
        else:
            folder = None
        doc.folder = folder
        doc.save(update_fields=["folder"])
        log_action("document.moved", user=request.user, organization=doc.organization,
                   object_type="document", object_id=doc.pk, object_label=doc.title,
                   changes={"folder": folder.name if folder else "root"}, ip=_ip(request))
        return Response({"id": doc.pk, "folder": folder_id})

    @action(detail=False, methods=["post"])
    def bulk(self, request):
        """Bulk actions on selected documents: move, copy, delete.

        Payload: {"action": "move"|"copy"|"delete", "ids": [..],
                  "folder": <id|null>}  # folder only used for move
        """
        from django.db import transaction

        action = (request.data.get("action") or "").strip()
        ids = request.data.get("ids") or []
        if action not in ("move", "copy", "delete"):
            raise ValidationError({"action": "Must be one of: move, copy, delete."})
        if not ids:
            raise ValidationError({"ids": "No documents selected."})

        org = self.get_organization()
        qs = Document.objects.filter(pk__in=ids)
        if org:
            qs = qs.filter(organization_id=org)
        qs = self._accessible_org_filter(qs)
        docs = list(qs)
        for doc in docs:
            self.check_org_access(doc.organization_id, need_edit=True)
        if len(docs) != len(set(ids)):
            raise ValidationError({"ids": "Some documents were not found."})

        results = []
        with transaction.atomic():
            if action == "move":
                folder_id = request.data.get("folder")
                if folder_id:
                    folder = get_object_or_404(
                        DocumentFolder, pk=folder_id, organization_id=docs[0].organization_id
                    )
                else:
                    folder = None
                for doc in docs:
                    doc.folder = folder
                    doc.save(update_fields=["folder"])
                    log_action("document.moved", user=request.user, organization=doc.organization,
                               object_type="document", object_id=doc.pk, object_label=doc.title, ip=_ip(request))
                results = [{"id": d.pk, "title": d.title} for d in docs]
            elif action == "copy":
                ct = ContentType.objects.get_for_model(Document)
                for doc in docs:
                    clone = Document.objects.create(
                        organization_id=doc.organization_id,
                        folder_id=doc.folder_id,
                        title=f"{doc.title} (copy)",
                        body=doc.body,
                        visibility=doc.visibility,
                        is_uploaded=doc.is_uploaded,
                        created_by=request.user,
                        updated_by=request.user,
                    )
                    for att in Attachment.objects.filter(content_type=ct, object_id=doc.pk):
                        Attachment.objects.get_or_create(
                            content_type=ct, object_id=clone.pk, sha256=att.sha256,
                            defaults={
                                "filename": att.filename, "mime_type": att.mime_type,
                                "size": att.size, "data": bytes(att.data),
                                "uploaded_by": request.user, "organization_id": doc.organization_id,
                            },
                        )
                    log_action("document.created", user=request.user, organization=clone.organization,
                               object_type="document", object_id=clone.pk, object_label=clone.title,
                               changes={"copied_from": str(doc.pk)}, ip=_ip(request))
                    results.append({"id": clone.pk, "title": clone.title})
            else:  # delete
                for doc in docs:
                    log_action("document.deleted", user=request.user, organization=doc.organization,
                               object_type="document", object_id=doc.pk, object_label=doc.title, ip=_ip(request))
                    results.append({"id": doc.pk, "title": doc.title})
                for doc in docs:
                    _purge_object_attachments(doc)
                    doc.delete()
        return Response({"action": action, "count": len(results), "results": results})

    def perform_destroy(self, instance):
        _purge_object_attachments(instance)
        log_action("document.deleted", user=self.request.user, organization=instance.organization,
                   object_type="document", object_id=instance.pk, object_label=instance.title, ip=_ip(self.request))
        instance.delete()

    @action(detail=True, methods=["post"], url_path="rollback/(?P<version_id>[0-9]+)")
    def rollback(self, request, pk=None, version_id=None):
        doc = self.get_object()
        if doc.is_uploaded:
            raise ValidationError({"detail": "Uploaded files have no editable history to roll back."})
        try:
            version = DocumentVersion.objects.get(pk=version_id, document=doc)
        except DocumentVersion.DoesNotExist:
            return Response({"detail": "Version not found"}, status=404)
        from django.db import transaction

        with transaction.atomic():
            current, _ = DocumentVersion.objects.update_or_create(
                document=doc, version=doc.version,
                defaults={"title": doc.title, "body": doc.body, "created_by": request.user},
            )
            current.snapshot_attachments()
            mapping = version.restore_attachments_to(doc, request.user)
            body = version.body or ""
            if mapping:
                def replace_url(match):
                    new_id = mapping.get(int(match.group(1)))
                    if not new_id:
                        return match.group(0)
                    return f"/api/attachments/{new_id}/{match.group(2)}/"

                body = re.sub(r"/api/attachments/(\d+)/(view|download)/", replace_url, body)
            doc.title = version.title
            doc.body = body
            doc.version += 1
            doc.updated_by = request.user
            doc.save()
        log_action("document.rolled_back", user=request.user, organization=doc.organization,
                   object_type="document", object_id=doc.pk, object_label=doc.title,
                   changes={"to_version": version.version}, ip=_ip(request))
        return Response(DocumentDetailSerializer(doc).data)

    @action(detail=True, methods=["get", "post"])
    def flags(self, request, pk=None):
        doc = self.get_object()
        if request.method == "GET":
            flags = doc.flags.select_related("assigned_to")
            return Response(DocumentFlagSerializer(flags, many=True).data)
        serializer = DocumentFlagSerializer(data={**request.data, "document": doc.pk})
        serializer.is_valid(raise_exception=True)
        flag = serializer.save(created_by=request.user)
        log_action("document.flag_created", user=request.user, organization=doc.organization,
                   object_type="document_flag", object_id=flag.pk, object_label=str(flag), ip=_ip(request))
        _notify_flag_assignment(flag, request.user)
        return Response(DocumentFlagSerializer(flag).data, status=201)


class PdfExportViewSet(OrgAccessMixin, viewsets.ReadOnlyModelViewSet):
    serializer_class = PdfExportSerializer
    permission_classes = [IsAuthenticated]
    organization_field = "document__organization"
    pagination_class = None

    def get_queryset(self):
        qs = PdfExport.objects.select_related("document", "document__organization", "blob")
        return self._accessible_org_filter(qs)

    @action(detail=True, methods=["get"])
    def download(self, request, pk=None):
        from django.utils import timezone

        from apps.assets.pdf import pdf_filename

        job = self.get_object()
        if job.status != PdfExport.Status.DONE or not job.blob_id:
            return Response({"detail": "PDF is not ready."}, status=status.HTTP_409_CONFLICT)
        if job.expires_at and job.expires_at < timezone.now():
            return Response({"detail": "PDF export expired; request a new one."}, status=status.HTTP_410_GONE)
        return _stream_payload(
            job.blob.data,
            "application/pdf",
            pdf_filename(job.document.title),
            job.blob.size,
        )


class DocumentFlagViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = DocumentFlagSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    organization_field = "document__organization"

    def get_queryset(self):
        qs = self._accessible_org_filter(
            DocumentFlag.objects.select_related("document", "assigned_to", "document__organization")
        )
        org = self.request.query_params.get("organization")
        if org:
            try:
                qs = qs.filter(document__organization_id=int(org))
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
        if self.request.query_params.get("resolved") == "true":
            qs = qs.filter(resolved=True)
        elif self.request.query_params.get("resolved") != "all":
            qs = qs.filter(resolved=False)
        return qs

    def perform_create(self, serializer):
        self.check_write_access()
        document = serializer.validated_data.get("document")
        if document is None:
            raise ValidationError({"document": "This field is required."})
        self.check_org_access(document.organization_id, need_edit=True)
        flag = serializer.save()
        log_action("document.flag_created", user=self.request.user, organization=document.organization,
                   object_type="document_flag", object_id=flag.pk, object_label=str(flag), ip=_ip(self.request))
        _notify_flag_assignment(flag, self.request.user)

    def perform_update(self, serializer):
        self.check_write_access()
        document = serializer.validated_data.get("document") or serializer.instance.document
        if document is not None:
            self.check_org_access(document.organization_id, need_edit=True)
        previous_assignee_id = serializer.instance.assigned_to_id
        flag = serializer.save()
        log_action("document.flag_updated", user=self.request.user,
                   organization=flag.document.organization if flag.document else None,
                   object_type="document_flag", object_id=flag.pk, object_label=str(flag), ip=_ip(self.request))
        # Notify only when the flag was (re)assigned to someone new.
        if flag.assigned_to_id and flag.assigned_to_id != previous_assignee_id:
            _notify_flag_assignment(flag, self.request.user)

    def perform_destroy(self, instance):
        self.check_write_access()
        org = instance.document.organization if instance.document else None
        log_action("document.flag_deleted", user=self.request.user, organization=org,
                   object_type="document_flag", object_id=instance.pk, object_label=str(instance), ip=_ip(self.request))
        instance.delete()


class AttachmentViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    """Upload (multipart) and download bytea attachments. GET ?content_type=&object_id= lists them."""

    serializer_class = AttachmentSerializer
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    pagination_class = None

    # Only org-scoped models may carry attachments (blocks users/vault items etc.).
    ALLOWED_PARENT_MODELS = {"document", "configuration", "contact", "domain", "sslcertificate", "flexibleasset"}

    def get_queryset(self):
        qs = Attachment.objects.select_related("uploaded_by")
        ct = self.request.query_params.get("content_type")
        oid = self.request.query_params.get("object_id")
        if ct and oid:
            qs = qs.filter(content_type__app_label=ct.split(".")[0], content_type__model=ct.split(".")[-1], object_id=oid)
        org = self.request.query_params.get("organization")
        if org:
            qs = qs.filter(organization_id=org)
        qs = self._accessible_org_filter(qs)
        # Rich-text embedded images live in the body, not in file lists.
        if self.action == "list" and self.request.query_params.get("include_inline") != "true":
            qs = qs.filter(is_inline=False)
        return qs

    def create(self, request, *args, **kwargs):
        upload = request.FILES.get("file")
        if not upload:
            return Response({"detail": "No file provided"}, status=400)
        from apps.core.models import DocumentSettings

        settings = DocumentSettings.get_solo()
        if upload.size > settings.max_upload_bytes:
            return Response(
                {"detail": f"File exceeds the {settings.max_upload_mb} MB limit."},
                status=400,
            )
        allowed = settings.allowed_extension_set()
        ext = (upload.name or "").rsplit(".", 1)[-1].lower() if "." in (upload.name or "") else ""
        if allowed and ext not in allowed:
            return Response(
                {"detail": f"File type “.{ext or 'unknown'}” is not allowed."},
                status=400,
            )
        # Never trust the client's MIME header: derive it from the bytes.
        mime_type = _detect_attachment_mime(upload)
        raw_ct = request.data.get("content_type") or ""
        if "." not in raw_ct:
            return Response({"detail": "A valid content_type (app.model) is required."}, status=400)
        app_label, model = raw_ct.split(".", 1)
        if model not in self.ALLOWED_PARENT_MODELS or app_label != "assets":
            return Response(
                {"detail": f"Attachments are not allowed on {app_label}.{model}."},
                status=400,
            )
        try:
            ct = ContentType.objects.get(app_label=app_label, model=model)
        except ContentType.DoesNotExist:
            return Response({"detail": f"Unknown content type {app_label}.{model}."}, status=400)
        try:
            object_id = int(request.data.get("object_id"))
        except (TypeError, ValueError):
            return Response({"detail": "A valid object_id is required."}, status=400)
        # Hash while buffering to a spooled temp file so large uploads spill to
        # disk instead of being held twice in process memory. The final `data`
        # bytes are still required by the Postgres bytea/blob insert.
        upload.seek(0)
        hasher = hashlib.sha256()
        with tempfile.SpooledTemporaryFile(max_size=5 * 1024 * 1024) as buffer:
            for chunk in upload.chunks():
                hasher.update(chunk)
                buffer.write(chunk)
            buffer.seek(0)
            data = buffer.read()
        sha = hasher.hexdigest()
        blob = get_or_create_blob(sha, data)
        is_inline = str(request.data.get("is_inline", "")).lower() in ("1", "true", "yes")

        # find parent object for org scoping / audit
        try:
            parent_obj = ct.get_object_for_this_type(pk=object_id)
        except ObjectDoesNotExist:
            return Response({"detail": "Parent object not found."}, status=404)
        org = getattr(parent_obj, "organization", None)
        # Parent's org is authoritative — must be editable by the caller.
        if org is None or not request.user.can_edit_org_content(org.pk):
            return Response({"detail": "You do not have write access to this object's organization."}, status=403)

        with transaction.atomic():
            if _is_document_attachment(ct):
                # Serialize version bumps for concurrent attachment changes.
                parent_obj = Document.objects.select_for_update().get(pk=object_id)
                if not is_inline:
                    existing = Attachment.objects.filter(
                        content_type=ct, object_id=object_id, sha256=sha
                    ).first()
                    changes_file_list = existing is None or existing.is_inline
                    if changes_file_list and _document_has_prior_state(parent_obj):
                        _snapshot_document_state(parent_obj, request.user)
            attachment, created = Attachment.objects.get_or_create(
                content_type=ct, object_id=object_id, sha256=sha,
                defaults={
                    "filename": upload.name[:255],
                    "mime_type": mime_type,
                    "size": len(data),
                    "blob": blob,
                    "data": None,
                    "is_inline": is_inline,
                    "uploaded_by": request.user,
                    "organization": org,
                },
            )
            if not created and attachment.blob_id is None:
                # Legacy row written before the Blob table existed.
                attachment.blob = blob
                attachment.data = None
                attachment.save(update_fields=["blob", "data"])
            if not created and not is_inline and attachment.is_inline:
                # Same bytes were embedded in the body before; an explicit file
                # upload promotes the row so it shows up in file lists.
                attachment.is_inline = False
                attachment.save(update_fields=["is_inline"])
        log_action("attachment.uploaded", user=request.user, organization=org,
                   object_type="attachment", object_id=attachment.pk, object_label=attachment.filename,
                   changes={"reused": not created}, ip=_ip(request))
        _fire("attachment.uploaded", org.pk if org else None,
              {"id": attachment.pk, "filename": attachment.filename, "content_type": ct.pk, "object_id": object_id})
        return Response(AttachmentSerializer(attachment).data, status=201 if created else 200)

    @action(detail=True, methods=["get"])
    def download(self, request, pk=None):
        attachment = self.get_object()
        log_action("attachment.downloaded", user=request.user, organization=attachment.organization,
                   object_type="attachment", object_id=attachment.pk, object_label=attachment.filename, ip=_ip(request))
        return _stream_payload(attachment.payload(), attachment.mime_type, attachment.filename, attachment.size)

    @action(detail=True, methods=["get"])
    def view(self, request, pk=None):
        """Serve the file inline so PDFs/images render inside the platform viewer."""
        attachment = self.get_object()
        log_action("attachment.viewed", user=request.user, organization=attachment.organization,
                   object_type="attachment", object_id=attachment.pk, object_label=attachment.filename, ip=_ip(request))
        disposition = "inline" if attachment.mime_type in SAFE_INLINE_MIMES else "attachment"
        return _stream_payload(
            attachment.payload(), attachment.mime_type, attachment.filename, attachment.size, disposition
        )

    def perform_destroy(self, instance):
        with transaction.atomic():
            if not instance.is_inline and _is_document_attachment(instance.content_type):
                doc = Document.objects.select_for_update().filter(pk=instance.object_id).first()
                if doc and _document_has_prior_state(doc):
                    _snapshot_document_state(doc, self.request.user)
            log_action("attachment.deleted", user=self.request.user, organization=instance.organization,
                       object_type="attachment", object_id=instance.pk, object_label=instance.filename, ip=_ip(self.request))
            _fire("attachment.deleted", instance.organization_id,
                  {"id": instance.pk, "filename": instance.filename})
            instance.delete()


class DomainViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = DomainSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = self._scoped(Domain.objects.select_related("organization"))
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q

            qs = qs.filter(Q(domain__icontains=search) | Q(registrar__icontains=search))
        return qs


class SslCertificateViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = SslCertificateSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = self._scoped(
            SslCertificate.objects.select_related("organization").prefetch_related("installed_on")
        )
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q

            qs = qs.filter(Q(common_name__icontains=search) | Q(issuer__icontains=search))
        return qs


class FlexibleAssetTypeViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = FlexibleAssetTypeSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        qs = self._scoped(FlexibleAssetType.objects.prefetch_related("fields"))
        return qs.order_by("name")

    @action(detail=True, methods=["post"])
    def fields(self, request, pk=None):
        atype = self.get_object()
        serializer = FlexibleAssetFieldSerializer(data={**request.data, "asset_type": atype.pk, "organization": atype.organization_id})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        log_action("flexible_asset_field.created", user=request.user, organization=atype.organization,
                   object_type="flexible_asset_field", object_id=serializer.instance.pk,
                   object_label=str(serializer.instance), ip=_ip(request))
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["patch", "delete"], url_path="fields/(?P<field_id>[0-9]+)")
    def edit_field(self, request, pk=None, field_id=None):
        atype = self.get_object()
        try:
            field = FlexibleAssetField.objects.get(pk=field_id, asset_type=atype)
        except FlexibleAssetField.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        if request.method == "DELETE":
            log_action("flexible_asset_field.deleted", user=request.user, organization=atype.organization,
                       object_type="flexible_asset_field", object_id=field.pk,
                       object_label=str(field), ip=_ip(request))
            field.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        serializer = FlexibleAssetFieldSerializer(field, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        log_action("flexible_asset_field.updated", user=request.user, organization=atype.organization,
                   object_type="flexible_asset_field", object_id=field.pk,
                   object_label=str(field), ip=_ip(request))
        return Response(serializer.data)


class FlexibleAssetViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]

    def get_serializer_class(self):
        if self.action in ("retrieve", "update", "partial_update", "create"):
            return FlexibleAssetDetailSerializer
        return FlexibleAssetListSerializer

    def get_queryset(self):
        qs = self._scoped(
            FlexibleAsset.objects.select_related("asset_type", "location", "organization")
        )
        atype = self.request.query_params.get("asset_type")
        if atype:
            qs = qs.filter(asset_type_id=atype)
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q

            qs = qs.filter(Q(name__icontains=search) | Q(values__icontains=search))
        return qs

    def validate_values(self, atype, values):
        """Coerce + validate submitted values against the type's field definitions."""
        errors = {}
        cleaned = dict(values)
        for f in atype.fields.all():
            v = cleaned.get(f.key)
            empty = v in (None, "", [], {})
            if f.required and empty:
                errors[f.key] = f"{f.label} is required."
                continue
            if empty:
                cleaned[f.key] = None if f.field_type != "boolean" else False
                continue
            try:
                if f.field_type == "number":
                    cleaned[f.key] = float(v) if "." in str(v) else int(v)
                elif f.field_type == "boolean":
                    cleaned[f.key] = v if isinstance(v, bool) else str(v).lower() in ("true", "1", "yes")
                elif f.field_type == "date":
                    from datetime import datetime

                    cleaned[f.key] = datetime.strptime(str(v)[:10], "%Y-%m-%d").date().isoformat()
                elif f.field_type == "select":
                    if str(v) not in f.options_list:
                        errors[f.key] = f"{f.label} must be one of: {', '.join(f.options_list)}."
                elif f.field_type == "email":
                    if "@" not in str(v):
                        errors[f.key] = f"{f.label} must be a valid email."
                elif f.field_type == "url":
                    if not str(v).startswith(("http://", "https://")):
                        errors[f.key] = f"{f.label} must start with http:// or https://."
            except (ValueError, TypeError):
                errors[f.key] = f"{f.label} has an invalid value."
        if errors:
            raise serializers.ValidationError(errors)
        return cleaned

    def perform_create(self, serializer):
        atype = serializer.validated_data["asset_type"]
        values = self.validate_values(atype, serializer.validated_data.get("values") or {})
        org = self.get_organization() or atype.organization_id
        # Never let a foreign asset_type stamp assets into an inaccessible org.
        self.check_org_access(org, need_edit=True)
        obj = serializer.save(
            organization_id=org,
            values=values,
            created_by=self.request.user,
            updated_by=self.request.user,
        )
        log_action("flexible-asset.created", user=self.request.user, organization=obj.organization,
                   object_type="flexible-asset", object_id=obj.pk, object_label=str(obj), ip=_ip(self.request))
        record_revision(obj, Revision.Kind.CREATE, self.request.user)

    def perform_update(self, serializer):
        atype = serializer.validated_data.get("asset_type") or serializer.instance.asset_type
        if "values" in serializer.validated_data:
            values = self.validate_values(atype, serializer.validated_data.get("values") or {})
            obj = serializer.save(values=values, updated_by=self.request.user)
        elif "asset_type" in serializer.validated_data:
            # Type changed without a fresh payload — re-validate the stored values.
            values = self.validate_values(atype, serializer.instance.values or {})
            obj = serializer.save(values=values, updated_by=self.request.user)
        else:
            obj = serializer.save(updated_by=self.request.user)
        log_action("flexible-asset.updated", user=self.request.user, organization=obj.organization,
                   object_type="flexible-asset", object_id=obj.pk, object_label=str(obj), ip=_ip(self.request))
        record_revision(obj, Revision.Kind.SAVE, self.request.user)


SYSTEM_TEMPLATES = [
    {
        "key": "server_build_documentation",
        "kind": "document",
        "name": "Server Build Documentation",
        "category": "Infrastructure",
        "description": "Standard record for a newly built server.",
        "body": "<h2>Purpose</h2><p></p><h2>Hardware</h2><ul><li></li></ul><h2>OS / Version</h2><p></p><h2>Installed roles</h2><ul><li></li></ul><h2>Backup configuration</h2><p></p><h2>Notes</h2><p></p>",
    },
    {
        "key": "new_employee_onboarding",
        "kind": "document",
        "name": "New Employee Onboarding",
        "category": "Processes",
        "description": "Checklist for onboarding a new hire.",
        "body": "<h2>Before day one</h2><ul><li>Create accounts</li><li>Order hardware</li><li>Prepare workstation</li></ul><h2>Day one</h2><ul><li>Accounts walkthrough</li><li>Security policies</li></ul><h2>First week</h2><ul><li>App training</li><li>Access review</li></ul>",
    },
    {
        "key": "network_change_record",
        "kind": "document",
        "name": "Network Change Record",
        "category": "Processes",
        "description": "Record of a network change with rollback plan.",
        "body": "<h2>Change summary</h2><p></p><h2>Devices affected</h2><ul><li></li></ul><h2>Rollback plan</h2><p></p><h2>Validation steps</h2><ol><li></li></ol>",
    },
    {
        "key": "password_reset_sop",
        "kind": "document",
        "name": "Password Reset SOP",
        "category": "Support",
        "description": "Standard procedure for password resets.",
        "body": "<h2>Steps</h2><ol><li>Verify user identity</li><li>Reset in directory</li><li>Confirm sign-in</li></ol>",
    },
    {
        "key": "managed_firewall",
        "kind": "asset_type",
        "name": "Managed Firewall",
        "category": "Infrastructure",
        "description": "Flexible asset type for firewalls with common fields.",
        "data": {
            "name": "Managed Firewall",
            "description": "Firewall / UTM device records.",
            "icon": "🛡",
            "fields": [
                {"label": "Management IP", "key": "mgmt_ip", "field_type": "ip", "required": True, "order": 0},
                {"label": "Model", "key": "model", "field_type": "text", "required": True, "order": 1},
                {"label": "Firmware version", "key": "firmware", "field_type": "text", "required": False, "order": 2},
                {"label": "License expires", "key": "license_expires", "field_type": "date", "required": False, "order": 3},
                {"label": "HA pair", "key": "ha_pair", "field_type": "boolean", "required": False, "order": 4},
            ],
        },
    },
]


def ensure_system_templates():
    for t in SYSTEM_TEMPLATES:
        defaults = {k: v for k, v in t.items() if k != "key"}
        Template.objects.get_or_create(
            organization=None, system_key=t["key"],
            defaults={**defaults, "is_system": True},
        )


class TemplateViewSet(OrganizationScopedMixin, viewsets.ModelViewSet):
    serializer_class = TemplateSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def _archiveable_queryset(self):
        """System templates (organization=None) must stay reachable even when a
        request body carries an organization — e.g. instantiate POSTs one."""
        return self.get_queryset()

    def get_queryset(self):
        ensure_system_templates()
        from django.db.models import Q

        # System templates (org null) are visible to everyone; org templates only where accessible.
        qs = Template.objects.filter(organization__isnull=True) | self._accessible_org_filter(
            Template.objects.filter(organization__isnull=False)
        )
        org = self.request.query_params.get("organization")
        if org:
            qs = qs.filter(Q(organization_id=org) | Q(organization__isnull=True))
        kind = self.request.query_params.get("kind")
        if kind:
            qs = qs.filter(kind=kind)
        category = self.request.query_params.get("category")
        if category:
            qs = qs.filter(category=category)
        return qs.distinct().order_by("kind", "category", "name")

    def perform_create(self, serializer):
        org = serializer.validated_data.get("organization")
        if org is None:
            raise ValidationError({"organization": "This field is required."})
        self.check_org_access(org.pk, need_edit=True)
        tpl = serializer.save()
        log_action("template.created", user=self.request.user, organization=tpl.organization,
                   object_type="template", object_id=tpl.pk, object_label=tpl.name, ip=_ip(self.request))

    def perform_update(self, serializer):
        instance = serializer.instance
        if instance.is_system:
            if not self.request.user.is_administrator():
                raise PermissionDenied("Only administrators can edit system templates.")
        else:
            self.check_org_access(instance.organization_id, need_edit=True)
        tpl = serializer.save()
        log_action("template.updated", user=self.request.user, organization=tpl.organization,
                   object_type="template", object_id=tpl.pk, object_label=tpl.name, ip=_ip(self.request))

    def perform_destroy(self, instance):
        if instance.is_system:
            raise PermissionDenied("System templates cannot be deleted.")
        self.check_org_access(instance.organization_id, need_edit=True)
        log_action("template.deleted", user=self.request.user, organization=instance.organization,
                   object_type="template", object_id=instance.pk, object_label=instance.name, ip=_ip(self.request))
        instance.delete()

    @action(detail=True, methods=["post"])
    def instantiate(self, request, pk=None):
        """Create a real document or flexible-asset-type from a template."""
        tpl = self.get_object()
        org_id = request.data.get("organization")
        if not org_id:
            return Response({"detail": "organization is required"}, status=400)
        self.check_org_access(org_id, need_edit=True)

        if tpl.kind == Template.Kind.DOCUMENT:
            folder_id = request.data.get("folder")
            folder = (
                get_object_or_404(DocumentFolder, pk=folder_id, organization_id=org_id)
                if folder_id
                else None
            )
            doc = Document.objects.create(
                organization_id=org_id,
                folder=folder,
                title=request.data.get("title") or tpl.name,
                body=tpl.body,
                created_by=request.user,
                updated_by=request.user,
            )
            log_action("document.created", user=request.user, organization=doc.organization,
                       object_type="document", object_id=doc.pk, object_label=doc.title,
                       changes={"from_template": tpl.name}, ip=_ip(request))
            return Response(DocumentDetailSerializer(doc).data, status=status.HTTP_201_CREATED)

        # asset_type template → clone type + fields (unique name per org)
        name = request.data.get("name") or tpl.name
        base = name
        n = 2
        while FlexibleAssetType.objects.filter(organization_id=org_id, name=name).exists():
            name = f"{base} ({n})"
            n += 1
        atype = FlexibleAssetType.objects.create(
            organization_id=org_id,
            name=name,
            description=tpl.data.get("description", tpl.description),
            icon=tpl.data.get("icon", ""),
        )
        for i, f in enumerate(tpl.data.get("fields", [])):
            FlexibleAssetField.objects.create(
                asset_type=atype,
                organization=atype.organization,
                label=f.get("label", f.get("key", f"Field {i + 1}")),
                key=f.get("key", f"field_{i + 1}"),
                field_type=f.get("field_type", "text"),
                required=f.get("required", False),
                options=f.get("options", ""),
                help_text=f.get("help_text", ""),
                order=f.get("order", i),
            )
        log_action("flexible-asset-type.created", user=request.user, organization=atype.organization,
                   object_type="flexible-asset-type", object_id=atype.pk, object_label=atype.name,
                   changes={"from_template": tpl.name}, ip=_ip(request))
        return Response(FlexibleAssetTypeSerializer(atype).data, status=status.HTTP_201_CREATED)


from rest_framework.parsers import FileUploadParser  # noqa: E402

from apps.assets import impex  # noqa: E402


class OsFamiliesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(OS_FAMILIES)


class ImpexExportView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        module = request.query_params.get("module")
        org = request.query_params.get("organization")
        if module not in impex.MODULES:
            return Response({"detail": f"module must be one of: {', '.join(impex.MODULES)}"}, status=400)
        if not org:
            return Response({"detail": "organization is required"}, status=400)
        if not request.user.can_access_org(int(org)):
            return Response({"detail": "You do not have access to this organization."}, status=403)
        resp = impex.export(module, org)
        from apps.core.models import Organization

        log_action("impex.exported", user=request.user, organization=Organization.objects.filter(pk=org).first(),
                   object_type="impex", object_id=0, object_label=module, ip=_ip(request))
        return resp


class ImpexImportView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, FileUploadParser]

    def post(self, request):
        module = request.data.get("module")
        org = request.data.get("organization")
        dry_run = str(request.data.get("dry_run", "")).lower() in ("true", "1", "yes")
        file = request.FILES.get("file")
        if module not in impex.MODULES:
            return Response({"detail": f"module must be one of: {', '.join(impex.MODULES)}"}, status=400)
        if not org:
            return Response({"detail": "organization is required"}, status=400)
        if not file:
            return Response({"detail": "file is required"}, status=400)
        if not request.user.can_edit_org_content(int(org)):
            return Response({"detail": "You do not have write access to this organization."}, status=403)
        try:
            created, updated, rows = impex.import_csv(module, org, request.user, file, dry_run=dry_run)
        except UnicodeDecodeError:
            return Response({"detail": "File must be UTF-8 encoded CSV"}, status=400)
        if not dry_run:
            from apps.core.models import Organization

            log_action("impex.imported", user=request.user, organization=Organization.objects.filter(pk=org).first(),
                       object_type="impex", object_id=0, object_label=module,
                       changes={"created": created, "updated": updated,
                                "errors": sum(1 for r in rows if r["status"] == "error")},
                       ip=_ip(request))
        return Response({"module": module, "dry_run": dry_run, "created": created,
                         "updated": updated, "errors": sum(1 for r in rows if r["status"] == "error"),
                         "rows": rows})

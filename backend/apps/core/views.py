from django.contrib.contenttypes.models import ContentType
from django.contrib.postgres.search import SearchQuery, SearchRank
from django.db.models import F, Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.decorators import action, api_view, authentication_classes, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.activity.models import log_action
from apps.core.dashboard import (
    ACTIVITY_PATHS,
    ACTIVITY_PREFIXES,
    ACTIVITY_SKIP_ACTIONS,
    accessible_org_ids,
    org_metrics,
    organization_cards,
    overview_payload,
    reader_home,
    work_pulse,
)
from apps.core.health import health_report
from apps.core.models import (
    DocumentSettings,
    Location,
    LoginBranding,
    Organization,
    OrganizationLogo,
    RelatedItem,
    Revision,
    SearchDocument,
    SidebarItem,
    SidebarSection,
    UserFavorite,
    ensure_default_sidebar,
    record_revision,
)
from apps.core.permissions import OrgAccessMixin
from apps.core.serializers import (
    LocationSerializer,
    OrganizationDetailSerializer,
    OrganizationListSerializer,
    RelatedItemSerializer,
    RevisionSerializer,
    SidebarItemSerializer,
    SidebarSectionSerializer,
    UserFavoriteSerializer,
)

MAX_LOGO_BYTES = 2 * 1024 * 1024
ALLOWED_LOGO_MIMES = {"image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"}


def _ip(request):
    from apps.core.request import client_ip

    return client_ip(request)


def _annotate_orgs(request, qs):
    """Attach _has_logo for the requesting user (favorites come from serializer context)."""
    from django.db.models import Exists, OuterRef

    has_logo = Exists(OrganizationLogo.objects.filter(organization_id=OuterRef("pk")))
    return qs.annotate(_has_logo=has_logo)


def _favorite_ids(user):
    return set(UserFavorite.objects.filter(user=user).values_list("organization_id", flat=True))


def _fire(event: str, organization_id, payload: dict):
    """Fire a platform webhook event without importing vault at module load."""
    from apps.vault.views import fire_event

    try:
        fire_event(event, organization_id, payload)
    except Exception:  # noqa: BLE001 - webhooks must never break the request
        pass


# ------------------------------------------------------------- login branding


@api_view(["GET"])
@permission_classes([AllowAny])
def login_branding_public(request):
    """Public: what the pre-auth login page renders (text + background)."""
    b = LoginBranding.get_solo()
    return Response({"title": b.title, "tagline": b.tagline, "background": b.background})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def record_view(request):
    """Record that the current user opened an item (org home 'Recently Viewed').

    Payload: {"organization": id, "content_type": "assets.document",
              "object_id": 1, "label": "Title", "path": "/organizations/1/documents/1"}
    """
    from apps.core.models import RecentlyViewed

    org_id = request.data.get("organization")
    label = (request.data.get("label") or "")[:255]
    path = (request.data.get("path") or "")[:255]
    object_id = request.data.get("object_id")
    ct_raw = request.data.get("content_type") or ""
    if not (org_id and object_id and ct_raw):
        raise ValidationError({"detail": "organization, object_id and content_type are required."})
    if not request.user.can_access_org(int(org_id)):
        raise PermissionDenied("You do not have access to this organization.")
    try:
        app_label, model = ct_raw.split(".")
        ct = ContentType.objects.get(app_label=app_label, model=model)
    except (ValueError, ContentType.DoesNotExist):
        raise ValidationError({"content_type": "Unknown content type."})

    view, _ = RecentlyViewed.objects.get_or_create(
        user=request.user,
        content_type=ct,
        object_id=object_id,
        defaults={"organization_id": org_id, "label": label, "path": path},
    )
    if label and label != view.label:
        view.label = label
        view.path = path
        view.organization_id = org_id
        view.save(update_fields=["label", "path", "organization"])
    return Response({"ok": True, "id": view.pk})


class DocumentSettingsView(APIView):
    """Admin: read/update upload limits and allowed file types for documents."""

    permission_classes = [IsAuthenticated]

    def _require_admin(self, request):
        if not request.user.can("admin.settings") and not request.user.is_break_glass:
            raise PermissionDenied("Not allowed.")

    def get(self, request):
        # All users may read limits (they apply to their uploads).
        s = DocumentSettings.get_solo()
        return Response({
            "max_upload_mb": s.max_upload_mb,
            "allowed_extensions": s.allowed_extensions,
        })

    def put(self, request):
        self._require_admin(request)
        s = DocumentSettings.get_solo()
        if "max_upload_mb" in request.data:
            try:
                mb = int(request.data["max_upload_mb"])
            except (TypeError, ValueError):
                raise ValidationError({"max_upload_mb": "Must be a number."})
            if not 1 <= mb <= 1024:
                raise ValidationError({"max_upload_mb": "Must be between 1 and 1024 MB."})
            s.max_upload_mb = mb
        if "allowed_extensions" in request.data:
            s.allowed_extensions = (request.data.get("allowed_extensions") or "").strip()
        s.save()
        log_action(
            "admin.document_settings_updated", user=request.user,
            object_type="document_settings", object_id=s.pk, object_label="Document settings",
            changes={k: str(request.data.get(k)) for k in ("max_upload_mb", "allowed_extensions") if k in request.data},
            ip=_ip(request),
        )
        return Response({
            "max_upload_mb": s.max_upload_mb,
            "allowed_extensions": s.allowed_extensions,
        })


class LoginBrandingView(APIView):
    """Admin: read/update the login page appearance."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not request.user.can("admin.settings") and not request.user.is_break_glass:
            return Response({"detail": "Not allowed."}, status=status.HTTP_403_FORBIDDEN)
        b = LoginBranding.get_solo()
        return Response({"title": b.title, "tagline": b.tagline, "background": b.background})

    def put(self, request):
        if not request.user.can("admin.settings") and not request.user.is_break_glass:
            return Response({"detail": "Not allowed."}, status=status.HTTP_403_FORBIDDEN)
        b = LoginBranding.get_solo()
        for field in ("title", "tagline", "background"):
            if field in request.data:
                setattr(b, field, request.data[field])
        if not b.title.strip():
            raise ValidationError({"title": "Title must not be empty."})
        b.save()
        log_action(
            "admin.login_branding_updated", user=request.user, object_type="login_branding",
            object_id=b.pk, object_label=b.title,
            changes={k: str(request.data.get(k)) for k in ("title", "tagline", "background") if k in request.data},
            ip=_ip(request),
        )
        return Response({"title": b.title, "tagline": b.tagline, "background": b.background})


class OrganizationViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]
    lookup_field = "pk"

    def get_serializer_class(self):
        if self.action in ("retrieve", "update", "partial_update", "home"):
            return OrganizationDetailSerializer
        return OrganizationListSerializer

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["favorite_ids"] = _favorite_ids(self.request.user)
        return ctx

    def get_queryset(self):
        qs = Organization.objects.select_related("parent").prefetch_related("locations", "children")
        params = self.request.query_params
        if params.get("include_archived") != "true":
            qs = qs.filter(status=Organization.Status.ACTIVE)
        if params.get("parent"):
            qs = qs.filter(parent_id=params["parent"])
        search = params.get("search")
        if search:
            qs = qs.filter(name__icontains=search)
        qs = _annotate_orgs(self.request, qs)
        if params.get("favorited") == "true":
            qs = qs.filter(pk__in=UserFavorite.objects.filter(user=self.request.user).values("organization_id"))
        # Role model: non-admins only see organizations assigned to them.
        user = self.request.user
        if user.is_authenticated and not user.is_administrator():
            orgs = user.accessible_org_ids()
            if orgs is not None:
                qs = qs.filter(pk__in=orgs)
        return qs

    def _require_org_admin(self):
        """Only administrators may create/edit/delete the organization record."""
        user = self.request.user
        if not (user.is_administrator() or user.is_break_glass):
            from rest_framework.exceptions import PermissionDenied

            raise PermissionDenied("Only administrators can change organization settings.")

    def perform_create(self, serializer):
        self._require_org_admin()
        org = serializer.save()
        ensure_default_sidebar()
        record_revision(org, Revision.Kind.CREATE, self.request.user)
        log_action(
            "org.created", user=self.request.user, organization=org,
            object_type="organization", object_id=org.pk, object_label=org.name,
        )
        _fire("organization.created", org.pk, {"id": org.pk, "name": org.name, "slug": org.slug})

    def perform_update(self, serializer):
        self._require_org_admin()
        org = serializer.save()
        record_revision(org, Revision.Kind.SAVE, self.request.user)
        log_action(
            "org.updated", user=self.request.user, organization=org,
            object_type="organization", object_id=org.pk, object_label=org.name,
        )
        _fire("organization.updated", org.pk, {"id": org.pk, "name": org.name, "slug": org.slug})

    def perform_destroy(self, instance):
        self._require_org_admin()
        log_action("org.deleted", user=self.request.user, organization=instance,
                   object_type="organization", object_id=instance.pk, object_label=instance.name, ip=_ip(self.request))
        _fire("organization.deleted", instance.pk, {"id": instance.pk, "name": instance.name})
        instance.delete()

    @action(detail=True, methods=["get", "patch"])
    def home(self, request, pk=None):
        """Aggregate data for the organization home page (all panels in one call).

        PATCH updates quick_notes only.
        """
        from django.utils import timezone

        from apps.assets.models import (
            Configuration,
            Contact,
            Document,
            Domain,
            SslCertificate,
        )
        from apps.core.models import RecentlyViewed
        from apps.vault.models import VaultItem

        org = self.get_object()
        if request.method == "PATCH":
            if "quick_notes" in request.data:
                if not request.user.can_edit_org_content(org.pk):
                    raise PermissionDenied("You do not have write access to this organization.")
                org.quick_notes = request.data.get("quick_notes") or ""
                org.save(update_fields=["quick_notes"])
                log_action("org.quick_notes_updated", user=request.user, organization=org,
                           object_type="organization", object_id=org.pk, object_label=org.name,
                           ip=_ip(request))
            serializer = self.get_serializer(org)
            return Response(serializer.data)

        soon = timezone.now().date() + timezone.timedelta(days=90)

        def expiry_rows(model, kind):
            rows = []
            for obj in model.objects.filter(organization=org, archived=False, expiration_date__isnull=False, expiration_date__lte=soon).order_by("expiration_date")[:20]:
                rows.append({
                    "kind": kind,
                    "id": obj.pk,
                    "label": obj.domain if kind == "domain" else obj.common_name,
                    "expires": obj.expiration_date,
                    "status": obj.expiry_status,
                })
            return rows

        expiries = sorted(
            expiry_rows(Domain, "domain") + expiry_rows(SslCertificate, "ssl"),
            key=lambda r: r["expires"] or "",
        )

        recent_views = [
            {"id": v.pk, "label": v.label, "path": v.path, "viewed_at": v.viewed_at}
            for v in RecentlyViewed.objects.filter(user=request.user, organization=org)[:8]
        ]

        important_contacts = [
            {
                "id": c.pk, "name": c.full_name, "title": c.title,
                "email": c.email, "phone": c.phone or c.mobile,
            }
            for c in Contact.objects.filter(organization=org, is_important=True, archived=False)[:8]
        ]

        recently_updated = []
        for d in Document.objects.filter(organization=org, archived=False).order_by("-updated_at")[:6]:
            recently_updated.append({"kind": "document", "id": d.pk, "label": d.title, "updated_at": d.updated_at, "by": d.updated_by.email if d.updated_by else ""})
        for c in Configuration.objects.filter(organization=org, archived=False).order_by("-updated_at")[:6]:
            recently_updated.append({"kind": "configuration", "id": c.pk, "label": c.hostname, "updated_at": c.updated_at, "by": ""})
        for v in VaultItem.objects.filter(organization=org, archived=False).order_by("-updated_at")[:6]:
            recently_updated.append({"kind": "vault", "id": v.pk, "label": v.title, "updated_at": v.updated_at, "by": v.updated_by.email if v.updated_by else ""})
        recently_updated.sort(key=lambda r: str(r["updated_at"]), reverse=True)
        recently_updated = recently_updated[:8]

        popular_passwords = [
            {"id": v.pk, "title": v.title, "username": v.username, "rotation_status": v.rotation_status}
            for v in VaultItem.objects.filter(organization=org, archived=False).order_by("-updated_at")[:6]
        ]

        return Response({
            "quick_notes": org.quick_notes,
            "recently_viewed": recent_views,
            "important_contacts": important_contacts,
            "recently_updated": recently_updated,
            "popular_passwords": popular_passwords,
            "upcoming_expirations": expiries,
            "locations": [
                {"id": loc.pk, "name": loc.name, "city": loc.city}
                for loc in org.locations.all()[:8]
            ],
        })

    @action(detail=True, methods=["get", "put", "delete"])
    def logo(self, request, pk=None):
        org = self.get_object()
        if request.method == "GET":
            logo = OrganizationLogo.objects.filter(organization=org).first()
            if not logo:
                return Response({"detail": "No logo"}, status=404)
            return HttpResponse(bytes(logo.data), content_type=logo.mime_type)

        if request.method == "DELETE":
            self._require_org_admin()
            deleted, _ = OrganizationLogo.objects.filter(organization=org).delete()
            if deleted:
                log_action("org.logo_removed", user=request.user, organization=org,
                           object_type="organization", object_id=org.pk, object_label=org.name)
            return Response(status=204)

        self._require_org_admin()
        upload = request.FILES.get("file") or request.FILES.get("logo")
        if not upload:
            raise ValidationError({"file": "No file provided."})
        if upload.size > MAX_LOGO_BYTES:
            raise ValidationError({"file": "Logo must be 2 MB or smaller."})
        if upload.content_type not in ALLOWED_LOGO_MIMES:
            raise ValidationError({"file": "Only PNG, JPEG, GIF, WebP or SVG images are allowed."})
        data = upload.read()
        OrganizationLogo.objects.update_or_create(
            organization=org,
            defaults={"filename": upload.name or "logo", "mime_type": upload.content_type,
                      "size": len(data), "data": data},
        )
        log_action("org.logo_updated", user=request.user, organization=org,
                   object_type="organization", object_id=org.pk, object_label=org.name,
                   changes={"size": len(data), "mime": upload.content_type})
        return Response({"has_logo": True, "size": len(data)})


class LocationViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    serializer_class = LocationSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = Location.objects.select_related("organization")
        org = self.request.query_params.get("organization")
        if org:
            try:
                qs = qs.filter(organization_id=int(org))
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
        qs = self._accessible_org_filter(qs)
        if self.request.query_params.get("include_archived") != "true":
            qs = qs.filter(archived=False)
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q

            qs = qs.filter(
                Q(name__icontains=search)
                | Q(city__icontains=search)
                | Q(address1__icontains=search)
                | Q(country__icontains=search)
            )
        return qs

    def get_object(self):
        """Reach a location even when archived (get_queryset hides them)."""
        lookup = self.lookup_url_kwarg or self.lookup_field
        if lookup in self.kwargs:
            obj = get_object_or_404(self._archiveable_queryset(), pk=self.kwargs[lookup])
            self.check_object_permissions(self.request, obj)
            return obj
        return super().get_object()

    def _archiveable_queryset(self):
        qs = Location.objects.all()
        org = self.request.query_params.get("organization")
        if org:
            try:
                qs = qs.filter(organization_id=int(org))
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
        return self._accessible_org_filter(qs)

    def _set_archived(self, request, pk, value):
        obj = get_object_or_404(self._archiveable_queryset(), pk=pk)
        self.check_object_permissions(request, obj)
        obj.archived = value
        obj.save(update_fields=["archived"])
        record_revision(obj, Revision.Kind.SAVE, request.user)
        log_action(
            "location.archived" if value else "location.unarchived", user=request.user,
            organization=obj.organization, object_type="location", object_id=obj.pk, object_label=obj.name,
        )
        return Response({"id": obj.pk, "archived": obj.archived})

    @action(detail=True, methods=["post"])
    def archive(self, request, pk=None):
        return self._set_archived(request, pk, True)

    @action(detail=True, methods=["post"])
    def unarchive(self, request, pk=None):
        return self._set_archived(request, pk, False)

    def perform_create(self, serializer):
        loc = serializer.save()
        record_revision(loc, Revision.Kind.CREATE, self.request.user)
        log_action(
            "location.created", user=self.request.user, organization=loc.organization,
            object_type="location", object_id=loc.pk, object_label=loc.name,
        )
        _fire("location.created", loc.organization_id, {"id": loc.pk, "name": loc.name})

    def perform_update(self, serializer):
        loc = serializer.save()
        record_revision(loc, Revision.Kind.SAVE, self.request.user)
        log_action(
            "location.updated", user=self.request.user, organization=loc.organization,
            object_type="location", object_id=loc.pk, object_label=loc.name,
        )
        _fire("location.updated", loc.organization_id, {"id": loc.pk, "name": loc.name})

    def perform_destroy(self, instance):
        log_action(
            "location.deleted", user=self.request.user, organization=instance.organization,
            object_type="location", object_id=instance.pk, object_label=instance.name,
        )
        instance.delete()


class RevisionViewSet(OrgAccessMixin, viewsets.ReadOnlyModelViewSet):
    """Generic revision history for non-secret content objects, with restore."""

    serializer_class = RevisionSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def list(self, request, *args, **kwargs):
        # Cap the payload; slicing self.queryset would be ignored because
        # DRF's list() re-runs the overridden get_queryset().
        qs = self.filter_queryset(self.get_queryset())[:200]
        serializer = self.get_serializer(qs, many=True)
        return Response(serializer.data)

    def get_queryset(self):
        qs = Revision.objects.select_related("created_by", "content_type", "organization")
        params = self.request.query_params
        ct, oid = params.get("content_type"), params.get("object_id")
        if ct and oid:
            if "." in ct:
                app_label, model = ct.split(".", 1)
                qs = qs.filter(content_type__app_label=app_label, content_type__model=model)
            else:
                qs = qs.filter(content_type__model=ct)
            qs = qs.filter(object_id=oid)
        if params.get("organization"):
            try:
                qs = qs.filter(organization_id=int(params["organization"]))
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
        return self._accessible_org_filter(qs)

    @action(detail=True, methods=["post"])
    def restore(self, request, pk=None):
        """Re-apply a snapshot to the live object (records a new 'restore' revision)."""
        rev = self.get_object()
        if rev.organization_id:
            self.check_org_access(rev.organization_id, need_edit=True)
        try:
            obj = rev.content_type.get_object_for_this_type(pk=rev.object_id)
        except Exception:
            return Response({"detail": "The original object no longer exists."}, status=404)
        # Never re-apply identity/org/timestamps — an old snapshot must not
        # move the item to another organization or resurrect deleted refs.
        skip = {"id", "created_at", "updated_at", "archived_at", "created_by", "updated_by", "organization_id"}
        changed = []
        interfaces = rev.snapshot.get("interfaces")
        for field, value in rev.snapshot.items():
            if field in skip or field == "interfaces":
                continue
            if getattr(obj, field, None) != value:
                changed.append(field)
            setattr(obj, field, value)
        obj.save()

        # Related rows snapshotted alongside the object (e.g. configuration
        # interfaces) are swapped out wholesale so a restore brings them back.
        if interfaces is not None and hasattr(obj, "interfaces"):
            rel = obj.interfaces
            model, fk = rel.model, rel.field.name
            field_names = {f.name for f in model._meta.fields}
            model.objects.filter(**{fk: obj}).delete()
            for iface in interfaces:
                model.objects.create(**{
                    fk: obj,
                    **{k: v for k, v in iface.items() if k in field_names and k != fk},
                })
            changed.append("interfaces")

        new_rev = record_revision(obj, Revision.Kind.RESTORE, request.user)
        log_action(
            f"{rev.content_type.model}.restored", user=request.user, organization=rev.organization,
            object_type=rev.content_type.model, object_id=obj.pk, object_label=str(obj)[:200],
            changes={"from_revision": rev.pk, "fields": changed},
        )
        return Response(RevisionSerializer(new_rev).data)


class SidebarViewSet(viewsets.ReadOnlyModelViewSet):
    permission_classes = [IsAuthenticated]
    serializer_class = SidebarSectionSerializer
    pagination_class = None

    def get_queryset(self):
        ensure_default_sidebar()
        return SidebarSection.objects.prefetch_related("items").all()

    def list(self, request, *args, **kwargs):
        """Sidebar with per-organization item counts when ?organization= is given."""
        from apps.core.serializers import SidebarSectionSerializer as _Ser

        raw_org = request.query_params.get("organization")
        counts = {}
        if raw_org:
            try:
                org_id = int(raw_org)
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
            if not request.user.can_access_org(org_id):
                return Response({"detail": "You do not have access to this organization."}, status=403)
            counts = self._org_counts(org_id)
        qs = self.get_queryset()
        data = _Ser(qs, many=True, context={"counts": counts, "request": request}).data
        if not request.user.is_administrator():
            # Admin-only sidebar entries (e.g. Organization Admin) stay hidden.
            for section in data:
                section["items"] = [i for i in section["items"] if not i.get("admin_only")]
        return Response(data)

    @staticmethod
    def _org_counts(org_id):
        """Item counts per sidebar ref for one organization."""
        from apps.assets.models import (
            Configuration,
            Contact,
            Document,
            Domain,
            FlexibleAsset,
            SslCertificate,
        )
        from apps.checklists.models import Checklist
        from apps.core.models import Location
        from apps.vault.models import VaultItem

        def safe(fn):
            try:
                return fn()
            except Exception:  # noqa: BLE001 - counts must never break the sidebar
                return 0

        return {
            "configurations": safe(lambda: Configuration.objects.filter(organization_id=org_id, archived=False).count()),
            "contacts": safe(lambda: Contact.objects.filter(organization_id=org_id, archived=False).count()),
            "documents": safe(lambda: Document.objects.filter(organization_id=org_id, archived=False).count()),
            "domains": safe(lambda: Domain.objects.filter(organization_id=org_id, archived=False).count()),
            "ssl-certificates": safe(lambda: SslCertificate.objects.filter(organization_id=org_id, archived=False).count()),
            "locations": safe(lambda: Location.objects.filter(organization_id=org_id).count()),
            "passwords": safe(lambda: VaultItem.objects.filter(organization_id=org_id, archived=False).count()),
            "assets": safe(lambda: FlexibleAsset.objects.filter(organization_id=org_id, archived=False).count()),
            "checklists": safe(lambda: Checklist.objects.filter(organization_id=org_id, archived=False).count()),
        }


class RelatedItemViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    """Relationships in both directions. Filter: ?content_type=app.model&object_id=N"""
    serializer_class = RelatedItemSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        from django.db.models import Q

        qs = RelatedItem.objects.select_related("from_content_type", "to_content_type")
        ct = self.request.query_params.get("content_type")
        oid = self.request.query_params.get("object_id")
        if ct and oid:
            if "." not in ct:
                raise ValidationError({"content_type": "Use the app.model form."})
            app_label, model = ct.split(".", 1)
            try:
                ct_id = ContentType.objects.get(app_label=app_label, model=model).pk
                oid = int(oid)
            except (ContentType.DoesNotExist, TypeError, ValueError):
                raise ValidationError({"content_type": "Unknown content type or object id."})
            qs = qs.filter(
                Q(from_content_type_id=ct_id, from_object_id=oid)
                | Q(to_content_type_id=ct_id, to_object_id=oid)
            )
        org = self.request.query_params.get("organization")
        if org:
            qs = qs.filter(organization_id=org)
        return self._accessible_org_filter(qs)

    def perform_create(self, serializer):
        self.check_write_access()
        org = serializer.validated_data.get("organization")
        if org is not None:
            self.check_org_access(org.pk, need_edit=True)
        item = serializer.save()
        log_action("related_item.created", user=self.request.user, organization=item.organization,
                   object_type="related_item", object_id=item.pk, object_label=str(item),
                   changes={"label": item.label})


class SidebarSectionViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    """Writable sidebar sections (admin customization)."""
    serializer_class = SidebarSectionSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    admin_only = True

    def get_queryset(self):
        ensure_default_sidebar()
        return SidebarSection.objects.prefetch_related("items").all()

    def perform_create(self, serializer):
        section = serializer.save()
        log_action("sidebar_section.created", user=self.request.user,
                   object_type="sidebar_section", object_id=section.pk, object_label=section.name)

    def perform_update(self, serializer):
        section = serializer.save()
        log_action("sidebar_section.updated", user=self.request.user,
                   object_type="sidebar_section", object_id=section.pk, object_label=section.name)

    def perform_destroy(self, instance):
        log_action("sidebar_section.deleted", user=self.request.user,
                   object_type="sidebar_section", object_id=instance.pk, object_label=instance.name)
        instance.delete()


class SidebarItemViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    """Writable sidebar items (rename, reorder, hide)."""
    serializer_class = SidebarItemSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    admin_only = True

    def get_queryset(self):
        qs = SidebarItem.objects.select_related("section")
        section = self.request.query_params.get("section")
        if section:
            qs = qs.filter(section_id=section)
        return qs

    def perform_create(self, serializer):
        item = serializer.save()
        log_action("sidebar_item.created", user=self.request.user,
                   object_type="sidebar_item", object_id=item.pk, object_label=item.label)

    def perform_update(self, serializer):
        item = serializer.save()
        log_action("sidebar_item.updated", user=self.request.user,
                   object_type="sidebar_item", object_id=item.pk, object_label=item.label)

    def perform_destroy(self, instance):
        log_action("sidebar_item.deleted", user=self.request.user,
                   object_type="sidebar_item", object_id=instance.pk, object_label=instance.label)
        instance.delete()


# --- Global search (indexed Postgres FTS) ---

from rest_framework.response import Response as _Response  # noqa: E402


class UserFavoriteViewSet(viewsets.ModelViewSet):
    """Favorites for the current user. POST {organization} toggles."""

    serializer_class = UserFavoriteSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        # Favourites are private to their owner. Returning every row here let
        # any authenticated user read and delete other users' favourites.
        qs = UserFavorite.objects.filter(user=self.request.user).select_related("organization")
        orgs = Organization.objects.filter(
            pk__in=qs.values("organization_id")
        )
        orgs = {o.pk: o for o in _annotate_orgs(self.request, orgs)}
        for fav in qs:
            fav.organization = orgs.get(fav.organization_id, fav.organization)
        return qs

    def create(self, request, *args, **kwargs):
        raw_org = request.data.get("organization")
        if not raw_org:
            return _Response({"detail": "organization is required"}, status=400)
        try:
            org_id = int(raw_org)
        except (TypeError, ValueError):
            return _Response({"detail": "organization must be an integer"}, status=400)
        if not request.user.can_access_org(org_id):
            return _Response({"detail": "You do not have access to this organization."}, status=403)
        fav, created = UserFavorite.objects.get_or_create(user=request.user, organization_id=org_id)
        if not created:
            fav.delete()
            return _Response({"favorited": False})
        return _Response({"favorited": True}, status=201)


from rest_framework.decorators import api_view  # noqa: E402


@api_view(["GET"])
def global_search(request):
    """Search the indexed SearchDocument table (FTS + trigram fallback)."""
    from apps.core.search_index import SEARCH_MODULES

    q = (request.query_params.get("q") or "").strip()
    raw_org = request.query_params.get("organization")
    org = None
    if raw_org:
        try:
            org = int(raw_org)
        except (TypeError, ValueError):
            return _Response({"detail": "organization must be an integer"}, status=400)
    module = (request.query_params.get("module") or "").strip() or None
    if module and module not in SEARCH_MODULES:
        return _Response({"detail": "Unknown module."}, status=400)
    if not q:
        return _Response({"query": "", "results": []})

    try:
        limit = int(request.query_params.get("limit") or 8)
    except (TypeError, ValueError):
        limit = 8
    limit = max(1, min(limit, 50))

    user = request.user
    accessible = None if user.is_administrator() else user.accessible_org_ids()

    qs = (
        SearchDocument.objects.select_related("organization")
        .filter(organization__status=Organization.Status.ACTIVE)
    )
    if accessible is not None:
        qs = qs.filter(organization_id__in=accessible)
    if org:
        qs = qs.filter(organization_id=org)
    if module:
        qs = qs.filter(module=module)

    results = []
    seen = set()

    def emit(doc, rank):
        key = (doc.module, doc.object_id)
        if key in seen:
            return
        seen.add(key)
        results.append({
            "type": doc.label,
            "module": doc.module,
            "id": doc.object_id,
            "title": doc.title[:200],
            "subtitle": doc.subtitle[:120],
            "organization": doc.organization_id,
            "organization_name": doc.organization.name if doc.organization else None,
            "rank": rank,
        })

    sq = SearchQuery(q, search_type="websearch", config="simple")
    ranked = (
        qs.annotate(rank=SearchRank("search_vector", sq))
        .filter(rank__gt=0.0)
        .order_by("-rank", "-updated_at")
    )
    for doc in ranked[:limit]:
        emit(doc, doc.rank)

    # FTS misses partial tokens such as "dc01" inside "dc01.acme.local".
    fallback = qs.filter(
        Q(title__icontains=q) | Q(subtitle__icontains=q) | Q(body__icontains=q)
    ).order_by("-updated_at")
    for doc in fallback[:limit]:
        emit(doc, 0.001)

    results.sort(key=lambda row: -row["rank"])
    return _Response({"query": q, "results": results[: limit * 3]})


@api_view(["GET"])
def reports_overview(request):
    """Read-only per-org summary used by the Reports page."""
    from django.utils import timezone

    from apps.assets.models import (
        Configuration,
        Contact,
        Document,
        Domain,
        FlexibleAsset,
        SslCertificate,
    )
    from apps.core.models import Location

    user = request.user
    if not (user.is_administrator() or user.is_break_glass or user.can("reports.view")):
        raise PermissionDenied("Not allowed.")
    org_id = request.query_params.get("organization")
    if not org_id:
        return _Response({"detail": "organization is required"}, status=400)
    try:
        org_id = int(org_id)
    except (TypeError, ValueError):
        return _Response({"detail": "Invalid organization"}, status=400)
    if not user.can_access_org(org_id):
        raise PermissionDenied("You do not have access to this organization.")

    from django.db.models import Count

    from apps.core.models import Organization
    from apps.vault.models import VaultItem

    org = Organization.objects.filter(pk=org_id).first()
    if org is None:
        return _Response({"detail": "Organization not found"}, status=404)

    def active(model):
        return model.objects.filter(organization_id=org_id, archived=False)

    counts = {
        "configurations": active(Configuration).count(),
        "contacts": active(Contact).count(),
        "documents": active(Document).count(),
        "domains": active(Domain).count(),
        "ssl": active(SslCertificate).count(),
        "locations": Location.objects.filter(organization_id=org_id).count(),
        "passwords": active(VaultItem).count(),
        "flexible_assets": active(FlexibleAsset).count(),
    }

    assets_by_type = list(
        active(FlexibleAsset)
        .values("asset_type__name")
        .annotate(count=Count("id"))
        .order_by("-count", "asset_type__name")
    )
    assets_by_type = [
        {"type": r["asset_type__name"] or "—", "count": r["count"]} for r in assets_by_type
    ]

    soon = timezone.now().date() + timezone.timedelta(days=90)
    expiring = []
    for d in active(Domain).filter(expiration_date__isnull=False, expiration_date__lte=soon):
        expiring.append({"kind": "domain", "id": d.pk, "label": d.domain,
                         "expires": d.expiration_date, "status": d.expiry_status})
    for c in active(SslCertificate).filter(expiration_date__isnull=False, expiration_date__lte=soon):
        expiring.append({"kind": "ssl", "id": c.pk, "label": c.common_name,
                         "expires": c.expiration_date, "status": c.expiry_status})
    expiring.sort(key=lambda r: r["expires"] or "")

    # Password health — reuse/overdue/stale, computed without exposing secrets.
    items = list(active(VaultItem))
    reused_seen: dict[str, int] = {}
    overdue = stale = 0
    year_ago = timezone.now() - timezone.timedelta(days=365)
    for it in items:
        if it.secret:
            try:
                from apps.accounts import crypto

                value = crypto.decrypt(bytes(it.secret))
            except Exception:  # noqa: BLE001
                value = None
            if value:
                reused_seen[value] = reused_seen.get(value, 0) + 1
        if it.rotation_status == "overdue":
            overdue += 1
        elif it.rotation_status == "unknown" and it.created_at < year_ago:
            stale += 1
    reused_groups = sum(1 for n in reused_seen.values() if n > 1)
    password_health = {
        "total": len(items),
        "overdue": overdue,
        "stale": stale,
        "reused_groups": reused_groups,
        "score": max(0, 100 - 10 * reused_groups - 5 * overdue - 1 * stale),
    }

    # Completion status (same rules the governance page uses).
    from apps.governance.models import CompletionProfile

    profile, _ = CompletionProfile.objects.get_or_create(organization_id=org_id)
    checks = [
        ("configurations", profile.require_configurations, profile.min_configurations),
        ("contacts", profile.require_contacts, profile.min_contacts),
        ("documents", profile.require_documents, profile.min_documents),
        ("domains", profile.require_domains, 1),
        ("ssl", profile.require_ssl, 1),
    ]
    modules = []
    met = 0
    for name, required, minimum in checks:
        count = counts.get(name, 0)
        complete = (not required) or count >= minimum
        met += int(complete)
        modules.append({"module": name, "required": required, "count": count,
                        "minimum": minimum, "complete": complete})

    return _Response({
        "organization": {"id": org.pk, "name": org.name},
        "generated_at": timezone.now().isoformat(),
        "counts": counts,
        "assets_by_type": assets_by_type,
        "expiring": expiring,
        "password_health": password_health,
        "completion": {"percent": round(100 * met / len(checks)), "modules": modules},
    })


# ------------------------------------------------------------- My Work dashboard


class DashboardView(APIView):
    """Per-user, action-first overview of everything assigned to the caller."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from django.db.models import Q
        from django.db.models.functions import Coalesce
        from django.utils import timezone

        from apps.activity.models import ActivityLog
        from apps.assets.models import Document, DocumentFlag
        from apps.checklists.models import ChecklistTask
        from apps.checklists.serializers import ChecklistTaskSerializer
        from apps.core.models import RecentlyViewed
        from apps.governance.models import Notification

        user = request.user
        all_org_ids = accessible_org_ids(user)
        scope_raw = request.query_params.get("organization")
        scope = None
        if scope_raw:
            try:
                scope = int(scope_raw)
            except (TypeError, ValueError):
                return Response({"detail": "Invalid organization."}, status=400)
            if scope not in all_org_ids:
                raise PermissionDenied("You do not have access to this organization.")
        org_ids = {scope} if scope else set(all_org_ids)

        today = timezone.localdate()
        week_end = today + timezone.timedelta(days=7)

        tasks_qs = (
            ChecklistTask.objects.filter(
                assigned_to=user,
                completed=False,
                checklist__archived=False,
                checklist__organization_id__in=org_ids,
            )
            .annotate(display_due=Coalesce("due_date", "checklist__due_date"))
            .select_related("checklist", "checklist__organization", "checklist__owner", "assigned_to")
            .order_by(F("display_due").asc(nulls_last=True), "checklist__name", "position", "id")
        )
        overdue_tasks = tasks_qs.filter(display_due__lt=today).count()
        tasks_due_week = tasks_qs.filter(
            display_due__gte=today, display_due__lte=week_end
        ).count()
        tasks = ChecklistTaskSerializer(tasks_qs[:20], many=True).data

        flags_qs = (
            DocumentFlag.objects.filter(
                assigned_to=user,
                resolved=False,
                document__archived=False,
                document__organization_id__in=org_ids,
            )
            .select_related("document", "document__organization")
            .order_by(F("due_date").asc(nulls_last=True), "-created_at", "-id")
        )
        assigned_flags = flags_qs.count()
        flags = []
        for flag in flags_qs[:20]:
            doc = flag.document
            flags.append({
                "id": flag.pk,
                "kind": flag.kind,
                "kind_display": flag.get_kind_display(),
                "note": flag.note,
                "due_date": flag.due_date,
                "document": doc.pk,
                "document_title": doc.title,
                "organization": doc.organization_id,
                "organization_name": doc.organization.name,
                "path": f"/organizations/{doc.organization_id}/documents/{doc.pk}?flag={flag.pk}",
            })

        notifications_qs = (
            Notification.objects.filter(user=user, read=False)
            .filter(Q(organization__isnull=True) | Q(organization_id__in=org_ids))
            .order_by("-created_at", "-id")
        )
        unread_notifications = notifications_qs.count()
        notifications = [
            {
                "id": n.pk,
                "kind": n.kind,
                "title": n.title,
                "body": n.body,
                "link": n.link,
                "organization": n.organization_id,
                "created_at": n.created_at,
            }
            for n in notifications_qs[:5]
        ]

        recently_viewed = [
            {
                "id": view.pk,
                "label": view.label,
                "path": view.path,
                "organization": view.organization_id,
                "organization_name": view.organization.name,
                "viewed_at": view.viewed_at,
            }
            for view in RecentlyViewed.objects.filter(
                user=user, organization_id__in=org_ids
            ).select_related("organization").order_by("-viewed_at", "-id")[:8]
        ]

        drafts = [
            {
                "id": doc.pk,
                "title": doc.title,
                "organization": doc.organization_id,
                "organization_name": doc.organization.name,
                "version": doc.version,
                "draft_updated_at": doc.draft_updated_at,
                "path": f"/organizations/{doc.organization_id}/documents/{doc.pk}",
            }
            for doc in Document.objects.filter(
                organization_id__in=org_ids,
                archived=False,
                is_uploaded=False,
                updated_by=user,
                draft_updated_at__isnull=False,
            )
            .select_related("organization")
            .order_by("-draft_updated_at", "-id")[:8]
        ]

        favorites = [
            {
                "id": fav.pk,
                "organization": fav.organization_id,
                "name": fav.organization.name,
                "slug": fav.organization.slug,
                "path": f"/organizations/{fav.organization_id}",
            }
            for fav in UserFavorite.objects.filter(
                user=user, organization_id__in=org_ids
            ).select_related("organization").order_by("organization__name")[:12]
        ]

        if user.is_administrator():
            activity_qs = ActivityLog.objects.all()
        elif user.role == "editor":
            activity_qs = ActivityLog.objects.filter(
                Q(user=user) | Q(organization_id__in=org_ids)
            )
        else:
            activity_qs = ActivityLog.objects.filter(user=user)

        allowed = Q(pk__in=[])
        for prefix in ACTIVITY_PREFIXES:
            allowed |= Q(action__startswith=prefix)
        activity_qs = (
            activity_qs.filter(allowed)
            .exclude(action__in=ACTIVITY_SKIP_ACTIONS)
            .select_related("user", "organization")
            .order_by("-created_at", "-id")
        )

        activity = []
        for entry in activity_qs[:10]:
            segment = ACTIVITY_PATHS.get(entry.object_type)
            path = ""
            if segment and entry.organization_id and entry.object_id:
                path = f"/organizations/{entry.organization_id}/{segment}/{entry.object_id}"
            activity.append({
                "id": entry.pk,
                "created_at": entry.created_at,
                "user_email": entry.user.email if entry.user else None,
                "organization": entry.organization_id,
                "organization_name": entry.organization.name if entry.organization else "",
                "action": entry.action,
                "object_type": entry.object_type,
                "object_id": entry.object_id,
                "object_label": entry.object_label,
                "path": path,
            })

        all_metrics = org_metrics(all_org_ids)
        scope_metrics = {scope: all_metrics[scope]} if scope and scope in all_metrics else all_metrics
        return Response({
            "attention": {
                "overdue_tasks": overdue_tasks,
                "tasks_due_this_week": tasks_due_week,
                "assigned_flags": assigned_flags,
                "unread_notifications": unread_notifications,
            },
            "tasks": tasks,
            "flags": flags,
            "notifications": notifications,
            "recently_viewed": recently_viewed,
            "drafts": drafts,
            "favorites": favorites,
            "activity": activity,
            "scope": scope,
            "organizations": organization_cards(all_metrics),
            "pulse": work_pulse(list(org_ids), scope_metrics),
        })


class DashboardHomeView(APIView):
    """Reader/client portal data for one accessible organization."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        raw = request.query_params.get("organization")
        org_id = None
        if raw:
            try:
                org_id = int(raw)
            except (TypeError, ValueError):
                return Response({"detail": "Invalid organization."}, status=400)
        try:
            payload = reader_home(request.user, org_id)
        except PermissionError as exc:
            raise PermissionDenied(str(exc)) from exc
        return Response(payload)


class DashboardOverviewView(APIView):
    """Cross-organization health for managers and administrators."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not (user.is_administrator() or user.is_break_glass or user.can("reports.view")):
            raise PermissionDenied("Not allowed.")
        return Response(overview_payload(user))


def _require_platform_admin(user):
    if not (user.is_administrator() or user.is_break_glass or user.can("admin.settings")):
        raise PermissionDenied("Platform administrator access required.")


def _security_account_counts():
    """Policy-scope counts and advisory lists used by the Security page."""
    from datetime import timedelta

    from django.utils import timezone

    from apps.accounts.models import SecuritySettings, User
    from apps.accounts.password_policy import password_expired
    from apps.accounts.security import mfa_grace_until

    policy = SecuritySettings.get_solo()
    users = list(User.objects.filter(is_active=True).prefetch_related("oidc_identities"))
    local = [u for u in users if u.has_usable_password()]
    sso = [u for u in users if not u.has_usable_password() and bool(u.oidc_identities.all())]
    pending = [u for u in users if not u.has_usable_password() and not u.oidc_identities.all()]
    expired = [u for u in local if password_expired(u, policy)]
    grace = []
    if policy.mfa_grace_days > 0:
        for user in local:
            until = mfa_grace_until(user, policy)
            if not until or until <= timezone.now() or user.mfa_enabled or user.sso_mfa_verified_at:
                continue
            if policy.require_local_mfa or (policy.require_admin_mfa and user.is_administrator()):
                grace.append({
                    "id": user.pk,
                    "email": user.email,
                    "role": user.role,
                    "until": until,
                })
    sso_admins = [
        {"id": u.pk, "email": u.email}
        for u in users
        if u.is_administrator() and not u.has_usable_password() and not u.sso_mfa_verified_at
    ]
    return {
        "local_password_accounts": len(local),
        "sso_only_accounts": len(sso),
        "pending_accounts": len(pending),
        "password_expired": len(expired),
        "users_mfa_grace": grace,
        "sso_admins_without_mfa": sso_admins,
    }


def _policy_payload(policy):
    from apps.accounts.serializers import SecurityPolicySerializer

    data = SecurityPolicySerializer(policy).data
    data["counts"] = _security_account_counts()
    return data


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def platform_security(request):
    """Platform-level authentication, MFA and network posture."""
    from django.conf import settings
    from django.db.models import Q

    from apps.accounts.models import OidcConfig, SecuritySettings, User
    from apps.accounts.security import mfa_setup_required_for
    from apps.governance.models import IpAllowlistEntry

    user = request.user
    _require_platform_admin(user)

    oidc = OidcConfig.objects.first()
    policy = SecuritySettings.get_solo()
    # Break-glass accounts bypass MFA by design; exclude them from the
    # coverage denominator (the Users page uses the same rule).
    active = User.objects.filter(is_active=True, is_break_glass=False)
    active_count = active.count()
    mfa_local = active.filter(mfa_enabled=True).count()
    mfa_sso = active.filter(sso_mfa_verified_at__isnull=False).count()
    mfa_count = active.filter(
        Q(mfa_enabled=True) | Q(sso_mfa_verified_at__isnull=False)
    ).distinct().count()
    without_mfa = list(
        active.filter(
            Q(mfa_enabled=False, sso_mfa_verified_at__isnull=True),
            is_break_glass=False,
        ).values("id", "email", "role")[:10]
    )

    required_missing = [
        {"id": u.pk, "email": u.email, "role": u.role}
        for u in active
        if mfa_setup_required_for(u)
    ][:100]
    allowlists = list(
        IpAllowlistEntry.objects.filter(active=True)
        .select_related("organization")
        .values("organization_id", "organization__name", "cidr", "note")
    )
    counts = _security_account_counts()
    return Response({
        "session_hours": policy.session_idle_hours,
        "session_absolute_hours": policy.session_absolute_hours,
        "password_min_length": policy.password_min_length,
        "break_glass_path": settings.BREAK_GLASS_PATH,
        "https_enforced": settings.USE_HTTPS,
        "sso": {
            "configured": bool(oidc and oidc.configured),
            "issuer": oidc.issuer if oidc else "",
            "enforce_sso": oidc.enforce_sso if oidc else False,
            "jit_provision": oidc.jit_provision if oidc else False,
            "backchannel_logout": oidc.backchannel_logout if oidc else False,
            "button_label": oidc.button_label if oidc else "",
            "trusted_origins": oidc.trusted_origins if oidc else "",
        },
        "mfa": {
            "total": active_count,
            "enabled": mfa_count,
            "local": mfa_local,
            "sso": mfa_sso,
            "coverage": round(100 * mfa_count / active_count) if active_count else 100,
            "require_local_mfa": policy.require_local_mfa,
            "require_admin_mfa": policy.require_admin_mfa,
            "grace_days": policy.mfa_grace_days,
            "required_missing": len(required_missing),
        },
        "counts": counts,
        "users_without_mfa": without_mfa,
        "users_required_missing_mfa": required_missing,
        "ip_allowlists": allowlists,
    })


@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
def security_policy(request):
    """Read/update the platform authentication and session policy."""
    from apps.accounts.models import SecuritySettings
    from apps.accounts.serializers import SecurityPolicySerializer

    _require_platform_admin(request.user)
    policy = SecuritySettings.get_solo()
    if request.method == "PATCH":
        before = {
            field: getattr(policy, field)
            for field in SecurityPolicySerializer.Meta.fields
            if hasattr(policy, field)
        }
        serializer = SecurityPolicySerializer(policy, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        changed = {
            field: getattr(policy, field)
            for field in serializer.validated_data
            if before.get(field) != getattr(policy, field)
        }
        if changed:
            log_action(
                "admin.security_settings_updated",
                user=request.user,
                object_type="security_settings",
                object_id=policy.pk,
                object_label="Security settings",
                changes=changed,
                ip=_ip(request),
            )
    return Response(_policy_payload(policy))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def security_force_password_change(request):
    """Force local-password users to change their password at next login."""
    from apps.accounts.models import User

    _require_platform_admin(request.user)
    include_break_glass = bool(request.data.get("include_break_glass"))
    targets = User.objects.filter(is_active=True).exclude(password="").exclude(password__startswith="!")
    if not include_break_glass:
        targets = targets.exclude(is_break_glass=True)
    count = targets.update(must_change_password=True)
    log_action(
        "admin.password_force_change",
        user=request.user,
        object_type="security_settings",
        object_label="Local password accounts",
        changes={"count": count, "include_break_glass": include_break_glass},
        ip=_ip(request),
    )
    return Response({"ok": True, "count": count})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def security_unlock_account(request):
    """Clear password/MFA failure counters for an account."""
    from apps.accounts.models import User
    from apps.accounts.security import clear_failures

    _require_platform_admin(request.user)
    email = str(request.data.get("email") or "").strip().lower()
    if not email:
        raise ValidationError({"email": "Enter the account email."})
    target = User.objects.filter(email__iexact=email).first()
    clear_failures("login", email)
    if target:
        clear_failures("mfa", target.pk)
    log_action(
        "admin.account_unlocked",
        user=request.user,
        object_type="user",
        object_id=target.pk if target else "",
        object_label=email,
        changes={"found": bool(target)},
        ip=_ip(request),
    )
    return Response({"ok": True, "found": bool(target)})


def _session_payload(session, current_key):
    return {
        "id": session.pk,
        "user_email": session.user.email,
        "ip": session.ip,
        "browser": session.browser,
        "os": session.os,
        "user_agent": session.user_agent,
        "created_at": session.created_at,
        "last_seen_at": session.last_seen_at,
        "expires_at": session.expires_at,
        "is_current": session.session_key == current_key,
    }


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def security_sessions(request):
    """Active platform sessions across all users."""
    from django.utils import timezone

    from apps.accounts.models import UserSession

    _require_platform_admin(request.user)
    now = timezone.now()
    rows = (
        UserSession.objects.filter(revoked_at__isnull=True)
        .filter(Q(expires_at__isnull=True) | Q(expires_at__gt=now))
        .select_related("user")
        .order_by("-last_seen_at")[:100]
    )
    return Response({
        "sessions": [_session_payload(row, request.session.session_key) for row in rows]
    })


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def security_revoke_session(request, pk):
    """Revoke one active session."""
    from apps.accounts.models import UserSession
    from apps.accounts.sessions import revoke_session_record

    _require_platform_admin(request.user)
    target = get_object_or_404(UserSession, pk=pk, revoked_at__isnull=True)
    if target.session_key == request.session.session_key:
        raise ValidationError("You cannot revoke your current session here.")
    revoke_session_record(target.session_key)
    log_action(
        "admin.session_revoked",
        user=request.user,
        object_type="user_session",
        object_id=target.pk,
        object_label=target.user.email,
        ip=_ip(request),
    )
    return Response({"ok": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def security_sign_out_all(request):
    """Invalidate every session except the administrator performing the action."""
    from django.db.models import F
    from django.utils import timezone

    from apps.accounts.models import User, UserSession

    _require_platform_admin(request.user)
    current_key = request.session.session_key
    User.objects.update(session_version=F("session_version") + 1)
    revoked = (
        UserSession.objects.filter(revoked_at__isnull=True)
        .exclude(session_key=current_key or "")
        .update(revoked_at=timezone.now())
    )
    request.user.refresh_from_db()
    request.session["session_version"] = request.user.session_version
    log_action(
        "admin.sessions_revoked",
        user=request.user,
        object_type="security_settings",
        object_label="All sessions",
        changes={"revoked": revoked},
        ip=_ip(request),
    )
    return Response({"ok": True, "revoked": revoked})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def platform_system(request):
    """Admin-only runtime, queue, storage and backup status."""
    from django.conf import settings
    from django.db.models import Count, Sum

    from apps.accounts.models import User
    from apps.assets.models import Attachment, Blob, Configuration, Document
    from apps.core.health import health_report
    from apps.core.models import Organization
    from apps.governance.models import BackupRecord

    user = request.user
    _require_platform_admin(user)

    health, _ = health_report()
    blob_totals = Blob.objects.aggregate(count=Count("id"), size=Sum("size"))
    last_backup = (
        BackupRecord.objects.select_related("organization").order_by("-created_at", "-id").first()
    )
    try:
        from django_q.models import OrmQ, Schedule

        pending = OrmQ.objects.count()
        scheduled = Schedule.objects.count()
    except Exception:  # noqa: BLE001 - queue status must not break the page
        pending = scheduled = None

    return Response({
        "health": health,
        "version": getattr(settings, "APP_VERSION", "0.0.0"),
        "commit": getattr(settings, "GIT_SHA", "unknown"),
        "build_date": getattr(settings, "BUILD_DATE", ""),
        "channel": getattr(settings, "APP_CHANNEL", "production"),
        "queue": {"pending": pending, "scheduled": scheduled},
        "counts": {
            "users": User.objects.count(),
            "organizations": Organization.objects.count(),
            "documents": Document.objects.count(),
            "configurations": Configuration.objects.count(),
            "attachments": Attachment.objects.count(),
        },
        "storage": {
            "blobs": blob_totals["count"] or 0,
            "blob_bytes": blob_totals["size"] or 0,
        },
        "last_backup": {
            "id": last_backup.pk,
            "organization": last_backup.organization_id,
            "organization_name": last_backup.organization.name,
            "status": last_backup.status,
            "size": last_backup.size,
            "created_at": last_backup.created_at,
            "created_by_name": last_backup.created_by.email if last_backup.created_by else "",
        }
        if last_backup
        else None,
    })


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def version_info(request):
    """Public build metadata for support and the About dialog."""
    from django.conf import settings

    return Response({
        "version": getattr(settings, "APP_VERSION", "0.0.0"),
        "commit": getattr(settings, "GIT_SHA", "unknown"),
        "build_date": getattr(settings, "BUILD_DATE", ""),
        "channel": getattr(settings, "APP_CHANNEL", "production"),
    })


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def healthz(request):
    """Liveness/readiness probe for the edge, Compose, and monitoring.

    DB and cache failures return 503. A stale/unknown worker is reported as
    ``degraded`` with 200 so a web replica is not restarted because the queue
    worker is down; alert on the ``worker`` check instead.
    """
    payload, status_code = health_report()
    # Public liveness only: version/commit/uptime and per-service details are
    # available to administrators on /api/settings/system/.
    return Response({"status": payload["status"]}, status=status_code)

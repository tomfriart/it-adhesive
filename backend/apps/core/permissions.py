"""Role-based access enforcement for organization-scoped content.

The role model:
    administrator — everything, all organizations
    editor        — edit content inside assigned orgs (not the org record itself)
    reader        — read content inside assigned orgs

Enforcement points:
    check_permissions        — writes need editor+ (and org access on create)
    check_object_permissions — reads/writes scoped to the object's organization
    querysets                — restricted to accessible organizations
"""

from rest_framework.exceptions import PermissionDenied

WRITE_METHODS = ("POST", "PUT", "PATCH", "DELETE")


class OrgAccessMixin:
    """Apply to any viewset with an `organization` field on its model."""

    organization_field = "organization"
    admin_only = False

    def check_permissions(self, request):
        super().check_permissions(request)
        if self.admin_only and not request.user.is_administrator():
            raise PermissionDenied("Administrator access required.")
        if request.method == "POST":
            self.check_write_access()
            org = self.get_organization() if hasattr(self, "get_organization") else request.data.get("organization")
            if org:
                self.check_org_access(org, need_edit=True)

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        org_id = getattr(obj, "organization_id", None)
        if org_id is None:
            org = getattr(obj, "organization", None)
            org_id = getattr(org, "pk", None)
        if org_id:
            self.check_org_access(org_id, need_edit=request.method in WRITE_METHODS)

    def check_write_access(self):
        user = self.request.user
        if not (
            user.is_administrator()
            or user.can("doc.edit")
            or user.can("asset.edit")
            or user.can("vault.edit")
            or user.can("checklist.edit")
        ):
            raise PermissionDenied("Readers cannot make changes.")

    def check_org_access(self, organization_id, need_edit: bool):
        user = self.request.user
        try:
            org_id = int(organization_id)
        except (TypeError, ValueError):
            raise PermissionDenied("Invalid organization.")
        ok = user.can_edit_org_content(org_id) if need_edit else user.can_access_org(org_id)
        if not ok:
            raise PermissionDenied(
                "You do not have write access to this organization." if need_edit
                else "You do not have access to this organization."
            )

    def _accessible_org_filter(self, qs):
        """Restrict a queryset to organizations the requesting user can see."""
        user = getattr(self.request, "user", None)
        if not user or not user.is_authenticated or user.is_administrator():
            return qs
        orgs = user.accessible_org_ids()
        if orgs is None:
            return qs
        return qs.filter(**{f"{self.organization_field}__in": orgs})

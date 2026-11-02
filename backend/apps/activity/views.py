from datetime import timedelta

from django.db.models import Q
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated

from apps.activity.models import ActivityLog
from apps.activity.serializers import ActivityLogSerializer

ORDERING_FIELDS = {
    "created_at": "created_at",
    "action": "action",
    "actor": "user__email",
}


class ActivityLogViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = ActivityLogSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        qs = ActivityLog.objects.all()
        if not user.is_administrator():
            # Non-admins: own actions, plus all actions in orgs they can access
            # if they hold an editor-equivalent capability.
            org_ids = user.accessible_org_ids() or set()
            if user.role == "editor":
                qs = qs.filter(Q(user=user) | Q(organization_id__in=org_ids))
            else:
                qs = qs.filter(user=user)
        params = self.request.query_params
        if params.get("organization"):
            try:
                qs = qs.filter(organization_id=int(params["organization"]))
            except (TypeError, ValueError):
                raise ValidationError({"organization": "Must be an integer."})
        if params.get("action"):
            qs = qs.filter(action=params["action"])

        search = (params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(action__icontains=search)
                | Q(user__email__icontains=search)
                | Q(object_type__icontains=search)
                | Q(object_id__icontains=search)
                | Q(object_label__icontains=search)
                | Q(ip__icontains=search)
            )

        days = params.get("days")
        if days not in (None, "", "0"):
            try:
                amount = int(days)
            except (TypeError, ValueError):
                raise ValidationError({"days": "Must be an integer."})
            if amount < 1 or amount > 3650:
                raise ValidationError({"days": "Must be between 1 and 3650."})
            qs = qs.filter(created_at__gte=timezone.now() - timedelta(days=amount))

        if params.get("user"):
            if not user.is_administrator():
                raise PermissionDenied("Only administrators can filter by user.")
            qs = qs.filter(user_id=params["user"])

        ordering = params.get("ordering") or "-created_at"
        descending = ordering.startswith("-")
        ordering_key = ordering.lstrip("-")
        field = ORDERING_FIELDS.get(ordering_key)
        if field is None:
            allowed = ", ".join(sorted(ORDERING_FIELDS))
            raise ValidationError({"ordering": f"Unsupported ordering. Use one of: {allowed}."})
        qs = qs.order_by(f"{'-' if descending else ''}{field}", "-created_at")

        qs = qs.select_related("user", "organization")
        # Let the optional pagination class handle opt-in limits; keep the
        # legacy 200-row cap for clients that do not paginate.
        if "limit" in params or "offset" in params:
            return qs
        try:
            limit = int(params.get("limit", 200))
        except (TypeError, ValueError):
            limit = 200
        limit = max(1, min(limit, 500))
        return qs[:limit]

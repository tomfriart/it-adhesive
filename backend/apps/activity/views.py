from rest_framework import viewsets
from rest_framework.permissions import IsAuthenticated

from apps.activity.models import ActivityLog
from apps.activity.serializers import ActivityLogSerializer


class ActivityLogViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = ActivityLogSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        qs = ActivityLog.objects.all()
        if not user.is_administrator():
            # Non-admins: own actions, plus all actions in orgs they can access
            # if they hold an editor-equivalent capability.
            from django.db.models import Q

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
                from rest_framework.exceptions import ValidationError

                raise ValidationError({"organization": "Must be an integer."})
        if params.get("action"):
            qs = qs.filter(action=params["action"])
        if params.get("user"):
            if not user.is_administrator():
                from rest_framework.exceptions import PermissionDenied

                raise PermissionDenied("Only administrators can filter by user.")
            qs = qs.filter(user_id=params["user"])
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

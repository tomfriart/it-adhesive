from rest_framework import serializers

from apps.activity.models import ActivityLog


class ActivityLogSerializer(serializers.ModelSerializer):
    user_email = serializers.EmailField(source="user.email", read_only=True, default=None)
    organization_name = serializers.CharField(source="organization.name", read_only=True, default="")

    class Meta:
        model = ActivityLog
        fields = [
            "id", "created_at", "user", "user_email", "organization", "organization_name",
            "action", "object_type", "object_id", "object_label", "changes", "ip",
            "prev_hash", "entry_hash",
        ]

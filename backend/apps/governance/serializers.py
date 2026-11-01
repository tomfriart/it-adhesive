from rest_framework import serializers

from apps.governance.models import (
    BackupRecord,
    CompletionProfile,
    IpAllowlistEntry,
    Notification,
)


class IpAllowlistEntrySerializer(serializers.ModelSerializer):
    class Meta:
        model = IpAllowlistEntry
        fields = "__all__"


class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = ["id", "organization", "user", "kind", "title", "body", "link", "read", "created_at"]
        read_only_fields = ["created_at"]


class CompletionProfileSerializer(serializers.ModelSerializer):
    class Meta:
        model = CompletionProfile
        fields = "__all__"


class BackupRecordSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.email", read_only=True, default="")

    class Meta:
        model = BackupRecord
        fields = ["id", "organization", "status", "size", "error", "created_at", "created_by", "created_by_name"]

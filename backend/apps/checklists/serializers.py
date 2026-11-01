from rest_framework import serializers

from apps.checklists.models import (
    Checklist,
    ChecklistTask,
    ChecklistTemplate,
    ChecklistTemplateTask,
)


def is_assignable(user, organization):
    return bool(
        user
        and user.is_active
        and organization
        and user.can("checklist.edit")
        and user.can_access_org(organization.pk)
    )


class OrganizationImmutableMixin:
    def update(self, instance, validated_data):
        validated_data.pop("organization", None)
        return super().update(instance, validated_data)


class ChecklistTemplateTaskSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChecklistTemplateTask
        fields = ["id", "name", "description", "position"]


class ChecklistTemplateSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    tasks = ChecklistTemplateTaskSerializer(many=True, required=False)
    task_count = serializers.SerializerMethodField()
    created_by_name = serializers.CharField(source="created_by.email", read_only=True, default="")
    updated_by_name = serializers.CharField(source="updated_by.email", read_only=True, default="")

    class Meta:
        model = ChecklistTemplate
        fields = [
            "id", "organization", "name", "description", "tasks", "task_count",
            "created_by_name", "updated_by_name", "created_at", "updated_at",
        ]
        read_only_fields = ["created_at", "updated_at"]

    def get_task_count(self, obj):
        return obj.tasks.count()

    def validate_name(self, value):
        value = (value or "").strip()
        if not value:
            raise serializers.ValidationError("Name is required.")
        return value

    def create(self, validated_data):
        tasks = validated_data.pop("tasks", [])
        template = ChecklistTemplate.objects.create(**validated_data)
        ChecklistTemplateTask.objects.bulk_create([
            ChecklistTemplateTask(
                template=template,
                name=(task.get("name") or "").strip(),
                description=task.get("description") or "",
                position=index,
            )
            for index, task in enumerate(tasks)
            if (task.get("name") or "").strip()
        ])
        return template

    def update(self, instance, validated_data):
        tasks = validated_data.pop("tasks", None)
        instance = super().update(instance, validated_data)
        if tasks is not None:
            instance.tasks.all().delete()
            ChecklistTemplateTask.objects.bulk_create([
                ChecklistTemplateTask(
                    template=instance,
                    name=(task.get("name") or "").strip(),
                    description=task.get("description") or "",
                    position=index,
                )
                for index, task in enumerate(tasks)
                if (task.get("name") or "").strip()
            ])
        return instance


class ChecklistTaskSerializer(serializers.ModelSerializer):
    checklist_name = serializers.CharField(source="checklist.name", read_only=True)
    organization = serializers.IntegerField(source="checklist.organization_id", read_only=True)
    organization_name = serializers.CharField(source="checklist.organization.name", read_only=True)
    assigned_to_name = serializers.CharField(source="assigned_to.email", read_only=True, default="")
    completed_by_name = serializers.CharField(source="completed_by.email", read_only=True, default="")
    effective_assignee = serializers.SerializerMethodField()
    effective_assignee_name = serializers.SerializerMethodField()
    effective_due_date = serializers.SerializerMethodField()
    is_overdue = serializers.SerializerMethodField()

    class Meta:
        model = ChecklistTask
        fields = [
            "id", "checklist", "checklist_name", "organization", "organization_name",
            "name", "description", "position", "assigned_to", "assigned_to_name",
            "effective_assignee", "effective_assignee_name", "due_date", "effective_due_date",
            "is_overdue", "completed", "completed_at", "completed_by", "completed_by_name",
            "created_at", "updated_at",
        ]
        read_only_fields = [
            "checklist", "position", "completed_at", "completed_by", "created_at", "updated_at",
        ]

    def _checklist(self):
        return self.context.get("checklist") or getattr(self.instance, "checklist", None)

    def validate_name(self, value):
        value = (value or "").strip()
        if not value:
            raise serializers.ValidationError("Name is required.")
        return value

    def validate(self, attrs):
        assigned_to = attrs.get("assigned_to", getattr(self.instance, "assigned_to", None))
        checklist = self._checklist()
        if assigned_to and checklist and not is_assignable(assigned_to, checklist.organization):
            raise serializers.ValidationError({
                "assigned_to": "Choose an active editor with access to this organization."
            })
        return attrs

    def get_effective_assignee(self, obj):
        assignee = obj.assigned_to or obj.checklist.owner
        return assignee.pk if assignee else None

    def get_effective_assignee_name(self, obj):
        assignee = obj.assigned_to or obj.checklist.owner
        return assignee.email if assignee else ""

    def get_effective_due_date(self, obj):
        due = obj.due_date or obj.checklist.due_date
        return due.isoformat() if due else None

    def get_is_overdue(self, obj):
        from django.utils import timezone

        due = obj.due_date or obj.checklist.due_date
        return bool(due and not obj.completed and due < timezone.localdate())


class ChecklistSerializer(OrganizationImmutableMixin, serializers.ModelSerializer):
    tasks = ChecklistTaskSerializer(many=True, read_only=True)
    owner_name = serializers.CharField(source="owner.email", read_only=True, default="")
    template_name = serializers.CharField(source="template.name", read_only=True, default="")
    organization_name = serializers.CharField(source="organization.name", read_only=True)
    total_tasks = serializers.IntegerField(read_only=True)
    completed_tasks = serializers.IntegerField(read_only=True)
    progress_percent = serializers.IntegerField(read_only=True)
    is_complete = serializers.BooleanField(read_only=True)
    is_overdue = serializers.BooleanField(read_only=True)
    created_by_name = serializers.CharField(source="created_by.email", read_only=True, default="")
    updated_by_name = serializers.CharField(source="updated_by.email", read_only=True, default="")

    class Meta:
        model = Checklist
        fields = [
            "id", "organization", "organization_name", "template", "template_name",
            "name", "description", "owner", "owner_name", "due_date", "archived",
            "completed_at", "is_complete", "is_overdue", "total_tasks", "completed_tasks",
            "progress_percent", "tasks", "created_by_name", "updated_by_name",
            "created_at", "updated_at",
        ]
        read_only_fields = ["completed_at", "archived", "created_at", "updated_at"]

    def validate_name(self, value):
        value = (value or "").strip()
        if not value:
            raise serializers.ValidationError("Name is required.")
        return value

    def validate(self, attrs):
        # The organization field is frozen on update; validate against the
        # instance's real organization so a caller cannot pass a different one.
        organization = getattr(self.instance, "organization", None) or attrs.get("organization")
        owner = attrs.get("owner", getattr(self.instance, "owner", None))
        template = attrs.get("template", getattr(self.instance, "template", None))
        if owner and organization and not is_assignable(owner, organization):
            raise serializers.ValidationError({
                "owner": "Choose an active editor with access to this organization."
            })
        if template and organization and template.organization_id != organization.pk:
            raise serializers.ValidationError({
                "template": "Templates can only be used in their own organization."
            })
        return attrs

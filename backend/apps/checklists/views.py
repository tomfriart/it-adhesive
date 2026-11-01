from django.db.models import F, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import Role, User
from apps.activity.models import log_action
from apps.checklists.models import (
    Checklist,
    ChecklistTask,
    ChecklistTemplate,
    ChecklistTemplateTask,
    clone_template_tasks,
)
from apps.checklists.serializers import (
    ChecklistSerializer,
    ChecklistTaskSerializer,
    ChecklistTemplateSerializer,
    is_assignable,
)
from apps.core.permissions import WRITE_METHODS, OrgAccessMixin


def _ip(request):
    from apps.core.request import client_ip

    return client_ip(request)


def _notify_assignment(target, actor, title, body, link, organization_id):
    if target is None or (actor is not None and target.pk == actor.pk):
        return
    from apps.governance.views import notify

    notify(
        target,
        "assignment",
        title,
        body,
        link,
        organization_id=organization_id,
    )


def _checklist_link(checklist, task=None):
    path = f"/organizations/{checklist.organization_id}/checklists/{checklist.pk}"
    return f"{path}?task={task.pk}" if task is not None else path


class OrgScopedViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    organization_field = "organization"
    permission_classes = [IsAuthenticated]

    def get_organization(self):
        raw = self.request.query_params.get("organization") or self.request.data.get("organization")
        if raw in (None, ""):
            return None
        try:
            return int(raw)
        except (TypeError, ValueError):
            raise ValidationError({"organization": "Must be an integer."})

    def get_queryset(self):
        qs = self._accessible_org_filter(super().get_queryset())
        org = self.get_organization()
        if org:
            qs = qs.filter(**{f"{self.organization_field}_id": org})
        if self.request.query_params.get("include_archived") != "true" and hasattr(qs.model, "archived"):
            qs = qs.filter(archived=False)
        return qs

    def get_object(self):
        lookup = self.lookup_url_kwarg or self.lookup_field
        if lookup in self.kwargs:
            obj = get_object_or_404(self._archiveable_queryset(), pk=self.kwargs[lookup])
            self.check_object_permissions(self.request, obj)
            return obj
        return super().get_object()

    def _archiveable_queryset(self):
        model = self.get_serializer_class().Meta.model
        qs = model._default_manager.all()
        org = self.get_organization()
        if org:
            qs = qs.filter(**{f"{self.organization_field}_id": org})
        return self._accessible_org_filter(qs)

    def perform_destroy(self, instance):
        self.check_write_access()
        self.check_org_access(instance.organization_id, need_edit=True)
        log_action(
            "checklist.deleted", user=self.request.user, organization=instance.organization,
            object_type="checklist", object_id=instance.pk, object_label=instance.name,
            ip=_ip(self.request),
        )
        instance.delete()

    @action(detail=True, methods=["post"])
    def archive(self, request, pk=None):
        return self._set_archived(request, True)

    @action(detail=True, methods=["post"])
    def unarchive(self, request, pk=None):
        return self._set_archived(request, False)

    def _set_archived(self, request, value):
        checklist = get_object_or_404(self._archiveable_queryset(), pk=self.kwargs["pk"])
        self.check_write_access()
        self.check_org_access(checklist.organization_id, need_edit=True)
        checklist.archived = value
        checklist.save(update_fields=["archived", "updated_at"])
        log_action(
            "checklist.unarchived" if not value else "checklist.archived",
            user=request.user,
            organization=checklist.organization,
            object_type="checklist",
            object_id=checklist.pk,
            object_label=checklist.name,
            ip=_ip(request),
        )
        return Response(ChecklistSerializer(checklist).data)


class ChecklistViewSet(OrgScopedViewSet):
    serializer_class = ChecklistSerializer

    def get_queryset(self):
        qs = self._accessible_org_filter(
            Checklist.objects.select_related("organization", "owner", "template")
            .prefetch_related("tasks__assigned_to", "tasks__checklist__owner")
        )
        org = self.get_organization()
        if org:
            qs = qs.filter(organization_id=org)
        if self.request.query_params.get("include_archived") != "true":
            qs = qs.filter(archived=False)
        search = (self.request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(description__icontains=search))
        if self.request.query_params.get("mine") == "true":
            qs = qs.filter(Q(owner=self.request.user) | Q(tasks__assigned_to=self.request.user)).distinct()
        status_filter = self.request.query_params.get("status")
        if status_filter == "open":
            qs = qs.filter(completed_at__isnull=True)
        elif status_filter == "complete":
            qs = qs.filter(completed_at__isnull=False)
        return qs.order_by(
            F("completed_at").asc(nulls_first=True),
            F("due_date").asc(nulls_last=True),
            "name",
        )

    def perform_create(self, serializer):
        self.check_write_access()
        organization = serializer.validated_data.get("organization")
        if organization is None:
            raise ValidationError({"organization": "This field is required."})
        self.check_org_access(organization.pk, need_edit=True)
        checklist = serializer.save(created_by=self.request.user, updated_by=self.request.user)
        log_action(
            "checklist.created", user=self.request.user, organization=checklist.organization,
            object_type="checklist", object_id=checklist.pk, object_label=checklist.name,
            ip=_ip(self.request),
        )
        _notify_assignment(
            checklist.owner,
            self.request.user,
            f"Checklist assigned: {checklist.name}",
            checklist.description,
            _checklist_link(checklist),
            checklist.organization_id,
        )

    def perform_update(self, serializer):
        self.check_write_access()
        checklist = serializer.instance
        self.check_org_access(checklist.organization_id, need_edit=True)
        previous_owner_id = checklist.owner_id
        checklist = serializer.save(updated_by=self.request.user)
        log_action(
            "checklist.updated", user=self.request.user, organization=checklist.organization,
            object_type="checklist", object_id=checklist.pk, object_label=checklist.name,
            ip=_ip(self.request),
        )
        if checklist.owner_id and checklist.owner_id != previous_owner_id:
            _notify_assignment(
                checklist.owner,
                self.request.user,
                f"Checklist assigned: {checklist.name}",
                checklist.description,
                _checklist_link(checklist),
                checklist.organization_id,
            )

    @action(detail=True, methods=["get", "post"], url_path="tasks")
    def tasks(self, request, pk=None):
        checklist = self.get_object()
        if request.method == "GET":
            return Response(ChecklistTaskSerializer(checklist.tasks.all(), many=True).data)
        self.check_write_access()
        self.check_org_access(checklist.organization_id, need_edit=True)
        if checklist.archived:
            raise ValidationError({"detail": "Restore the checklist before editing tasks."})
        serializer = ChecklistTaskSerializer(
            data=request.data, context={"request": request, "checklist": checklist}
        )
        serializer.is_valid(raise_exception=True)
        last = checklist.tasks.order_by("-position", "-id").first()
        task = serializer.save(checklist=checklist, position=(last.position + 1) if last else 0)
        checklist.recalculate_completion()
        log_action(
            "checklist.task_created", user=request.user, organization=checklist.organization,
            object_type="checklist_task", object_id=task.pk, object_label=task.name,
            changes={"checklist": checklist.name}, ip=_ip(request),
        )
        _notify_assignment(
            task.assigned_to,
            request.user,
            f"Task assigned: {task.name}",
            f"{checklist.name} · {task.description}".strip(" ·"),
            _checklist_link(checklist, task),
            checklist.organization_id,
        )
        return Response(ChecklistTaskSerializer(task).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="tasks/reorder")
    def reorder_tasks(self, request, pk=None):
        checklist = self.get_object()
        self.check_write_access()
        self.check_org_access(checklist.organization_id, need_edit=True)
        if checklist.archived:
            raise ValidationError({"detail": "Restore the checklist before editing tasks."})
        raw_order = request.data.get("order")
        if not isinstance(raw_order, list):
            raise ValidationError({"order": "A list of task ids is required."})
        try:
            order = [int(value) for value in raw_order]
        except (TypeError, ValueError):
            raise ValidationError({"order": "Task ids must be integers."})
        tasks = {task.pk: task for task in checklist.tasks.all()}
        if len(order) != len(tasks) or set(order) != set(tasks):
            raise ValidationError({"order": "The order must contain every task exactly once."})
        for position, task_id in enumerate(order):
            tasks[task_id].position = position
        ChecklistTask.objects.bulk_update(tasks.values(), ["position"])
        log_action(
            "checklist.tasks_reordered", user=request.user, organization=checklist.organization,
            object_type="checklist", object_id=checklist.pk, object_label=checklist.name,
            ip=_ip(request),
        )
        return Response(ChecklistSerializer(checklist).data)

    @action(detail=True, methods=["post"])
    def duplicate(self, request, pk=None):
        source = self.get_object()
        self.check_write_access()
        self.check_org_access(source.organization_id, need_edit=True)
        name = (request.data.get("name") or f"{source.name} (copy)")[:255]
        checklist = Checklist.objects.create(
            organization=source.organization,
            template=source.template,
            name=name,
            description=source.description,
            owner=source.owner,
            due_date=source.due_date,
            created_by=request.user,
            updated_by=request.user,
        )
        ChecklistTask.objects.bulk_create([
            ChecklistTask(
                checklist=checklist,
                name=task.name,
                description=task.description,
                position=index,
                assigned_to=task.assigned_to,
                due_date=task.due_date,
            )
            for index, task in enumerate(source.tasks.all())
        ])
        checklist.recalculate_completion()
        log_action(
            "checklist.duplicated", user=request.user, organization=checklist.organization,
            object_type="checklist", object_id=checklist.pk, object_label=checklist.name,
            changes={"source": source.name}, ip=_ip(request),
        )
        return Response(ChecklistSerializer(checklist).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"], url_path="my-tasks")
    def my_tasks(self, request):
        org = self.get_organization()
        if not org:
            raise ValidationError({"organization": "This query parameter is required."})
        try:
            org_id = int(org)
        except (TypeError, ValueError):
            raise ValidationError({"organization": "Invalid organization."})
        self.check_org_access(org_id, need_edit=False)
        qs = ChecklistTask.objects.filter(
            checklist__organization_id=org_id,
            checklist__archived=False,
            assigned_to=request.user,
        ).select_related("checklist", "checklist__organization", "checklist__owner", "assigned_to")
        completed = request.query_params.get("completed")
        if completed == "true":
            qs = qs.filter(completed=True)
        elif completed != "all":
            qs = qs.filter(completed=False)
        return Response(ChecklistTaskSerializer(qs, many=True).data)

    @action(detail=False, methods=["get"], url_path="assignable-users")
    def assignable_users(self, request):
        org = self.get_organization()
        if not org:
            raise ValidationError({"organization": "This query parameter is required."})
        try:
            org_id = int(org)
        except (TypeError, ValueError):
            raise ValidationError({"organization": "Invalid organization."})
        self.check_org_access(org_id, need_edit=False)
        users = User.objects.filter(
            is_active=True,
            role__in=[Role.ADMINISTRATOR, Role.EDITOR],
        ).order_by("email")
        data = [
            {
                "id": user.pk,
                "email": user.email,
                "display_name": user.effective_display_name,
                "role": user.role,
            }
            for user in users
            if user.can_access_org(org_id)
        ]
        return Response(data)


class ChecklistTaskViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    serializer_class = ChecklistTaskSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    organization_field = "checklist__organization"
    http_method_names = ["get", "patch", "delete", "head", "options"]

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        self.check_org_access(obj.checklist.organization_id, need_edit=request.method in WRITE_METHODS)

    def get_queryset(self):
        qs = self._accessible_org_filter(
            ChecklistTask.objects.select_related(
                "checklist", "checklist__organization", "checklist__owner", "assigned_to", "completed_by"
            )
        )
        org = self.request.query_params.get("organization")
        if org:
            qs = qs.filter(checklist__organization_id=org)
        checklist = self.request.query_params.get("checklist")
        if checklist:
            qs = qs.filter(checklist_id=checklist)
        if self.request.query_params.get("mine") == "true":
            qs = qs.filter(assigned_to=self.request.user)
        completed = self.request.query_params.get("completed")
        if completed == "true":
            qs = qs.filter(completed=True)
        elif completed == "false":
            qs = qs.filter(completed=False)
        return qs

    def perform_update(self, serializer):
        self.check_write_access()
        task = serializer.instance
        self.check_org_access(task.checklist.organization_id, need_edit=True)
        if task.checklist.archived:
            raise ValidationError({"detail": "Restore the checklist before editing tasks."})
        was_completed = task.completed
        previous_assignee_id = task.assigned_to_id
        task = serializer.save()
        if task.completed != was_completed:
            task.completed_at = timezone.now() if task.completed else None
            task.completed_by = self.request.user if task.completed else None
            task.save(update_fields=["completed_at", "completed_by"])
        task.checklist.recalculate_completion()
        log_action(
            "checklist.task_completed" if task.completed and not was_completed else "checklist.task_updated",
            user=self.request.user,
            organization=task.checklist.organization,
            object_type="checklist_task",
            object_id=task.pk,
            object_label=task.name,
            changes={"checklist": task.checklist.name},
            ip=_ip(self.request),
        )
        if task.assigned_to_id and task.assigned_to_id != previous_assignee_id:
            _notify_assignment(
                task.assigned_to,
                self.request.user,
                f"Task assigned: {task.name}",
                f"{task.checklist.name} · {task.description}".strip(" ·"),
                _checklist_link(task.checklist, task),
                task.checklist.organization_id,
            )

    def perform_destroy(self, instance):
        self.check_write_access()
        checklist = instance.checklist
        self.check_org_access(checklist.organization_id, need_edit=True)
        if checklist.archived:
            raise ValidationError({"detail": "Restore the checklist before editing tasks."})
        log_action(
            "checklist.task_deleted", user=self.request.user, organization=checklist.organization,
            object_type="checklist_task", object_id=instance.pk, object_label=instance.name,
            changes={"checklist": checklist.name}, ip=_ip(self.request),
        )
        instance.delete()
        checklist.recalculate_completion()


class ChecklistTemplateViewSet(OrgAccessMixin, viewsets.ModelViewSet):
    serializer_class = ChecklistTemplateSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    organization_field = "organization"

    def _require_manager(self):
        if not self.request.user.can("checklist.manage_templates"):
            raise PermissionDenied("Checklist template management is restricted to editors and administrators.")

    def get_organization(self):
        raw = self.request.query_params.get("organization")
        if raw in (None, ""):
            return None
        try:
            return int(raw)
        except (TypeError, ValueError):
            raise ValidationError({"organization": "Must be an integer."})

    def get_queryset(self):
        qs = self._accessible_org_filter(
            ChecklistTemplate.objects.select_related("organization", "created_by", "updated_by")
            .prefetch_related("tasks")
        )
        org = self.get_organization()
        if org:
            qs = qs.filter(organization_id=org)
        search = (self.request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(description__icontains=search))
        return qs.order_by("name")

    def perform_create(self, serializer):
        self._require_manager()
        self.check_write_access()
        organization = serializer.validated_data.get("organization")
        if organization is None:
            raise ValidationError({"organization": "This field is required."})
        self.check_org_access(organization.pk, need_edit=True)
        template = serializer.save(created_by=self.request.user, updated_by=self.request.user)
        log_action(
            "checklist.template_created", user=self.request.user, organization=template.organization,
            object_type="checklist_template", object_id=template.pk, object_label=template.name,
            ip=_ip(self.request),
        )

    def perform_update(self, serializer):
        self._require_manager()
        self.check_write_access()
        self.check_org_access(serializer.instance.organization_id, need_edit=True)
        template = serializer.save(updated_by=self.request.user)
        log_action(
            "checklist.template_updated", user=self.request.user, organization=template.organization,
            object_type="checklist_template", object_id=template.pk, object_label=template.name,
            ip=_ip(self.request),
        )

    def perform_destroy(self, instance):
        self._require_manager()
        self.check_write_access()
        self.check_org_access(instance.organization_id, need_edit=True)
        log_action(
            "checklist.template_deleted", user=self.request.user, organization=instance.organization,
            object_type="checklist_template", object_id=instance.pk, object_label=instance.name,
            ip=_ip(self.request),
        )
        instance.delete()

    @action(detail=True, methods=["post"])
    def instantiate(self, request, pk=None):
        template = self.get_object()
        self._require_manager()
        self.check_write_access()
        organization = template.organization
        requested_org = request.data.get("organization")
        if requested_org and str(requested_org) != str(organization.pk):
            raise ValidationError({"organization": "Templates can only be used in their own organization."})
        self.check_org_access(organization.pk, need_edit=True)
        owner = request.data.get("owner")
        due_date = request.data.get("due_date") or None
        if due_date:
            due_date = serializers.DateField().to_internal_value(due_date)
        owner_obj = None
        if owner:
            owner_obj = get_object_or_404(User, pk=owner, is_active=True)
            if not is_assignable(owner_obj, organization):
                raise ValidationError({"owner": "Choose an active editor with access to this organization."})
        checklist = Checklist.objects.create(
            organization=organization,
            template=template,
            name=(request.data.get("name") or template.name)[:255],
            description=request.data.get("description", template.description),
            owner=owner_obj,
            due_date=due_date,
            created_by=request.user,
            updated_by=request.user,
        )
        clone_template_tasks(template, checklist)
        checklist.recalculate_completion()
        log_action(
            "checklist.created_from_template", user=request.user, organization=organization,
            object_type="checklist", object_id=checklist.pk, object_label=checklist.name,
            changes={"template": template.name}, ip=_ip(request),
        )
        _notify_assignment(
            checklist.owner,
            request.user,
            f"Checklist assigned: {checklist.name}",
            checklist.description,
            _checklist_link(checklist),
            checklist.organization_id,
        )
        return Response(ChecklistSerializer(checklist).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def duplicate(self, request, pk=None):
        source = self.get_object()
        self._require_manager()
        self.check_write_access()
        self.check_org_access(source.organization_id, need_edit=True)
        template = ChecklistTemplate.objects.create(
            organization=source.organization,
            name=(request.data.get("name") or f"{source.name} (copy)")[:255],
            description=source.description,
            created_by=request.user,
            updated_by=request.user,
        )
        ChecklistTemplateTask.objects.bulk_create([
            ChecklistTemplateTask(
                template=template,
                name=task.name,
                description=task.description,
                position=index,
            )
            for index, task in enumerate(source.tasks.all())
        ])
        log_action(
            "checklist.template_duplicated", user=request.user, organization=template.organization,
            object_type="checklist_template", object_id=template.pk, object_label=template.name,
            changes={"source": source.name}, ip=_ip(request),
        )
        return Response(ChecklistTemplateSerializer(template).data, status=status.HTTP_201_CREATED)

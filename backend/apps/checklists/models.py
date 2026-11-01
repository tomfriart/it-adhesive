from django.conf import settings
from django.db import models
from django.utils import timezone


class ChecklistTemplate(models.Model):
    organization = models.ForeignKey(
        "core.Organization", on_delete=models.CASCADE, related_name="checklist_templates"
    )
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class ChecklistTemplateTask(models.Model):
    template = models.ForeignKey(
        ChecklistTemplate, on_delete=models.CASCADE, related_name="tasks"
    )
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True, default="")
    position = models.PositiveIntegerField(default=0, db_index=True)

    class Meta:
        ordering = ["position", "id"]

    def __str__(self):
        return self.name


class Checklist(models.Model):
    organization = models.ForeignKey(
        "core.Organization", on_delete=models.CASCADE, related_name="checklists"
    )
    template = models.ForeignKey(
        ChecklistTemplate, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="checklists",
    )
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True, default="")
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="owned_checklists",
    )
    due_date = models.DateField(null=True, blank=True)
    archived = models.BooleanField(default=False)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["completed_at", "due_date", "name"]

    def __str__(self):
        return self.name

    @property
    def total_tasks(self):
        return self.tasks.count()

    @property
    def completed_tasks(self):
        return self.tasks.filter(completed=True).count()

    @property
    def progress_percent(self):
        total = self.total_tasks
        return round((self.completed_tasks / total) * 100) if total else 0

    @property
    def is_overdue(self):
        if not self.due_date or self.completed_at:
            return False
        from django.utils import timezone

        return self.due_date < timezone.localdate()

    @property
    def is_complete(self):
        return self.completed_at is not None

    def recalculate_completion(self, save=True):
        total = self.tasks.count()
        done = self.tasks.filter(completed=True).count()
        completed_at = timezone.now() if total > 0 and done == total else None
        was_complete = self.completed_at is not None
        changed = was_complete != (completed_at is not None)
        self.completed_at = completed_at
        if save and changed:
            self.save(update_fields=["completed_at"])
        return changed


class ChecklistTask(models.Model):
    checklist = models.ForeignKey(
        Checklist, on_delete=models.CASCADE, related_name="tasks"
    )
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True, default="")
    position = models.PositiveIntegerField(default=0, db_index=True)
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="checklist_tasks",
    )
    due_date = models.DateField(null=True, blank=True)
    completed = models.BooleanField(default=False)
    completed_at = models.DateTimeField(null=True, blank=True)
    completed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["position", "id"]
        indexes = [
            models.Index(fields=["assigned_to", "completed", "due_date"], name="task_assignee_due"),
        ]

    def __str__(self):
        return self.name


def clone_template_tasks(template, checklist):
    tasks = [
        ChecklistTask(
            checklist=checklist,
            name=task.name,
            description=task.description,
            position=index,
        )
        for index, task in enumerate(template.tasks.all())
    ]
    if tasks:
        ChecklistTask.objects.bulk_create(tasks)
    return tasks

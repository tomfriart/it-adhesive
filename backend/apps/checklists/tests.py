from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import OrganizationMembership, User
from apps.checklists.models import Checklist, ChecklistTask, ChecklistTemplate
from apps.core.models import Organization
from apps.governance.models import Notification
from apps.governance.tasks import check_checklist_due


def make_user(email, role="administrator", **kwargs):
    return User.objects.create(username=email, email=email, role=role, **kwargs)


def make_org(name="Acme", slug="acme"):
    return Organization.objects.create(name=name, slug=slug)


def add_member(user, org):
    return OrganizationMembership.objects.create(user=user, organization=org)


class ChecklistApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.org = make_org()
        self.other_org = make_org("Other", "other")
        self.admin = make_user("admin@t.local", "administrator")
        self.editor = make_user("editor@t.local", "editor")
        self.editor2 = make_user("editor2@t.local", "editor")
        self.reader = make_user("reader@t.local", "reader")
        add_member(self.editor, self.org)
        add_member(self.editor2, self.org)
        add_member(self.reader, self.org)
        self.client.force_authenticate(self.admin)

    def create_checklist(self, **kwargs):
        return Checklist.objects.create(
            organization=self.org,
            name=kwargs.pop("name", "Morning checks"),
            **kwargs,
        )

    def test_reader_can_view_but_not_create(self):
        checklist = self.create_checklist()
        self.client.force_authenticate(self.reader)
        response = self.client.get(f"/api/checklists/?organization={self.org.pk}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data), 1)
        response = self.client.post(
            "/api/checklists/",
            {"organization": self.org.pk, "name": "Nope"},
            format="json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertTrue(Checklist.objects.filter(pk=checklist.pk).exists())

    def test_editor_can_create_only_in_accessible_org(self):
        self.client.force_authenticate(self.editor)
        response = self.client.post(
            "/api/checklists/",
            {"organization": self.other_org.pk, "name": "Nope"},
            format="json",
        )
        self.assertEqual(response.status_code, 403)
        response = self.client.post(
            "/api/checklists/",
            {"organization": self.org.pk, "name": "Allowed"},
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)

    def test_reader_cannot_be_owner_or_assignee(self):
        response = self.client.post(
            "/api/checklists/",
            {"organization": self.org.pk, "name": "Owned", "owner": self.reader.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("owner", response.data["errors"])

        checklist = self.create_checklist()
        response = self.client.post(
            f"/api/checklists/{checklist.pk}/tasks/",
            {"name": "Task", "assigned_to": self.reader.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("assigned_to", response.data["errors"])

    def test_assignee_requires_org_access(self):
        outsider = make_user("outsider@t.local", "editor")
        checklist = self.create_checklist()
        response = self.client.post(
            f"/api/checklists/{checklist.pk}/tasks/",
            {"name": "Task", "assigned_to": outsider.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("assigned_to", response.data["errors"])

    def test_assignable_users_are_org_editors_only(self):
        outsider = make_user("outsider@t.local", "editor")
        self.client.force_authenticate(self.editor)
        response = self.client.get(
            f"/api/checklists/assignable-users/?organization={self.org.pk}"
        )
        self.assertEqual(response.status_code, 200)
        ids = {row["id"] for row in response.data}
        self.assertIn(self.editor.pk, ids)
        self.assertIn(self.editor2.pk, ids)
        self.assertNotIn(self.reader.pk, ids)
        self.assertNotIn(outsider.pk, ids)

    def test_task_completion_auto_completes_and_reopens_checklist(self):
        checklist = self.create_checklist()
        first = ChecklistTask.objects.create(checklist=checklist, name="One", position=0)
        second = ChecklistTask.objects.create(checklist=checklist, name="Two", position=1)

        response = self.client.patch(
            f"/api/checklist-tasks/{first.pk}/", {"completed": True}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        checklist.refresh_from_db()
        self.assertIsNone(checklist.completed_at)

        response = self.client.patch(
            f"/api/checklist-tasks/{second.pk}/", {"completed": True}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        checklist.refresh_from_db()
        self.assertIsNotNone(checklist.completed_at)
        self.assertEqual(checklist.completed_tasks, 2)

        self.client.patch(
            f"/api/checklist-tasks/{first.pk}/", {"completed": False}, format="json"
        )
        checklist.refresh_from_db()
        self.assertIsNone(checklist.completed_at)

    def test_task_reorder(self):
        checklist = self.create_checklist()
        first = ChecklistTask.objects.create(checklist=checklist, name="One", position=0)
        second = ChecklistTask.objects.create(checklist=checklist, name="Two", position=1)
        response = self.client.post(
            f"/api/checklists/{checklist.pk}/tasks/reorder/",
            {"order": [second.pk, first.pk]},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        first.refresh_from_db()
        second.refresh_from_db()
        self.assertEqual(second.position, 0)
        self.assertEqual(first.position, 1)

    def test_duplicate_copies_tasks_without_completion(self):
        checklist = self.create_checklist(owner=self.editor)
        ChecklistTask.objects.create(
            checklist=checklist, name="One", position=0, completed=True,
            completed_at=timezone.now(),
        )
        response = self.client.post(f"/api/checklists/{checklist.pk}/duplicate/", {}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        copy = Checklist.objects.get(pk=response.data["id"])
        self.assertEqual(copy.name, "Morning checks (copy)")
        self.assertEqual(copy.owner_id, self.editor.pk)
        self.assertIsNone(copy.completed_at)
        self.assertEqual(copy.tasks.count(), 1)
        self.assertFalse(copy.tasks.first().completed)

    def test_my_tasks_is_org_scoped_and_open_by_default(self):
        checklist = self.create_checklist()
        mine = ChecklistTask.objects.create(
            checklist=checklist, name="Mine", position=0, assigned_to=self.editor
        )
        ChecklistTask.objects.create(
            checklist=checklist, name="Other", position=1, assigned_to=self.editor2
        )
        done = ChecklistTask.objects.create(
            checklist=checklist, name="Done", position=2,
            assigned_to=self.editor, completed=True,
        )
        self.client.force_authenticate(self.editor)
        response = self.client.get(f"/api/checklists/my-tasks/?organization={self.org.pk}")
        self.assertEqual(response.status_code, 200, response.data)
        ids = {row["id"] for row in response.data}
        self.assertEqual(ids, {mine.pk})
        response = self.client.get(
            f"/api/checklists/my-tasks/?organization={self.org.pk}&completed=all"
        )
        ids = {row["id"] for row in response.data}
        self.assertEqual(ids, {mine.pk, done.pk})

    def test_template_is_org_scoped_and_instantiates_in_place(self):
        self.client.force_authenticate(self.editor)
        response = self.client.post(
            "/api/checklist-templates/",
            {
                "organization": self.org.pk,
                "name": "Onboarding",
                "description": "New hire",
                "tasks": [
                    {"name": "Create account", "description": "Directory"},
                    {"name": "Order laptop", "description": ""},
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        template = ChecklistTemplate.objects.get(pk=response.data["id"])
        self.assertEqual(template.tasks.count(), 2)
        self.assertEqual(list(template.tasks.values_list("position", flat=True)), [0, 1])

        response = self.client.post(
            f"/api/checklist-templates/{template.pk}/instantiate/",
            {"organization": self.other_org.pk, "name": "Wrong org"},
            format="json",
        )
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("organization", response.data["errors"])
        response = self.client.post(
            f"/api/checklist-templates/{template.pk}/instantiate/",
            {"organization": self.org.pk, "name": "Correct org"},
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        created = Checklist.objects.get(pk=response.data["id"])
        self.assertEqual(created.organization_id, self.org.pk)
        self.assertEqual(created.tasks.count(), 2)

        response = self.client.post(
            "/api/checklist-templates/",
            {"organization": self.other_org.pk, "name": "Other template"},
            format="json",
        )
        self.assertEqual(response.status_code, 403)

    def test_reader_cannot_manage_templates(self):
        self.client.force_authenticate(self.reader)
        response = self.client.post(
            "/api/checklist-templates/",
            {"organization": self.org.pk, "name": "Nope"},
            format="json",
        )
        self.assertEqual(response.status_code, 403)

    def test_checklist_appears_in_search(self):
        self.create_checklist(name="Unique Morning Checklist")
        response = self.client.get("/api/search/?q=Unique%20Morning&module=checklists")
        self.assertEqual(response.status_code, 200, response.data)
        titles = {row["title"] for row in response.data["results"]}
        self.assertIn("Unique Morning Checklist", titles)


class ChecklistNotificationTests(TestCase):
    def setUp(self):
        self.org = make_org()
        self.admin = make_user("admin@t.local", "administrator")
        self.editor = make_user("editor@t.local", "editor")
        add_member(self.editor, self.org)

    def test_assignment_notification(self):
        from rest_framework.test import APIClient

        client = APIClient()
        client.force_authenticate(self.admin)
        response = client.post(
            "/api/checklists/",
            {"organization": self.org.pk, "name": "Assigned", "owner": self.editor.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        notification = Notification.objects.get(user=self.editor, kind="assignment")
        self.assertIn("/checklists/", notification.link)

    def test_due_reminders_7_and_1_day_are_deduped(self):
        today = timezone.localdate()
        checklist = Checklist.objects.create(
            organization=self.org,
            name="Checklist due soon",
            owner=self.editor,
            due_date=today + timedelta(days=7),
        )
        ChecklistTask.objects.create(
            checklist=checklist,
            name="Task due soon",
            position=0,
            assigned_to=self.admin,
            due_date=today + timedelta(days=1),
        )
        check_checklist_due()
        check_checklist_due()
        self.assertEqual(
            Notification.objects.filter(user=self.editor, kind="checklist_due").count(), 1
        )
        self.assertEqual(
            Notification.objects.filter(user=self.admin, kind="checklist_due").count(), 1
        )
        self.assertIn("7 day", Notification.objects.get(user=self.editor).title)
        self.assertIn("1 day", Notification.objects.get(user=self.admin).title)

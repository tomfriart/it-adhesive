from django.test import RequestFactory, TestCase, override_settings
from rest_framework.test import APIClient

from apps.accounts.models import OrganizationMembership, User
from apps.core.models import Organization


def make_user(email, role="reader", **kw):
    return User.objects.create(username=email, email=email, role=role, **kw)


def make_org(name="Acme", slug="acme"):
    return Organization.objects.create(name=name, slug=slug)


class SearchTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("admin@t.local", "administrator"))
        make_org("Globex", "globex")

    def test_limit_values_never_error(self):
        for raw in ["0", "-5", "abc", "9999", ""]:
            r = self.client.get(f"/api/search/?q=globex&limit={raw}")
            self.assertEqual(r.status_code, 200)

    def test_empty_query_returns_no_results(self):
        r = self.client.get("/api/search/?q=")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["results"], [])

    def test_finds_organization(self):
        r = self.client.get("/api/search/?q=globex")
        names = {hit["title"] for hit in r.json()["results"]}
        self.assertIn("Globex", names)

    def test_module_filter_limits_results(self):
        r = self.client.get("/api/search/?q=globex&module=organizations")
        self.assertEqual(r.status_code, 200)
        results = r.json()["results"]
        self.assertTrue(results)
        self.assertTrue(all(hit["module"] == "organizations" for hit in results))

        r = self.client.get("/api/search/?q=globex&module=configurations")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["results"], [])

    def test_unknown_module_is_rejected(self):
        r = self.client.get("/api/search/?q=globex&module=not-a-module")
        self.assertEqual(r.status_code, 400)


class ReportsOverviewTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = make_user("admin@t.local", "administrator")
        self.client.force_authenticate(self.admin)
        self.org = make_org()

    def test_requires_organization(self):
        r = self.client.get("/api/reports/")
        self.assertEqual(r.status_code, 400)

    def test_admin_gets_overview(self):
        r = self.client.get(f"/api/reports/?organization={self.org.pk}")
        self.assertEqual(r.status_code, 200)
        self.assertIn("counts", r.json())

    def test_wrong_role_denied(self):
        outsider = make_user("reader@t.local", "reader")
        self.client.force_authenticate(outsider)
        r = self.client.get(f"/api/reports/?organization={self.org.pk}")
        self.assertEqual(r.status_code, 403)


class OrgHomePermissionTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.org = make_org()

    def test_editor_with_membership_can_save_quick_notes(self):
        editor = make_user("editor@t.local", "editor")
        OrganizationMembership.objects.create(user=editor, organization=self.org)
        self.client.force_authenticate(editor)
        r = self.client.patch(f"/api/organizations/{self.org.pk}/home/", {"quick_notes": "hi"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.org.refresh_from_db()
        self.assertEqual(self.org.quick_notes, "hi")

    def test_reader_with_membership_cannot_save_quick_notes(self):
        reader = make_user("reader@t.local", "reader")
        OrganizationMembership.objects.create(user=reader, organization=self.org)
        self.client.force_authenticate(reader)
        r = self.client.patch(f"/api/organizations/{self.org.pk}/home/", {"quick_notes": "nope"}, format="json")
        self.assertEqual(r.status_code, 403)


class OrgAdminGuardTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.org = make_org()

    def test_editor_cannot_patch_org_record(self):
        editor = make_user("editor@t.local", "editor")
        OrganizationMembership.objects.create(user=editor, organization=self.org)
        self.client.force_authenticate(editor)
        r = self.client.patch(f"/api/organizations/{self.org.pk}/", {"name": "Renamed"}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_admin_can_patch_org_record(self):
        self.client.force_authenticate(make_user("admin@t.local", "administrator"))
        r = self.client.patch(f"/api/organizations/{self.org.pk}/", {"name": "Renamed"}, format="json")
        self.assertEqual(r.status_code, 200)


class OrgPasswordThrottleSettingsTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("admin@t.local", "administrator"))
        self.org = make_org()

    def test_enabled_requires_positive_limit_and_block(self):
        r = self.client.patch(
            f"/api/organizations/{self.org.pk}/",
            {"password_reveal_throttle_enabled": True, "password_reveal_limit": 0},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("password_reveal_limit", r.data.get("errors", {}))

        r = self.client.patch(
            f"/api/organizations/{self.org.pk}/",
            {"password_reveal_throttle_enabled": True, "password_reveal_block_minutes": 0},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("password_reveal_block_minutes", r.data.get("errors", {}))

    def test_valid_policy_persists(self):
        r = self.client.patch(
            f"/api/organizations/{self.org.pk}/",
            {
                "password_reveal_throttle_enabled": True,
                "password_reveal_limit": 5,
                "password_reveal_block_minutes": 10,
            },
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.org.refresh_from_db()
        self.assertTrue(self.org.password_reveal_throttle_enabled)
        self.assertEqual(self.org.password_reveal_limit, 5)
        self.assertEqual(self.org.password_reveal_block_minutes, 10)

    def test_disabled_allows_zero_values(self):
        r = self.client.patch(
            f"/api/organizations/{self.org.pk}/",
            {"password_reveal_throttle_enabled": False, "password_reveal_limit": 0},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)


class DashboardTests(TestCase):
    def setUp(self):
        from apps.accounts.models import OrganizationMembership

        self.client = APIClient()
        self.org = make_org("Acme", "acme")
        self.other_org = make_org("Globex", "globex")
        self.user = make_user("editor@t.local", "editor")
        self.other_user = make_user("other@t.local", "editor")
        OrganizationMembership.objects.create(user=self.user, organization=self.org)
        OrganizationMembership.objects.create(user=self.other_user, organization=self.other_org)
        self.client.force_authenticate(self.user)
        self._make_content()

    def _make_content(self):
        from django.contrib.contenttypes.models import ContentType
        from django.utils import timezone

        from apps.activity.models import ActivityLog
        from apps.assets.models import Document, DocumentFlag
        from apps.checklists.models import Checklist, ChecklistTask
        from apps.core.models import RecentlyViewed, UserFavorite
        from apps.governance.models import Notification

        today = timezone.localdate()
        self.doc = Document.objects.create(organization=self.org, title="Runbook")
        self.other_doc = Document.objects.create(organization=self.other_org, title="Other runbook")

        checklist = Checklist.objects.create(organization=self.org, name="Onboarding", owner=self.user)
        self.task = ChecklistTask.objects.create(
            checklist=checklist, name="Create accounts", assigned_to=self.user,
            due_date=today - timezone.timedelta(days=1),
        )
        self.other_task = ChecklistTask.objects.create(
            checklist=checklist, name="Other org task", assigned_to=self.user,
            due_date=today,
        )
        other_checklist = Checklist.objects.create(
            organization=self.other_org, name="Other onboarding", owner=self.other_user
        )
        self.other_task.checklist = other_checklist
        self.other_task.save(update_fields=["checklist"])
        ChecklistTask.objects.create(
            checklist=checklist, name="Someone else's task",
            assigned_to=self.other_user, due_date=today,
        )
        ChecklistTask.objects.create(
            checklist=checklist, name="Already done", assigned_to=self.user,
            due_date=today, completed=True,
        )

        self.flag = DocumentFlag.objects.create(
            document=self.doc, assigned_to=self.user, kind=DocumentFlag.Kind.REVIEW,
            note="Check this", due_date=today,
        )
        DocumentFlag.objects.create(
            document=self.other_doc, assigned_to=self.user, kind=DocumentFlag.Kind.FOLLOW_UP,
        )
        DocumentFlag.objects.create(
            document=self.doc, assigned_to=self.user, kind=DocumentFlag.Kind.OUTDATED,
            resolved=True,
        )

        Notification.objects.create(
            user=self.user, organization=self.org, kind="assignment",
            title="Unread one", link="/x",
        )
        Notification.objects.create(
            user=self.user, organization=self.org, kind="assignment",
            title="Unread two", link="/y",
        )
        Notification.objects.create(
            user=self.user, organization=self.org, kind="assignment",
            title="Already read", read=True,
        )
        Notification.objects.create(
            user=self.user, organization=self.other_org, kind="assignment",
            title="Other org notification",
        )
        Notification.objects.create(
            user=self.other_user, organization=self.other_org, kind="assignment",
            title="Not mine",
        )

        ct = ContentType.objects.get_for_model(Document)
        RecentlyViewed.objects.create(
            user=self.user, organization=self.org, content_type=ct,
            object_id=self.doc.pk, label=self.doc.title, path=f"/documents/{self.doc.pk}",
        )
        RecentlyViewed.objects.create(
            user=self.user, organization=self.other_org, content_type=ct,
            object_id=self.other_doc.pk, label=self.other_doc.title,
            path=f"/documents/{self.other_doc.pk}",
        )
        RecentlyViewed.objects.create(
            user=self.other_user, organization=self.org, content_type=ct,
            object_id=self.doc.pk, label="Someone else's view", path="/nope",
        )

        Document.objects.create(
            organization=self.org, title="My draft", draft_body="<p>wip</p>",
            draft_updated_at=timezone.now(), updated_by=self.user,
        )
        Document.objects.create(
            organization=self.other_org, title="Other org draft", draft_body="<p>wip</p>",
            draft_updated_at=timezone.now(), updated_by=self.user,
        )
        Document.objects.create(
            organization=self.org, title="Someone else's draft", draft_body="<p>wip</p>",
            draft_updated_at=timezone.now(), updated_by=self.other_user,
        )

        UserFavorite.objects.create(user=self.user, organization=self.org)
        UserFavorite.objects.create(user=self.user, organization=self.other_org)

        ActivityLog.objects.create(
            user=self.user, organization=self.org, action="document.updated",
            object_type="document", object_id=str(self.doc.pk), object_label=self.doc.title,
        )
        ActivityLog.objects.create(
            user=self.other_user, organization=self.other_org, action="document.updated",
            object_type="document", object_id=str(self.other_doc.pk), object_label=self.other_doc.title,
        )
        ActivityLog.objects.create(
            user=self.user, organization=self.org, action="auth.login", object_type="user",
        )

    def test_requires_authentication(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get("/api/dashboard/").status_code, 403)

    def test_scopes_all_panels_to_accessible_orgs(self):
        r = self.client.get("/api/dashboard/")
        self.assertEqual(r.status_code, 200, r.data)
        body = r.json()

        self.assertEqual([t["id"] for t in body["tasks"]], [self.task.pk])
        self.assertEqual(body["attention"]["overdue_tasks"], 1)
        self.assertEqual(body["attention"]["tasks_due_this_week"], 0)
        self.assertEqual([f["id"] for f in body["flags"]], [self.flag.pk])
        self.assertEqual(body["attention"]["assigned_flags"], 1)
        self.assertEqual(body["attention"]["unread_notifications"], 2)
        self.assertEqual([n["title"] for n in body["notifications"]], ["Unread two", "Unread one"])
        self.assertEqual([v["label"] for v in body["recently_viewed"]], ["Runbook"])
        self.assertEqual([d["title"] for d in body["drafts"]], ["My draft"])
        self.assertEqual([f["name"] for f in body["favorites"]], ["Acme"])
        self.assertEqual([a["object_label"] for a in body["activity"]], ["Runbook"])

    def test_activity_excludes_security_noise(self):
        body = self.client.get("/api/dashboard/").json()
        self.assertNotIn("auth.login", [a["action"] for a in body["activity"]])
        self.assertEqual(body["activity"][0]["path"], f"/organizations/{self.org.pk}/documents/{self.doc.pk}")

    def test_admin_sees_own_work_across_all_active_orgs(self):
        from apps.checklists.models import Checklist, ChecklistTask

        admin = make_user("admin@t.local", "administrator")
        self.client.force_authenticate(admin)
        first = ChecklistTask.objects.create(
            checklist=Checklist.objects.create(organization=self.org, name="Admin A"),
            name="Admin task A", assigned_to=admin,
        )
        second = ChecklistTask.objects.create(
            checklist=Checklist.objects.create(organization=self.other_org, name="Admin B"),
            name="Admin task B", assigned_to=admin,
        )
        body = self.client.get("/api/dashboard/").json()
        task_ids = {t["id"] for t in body["tasks"]}
        self.assertEqual(task_ids, {first.pk, second.pk})

    def test_archived_orgs_are_excluded(self):
        self.org.status = Organization.Status.ARCHIVED
        self.org.save(update_fields=["status"])
        body = self.client.get("/api/dashboard/").json()
        self.assertEqual(body["tasks"], [])
        self.assertEqual(body["flags"], [])
        self.assertEqual(body["drafts"], [])
        self.assertEqual(body["favorites"], [])
        self.assertEqual(body["recently_viewed"], [])

    def test_empty_payload_shape(self):
        reader = make_user("reader@t.local", "reader")
        self.client.force_authenticate(reader)
        body = self.client.get("/api/dashboard/").json()
        self.assertEqual(body["attention"], {
            "overdue_tasks": 0,
            "tasks_due_this_week": 0,
            "assigned_flags": 0,
            "unread_notifications": 0,
        })
        for key in ("tasks", "flags", "notifications", "recently_viewed", "drafts", "favorites", "activity"):
            self.assertEqual(body[key], [])


class HealthTests(TestCase):
    def setUp(self):
        from django.core.cache import cache

        cache.clear()
        self.client = APIClient()

    def test_health_ok(self):
        from unittest.mock import patch

        with patch("apps.core.health.check_worker", return_value={"status": "ok", "age_seconds": 2}):
            r = self.client.get("/api/healthz")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        # Public liveness intentionally exposes only the aggregate status.
        self.assertEqual(body, {"status": "ok"})

    def test_health_database_failure_is_503(self):
        from unittest.mock import patch

        with (
            patch("apps.core.health.check_database", return_value={"status": "error", "detail": "OperationalError"}),
            patch("apps.core.health.check_worker", return_value={"status": "ok"}),
        ):
            r = self.client.get("/api/healthz")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()["status"], "error")

    def test_health_stale_worker_is_degraded_not_503(self):
        from unittest.mock import patch

        with patch("apps.core.health.check_worker", return_value={"status": "stale", "age_seconds": 999}):
            r = self.client.get("/api/healthz")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "degraded")

    def test_request_id_is_echoed(self):
        r = self.client.get("/api/healthz", HTTP_X_REQUEST_ID="support-ticket-123")
        self.assertEqual(r["X-Request-ID"], "support-ticket-123")

    def test_invalid_request_id_is_replaced(self):
        r = self.client.get("/api/healthz", HTTP_X_REQUEST_ID="bad id with spaces")
        self.assertNotEqual(r["X-Request-ID"], "bad id with spaces")
        self.assertEqual(len(r["X-Request-ID"]), 32)

    def test_worker_heartbeat_writes_cache(self):
        from django.core.cache import cache

        from apps.core.health import WORKER_HEARTBEAT_KEY
        from apps.core.tasks import worker_heartbeat

        worker_heartbeat()
        self.assertIsNotNone(cache.get(WORKER_HEARTBEAT_KEY))


class VersionEndpointTests(TestCase):
    def test_version_endpoint_is_public(self):
        r = self.client.get("/api/version")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(set(body), {"version", "commit", "build_date", "channel"})
        self.assertTrue(body["version"])
        self.assertTrue(body["commit"])


class SearchIndexTests(TestCase):
    def setUp(self):
        from apps.assets.models import Configuration, ConfigurationInterface

        self.client = APIClient()
        self.client.force_authenticate(make_user("admin@t.local", "administrator"))
        self.org = make_org("Indexed", "indexed")
        self.config = Configuration.objects.create(organization=self.org, hostname="srv-indexed")
        ConfigurationInterface.objects.create(
            configuration=self.config, name="mgmt", ip_address="10.99.1.5", mac_address="AA:BB:CC:DD:EE:FF"
        )

    def test_interface_fields_are_indexed_on_the_parent(self):
        r = self.client.get("/api/search/?q=10.99.1.5&module=configurations")
        self.assertEqual(r.status_code, 200)
        self.assertEqual([row["title"] for row in r.json()["results"]], ["srv-indexed"])

        r = self.client.get("/api/search/?q=aa:bb:cc:dd:ee:ff&module=configurations")
        self.assertEqual([row["title"] for row in r.json()["results"]], ["srv-indexed"])

    def test_delete_removes_the_index_row(self):
        from apps.core.models import SearchDocument

        self.config.delete()
        self.assertFalse(SearchDocument.objects.filter(object_type="assets.Configuration").exists())
        r = self.client.get("/api/search/?q=srv-indexed&module=configurations")
        self.assertEqual(r.json()["results"], [])

    def test_archived_organizations_are_not_searchable(self):
        self.org.status = "archived"
        self.org.save(update_fields=["status"])
        r = self.client.get("/api/search/?q=srv-indexed")
        self.assertEqual(r.json()["results"], [])

    def test_reindex_command_repairs_a_missing_row(self):
        from django.core.management import call_command

        from apps.core.models import SearchDocument

        SearchDocument.objects.all().delete()
        call_command("search_reindex", verbosity=0)
        r = self.client.get("/api/search/?q=srv-indexed&module=configurations")
        self.assertEqual([row["title"] for row in r.json()["results"]], ["srv-indexed"])

    def test_draft_only_save_does_not_reindex(self):
        from apps.assets.models import Document
        from apps.core.models import SearchDocument

        doc = Document.objects.create(organization=self.org, title="Draft doc", body="<p>published text</p>")
        before = SearchDocument.objects.get(object_type="assets.Document", object_id=doc.pk)
        doc.draft_body = "<p>draft text</p>"
        doc.save(update_fields=["draft_body", "draft_updated_at"])
        after = SearchDocument.objects.get(pk=before.pk)
        self.assertEqual(after.body, before.body)


class DashboardVariantsTests(TestCase):
    def setUp(self):
        from django.utils import timezone

        from apps.accounts.models import OrganizationMembership
        from apps.activity.models import log_action
        from apps.assets.models import Configuration, Contact, Document, Domain, SslCertificate
        from apps.checklists.models import Checklist, ChecklistTask

        self.client = APIClient()
        self.org = make_org("Acme", "acme")
        self.other = make_org("Globex", "globex")
        self.reader = make_user("reader@t.local", "reader")
        self.editor = make_user("editor@t.local", "editor")
        self.admin = make_user("admin@t.local", "administrator")
        for user in (self.reader, self.editor):
            OrganizationMembership.objects.create(user=user, organization=self.org)
        self.doc = Document.objects.create(
            organization=self.org, title="Runbook", body="<p>steps</p>", created_by=self.admin
        )
        Configuration.objects.create(organization=self.org, hostname="srv-01")
        Contact.objects.create(
            organization=self.org, first_name="Ada", last_name="Lovelace", email="ada@acme.test", is_important=True
        )
        Domain.objects.create(
            organization=self.org, domain="acme.test", expiration_date=timezone.localdate() + timezone.timedelta(days=20)
        )
        SslCertificate.objects.create(
            organization=self.org, common_name="portal.acme.test",
            expiration_date=timezone.localdate() + timezone.timedelta(days=10),
        )
        checklist = Checklist.objects.create(organization=self.org, name="Weekly checks", owner=self.editor)
        ChecklistTask.objects.create(checklist=checklist, name="Check backups", due_date=timezone.localdate())
        log_action(
            "document.updated", user=self.admin, organization=self.org,
            object_type="document", object_id=self.doc.pk, object_label=self.doc.title,
        )
        self.client.force_authenticate(self.editor)

    def test_work_dashboard_includes_cards_pulse_and_scope(self):
        body = self.client.get("/api/dashboard/").json()
        self.assertIn("organizations", body)
        self.assertIn("pulse", body)
        self.assertEqual(len(body["organizations"]), 1)
        self.assertGreaterEqual(body["pulse"]["expiring_30"], 2)

        scoped = self.client.get(f"/api/dashboard/?organization={self.org.pk}").json()
        self.assertEqual(scoped["scope"], self.org.pk)
        self.assertEqual(scoped["tasks"], [])

        denied = self.client.get(f"/api/dashboard/?organization={self.other.pk}")
        self.assertEqual(denied.status_code, 403)

    def test_reader_home_payload(self):
        self.client.force_authenticate(self.reader)
        r = self.client.get(f"/api/dashboard/home/?organization={self.org.pk}")
        self.assertEqual(r.status_code, 200, r.data)
        body = r.json()
        self.assertEqual(body["organization"]["name"], "Acme")
        self.assertEqual(body["counts"]["documents"], 1)
        self.assertEqual(body["counts"]["configurations"], 1)
        self.assertEqual(body["documents"][0]["title"], "Runbook")
        self.assertEqual(body["contacts"][0]["name"], "Ada Lovelace")
        self.assertEqual(body["expiring"]["count"], 2)
        self.assertTrue(any(row["action"] == "document.updated" for row in body["changes"]))

        denied = self.client.get(f"/api/dashboard/home/?organization={self.other.pk}")
        self.assertEqual(denied.status_code, 403)

    def test_overview_payload_and_permissions(self):
        self.client.force_authenticate(self.admin)
        r = self.client.get("/api/dashboard/overview/")
        self.assertEqual(r.status_code, 200, r.data)
        body = r.json()
        self.assertEqual(body["totals"]["organizations"], 2)
        self.assertEqual(len(body["organizations"]), 2)
        self.assertTrue(body["attention"])
        self.assertTrue(any(row["badge"] == "Expiry" for row in body["attention"]))

        lite = make_user("lite@t.local", "lite")
        self.client.force_authenticate(lite)
        self.assertEqual(self.client.get("/api/dashboard/overview/").status_code, 403)


class PlatformSettingsTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = make_user("settings-admin@t.local", "administrator")
        self.reader = make_user("settings-reader@t.local", "reader")
        make_org("Settings Org", "settings-org")

    def test_platform_security_requires_admin(self):
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.get("/api/settings/security/").status_code, 403)
        self.client.force_authenticate(self.admin)
        body = self.client.get("/api/settings/security/").json()
        self.assertIn("mfa", body)
        self.assertIn("sso", body)
        self.assertIn("session_hours", body)
        self.assertIn("ip_allowlists", body)

    def test_platform_system_returns_counts_and_health(self):
        self.client.force_authenticate(self.admin)
        r = self.client.get("/api/settings/system/")
        self.assertEqual(r.status_code, 200, r.data)
        body = r.json()
        self.assertIn("health", body)
        self.assertGreaterEqual(body["counts"]["users"], 2)
        self.assertIn("storage", body)
        self.assertIn("queue", body)

    def test_activity_user_filter_admin_only(self):
        from apps.activity.models import log_action

        log_action("auth.login", user=self.reader)
        log_action("auth.login", user=self.admin)
        self.client.force_authenticate(self.admin)
        r = self.client.get(f"/api/activity/?user={self.reader.pk}&limit=10")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(all(row["user"] == self.reader.pk for row in r.json()["results"]))

        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.get(f"/api/activity/?user={self.admin.pk}").status_code, 403)


class FavoritesScopeTests(TestCase):
    def test_favorites_are_private_and_cannot_favorite_inaccessible_orgs(self):
        from apps.core.models import UserFavorite

        org_a = make_org("Fav A", "fav-a")
        org_b = make_org("Fav B", "fav-b")
        reader = make_user("fav-reader@t.local", "reader")
        OrganizationMembership.objects.create(user=reader, organization=org_a)
        other = make_user("fav-other@t.local", "reader")
        OrganizationMembership.objects.create(user=other, organization=org_b)
        theirs = UserFavorite.objects.create(user=other, organization=org_b)

        client = APIClient()
        client.force_authenticate(reader)
        self.assertEqual(client.get("/api/favorites/").data, [])
        self.assertEqual(client.get(f"/api/favorites/{theirs.pk}/").status_code, 404)
        r = client.post("/api/favorites/", {"organization": org_b.pk}, format="json")
        self.assertEqual(r.status_code, 403)


class MalformedQueryTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("bad-query@t.local", "administrator"))

    def test_bad_integer_filters_are_400_not_500(self):
        for path in (
            "/api/related-items/?content_type=foo&object_id=1",
            "/api/documents/?folder=abc",
            "/api/documents/?organization=abc",
            "/api/vault/items/?organization=abc",
            "/api/locations/?organization=abc",
        ):
            r = self.client.get(path)
            self.assertEqual(r.status_code, 400, (path, r.status_code, r.content[:200]))


class PlatformSecurityMfaCoverageTests(TestCase):
    def test_sso_mfa_counts_towards_coverage(self):
        from django.utils import timezone

        admin = make_user("mfa-admin@t.local", "administrator")
        local = make_user("mfa-local@t.local", "reader")
        local.mfa_enabled = True
        local.save(update_fields=["mfa_enabled"])
        sso = make_user("mfa-sso@t.local", "reader")
        sso.sso_mfa_verified_at = timezone.now()
        sso.save(update_fields=["sso_mfa_verified_at"])

        client = APIClient()
        client.force_authenticate(admin)
        r = client.get("/api/settings/security/")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["mfa"]["local"], 1)
        self.assertEqual(r.data["mfa"]["sso"], 1)
        self.assertEqual(r.data["mfa"]["enabled"], 2)
        self.assertEqual(r.data["mfa"]["total"], 3)
        self.assertNotIn(sso.email, [u["email"] for u in r.data["users_without_mfa"]])


class EmptyDashboardPayloadTests(TestCase):
    def test_user_without_organizations_gets_a_complete_empty_payload(self):
        client = APIClient()
        client.force_authenticate(make_user("no-org@t.local", "reader"))
        r = client.get("/api/dashboard/home/")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNone(r.data["organization"])
        self.assertEqual(r.data["organizations"], [])
        self.assertEqual(
            r.data["counts"],
            {"documents": 0, "configurations": 0, "contacts": 0, "passwords": 0},
        )
        self.assertEqual(r.data["changes"], [])
        self.assertEqual(r.data["documents"], [])
        self.assertEqual(r.data["contacts"], [])
        self.assertEqual(r.data["expiring"], {"count": 0, "items": []})


class SecurityPolicyApiTests(TestCase):
    def test_admin_can_toggle_local_mfa_policy(self):
        from apps.accounts.models import SecuritySettings

        client = APIClient()
        client.force_authenticate(make_user("policy-admin@t.local", "administrator"))
        r = client.get("/api/settings/security-policy/")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIn("require_local_mfa", r.data)

        r = client.patch(
            "/api/settings/security-policy/",
            {"require_local_mfa": True},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(SecuritySettings.get_solo().require_local_mfa)

        # A reader cannot change the platform policy.
        reader = APIClient()
        reader.force_authenticate(make_user("policy-reader@t.local", "reader"))
        self.assertEqual(reader.get("/api/settings/security-policy/").status_code, 403)


class ClientIPTests(TestCase):
    """Forwarded headers are only honoured from trusted proxy peers."""

    def _request(self, remote_addr, **meta):
        request = RequestFactory().get("/")
        request.META["REMOTE_ADDR"] = remote_addr
        request.META.update(meta)
        return request

    def test_untrusted_peer_ignores_forwarded_headers(self):
        from apps.core.request import client_ip

        request = self._request(
            "203.0.113.10",
            HTTP_X_REAL_IP="198.51.100.1",
            HTTP_X_FORWARDED_FOR="198.51.100.2",
        )
        self.assertEqual(client_ip(request), "203.0.113.10")

    def test_trusted_peer_prefers_x_real_ip(self):
        from apps.core.request import client_ip

        request = self._request("172.18.0.2", HTTP_X_REAL_IP="198.51.100.7")
        self.assertEqual(client_ip(request), "198.51.100.7")

    def test_trusted_peer_uses_rightmost_untrusted_xff(self):
        from apps.core.request import client_ip

        request = self._request(
            "172.18.0.2",
            HTTP_X_FORWARDED_FOR="10.0.0.5, 198.51.100.7",
        )
        self.assertEqual(client_ip(request), "198.51.100.7")

    def test_trusted_peer_skips_trusted_hops(self):
        from apps.core.request import client_ip

        request = self._request(
            "172.18.0.2",
            HTTP_X_FORWARDED_FOR="198.51.100.7, 172.18.0.9",
        )
        self.assertEqual(client_ip(request), "198.51.100.7")

    def test_trusted_peer_without_headers_uses_remote_addr(self):
        from apps.core.request import client_ip

        self.assertEqual(client_ip(self._request("172.18.0.2")), "172.18.0.2")

    def test_invalid_x_real_ip_falls_back_to_xff(self):
        from apps.core.request import client_ip

        request = self._request(
            "172.18.0.2",
            HTTP_X_REAL_IP="not-an-ip",
            HTTP_X_FORWARDED_FOR="198.51.100.8",
        )
        self.assertEqual(client_ip(request), "198.51.100.8")

    @override_settings(TRUSTED_PROXY_CIDRS=["10.9.0.0/16"])
    def test_trusted_proxy_setting_is_configurable(self):
        from apps.core.request import client_ip

        request = self._request("10.9.1.2", HTTP_X_REAL_IP="198.51.100.9")
        self.assertEqual(client_ip(request), "198.51.100.9")

    @override_settings(TRUSTED_PROXY_CIDRS=[])
    def test_empty_trusted_proxies_ignores_headers(self):
        from apps.core.request import client_ip

        request = self._request("172.18.0.2", HTTP_X_REAL_IP="198.51.100.9")
        self.assertEqual(client_ip(request), "172.18.0.2")

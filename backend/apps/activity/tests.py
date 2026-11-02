from datetime import timedelta

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.activity.models import ActivityLog, ActivityLogAnchor, log_action
from apps.activity.retention import prune_activity_log


def make_user(email, role="reader", **kw):
    return User.objects.create(username=email, email=email, role=role, **kw)


class HashChainTests(TestCase):
    def test_entries_link_to_previous_hash(self):
        first = log_action("a.one", changes={"n": 1})
        second = log_action("a.two", changes={"n": 2})
        third = log_action("a.three")

        self.assertEqual(first.prev_hash, "")
        self.assertEqual(second.prev_hash, first.entry_hash)
        self.assertEqual(third.prev_hash, second.entry_hash)
        self.assertEqual(second.entry_hash, second.compute_hash())
        self.assertEqual(third.entry_hash, third.compute_hash())
        # A tampered payload would no longer match its stored hash.
        second.changes = {"n": 999}
        self.assertNotEqual(second.entry_hash, second.compute_hash())


class ActivityEndpointTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = make_user("admin@t.local", "administrator")
        self.client.force_authenticate(self.admin)
        for i in range(5):
            log_action(f"event.{i}")

    def test_limit_is_clamped(self):
        r = self.client.get("/api/activity/?limit=2")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["count"], 5)
        self.assertEqual(len(body["results"]), 2)

    def test_bad_limit_falls_back_to_default(self):
        for raw in ["abc", "", "-3"]:
            r = self.client.get(f"/api/activity/?limit={raw}")
            self.assertEqual(r.status_code, 200)
            # Never returns more than the hard cap.
            self.assertLessEqual(len(r.json()["results"]), 500)

    def test_reader_only_sees_own_actions(self):
        other = make_user("reader@t.local", "reader")
        log_action("secret.action", user=other)
        self.client.force_authenticate(other)
        r = self.client.get("/api/activity/")
        actions = {row["action"] for row in r.json()}
        self.assertIn("secret.action", actions)
        self.assertNotIn("event.0", actions)


class ActivityFilterTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = make_user("admin@t.local", "administrator")
        self.alex = make_user("alex@t.local", "editor")
        self.jordan = make_user("jordan@t.local", "editor")
        self.client.force_authenticate(self.admin)

        def entry(action, user, *, label="", obj_type="", ip=None, age_hours=0):
            row = log_action(
                action,
                user=user,
                object_type=obj_type,
                object_label=label,
                ip=ip,
            )
            ActivityLog.objects.filter(pk=row.pk).update(
                created_at=timezone.now() - timedelta(hours=age_hours)
            )
            return row

        entry("document.update", self.jordan, label="Disaster Recovery Runbook", obj_type="document", ip="10.20.14.61", age_hours=1)
        entry("auth.login", self.alex, label="Break-glass sign-in", obj_type="user", ip="203.0.113.42", age_hours=2)
        entry("vault.reveal", self.jordan, label="VMware vCenter", obj_type="vaultitem", ip="10.20.14.61", age_hours=18)
        entry("user.role_change", self.alex, label="Sam Okafor", obj_type="user", ip="203.0.113.42", age_hours=30)
        entry("auth.login_failed", self.alex, label="alex@t.local", obj_type="user", ip="192.0.2.88", age_hours=24 * 10)

    def get(self, query):
        response = self.client.get(f"/api/activity/?limit=50&{query}")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["results"]

    def test_search_matches_action_actor_target_and_ip(self):
        self.assertEqual([row["action"] for row in self.get("search=role_change")], ["user.role_change"])
        self.assertTrue(all(row["user_email"] == "jordan@t.local" for row in self.get("search=jordan@t.local")))
        self.assertEqual([row["action"] for row in self.get("search=Disaster")], ["document.update"])
        self.assertEqual([row["action"] for row in self.get("search=192.0.2.88")], ["auth.login_failed"])

    def test_ordering_by_action_and_actor(self):
        asc = [row["action"] for row in self.get("ordering=action")]
        self.assertEqual(asc, sorted(asc))
        desc = [row["action"] for row in self.get("ordering=-action")]
        self.assertEqual(desc, sorted(desc, reverse=True))

        actors = [row["user_email"] for row in self.get("ordering=actor")]
        self.assertEqual(actors, sorted(actors))

    def test_days_filter(self):
        recent = self.get("days=7")
        self.assertEqual(len(recent), 4)
        self.assertNotIn("auth.login_failed", {row["action"] for row in recent})
        self.assertEqual(len(self.get("days=0")), 5)

    def test_invalid_ordering_and_days_are_rejected(self):
        self.assertEqual(
            self.client.get("/api/activity/?ordering=ip").status_code, 400
        )
        self.assertEqual(
            self.client.get("/api/activity/?days=soon").status_code, 400
        )
        self.assertEqual(
            self.client.get("/api/activity/?days=99999").status_code, 400
        )


class RetentionTests(TestCase):
    def _age(self, entry, days):
        ActivityLog.objects.filter(pk=entry.pk).update(
            created_at=timezone.now() - timedelta(days=days)
        )
        entry.refresh_from_db()
        return entry

    def test_prunes_oldest_first_and_sets_anchor(self):
        old1 = self._age(log_action("old.one"), 120)
        old2 = self._age(log_action("old.two"), 100)
        new = log_action("new.one")

        result = prune_activity_log(days=90, batch_size=1)

        self.assertEqual(result["pruned"], 2)
        self.assertFalse(ActivityLog.objects.filter(pk__in=[old1.pk, old2.pk]).exists())
        self.assertTrue(ActivityLog.objects.filter(pk=new.pk).exists())

        anchor = ActivityLogAnchor.get_solo()
        self.assertEqual(anchor.anchor_hash, old2.entry_hash)
        self.assertEqual(anchor.pruned_through_id, old2.pk)
        self.assertEqual(anchor.rows_pruned, 2)

        new.refresh_from_db()
        self.assertEqual(new.prev_hash, old2.entry_hash)
        pruned_event = ActivityLog.objects.get(action="system.audit_pruned")
        self.assertEqual(pruned_event.prev_hash, new.entry_hash)

    def test_dry_run_does_not_delete_or_anchor(self):
        old = self._age(log_action("old.one"), 120)
        log_action("new.one")

        result = prune_activity_log(days=90, dry_run=True)

        self.assertTrue(result["dry_run"])
        self.assertEqual(result["would_prune"], 1)
        self.assertTrue(ActivityLog.objects.filter(pk=old.pk).exists())
        self.assertEqual(ActivityLogAnchor.get_solo().anchor_hash, "")

    def test_dry_run_with_nothing_old(self):
        log_action("new.one")

        result = prune_activity_log(days=90, dry_run=True)

        self.assertEqual(result["would_prune"], 0)

    def test_command_dry_run_outputs_a_count(self):
        from io import StringIO

        from django.core.management import call_command

        log_action("new.one")
        out = StringIO()

        call_command("audit_prune", "--days", "90", "--dry-run", stdout=out)

        self.assertIn("Would prune 0", out.getvalue())

    def test_append_after_full_prune_links_to_anchor(self):
        old = self._age(log_action("old.one"), 120)

        result = prune_activity_log(days=90)

        self.assertEqual(result["pruned"], 1)
        self.assertEqual(ActivityLog.objects.count(), 1)
        pruned_event = ActivityLog.objects.get(action="system.audit_pruned")
        self.assertEqual(pruned_event.prev_hash, old.entry_hash)
        self.assertEqual(ActivityLogAnchor.get_solo().anchor_hash, old.entry_hash)

        fresh = log_action("fresh.one")
        self.assertEqual(fresh.prev_hash, pruned_event.entry_hash)

    def test_zero_days_keeps_everything(self):
        old = self._age(log_action("old.one"), 120)

        result = prune_activity_log(days=0)

        self.assertIn("skipped", result)
        self.assertTrue(ActivityLog.objects.filter(pk=old.pk).exists())

    @override_settings(AUDIT_RETENTION_ENABLED=False)
    def test_scheduled_task_is_opt_in(self):
        from apps.governance.tasks import prune_activity_log as scheduled

        old = self._age(log_action("old.one"), 120)

        self.assertEqual(scheduled(), "disabled")
        self.assertTrue(ActivityLog.objects.filter(pk=old.pk).exists())

    @override_settings(
        AUDIT_RETENTION_ENABLED=True,
        AUDIT_RETENTION_DAYS=90,
        AUDIT_RETENTION_BATCH_SIZE=10,
    )
    def test_scheduled_task_runs_when_enabled(self):
        from apps.governance.tasks import prune_activity_log as scheduled

        old = self._age(log_action("old.one"), 120)

        result = scheduled()

        self.assertEqual(result["pruned"], 1)
        self.assertFalse(ActivityLog.objects.filter(pk=old.pk).exists())

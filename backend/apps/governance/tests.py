from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from apps.accounts.models import User
from apps.core.models import Organization
from apps.governance.models import Notification
from apps.governance.tasks import (
    SCHEDULED_TASKS,
    _warn_manager,
    check_expiries,
    ensure_schedules,
)


def make_user(email, role="administrator", **kw):
    return User.objects.create(username=email, email=email, role=role, **kw)


class EnsureSchedulesTests(TestCase):
    def test_schedules_created_and_idempotent(self):
        from django_q.models import Schedule

        ensure_schedules()
        ensure_schedules()  # must not duplicate
        self.assertEqual(Schedule.objects.count(), len(SCHEDULED_TASKS))

        expiries = Schedule.objects.get(name="check_expiries")
        self.assertEqual(expiries.schedule_type, "I")
        self.assertEqual(expiries.minutes, 90)

        backups = Schedule.objects.get(name="nightly_backups")
        self.assertEqual(backups.schedule_type, "D")
        self.assertEqual(backups.minutes, 0)


class WarnManagerTests(TestCase):
    def setUp(self):
        self.org = Organization.objects.create(name="Acme", slug="acme")
        self.admin = make_user("admin@t.local", "administrator")
        self.editor = make_user("editor@t.local", "editor")
        self.reader = make_user("reader@t.local", "reader")

    def test_notifies_admins_and_editors_only(self):
        _warn_manager(self.org.pk, "expiry", "Title", "Body", "/link")
        recipients = set(Notification.objects.values_list("user__email", flat=True))
        self.assertEqual(recipients, {"admin@t.local", "editor@t.local"})

    def test_dedupes_unread_notifications(self):
        _warn_manager(self.org.pk, "expiry", "Title", "Body", "/link")
        _warn_manager(self.org.pk, "expiry", "Title", "Body", "/link")
        self.assertEqual(Notification.objects.filter(title="Title").count(), 2)  # one per manager


class CheckExpiriesTests(TestCase):
    def setUp(self):
        self.org = Organization.objects.create(name="Acme", slug="acme")
        make_user("admin@t.local", "administrator")

    def test_expiring_domain_notifies(self):
        from apps.assets.models import Domain

        Domain.objects.create(
            organization=self.org,
            domain="example.com",
            expiration_date=timezone.now().date() + timedelta(days=10),
        )
        check_expiries()
        self.assertTrue(
            Notification.objects.filter(kind="expiry", title__icontains="example.com").exists()
        )

    def test_far_future_domain_ignored(self):
        from apps.assets.models import Domain

        Domain.objects.create(
            organization=self.org,
            domain="example.org",
            expiration_date=timezone.now().date() + timedelta(days=400),
        )
        check_expiries()
        self.assertFalse(Notification.objects.filter(title__icontains="example.org").exists())


class IpAllowlistScopeTests(TestCase):
    def test_entries_only_apply_to_members_of_that_organization(self):
        from apps.accounts.models import OrganizationMembership
        from apps.governance.ip_allowlist import allowed_for_user
        from apps.governance.models import IpAllowlistEntry

        org_a = Organization.objects.create(name="Allow A", slug="allow-a")
        org_b = Organization.objects.create(name="Allow B", slug="allow-b")
        member_a = User.objects.create(username="allow-a@t.local", email="allow-a@t.local", role="reader")
        member_b = User.objects.create(username="allow-b@t.local", email="allow-b@t.local", role="reader")
        OrganizationMembership.objects.create(user=member_a, organization=org_a)
        OrganizationMembership.objects.create(user=member_b, organization=org_b)
        IpAllowlistEntry.objects.create(organization=org_a, cidr="10.0.0.0/8")

        self.assertTrue(allowed_for_user(member_a, "10.1.2.3"))
        self.assertFalse(allowed_for_user(member_a, "192.168.1.10"))
        # Another tenant's policy does not lock out members of org B.
        self.assertTrue(allowed_for_user(member_b, "192.168.1.10"))
        admin = User.objects.create(username="allow-admin@t.local", email="allow-admin@t.local", role="administrator")
        self.assertTrue(allowed_for_user(admin, "203.0.113.5"))

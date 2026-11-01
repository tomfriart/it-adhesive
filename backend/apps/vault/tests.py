from unittest import mock

from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.exceptions import Throttled
from rest_framework.test import APIClient

from apps.accounts import crypto
from apps.accounts.models import OrganizationMembership, User
from apps.core.models import Organization
from apps.vault.models import SafeShare, VaultItem, Webhook
from apps.vault.views import VaultItemViewSet, fire_webhooks

LOCMEM_CACHE = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}


def make_user(email, role="administrator", **kw):
    return User.objects.create(username=email, email=email, role=role, **kw)


def make_org(name="Acme", slug="acme"):
    return Organization.objects.create(name=name, slug=slug)


class WebhookWildcardTests(TestCase):
    def setUp(self):
        self.org = make_org()

    def test_wildcard_and_specific_both_match(self):
        wildcard = Webhook.objects.create(organization=self.org, url="https://a.example/hook", events="*")
        specific = Webhook.objects.create(organization=self.org, url="https://b.example/hook", events="vault.created,doc.updated")
        other = Webhook.objects.create(organization=self.org, url="https://c.example/hook", events="doc.updated")
        with mock.patch("django_q.tasks.async_task") as task:
            fire_webhooks("vault.created", self.org.pk, {})
        fired = {call.args[1] for call in task.call_args_list}
        self.assertIn(wildcard.pk, fired)
        self.assertIn(specific.pk, fired)
        self.assertNotIn(other.pk, fired)

    def test_inactive_hooks_are_skipped(self):
        Webhook.objects.create(organization=self.org, url="https://x.example/hook", events="*", active=False)
        with mock.patch("django_q.tasks.async_task") as task:
            fire_webhooks("vault.created", self.org.pk, {})
        self.assertEqual(task.call_count, 0)


class VaultOrgImmutableTests(TestCase):
    def setUp(self):
        self.org = make_org("Acme", "acme")
        self.other = make_org("Other", "other")

    def test_serializer_drops_organization_on_update(self):
        from apps.vault.serializers import VaultItemDetailSerializer

        item = VaultItem.objects.create(organization=self.org, title="Root pw", category="password")
        s = VaultItemDetailSerializer(
            item, data={"organization": self.other.pk, "title": "Renamed"}, partial=True
        )
        self.assertTrue(s.is_valid(), s.errors)
        s.save()
        item.refresh_from_db()
        self.assertEqual(item.organization_id, self.org.pk)
        self.assertEqual(item.title, "Renamed")


class SafeShareGuardTests(TestCase):
    def setUp(self):
        self.admin_client = APIClient()
        self.admin = make_user("admin@t.local")
        self.admin_client.force_authenticate(self.admin)
        self.org = make_org()
        self.item = VaultItem.objects.create(organization=self.org, title="Root pw", category="password")

    def test_reader_cannot_create_share(self):
        reader = make_user("reader@t.local", "reader")
        OrganizationMembership.objects.create(user=reader, organization=self.org)
        client = APIClient()
        client.force_authenticate(reader)
        r = client.post("/api/vault/shares/", {"item": self.item.pk, "hours": 1}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_reader_cannot_delete_share(self):
        created = self.admin_client.post("/api/vault/shares/", {"item": self.item.pk, "hours": 1}, format="json")
        self.assertEqual(created.status_code, 201, created.data)
        share_id = created.data["id"]
        reader = make_user("reader@t.local", "reader")
        OrganizationMembership.objects.create(user=reader, organization=self.org)
        client = APIClient()
        client.force_authenticate(reader)
        r = client.delete(f"/api/vault/shares/{share_id}/")
        self.assertEqual(r.status_code, 403)


@override_settings(CACHES=LOCMEM_CACHE)
class RevealThrottlePolicyTests(TestCase):
    """Per-org 'limit then block' secret-reveal throttling."""

    def setUp(self):
        cache.clear()
        self.org = make_org()
        self.item = VaultItem.objects.create(organization=self.org, title="p", category="password")
        self.user = make_user("user@t.local", "editor")
        self.request = type("Req", (), {})()
        self.request.user = self.user
        self.view = VaultItemViewSet()

    def _policy(self, enabled=True, limit=3, minutes=5):
        self.org.password_reveal_throttle_enabled = enabled
        self.org.password_reveal_limit = limit
        self.org.password_reveal_block_minutes = minutes
        self.org.save()

    def test_disabled_org_never_blocks(self):
        self._policy(enabled=False, limit=1, minutes=5)
        for _ in range(10):
            self.view._enforce_reveal_throttle(self.request, self.item)

    def test_blocks_after_limit(self):
        self._policy(limit=3, minutes=5)
        for _ in range(3):
            self.view._enforce_reveal_throttle(self.request, self.item)
        with self.assertRaises(Throttled):
            self.view._enforce_reveal_throttle(self.request, self.item)

    def test_limit_of_one_blocks_second(self):
        self._policy(limit=1, minutes=5)
        self.view._enforce_reveal_throttle(self.request, self.item)
        with self.assertRaises(Throttled):
            self.view._enforce_reveal_throttle(self.request, self.item)

    def test_block_expires(self):
        self._policy(limit=1, minutes=5)
        self.view._enforce_reveal_throttle(self.request, self.item)
        with self.assertRaises(Throttled):
            self.view._enforce_reveal_throttle(self.request, self.item)
        # Simulate the block window elapsing (cache key auto-expires in prod).
        cache.delete(f"vaultreveal:{self.org.pk}:{self.user.pk}:until")
        self.view._enforce_reveal_throttle(self.request, self.item)

    def test_counters_are_per_user(self):
        self._policy(limit=1, minutes=5)
        self.view._enforce_reveal_throttle(self.request, self.item)
        other = make_user("other@t.local", "editor")
        self.request.user = other
        self.view._enforce_reveal_throttle(self.request, self.item)


@override_settings(CACHES=LOCMEM_CACHE)
class RevealThrottleApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.admin = make_user("admin@t.local")
        self.client.force_authenticate(self.admin)
        self.org = make_org()
        self.item = VaultItem.objects.create(organization=self.org, title="Root pw", category="password", secret=crypto.encrypt("hunter2"))

    def test_reveal_returns_429_after_limit(self):
        self.org.password_reveal_throttle_enabled = True
        self.org.password_reveal_limit = 2
        self.org.password_reveal_block_minutes = 5
        self.org.save()
        self.assertEqual(self.client.get(f"/api/vault/items/{self.item.pk}/reveal/").status_code, 200)
        self.assertEqual(self.client.get(f"/api/vault/items/{self.item.pk}/reveal/").status_code, 200)
        blocked = self.client.get(f"/api/vault/items/{self.item.pk}/reveal/")
        self.assertEqual(blocked.status_code, 429)
        self.assertIn("Retry-After", blocked.headers)

    def test_otp_is_not_throttled(self):
        item = VaultItem.objects.create(organization=self.org, title="OTP", category="password")
        self.org.password_reveal_throttle_enabled = True
        self.org.password_reveal_limit = 1
        self.org.password_reveal_block_minutes = 5
        self.org.save()
        # Exhaust the reveal allowance, then confirm OTP still answers (404 for
        # a missing seed, but never a throttle response).
        self.client.get(f"/api/vault/items/{self.item.pk}/reveal/")
        self.assertEqual(self.client.get(f"/api/vault/items/{self.item.pk}/reveal/").status_code, 429)
        self.assertNotEqual(self.client.get(f"/api/vault/items/{item.pk}/otp/").status_code, 429)


class ArchivedDetailAccessTests(TestCase):
    """Archiving only hides list rows; detail actions must keep working."""

    def setUp(self):
        self.client = APIClient()
        self.admin = make_user("archived-admin@t.local")
        self.client.force_authenticate(self.admin)
        self.org = make_org("Archive Org", "archive-org")
        self.item = VaultItem.objects.create(
            organization=self.org,
            title="Archived OTP",
            category="password",
            secret=crypto.encrypt("hunter2"),
            otp_seed=crypto.encrypt("JBSWY3DPEHPK3PXP"),
            archived=True,
        )

    def test_archived_item_otp_still_works(self):
        r = self.client.get(f"/api/vault/items/{self.item.pk}/otp/")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(len(r.data["code"]), 6)

    def test_archived_item_reveal_still_works(self):
        r = self.client.get(f"/api/vault/items/{self.item.pk}/reveal/")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["secret"], "hunter2")

    def test_archived_item_revisions_still_work(self):
        r = self.client.get(f"/api/vault/items/{self.item.pk}/revisions/")
        self.assertEqual(r.status_code, 200, r.data)


class SafeShareTenantTests(TestCase):
    """A share is bound to its item's organization and can never be re-pointed."""

    def setUp(self):
        cache.clear()
        self.org_a = make_org("Share A", "share-a")
        self.org_b = make_org("Share B", "share-b")
        self.editor = make_user("share-editor@t.local", "editor")
        OrganizationMembership.objects.create(user=self.editor, organization=self.org_a)
        self.reader = make_user("share-reader@t.local", "reader")
        OrganizationMembership.objects.create(user=self.reader, organization=self.org_a)
        self.item_a = VaultItem.objects.create(
            organization=self.org_a, title="Item A", category="password",
            secret=crypto.encrypt("secret-a"),
        )
        self.item_b = VaultItem.objects.create(
            organization=self.org_b, title="Item B", category="password",
            secret=crypto.encrypt("secret-b"),
        )
        self.client = APIClient()
        self.client.force_authenticate(self.editor)

    def test_share_item_cannot_be_repointed_to_another_tenant(self):
        r = self.client.post(
            "/api/vault/shares/",
            {"item": self.item_a.pk, "hours": 24, "max_views": 5},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        share_id, token = r.data["id"], r.data["token"]

        r = self.client.patch(
            f"/api/vault/shares/{share_id}/", {"item": self.item_b.pk}, format="json"
        )
        self.assertEqual(r.status_code, 200, r.data)
        share = SafeShare.objects.get(pk=share_id)
        self.assertEqual(share.item_id, self.item_a.pk)

        pub = APIClient().post(f"/api/vault/share/{token}/")
        self.assertEqual(pub.status_code, 200, pub.data)
        self.assertEqual(pub.data["title"], "Item A")
        self.assertEqual(pub.data["secret"], "secret-a")

    def test_reader_does_not_see_share_tokens(self):
        share = SafeShare.objects.create(
            item=self.item_a, token="reader-hidden-token", max_views=5,
            expires_at=timezone.now() + timezone.timedelta(hours=1), created_by=self.editor,
        )
        self.client.force_authenticate(self.reader)
        r = self.client.get(f"/api/vault/shares/?item={self.item_a.pk}")
        self.assertEqual(r.status_code, 200)
        row = next(x for x in r.data if x["id"] == share.pk)
        self.assertIsNone(row["token"])

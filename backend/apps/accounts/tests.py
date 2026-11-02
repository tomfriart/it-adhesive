from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import OidcRoleClaim, User


def make_user(email, role="administrator", **kw):
    return User.objects.create(username=email, email=email, role=role, **kw)


class OidcRoleClaimValidationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("admin@t.local"))

    def test_missing_claim_value_rejected(self):
        r = self.client.post("/api/auth/sso/role-claims/", {"role": "editor"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("claim_value", r.data)

    def test_invalid_role_rejected(self):
        r = self.client.post("/api/auth/sso/role-claims/", {"claim_value": "admins", "role": "wizard"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("role", r.data)

    def test_valid_claim_created(self):
        r = self.client.post("/api/auth/sso/role-claims/", {"claim_value": "admins", "role": "administrator"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(OidcRoleClaim.objects.filter(claim_value="admins", role="administrator").exists())

    def test_update_with_invalid_role_rejected(self):
        claim = OidcRoleClaim.objects.create(claim_value="admins", role="editor")
        r = self.client.patch(f"/api/auth/sso/role-claims/{claim.pk}/", {"role": "wizard"}, format="json")
        self.assertEqual(r.status_code, 400)
        claim.refresh_from_db()
        self.assertEqual(claim.role, "editor")

    def test_reader_denied(self):
        reader = make_user("reader@t.local", "reader")
        self.client.force_authenticate(reader)
        r = self.client.get("/api/auth/sso/role-claims/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), [])


class LoginCsrfTests(TestCase):
    def test_login_requires_csrf_and_accepts_the_cookie_token(self):
        user = make_user("csrf-login@t.local", "reader")
        user.set_password("CorrectHorse1!")
        user.save()
        client = APIClient(enforce_csrf_checks=True)
        payload = {"email": user.email, "password": "CorrectHorse1!"}

        denied = client.post("/api/auth/login", payload, format="json")
        self.assertEqual(denied.status_code, 403)
        self.assertIn("CSRF", denied.json()["detail"])

        client.get("/api/auth/csrf")
        token = client.cookies["csrftoken"].value
        allowed = client.post("/api/auth/login", payload, format="json", HTTP_X_CSRFTOKEN=token)
        self.assertEqual(allowed.status_code, 200, allowed.content)


class LoginLockoutTests(TestCase):
    def test_account_locks_after_repeated_failures(self):
        from apps.accounts.security import clear_failures, is_locked, lockout_config, record_failure

        email = "lockout@t.local"
        clear_failures("login", email)
        try:
            for _ in range(lockout_config()["max_failures"]):
                record_failure("login", email)
            self.assertTrue(is_locked("login", email))
        finally:
            clear_failures("login", email)
        self.assertFalse(is_locked("login", email))


class SsoMfaAssertionTests(TestCase):
    def test_amr_is_parsed_and_second_factors_are_recognised(self):
        from apps.accounts.oidc import mfa_assertion

        self.assertTrue(mfa_assertion({"amr": ["pwd", "mfa"]})["asserted"])
        self.assertTrue(mfa_assertion({"amr": ["pwd", "otp"]})["asserted"])
        self.assertTrue(mfa_assertion({"amr": ["hwk"]})["asserted"])
        self.assertFalse(mfa_assertion({"amr": ["pwd"]})["asserted"])
        self.assertFalse(mfa_assertion({"amr": []})["asserted"])
        self.assertFalse(mfa_assertion({})["asserted"])
        string_form = mfa_assertion({"amr": "mfa", "acr": "urn:test", "auth_time": 123})
        self.assertTrue(string_form["asserted"])
        self.assertEqual(string_form["acr"], "urn:test")
        self.assertIsNotNone(string_form["auth_time"])

    def test_identity_and_user_record_latest_sso_assurance(self):
        from apps.accounts.models import OidcConfig, OidcIdentity
        from apps.accounts.oidc import record_login_assurance

        cfg = OidcConfig.objects.create(issuer="https://idp.example", client_id="client")
        user = make_user("sso-mfa@t.local", "reader")
        identity = OidcIdentity.objects.create(user=user, issuer=cfg.issuer, sub="subject-1")
        claims = {
            "sub": "subject-1",
            "amr": ["pwd", "mfa"],
            "acr": "goauthentik.io/providers/oauth2/default",
            "auth_time": 123,
        }
        assurance = record_login_assurance(user, cfg, claims)
        self.assertTrue(assurance["asserted"])
        user.refresh_from_db()
        identity.refresh_from_db()
        self.assertIsNotNone(user.sso_mfa_verified_at)
        self.assertIsNotNone(identity.last_mfa_at)
        self.assertEqual(identity.last_amr, ["pwd", "mfa"])
        self.assertEqual(identity.last_acr, claims["acr"])
        self.assertIsNotNone(identity.last_auth_time)

        # A later password-only login clears the "verified" marker but keeps
        # the evidence of what the IdP asserted.
        record_login_assurance(user, cfg, {"sub": "subject-1", "amr": ["pwd"]})
        user.refresh_from_db()
        identity.refresh_from_db()
        self.assertIsNone(user.sso_mfa_verified_at)
        self.assertIsNone(identity.last_mfa_at)
        self.assertEqual(identity.last_amr, ["pwd"])


class MfaPolicyTests(TestCase):
    def setUp(self):
        from apps.accounts.models import SecuritySettings

        settings_obj = SecuritySettings.get_solo()
        settings_obj.require_local_mfa = False
        settings_obj.save()

    def _user(self, email="policy@t.local", **kwargs):
        user = make_user(email, kwargs.pop("role", "reader"))
        if kwargs.pop("usable_password", True):
            user.set_password("CorrectHorse1!")
        else:
            user.set_unusable_password()
        for key, value in kwargs.items():
            setattr(user, key, value)
        user.save()
        return user

    def test_policy_precedence_and_sso_satisfaction(self):
        from django.utils import timezone

        from apps.accounts.models import MfaPolicy, SecuritySettings
        from apps.accounts.security import mfa_required_for

        self.assertFalse(mfa_required_for(self._user("breakglass@t.local", is_break_glass=True)))
        self.assertFalse(mfa_required_for(self._user("nopassword@t.local", usable_password=False)))
        self.assertTrue(mfa_required_for(self._user("required@t.local", mfa_policy=MfaPolicy.REQUIRED)))
        self.assertFalse(mfa_required_for(self._user("exempt@t.local", mfa_policy=MfaPolicy.EXEMPT)))

        settings_obj = SecuritySettings.get_solo()
        settings_obj.require_local_mfa = True
        settings_obj.save()
        self.assertTrue(mfa_required_for(self._user("global@t.local")))
        self.assertFalse(
            mfa_required_for(self._user("sso@t.local", sso_mfa_verified_at=timezone.now()))
        )
        self.assertTrue(
            mfa_required_for(
                self._user(
                    "required-sso@t.local",
                    mfa_policy=MfaPolicy.REQUIRED,
                    sso_mfa_verified_at=timezone.now(),
                )
            )
        )


class ForcedMfaSetupTests(TestCase):
    def setUp(self):
        from apps.accounts.models import SecuritySettings

        settings_obj = SecuritySettings.get_solo()
        settings_obj.require_local_mfa = True
        settings_obj.save()
        self.user = make_user("forced-mfa@t.local", "reader")
        self.user.set_password("CorrectHorse1!")
        self.user.save()
        self.client = APIClient()

    def test_login_requires_setup_then_confirm_creates_session(self):
        import base64

        from django_otp.plugins.otp_totp.models import TOTPDevice

        from apps.vault.crypto_utils import totp_code

        r = self.client.post(
            "/api/auth/login",
            {"email": self.user.email, "password": "CorrectHorse1!"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data["requires_mfa_setup"])
        self.assertEqual(self.client.get("/api/auth/me").status_code, 403)

        r = self.client.post("/api/auth/mfa/setup", {}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIn("otpauth_url", r.data)
        device = TOTPDevice.objects.get(user=self.user, confirmed=False)
        code = totp_code(base64.b32encode(device.bin_key).decode())

        r = self.client.post("/api/auth/mfa/confirm", {"otp": code}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIn("backup_codes", r.data)
        self.assertIn("session", r.data)
        self.user.refresh_from_db()
        self.assertTrue(self.user.mfa_enabled)
        me = self.client.get("/api/auth/me")
        self.assertEqual(me.status_code, 200, me.data)
        self.assertFalse(me.data["user"]["mfa_setup_required"])

    def test_existing_session_is_blocked_until_setup(self):
        from apps.accounts.models import SecuritySettings

        settings_obj = SecuritySettings.get_solo()
        settings_obj.require_local_mfa = False
        settings_obj.save()
        client = APIClient()
        client.force_login(self.user)
        self.assertEqual(client.get("/api/dashboard/").status_code, 200)

        settings_obj.require_local_mfa = True
        settings_obj.save()
        blocked = client.get("/api/dashboard/")
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json()["code"], "mfa_setup_required")
        me = client.get("/api/auth/me")
        self.assertEqual(me.status_code, 200)
        self.assertTrue(me.json()["user"]["mfa_setup_required"])


class PasswordChangeTests(TestCase):
    def setUp(self):
        self.user = make_user("password-change@t.local", "reader")
        self.user.set_password("CorrectHorse1!")
        self.user.save()
        self.client = APIClient()
        self.client.force_login(self.user)

    def test_password_change_keeps_the_current_session(self):
        r = self.client.put(
            "/api/auth/me",
            {"current_password": "CorrectHorse1!", "new_password": "NewCorrectHorse2!"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("NewCorrectHorse2!"))
        self.assertEqual(self.client.get("/api/auth/me").status_code, 200)

    def test_wrong_current_password_is_rejected(self):
        r = self.client.put(
            "/api/auth/me",
            {"current_password": "wrong", "new_password": "NewCorrectHorse2!"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("current_password", r.data.get("errors", {}))

    def test_forced_change_allows_missing_current_password(self):
        self.user.must_change_password = True
        self.user.save(update_fields=["must_change_password"])
        r = self.client.put(
            "/api/auth/me",
            {"new_password": "NewCorrectHorse2!"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.user.refresh_from_db()
        self.assertFalse(self.user.must_change_password)


class MfaPolicyAdminValidationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("mfa-policy-admin@t.local", "administrator"))

    def test_local_mfa_policy_is_rejected_for_sso_only_accounts(self):
        from apps.accounts.models import MfaPolicy

        user = make_user("sso-only-policy@t.local", "reader")
        user.set_unusable_password()
        user.save()
        r = self.client.patch(
            f"/api/auth/users/{user.pk}/", {"mfa_policy": MfaPolicy.REQUIRED}, format="json"
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("mfa_policy", r.data.get("errors", {}))

    def test_local_mfa_policy_is_allowed_for_local_accounts(self):
        from apps.accounts.models import MfaPolicy

        user = make_user("local-policy@t.local", "reader")
        user.set_password("CorrectHorse1!")
        user.save()
        r = self.client.patch(
            f"/api/auth/users/{user.pk}/", {"mfa_policy": MfaPolicy.REQUIRED}, format="json"
        )
        self.assertEqual(r.status_code, 200, r.data)
        user.refresh_from_db()
        self.assertEqual(user.mfa_policy, MfaPolicy.REQUIRED)


class PasswordPolicyTests(TestCase):
    def setUp(self):
        from apps.accounts.models import SecuritySettings

        self.policy = SecuritySettings.get_solo()
        self.policy.password_min_length = 12
        self.policy.password_history_count = 5
        self.policy.password_block_common = True
        self.policy.password_max_age_days = 0
        self.policy.save()

    def test_minimum_length_and_complexity(self):
        from django.core.exceptions import ValidationError
        from django.contrib.auth.password_validation import validate_password

        self.policy.password_require_upper = True
        self.policy.password_require_number = True
        self.policy.password_require_symbol = True
        self.policy.save()
        with self.assertRaises(ValidationError):
            validate_password("short")
        with self.assertRaises(ValidationError):
            validate_password("longenoughpassword")
        validate_password("LongEnough1!")

    def test_common_password_toggle(self):
        from django.core.exceptions import ValidationError
        from django.contrib.auth.password_validation import validate_password

        with self.assertRaises(ValidationError):
            validate_password("password12345")
        self.policy.password_block_common = False
        self.policy.save()
        validate_password("password12345")

    def test_password_history_prevents_reuse(self):
        from django.core.exceptions import ValidationError
        from django.contrib.auth.password_validation import validate_password
        from apps.accounts.password_policy import record_password_change

        user = make_user("history@t.local", "reader")
        user.set_password("OldPassword1!")
        user.save()
        old_hash = user.password
        user.set_password("NewPassword2!")
        record_password_change(user, old_hash)
        user.save()
        with self.assertRaises(ValidationError):
            validate_password("OldPassword1!", user=user)

    def test_password_expiry_marks_must_change(self):
        from datetime import timedelta

        from django.utils import timezone
        from apps.accounts.password_policy import mark_password_expired, password_expired

        user = make_user("expiry@t.local", "reader")
        user.set_password("OldPassword1!")
        user.password_changed_at = timezone.now() - timedelta(days=31)
        user.save()
        self.policy.password_max_age_days = 30
        self.policy.save()
        self.assertTrue(password_expired(user))
        self.assertTrue(mark_password_expired(user))
        user.refresh_from_db()
        self.assertTrue(user.must_change_password)

    def test_sso_only_users_are_ignored(self):
        from apps.accounts.security import mfa_required_for
        from apps.accounts.password_policy import password_expired

        user = make_user("sso-policy@t.local", "administrator")
        user.set_unusable_password()
        user.save()
        self.assertFalse(password_expired(user))
        self.assertFalse(mfa_required_for(user))


class LockoutPolicyTests(TestCase):
    def setUp(self):
        from django.core.cache import cache
        from apps.accounts.models import SecuritySettings

        cache.clear()
        self.policy = SecuritySettings.get_solo()
        self.policy.lockout_enabled = True
        self.policy.lockout_max_failures = 2
        self.policy.lockout_window_minutes = 15
        self.policy.lockout_minutes = 15
        self.policy.save()

    def test_configurable_threshold(self):
        from apps.accounts.security import clear_failures, is_locked, record_failure

        record_failure("login", "person@t.local")
        self.assertFalse(is_locked("login", "person@t.local"))
        record_failure("login", "person@t.local")
        self.assertTrue(is_locked("login", "person@t.local"))
        clear_failures("login", "person@t.local")
        self.assertFalse(is_locked("login", "person@t.local"))

    def test_disabling_lockout_stops_counting(self):
        from apps.accounts.security import is_locked, record_failure

        self.policy.lockout_enabled = False
        self.policy.save()
        for _ in range(5):
            self.assertEqual(record_failure("login", "person@t.local"), 0)
        self.assertFalse(is_locked("login", "person@t.local"))


class MfaPolicyTests(TestCase):
    def setUp(self):
        from apps.accounts.models import SecuritySettings

        self.policy = SecuritySettings.get_solo()
        self.policy.require_local_mfa = False
        self.policy.require_admin_mfa = False
        self.policy.mfa_grace_days = 0
        self.policy.save()

    def test_admin_requirement_for_local_admin(self):
        from apps.accounts.security import mfa_required_for

        admin = make_user("local-admin@t.local", "administrator")
        admin.set_password("CorrectHorse1!")
        admin.save()
        self.policy.require_admin_mfa = True
        self.policy.save()
        self.assertTrue(mfa_required_for(admin))
        admin.sso_mfa_verified_at = admin.created_at
        admin.save(update_fields=["sso_mfa_verified_at"])
        self.assertFalse(mfa_required_for(admin))

    def test_grace_period_for_local_users(self):
        from datetime import timedelta

        from django.utils import timezone
        from apps.accounts.security import mfa_required_for

        user = make_user("grace@t.local", "reader")
        user.set_password("CorrectHorse1!")
        user.save()
        self.policy.require_local_mfa = True
        self.policy.mfa_grace_days = 7
        self.policy.save()
        self.assertFalse(mfa_required_for(user))
        User.objects.filter(pk=user.pk).update(created_at=timezone.now() - timedelta(days=8))
        user.refresh_from_db()
        self.assertTrue(mfa_required_for(user))

    def test_sso_admin_requires_assertion(self):
        from apps.accounts.security import mfa_required_for, sso_mfa_required_for

        admin = make_user("sso-admin@t.local", "administrator")
        admin.set_unusable_password()
        admin.save()
        self.policy.require_admin_mfa = True
        self.policy.save()
        self.assertFalse(mfa_required_for(admin))
        self.assertTrue(sso_mfa_required_for(admin, False))
        self.assertFalse(sso_mfa_required_for(admin, True))

        reader = make_user("sso-reader@t.local", "reader")
        reader.set_unusable_password()
        reader.save()
        self.assertFalse(sso_mfa_required_for(reader, False))

        admin.is_break_glass = True
        admin.save()
        self.assertFalse(sso_mfa_required_for(admin, False))


class SessionPolicyTests(TestCase):
    def setUp(self):
        from django.core.cache import cache
        from apps.accounts.models import SecuritySettings

        cache.clear()
        self.policy = SecuritySettings.get_solo()
        self.policy.session_idle_hours = 12
        self.policy.session_absolute_hours = 0
        self.policy.lockout_enabled = True
        self.policy.save()
        self.admin = make_user("session-admin@t.local", "administrator")
        self.admin.set_password("CorrectHorse1!")
        self.admin.save()
        self.reader = make_user("session-reader@t.local", "reader")
        self.reader.set_password("CorrectHorse1!")
        self.reader.save()

    def login(self, email, password="CorrectHorse1!"):
        client = APIClient()
        response = client.post("/api/auth/login", {"email": email, "password": password}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return client

    def test_login_registers_session_and_policy(self):
        from apps.accounts.models import UserSession

        client = self.login(self.reader.email)
        self.assertEqual(UserSession.objects.filter(user=self.reader).count(), 1)
        self.assertEqual(client.session.get("session_version"), self.reader.session_version)
        self.assertTrue(client.session.get("auth_started_at"))

    def test_absolute_lifetime_rejects_session(self):
        from datetime import timedelta

        from django.utils import timezone

        self.policy.session_absolute_hours = 1
        self.policy.save()
        client = self.login(self.reader.email)
        from django.contrib.sessions.backends.db import SessionStore

        store = SessionStore(session_key=client.cookies["sessionid"].value)
        store["auth_started_at"] = (timezone.now() - timedelta(hours=2)).isoformat()
        store.save()
        response = client.get("/api/auth/me")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json().get("code"), "session_expired")

    def test_session_version_rejects_session(self):
        client = self.login(self.reader.email)
        User.objects.filter(pk=self.reader.pk).update(session_version=2)
        response = client.get("/api/auth/me")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json().get("code"), "session_revoked")

    def test_admin_can_list_and_revoke_other_sessions(self):
        admin_client = self.login(self.admin.email)
        reader_client = self.login(self.reader.email)

        listing = admin_client.get("/api/settings/security/sessions/")
        self.assertEqual(listing.status_code, 200, listing.data)
        rows = listing.data["sessions"]
        self.assertTrue(any(row["user_email"] == self.reader.email for row in rows))
        target = next(row for row in rows if row["user_email"] == self.reader.email)

        revoked = admin_client.post(f"/api/settings/security/sessions/{target['id']}/revoke/")
        self.assertEqual(revoked.status_code, 200, revoked.data)
        response = reader_client.get("/api/auth/me")
        self.assertEqual(response.status_code, 401)

    def test_sign_out_all_keeps_current_admin_session(self):
        admin_client = self.login(self.admin.email)
        reader_client = self.login(self.reader.email)

        response = admin_client.post("/api/settings/security-policy/sign-out-all/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(admin_client.get("/api/auth/me").status_code, 200)
        self.assertEqual(reader_client.get("/api/auth/me").status_code, 401)


class SecurityPolicyApiTests(TestCase):
    def setUp(self):
        from apps.accounts.models import SecuritySettings

        self.client = APIClient()
        self.admin = make_user("policy-admin@t.local", "administrator")
        self.admin.set_password("CorrectHorse1!")
        self.admin.save()
        self.client.force_authenticate(self.admin)
        self.policy = SecuritySettings.get_solo()

    def test_get_returns_policy_and_scope_counts(self):
        response = self.client.get("/api/settings/security-policy/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIn("password_min_length", response.data)
        self.assertIn("local_password_accounts", response.data["counts"])
        self.assertIn("sso_only_accounts", response.data["counts"])

    def test_patch_updates_policy_and_validates_ranges(self):
        response = self.client.patch(
            "/api/settings/security-policy/",
            {"password_min_length": 14, "lockout_max_failures": 6},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.policy.refresh_from_db()
        self.assertEqual(self.policy.password_min_length, 14)
        self.assertEqual(self.policy.lockout_max_failures, 6)

        bad = self.client.patch(
            "/api/settings/security-policy/",
            {"password_min_length": 2},
            format="json",
        )
        self.assertEqual(bad.status_code, 400)

    def test_non_admin_is_denied(self):
        reader = make_user("policy-reader@t.local", "reader")
        reader.set_password("CorrectHorse1!")
        reader.save()
        client = APIClient()
        client.force_authenticate(reader)
        self.assertEqual(client.get("/api/settings/security-policy/").status_code, 403)

    def test_force_change_skips_sso_only_and_break_glass(self):
        from apps.accounts.models import User

        local = make_user("force-local@t.local", "reader")
        local.set_password("CorrectHorse1!")
        local.save()
        sso = make_user("force-sso@t.local", "reader")
        sso.set_unusable_password()
        sso.save()
        bg = make_user("force-bg@t.local", "administrator", is_break_glass=True)
        bg.set_password("CorrectHorse1!")
        bg.save()

        response = self.client.post(
            "/api/settings/security-policy/force-password-change/",
            {"include_break_glass": False},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        local.refresh_from_db()
        sso.refresh_from_db()
        bg.refresh_from_db()
        self.assertTrue(local.must_change_password)
        self.assertFalse(sso.must_change_password)
        self.assertFalse(bg.must_change_password)

    def test_unlock_clears_failure_counters(self):
        from apps.accounts.security import is_locked, record_failure

        email = "unlock-me@t.local"
        for _ in range(self.policy.lockout_max_failures):
            record_failure("login", email)
        self.assertTrue(is_locked("login", email))
        response = self.client.post(
            "/api/settings/security-policy/unlock-account/",
            {"email": email},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertFalse(is_locked("login", email))

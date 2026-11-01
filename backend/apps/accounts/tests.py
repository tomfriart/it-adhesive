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
        from apps.accounts.security import MAX_FAILURES, clear_failures, is_locked, record_failure

        email = "lockout@t.local"
        clear_failures("login", email)
        try:
            for _ in range(MAX_FAILURES):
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

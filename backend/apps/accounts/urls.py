from django.urls import include, path
from rest_framework.routers import DefaultRouter

from apps.accounts import views

router = DefaultRouter()
router.register("users", views.UserViewSet, basename="user")
router.register("groups", views.UserGroupViewSet, basename="group")
router.register("sso/role-claims", views.OidcRoleClaimViewSet, basename="sso-role-claim")

urlpatterns = [
    path("csrf", views.csrf, name="csrf"),
    path("login", views.LoginView.as_view(), name="login"),
    path("mfa/verify", views.MfaVerifyView.as_view(), name="mfa-verify"),
    path("mfa/setup", views.MfaSetupView.as_view(), name="mfa-setup"),
    path("mfa/confirm", views.MfaConfirmView.as_view(), name="mfa-confirm"),
    path("mfa/disable", views.MfaDisableView.as_view(), name="mfa-disable"),
    path("logout", views.LogoutView.as_view(), name="logout"),
    path("me", views.MeView.as_view(), name="me"),
    path("oidc/config", views.oidc_public_config, name="oidc-config"),
    path("oidc/login", views.oidc_login, name="oidc-login"),
    path("oidc/callback", views.oidc_callback, name="oidc-callback"),
    path("oidc/logout", views.OidcLogoutView.as_view(), name="oidc-logout"),
    path("oidc/backchannel", views.oidc_backchannel_logout, name="oidc-backchannel"),
    path("oidc/unlink", views.oidc_unlink, name="oidc-unlink"),
    path("sso/config", views.OidcConfigView.as_view(), name="sso-config"),
    path("sso/config/test", views.OidcConfigTestView.as_view(), name="sso-config-test"),
    path("", include(router.urls)),
]

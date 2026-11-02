from django.urls import include, path
from rest_framework.routers import DefaultRouter

from apps.core.views import (
    DashboardHomeView,
    DashboardOverviewView,
    DashboardView,
    DocumentSettingsView,
    LocationViewSet,
    LoginBrandingView,
    OrganizationViewSet,
    RelatedItemViewSet,
    RevisionViewSet,
    SidebarItemViewSet,
    SidebarSectionViewSet,
    SidebarViewSet,
    UserFavoriteViewSet,
    global_search,
    login_branding_public,
    platform_security,
    platform_system,
    record_view,
    reports_overview,
    security_force_password_change,
    security_policy,
    security_revoke_session,
    security_sessions,
    security_sign_out_all,
    security_unlock_account,
    version_info,
)

router = DefaultRouter()
router.register("organizations", OrganizationViewSet, basename="organization")
router.register("locations", LocationViewSet, basename="location")
router.register("revisions", RevisionViewSet, basename="revision")
router.register("sidebar", SidebarViewSet, basename="sidebar")
router.register("sidebar-sections", SidebarSectionViewSet, basename="sidebar-section")
router.register("sidebar-items", SidebarItemViewSet, basename="sidebar-item")
router.register("related-items", RelatedItemViewSet, basename="related-item")
router.register("favorites", UserFavoriteViewSet, basename="favorite")

urlpatterns = [
    path("dashboard/", DashboardView.as_view(), name="dashboard"),
    path("dashboard/home/", DashboardHomeView.as_view(), name="dashboard-home"),
    path("dashboard/overview/", DashboardOverviewView.as_view(), name="dashboard-overview"),
    path("settings/security/", platform_security, name="platform-security"),
    path("settings/security-policy/", security_policy, name="security-policy"),
    path("settings/security-policy/force-password-change/", security_force_password_change, name="security-force-password-change"),
    path("settings/security-policy/unlock-account/", security_unlock_account, name="security-unlock-account"),
    path("settings/security-policy/sign-out-all/", security_sign_out_all, name="security-sign-out-all"),
    path("settings/security/sessions/", security_sessions, name="security-sessions"),
    path("settings/security/sessions/<int:pk>/revoke/", security_revoke_session, name="security-session-revoke"),
    path("settings/system/", platform_system, name="platform-system"),
    path("version", version_info, name="version"),
    path("search/", global_search),
    path("reports/", reports_overview, name="reports-overview"),
    path("login-branding", login_branding_public, name="login-branding-public"),
    path("login-branding/admin", LoginBrandingView.as_view(), name="login-branding-admin"),
    path("document-settings", DocumentSettingsView.as_view(), name="document-settings"),
    path("record-view", record_view, name="record-view"),
    path("", include(router.urls)),
]

from django.urls import include, path
from rest_framework.routers import DefaultRouter

from apps.governance import views

router = DefaultRouter()
router.register("ip-allowlist", views.IpAllowlistEntryViewSet, basename="ip-allowlist")
router.register("notifications", views.NotificationViewSet, basename="notification")
router.register("completion-profiles", views.CompletionProfileViewSet, basename="completion-profile")
router.register("backups", views.BackupRecordViewSet, basename="backup")

urlpatterns = [
    path("governance/overview/", views.governance_overview),
    path("", include(router.urls)),
]

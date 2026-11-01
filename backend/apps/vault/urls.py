from django.urls import include, path
from rest_framework.routers import DefaultRouter

from apps.vault import views

router = DefaultRouter()
router.register("vault/items", views.VaultItemViewSet, basename="vault-item")
router.register("vault/shares", views.SafeShareViewSet, basename="safe-share")
router.register("vault/webhooks", views.WebhookViewSet, basename="webhook")

urlpatterns = [
    path("vault/report/", views.vault_report),
    path("vault/share/<str:token>/", views.safe_share_reveal),
    path("", include(router.urls)),
]

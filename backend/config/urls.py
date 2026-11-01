from django.contrib import admin
from django.urls import include, path

from apps.core.views import healthz

urlpatterns = [
    path("api/healthz", healthz, name="healthz"),
    path("admin/", admin.site.urls),
    path("api/auth/", include("apps.accounts.urls")),
    path("api/", include("apps.core.urls")),
    path("api/", include("apps.activity.urls")),
    path("api/", include("apps.assets.urls")),
    path("api/", include("apps.vault.urls")),
    path("api/", include("apps.governance.urls")),
    path("api/", include("apps.checklists.urls")),
]

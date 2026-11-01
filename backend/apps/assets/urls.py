from django.urls import include, path
from rest_framework.routers import DefaultRouter

from apps.assets import views

router = DefaultRouter()
router.register("configuration-types", views.ConfigurationTypeViewSet, basename="configuration-type")
router.register("os-versions", views.OperatingSystemVersionViewSet, basename="os-version")
router.register("configurations", views.ConfigurationViewSet, basename="configuration")
router.register("contacts", views.ContactViewSet, basename="contact")
router.register("document-folders", views.DocumentFolderViewSet, basename="document-folder")
router.register("documents", views.DocumentViewSet, basename="document")
router.register("document-flags", views.DocumentFlagViewSet, basename="document-flag")
router.register("pdf-jobs", views.PdfExportViewSet, basename="pdf-job")
router.register("attachments", views.AttachmentViewSet, basename="attachment")
router.register("domains", views.DomainViewSet, basename="domain")
router.register("ssl-certificates", views.SslCertificateViewSet, basename="ssl-certificate")
router.register("asset-types", views.FlexibleAssetTypeViewSet, basename="flexible-asset-type")
router.register("assets", views.FlexibleAssetViewSet, basename="flexible-asset")
router.register("templates", views.TemplateViewSet, basename="template")

urlpatterns = [
    path("", include(router.urls)),
    path("os-families/", views.OsFamiliesView.as_view()),
    path("impex/export/", views.ImpexExportView.as_view()),
    path("impex/import/", views.ImpexImportView.as_view()),
]

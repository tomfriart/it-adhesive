from django.urls import include, path
from rest_framework.routers import DefaultRouter

from apps.checklists import views

router = DefaultRouter()
router.register("checklists", views.ChecklistViewSet, basename="checklist")
router.register("checklist-tasks", views.ChecklistTaskViewSet, basename="checklist-task")
router.register("checklist-templates", views.ChecklistTemplateViewSet, basename="checklist-template")

urlpatterns = [
    path("", include(router.urls)),
]

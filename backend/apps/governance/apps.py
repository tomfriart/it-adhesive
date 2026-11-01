from django.apps import AppConfig


class GovernanceConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.governance"
    verbose_name = "Governance"

    def ready(self):
        from django.db.models.signals import post_migrate

        def _ensure(sender, **kwargs):
            if sender.label == "governance":
                from apps.governance.tasks import ensure_schedules

                try:
                    ensure_schedules()
                except Exception:  # noqa: BLE001 — never block startup
                    pass

        post_migrate.connect(_ensure)

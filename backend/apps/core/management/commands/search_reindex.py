"""Rebuild the denormalized search index."""

from django.apps import apps
from django.core.management.base import BaseCommand, CommandError

from apps.core.models import Organization, SearchDocument
from apps.core.search_index import BUILDERS, MODEL_MODULES, reindex_queryset


class Command(BaseCommand):
    help = "Rebuild the global search index (optionally for one module or organization)."

    def add_arguments(self, parser):
        parser.add_argument("--module", help="Only reindex this route module (e.g. configurations).")
        parser.add_argument("--organization", type=int, help="Only reindex one organization ID.")
        parser.add_argument(
            "--if-empty",
            action="store_true",
            help="No-op when the index already has rows (used on first boot).",
        )
        parser.add_argument(
            "--clear",
            action="store_true",
            help="Delete matching index rows before reindexing (full rebuild).",
        )
        parser.add_argument("--batch", type=int, default=500, help="Iterator batch size (default 500).")

    def handle(self, *args, **options):
        module = options.get("module")
        organization_id = options.get("organization")
        if module and module not in MODEL_MODULES.values():
            raise CommandError(f"Unknown module '{module}'.")
        if options["if_empty"] and SearchDocument.objects.exists():
            self.stdout.write("Search index already populated; skipping (--if-empty).")
            return

        org = None
        if organization_id:
            try:
                org = Organization.objects.get(pk=organization_id)
            except Organization.DoesNotExist as exc:
                raise CommandError(f"Organization {organization_id} does not exist.") from exc

        if options["clear"]:
            qs = SearchDocument.objects.all()
            if module:
                qs = qs.filter(module=module)
            if org:
                qs = qs.filter(organization_id=org.pk)
            deleted = qs.delete()[0]
            self.stdout.write(f"Cleared {deleted} index rows.")

        total = 0
        for label in BUILDERS:
            if module and MODEL_MODULES[label] != module:
                continue
            model = apps.get_model(label)
            qs = model.objects.all()
            if org is not None:
                if label == "core.Organization":
                    qs = qs.filter(pk=org.pk)
                elif any(field.name == "organization" for field in model._meta.fields):
                    qs = qs.filter(organization_id=org.pk)
                else:
                    continue
            indexed = reindex_queryset(qs, batch_size=options["batch"])
            total += indexed
            self.stdout.write(f"  {label}: {indexed}")

        self.stdout.write(self.style.SUCCESS(f"Reindexed {total} objects."))

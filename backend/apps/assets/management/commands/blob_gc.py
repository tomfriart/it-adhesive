"""Delete unreferenced Blob rows left behind by attachment/version deletion."""

from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.assets.models import Attachment, Blob, DocumentVersionAttachment, PdfExport


class Command(BaseCommand):
    help = "Delete unreferenced blobs older than 24 hours."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--hours", type=int, default=24)

    def handle(self, *args, **options):
        cutoff = timezone.now() - timedelta(hours=options["hours"])
        referenced = Attachment.objects.exclude(blob_id=None).values_list("blob_id", flat=True)
        referenced_versions = DocumentVersionAttachment.objects.exclude(blob_id=None).values_list(
            "blob_id", flat=True
        )
        referenced_exports = PdfExport.objects.exclude(blob_id=None).values_list("blob_id", flat=True)
        qs = (
            Blob.objects.filter(created_at__lt=cutoff)
            .exclude(pk__in=referenced)
            .exclude(pk__in=referenced_versions)
            .exclude(pk__in=referenced_exports)
        )
        count = qs.count()
        if options["dry_run"]:
            self.stdout.write(f"Would delete {count} unreferenced blobs.")
            return
        qs.delete()
        self.stdout.write(self.style.SUCCESS(f"Deleted {count} unreferenced blobs."))

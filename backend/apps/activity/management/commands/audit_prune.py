from django.conf import settings
from django.core.management.base import BaseCommand

from apps.activity.retention import prune_activity_log


class Command(BaseCommand):
    help = (
        "Prune audit rows older than the retention window, oldest first, "
        "preserving a hash-chain anchor."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=None,
            help="Retention window in days (default: AUDIT_RETENTION_DAYS).",
        )
        parser.add_argument(
            "--batch-size",
            type=int,
            default=None,
            help="Rows deleted per batch (default: AUDIT_RETENTION_BATCH_SIZE).",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Report what would be pruned without deleting anything.",
        )

    def handle(self, *args, **options):
        days = options["days"]
        if days is None:
            days = settings.AUDIT_RETENTION_DAYS
        result = prune_activity_log(
            days=days,
            batch_size=options["batch_size"],
            dry_run=options["dry_run"],
        )

        if result.get("skipped"):
            self.stdout.write(result["skipped"])
        elif result.get("dry_run"):
            self.stdout.write(
                f"Would prune {result['would_prune']} row(s) older than "
                f"{days} days (through id {result['through_id']})."
            )
        elif result.get("pruned"):
            anchor = result["anchor"] or "(empty)"
            self.stdout.write(
                self.style.SUCCESS(
                    f"Pruned {result['pruned']} row(s); anchor {anchor}."
                )
            )
        else:
            self.stdout.write("Nothing to prune.")

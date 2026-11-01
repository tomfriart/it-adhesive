import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("assets", "0016_backfill_configuration_os_and_seed_versions"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AddField(
            model_name="documentversion",
            name="attachments_snapshotted",
            field=models.BooleanField(default=False),
        ),
        migrations.CreateModel(
            name="DocumentVersionAttachment",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("source_attachment_id", models.PositiveIntegerField(blank=True, db_index=True, null=True)),
                ("filename", models.CharField(max_length=255)),
                ("mime_type", models.CharField(blank=True, default="application/octet-stream", max_length=120)),
                ("size", models.PositiveIntegerField(default=0)),
                ("sha256", models.CharField(db_index=True, max_length=64)),
                ("data", models.BinaryField()),
                ("is_inline", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "uploaded_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="+",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "version",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="attachments",
                        to="assets.documentversion",
                    ),
                ),
            ],
            options={"ordering": ["id"]},
        ),
    ]

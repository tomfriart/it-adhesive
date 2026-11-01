from django.db import migrations


class Migration(migrations.Migration):
    """Remove the API key feature (integrations app) entirely.

    The user decision was to drop the API-key mechanism (reassignment risks,
    key-hash storage, machine-account complexity) — session auth only.
    The table is dropped here because the integrations app itself is gone.
    """

    dependencies = [
        ("core", "0011_alter_loginbranding_title_and_more"),
    ]

    operations = [
        migrations.RunSQL(
            sql='DROP TABLE IF EXISTS "integrations_apikey" CASCADE;',
            reverse_sql=migrations.RunSQL.noop,
        ),
    ]

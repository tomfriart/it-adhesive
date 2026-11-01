from django.db import migrations

from apps.assets.os_catalog import SEED_VERSIONS, parse_os


def backfill_and_seed(apps, schema_editor):
    Configuration = apps.get_model("assets", "Configuration")
    OperatingSystemVersion = apps.get_model("assets", "OperatingSystemVersion")

    for config in Configuration.objects.only("id", "operating_system").iterator():
        family, version = parse_os(config.operating_system or "")
        if family:
            Configuration.objects.filter(pk=config.pk).update(os_family=family, os_version=version)

    for family, versions in SEED_VERSIONS.items():
        for index, version in enumerate(versions):
            OperatingSystemVersion.objects.get_or_create(
                organization=None,
                family=family,
                version=version,
                defaults={"is_system": True, "sort_order": index},
            )


class Migration(migrations.Migration):

    dependencies = [
        ("assets", "0015_configuration_installed_at_and_more"),
    ]

    operations = [
        migrations.RunPython(backfill_and_seed, migrations.RunPython.noop),
    ]

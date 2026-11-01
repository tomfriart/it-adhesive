from collections import defaultdict

from django.db import migrations, models


def assign_positions(apps, schema_editor):
    """Keep the existing creation order (id) as the initial manual order."""
    ConfigurationInterface = apps.get_model("assets", "ConfigurationInterface")
    by_config = defaultdict(list)
    for iface in ConfigurationInterface.objects.order_by("configuration_id", "id").only(
        "id", "configuration_id"
    ):
        by_config[iface.configuration_id].append(iface)
    to_update = []
    for ifaces in by_config.values():
        for idx, iface in enumerate(ifaces):
            iface.position = idx
            to_update.append(iface)
    ConfigurationInterface.objects.bulk_update(to_update, ["position"])


class Migration(migrations.Migration):

    dependencies = [
        ("assets", "0009_alter_configurationinterface_options_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="configurationinterface",
            name="position",
            field=models.PositiveIntegerField(db_index=True, default=0),
        ),
        migrations.AlterModelOptions(
            name="configurationinterface",
            options={"ordering": ["position", "id"]},
        ),
        migrations.RunPython(assign_positions, migrations.RunPython.noop),
    ]

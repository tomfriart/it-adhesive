from django.db import migrations


def hide_placeholder_items(apps, schema_editor):
    SidebarItem = apps.get_model("core", "SidebarItem")
    SidebarItem.objects.filter(ref__in=["licensing", "vendors"]).update(visible=False)


def unhide_placeholder_items(apps, schema_editor):
    SidebarItem = apps.get_model("core", "SidebarItem")
    SidebarItem.objects.filter(ref__in=["licensing", "vendors"]).update(visible=True)


class Migration(migrations.Migration):
    """Hide the Licensing/Vendors sidebar placeholders.

    No pages or content models exist for these entries — they linked to the
    organization home page. Hidden (not deleted) so they can be re-enabled
    from sidebar admin if content ships later.
    """

    dependencies = [
        ("core", "0012_drop_integrations_apikey"),
    ]

    operations = [
        migrations.RunPython(hide_placeholder_items, unhide_placeholder_items),
    ]

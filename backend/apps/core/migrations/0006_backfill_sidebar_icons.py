from django.db import migrations


DEFAULT_ICONS = {
    "configurations": "🖥",
    "contacts": "👤",
    "documents": "📄",
    "domains": "🌐",
    "ssl-certificates": "🔒",
    "locations": "📍",
    "passwords": "🔑",
    "asset-types": "🧩",
    "assets": "📦",
    "templates": "📑",
    "licensing": "🪙",
    "vendors": "🏢",
}


def backfill_icons(apps, schema_editor):
    SidebarItem = apps.get_model("core", "SidebarItem")
    for item in SidebarItem.objects.all():
        if not item.icon:
            item.icon = DEFAULT_ICONS.get(item.ref, "📄")
            item.save(update_fields=["icon"])


def strip_icons(apps, schema_editor):
    SidebarItem = apps.get_model("core", "SidebarItem")
    SidebarItem.objects.all().update(icon="")


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0005_loginbranding"),
    ]

    operations = [
        migrations.RunPython(backfill_icons, strip_icons),
    ]

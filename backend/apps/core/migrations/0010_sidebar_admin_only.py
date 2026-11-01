from django.db import migrations, models


def add_organization_admin_item(apps, schema_editor):
    """Seed the Organization Admin sidebar item into existing installs."""
    SidebarSection = apps.get_model("core", "SidebarSection")
    SidebarItem = apps.get_model("core", "SidebarItem")
    if SidebarItem.objects.filter(ref="organization-admin").exists():
        return
    section = SidebarSection.objects.filter(name="Administration").first()
    if section is None:
        section = SidebarSection.objects.create(
            name="Administration", order=SidebarSection.objects.count()
        )
    SidebarItem.objects.create(
        section=section,
        label="Organization Admin",
        item_type="module",
        ref="organization-admin",
        icon="⚙️",
        order=SidebarItem.objects.filter(section=section).count(),
        admin_only=True,
    )


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0009_rebrand_it_adhesive"),
    ]

    operations = [
        migrations.AddField(
            model_name="sidebaritem",
            name="admin_only",
            field=models.BooleanField(default=False),
        ),
        migrations.RunPython(add_organization_admin_item, migrations.RunPython.noop),
    ]

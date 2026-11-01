from django.db import migrations


def rebrand(apps, schema_editor):
    """Rename the default login branding title (Wiki-Wire -> IT-Adhesive)."""
    LoginBranding = apps.get_model("core", "LoginBranding")
    LoginBranding.objects.filter(title="Wiki-Wire").update(title="IT-Adhesive")


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0008_documentsettings"),
    ]

    operations = [
        migrations.RunPython(rebrand, migrations.RunPython.noop),
    ]

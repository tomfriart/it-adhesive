from django.db import migrations

LEGACY_MAP = {
    "administrator": "administrator",
    "manager": "editor",
    "editor": "editor",
    "creator": "editor",
    "lite": "reader",
    "access_controlled": "reader",
}


def map_claim_roles(apps, schema_editor):
    OidcRoleClaim = apps.get_model("accounts", "OidcRoleClaim")
    for old, new in LEGACY_MAP.items():
        OidcRoleClaim.objects.filter(role=old).update(role=new)
    OidcRoleClaim.objects.exclude(role__in=["administrator", "editor", "reader"]).update(role="reader")


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0004_map_legacy_roles"),
    ]

    operations = [
        migrations.RunPython(map_claim_roles, migrations.RunPython.noop),
    ]

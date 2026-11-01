from django.db import migrations

# Old six-role system → new three-role system.
LEGACY_MAP = {
    "administrator": "administrator",
    "manager": "editor",       # managers were org editors
    "editor": "editor",
    "creator": "editor",       # creators could write content
    "lite": "reader",          # read-only
    "access_controlled": "reader",  # ACL-narrowed readers
}


def map_roles(apps, schema_editor):
    User = apps.get_model("accounts", "User")
    for old, new in LEGACY_MAP.items():
        User.objects.filter(role=old).update(role=new)
    # any unexpected value becomes a reader
    User.objects.exclude(role__in=["administrator", "editor", "reader"]).update(role="reader")


def reverse(apps, schema_editor):
    # Lossy reverse: editors can't be split back into manager/creator.
    User = apps.get_model("accounts", "User")
    User.objects.filter(role="reader").update(role="lite")


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0003_alter_oidcconfig_default_role_and_more"),
    ]

    operations = [
        migrations.RunPython(map_roles, reverse),
    ]

from django.db import migrations

# Stable keys for the seeded system templates. Kept inline (not imported from
# views) so this migration is self-contained and stable over time.
KEY_BY_NAME = {
    "Server Build Documentation": "server_build_documentation",
    "New Employee Onboarding": "new_employee_onboarding",
    "Network Change Record": "network_change_record",
    "Password Reset SOP": "password_reset_sop",
    "Managed Firewall": "managed_firewall",
}


def backfill(apps, schema_editor):
    Template = apps.get_model("assets", "Template")
    used = set()
    for tpl in list(Template.objects.filter(is_system=True).order_by("id")):
        key = KEY_BY_NAME.get(tpl.name)
        if key and key in used:
            # A duplicated seeded row (e.g. left over from a name round-trip).
            tpl.delete()
        elif key:
            tpl.system_key = key
            tpl.save(update_fields=["system_key"])
            used.add(key)
        else:
            # A system template that was already renamed/re-categorised: keep it
            # under a legacy key so seeding never overwrites it.
            tpl.system_key = f"legacy_{tpl.pk}"
            tpl.save(update_fields=["system_key"])
            used.add(tpl.system_key)


def noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("assets", "0012_template_system_key"),
    ]

    operations = [
        migrations.RunPython(backfill, noop),
    ]

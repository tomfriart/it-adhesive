from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("governance", "0002_delete_itemaccesscontrol"),
    ]

    operations = [
        migrations.AlterField(
            model_name="notification",
            name="kind",
            field=models.CharField(
                choices=[
                    ("flag_due", "Document flag due"),
                    ("expiry", "Expiry warning"),
                    ("assignment", "Assignment"),
                    ("checklist_due", "Checklist due"),
                    ("system", "System"),
                ],
                default="system",
                max_length=16,
            ),
        ),
    ]

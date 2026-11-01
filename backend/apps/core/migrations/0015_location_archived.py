from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0014_sidebar_icon_names'),
    ]

    operations = [
        migrations.AddField(
            model_name='location',
            name='archived',
            field=models.BooleanField(default=False),
        ),
    ]

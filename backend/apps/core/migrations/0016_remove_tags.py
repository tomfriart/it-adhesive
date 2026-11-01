from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0015_location_archived'),
    ]

    operations = [
        migrations.DeleteModel(name='Tagging'),
        migrations.DeleteModel(name='Tag'),
    ]

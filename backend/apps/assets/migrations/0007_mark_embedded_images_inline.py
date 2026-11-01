from django.db import migrations


def mark_embedded_images_inline(apps, schema_editor):
    """Images inserted through the editor before the is_inline flag existed are
    referenced by the document body — promote them so they leave file lists."""
    Attachment = apps.get_model("assets", "Attachment")
    Document = apps.get_model("assets", "Document")
    for att in Attachment.objects.filter(
        content_type__app_label="assets", content_type__model="document", is_inline=False
    ):
        doc = Document.objects.filter(pk=att.object_id).first()
        if doc and f"/api/attachments/{att.pk}/" in (doc.body or ""):
            att.is_inline = True
            att.save(update_fields=["is_inline"])


class Migration(migrations.Migration):
    dependencies = [
        ("assets", "0006_attachment_is_inline"),
    ]

    operations = [
        migrations.RunPython(mark_embedded_images_inline, migrations.RunPython.noop),
    ]

"""Attachment/blob maintenance jobs."""

from django.core.management import call_command


def cleanup_blobs():
    """Nightly GC for Blob rows no longer referenced by attachments/versions."""
    call_command("blob_gc", verbosity=0)

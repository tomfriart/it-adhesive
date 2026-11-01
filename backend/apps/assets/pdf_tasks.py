"""Async PDF rendering jobs (django-q worker)."""

import hashlib
from datetime import timedelta

from django.utils import timezone

from apps.assets.models import PdfExport, get_or_create_blob


def render_pdf_job(job_id: int):
    from apps.assets.pdf import render_document_pdf

    try:
        job = PdfExport.objects.select_related("document").get(pk=job_id)
    except PdfExport.DoesNotExist:
        return
    job.status = PdfExport.Status.RUNNING
    job.error = ""
    job.save(update_fields=["status", "error"])
    try:
        payload = render_document_pdf(
            job.document,
            mode=job.theme,
            accent=job.accent,
            content_width=job.width,
        )
        digest = hashlib.sha256(payload).hexdigest()
        job.blob = get_or_create_blob(digest, payload)
        job.status = PdfExport.Status.DONE
        job.error = ""
        job.expires_at = timezone.now() + timedelta(hours=24)
    except Exception as exc:  # noqa: BLE001 - report the failure to the client
        job.status = PdfExport.Status.FAILED
        job.error = str(exc)[:2000]
        job.expires_at = timezone.now() + timedelta(hours=1)
    job.save(update_fields=["blob", "status", "error", "expires_at"])


def cleanup_pdf_exports():
    """Remove expired/stuck export rows; the Blob GC reclaims their bytes."""
    from django.db.models import Q

    cutoff = timezone.now() - timedelta(hours=1)
    PdfExport.objects.filter(
        Q(expires_at__lt=timezone.now())
        | Q(status__in=[PdfExport.Status.PENDING, PdfExport.Status.RUNNING], created_at__lt=cutoff)
    ).delete()

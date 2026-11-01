"""Signal wiring for the search index."""

import logging

from django.apps import apps
from django.db.models.signals import post_delete, post_save

from apps.core.search_index import BUILDERS, PARENT_RELABEL, reindex_by_label, remove_object

logger = logging.getLogger(__name__)


def _parent_target(label: str, instance):
    target = PARENT_RELABEL.get(label)
    if not target:
        return None
    parent_label, attribute = target
    return parent_label, getattr(instance, attribute, None)


def _on_save(sender, instance, raw=False, update_fields=None, **kwargs):
    if raw:
        return
    label = sender._meta.label
    # Draft autosaves happen frequently and do not change searchable content.
    if label == "assets.Document" and update_fields and set(update_fields) <= {
        "draft_body",
        "draft_updated_at",
    }:
        return
    try:
        parent = _parent_target(label, instance)
        if parent:
            parent_label, parent_id = parent
            if parent_id:
                reindex_by_label(parent_label, parent_id)
        else:
            reindex_by_label(label, instance.pk)
    except Exception:  # noqa: BLE001 - a search failure must not break the write
        logger.exception("search signal failed for %s pk=%s", label, getattr(instance, "pk", None))


def _on_delete(sender, instance, **kwargs):
    label = sender._meta.label
    try:
        parent = _parent_target(label, instance)
        if parent:
            parent_label, parent_id = parent
            if parent_id:
                reindex_by_label(parent_label, parent_id)
        else:
            remove_object(label, instance.pk)
    except Exception:  # noqa: BLE001
        logger.exception("search delete signal failed for %s pk=%s", label, getattr(instance, "pk", None))


def connect():
    """Connect signals for every indexed model (idempotent)."""
    for label in [*BUILDERS, *PARENT_RELABEL]:
        model = apps.get_model(label)
        post_save.connect(
            _on_save,
            sender=model,
            dispatch_uid=f"search-index-save:{label}",
            weak=False,
        )
        post_delete.connect(
            _on_delete,
            sender=model,
            dispatch_uid=f"search-index-delete:{label}",
            weak=False,
        )

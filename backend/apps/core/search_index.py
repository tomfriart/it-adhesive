"""Build and maintain the denormalized search index.

Every tracked object is flattened into a ``SearchDocument`` row with weights:
title (A), subtitle (B), body (C). The row is reindexed synchronously on save
signals; a management command performs a full rebuild (and repairs drift from
bulk operations).
"""

import logging
import re

from django.apps import apps
from django.contrib.postgres.search import SearchVector
from django.db.models import Value

from apps.core.models import SearchDocument

logger = logging.getLogger(__name__)

MAX_BODY = 20_000


def _text(*parts) -> str:
    return " ".join(str(part).strip() for part in parts if part not in (None, ""))


def _clean_html(html: str) -> str:
    return re.sub(r"<[^>]+>", " ", html or "")


def _configuration(obj):
    interfaces = _text(
        *[
            f"{iface.name} {iface.ip_address or ''} {iface.mac_address or ''} {iface.vlan or ''}"
            for iface in obj.interfaces.all()
        ]
    )
    return {
        "label": "Configuration",
        "module": "configurations",
        "title": obj.display_name or obj.hostname,
        "subtitle": obj.hostname if obj.display_name else (obj.operating_system or ""),
        "body": _text(
            obj.hostname,
            obj.serial_number,
            obj.operating_system,
            obj.os_version,
            obj.os_notes,
            obj.position,
            obj.installed_by,
            obj.purchased_by,
            obj.manufacturer,
            obj.model,
            obj.notes,
            interfaces,
        ),
    }


def _contact(obj):
    return {
        "label": "Contact",
        "module": "contacts",
        "title": obj.full_name,
        "subtitle": obj.email or obj.title or "",
        "body": _text(obj.title, obj.email, obj.phone, obj.mobile, obj.notes),
    }


def _document(obj):
    return {
        "label": "Document",
        "module": "documents",
        "title": obj.title,
        "subtitle": obj.folder.name if obj.folder_id else "",
        "body": _text(_clean_html(obj.body)),
    }


def _domain(obj):
    return {
        "label": "Domain",
        "module": "domains",
        "title": obj.domain,
        "subtitle": obj.registrar or "",
        "body": _text(obj.registrar, obj.expiration_date, obj.notes),
    }


def _ssl_certificate(obj):
    return {
        "label": "SSL certificate",
        "module": "ssl",
        "title": obj.common_name,
        "subtitle": obj.issuer or "",
        "body": _text(obj.issuer, obj.subject_alternative_names, obj.key_size, obj.signature_algorithm, obj.notes),
    }


def _flexible_asset(obj):
    values = " ".join(f"{key}: {value}" for key, value in (obj.values or {}).items())
    return {
        "label": "Asset",
        "module": "assets",
        "title": obj.name,
        "subtitle": obj.asset_type.name if obj.asset_type_id else "",
        "body": _text(values, obj.notes),
    }


def _flexible_asset_type(obj):
    fields = " ".join(f"{field.label} {field.key}" for field in obj.fields.all())
    return {
        "label": "Asset type",
        "module": "asset-types",
        "title": obj.name,
        "subtitle": "Asset type",
        "body": _text(obj.description, fields),
    }


def _organization(obj):
    return {
        "label": "Organization",
        "module": "organizations",
        "title": obj.name,
        "subtitle": obj.slug,
        "body": _text(obj.notes, obj.quick_notes),
    }


def _location(obj):
    return {
        "label": "Location",
        "module": "locations",
        "title": obj.name,
        "subtitle": obj.city or "",
        "body": _text(obj.address1, obj.address2, obj.city, obj.state, obj.postal_code, obj.country, obj.notes),
    }


def _template(obj):
    return {
        "label": "Template",
        "module": "templates",
        "title": obj.name,
        "subtitle": obj.get_kind_display() if hasattr(obj, "get_kind_display") else "",
        "body": _text(obj.description, obj.category, _clean_html(getattr(obj, "body", ""))),
    }


def _vault_item(obj):
    return {
        "label": "Password",
        "module": "passwords",
        "title": obj.title,
        "subtitle": obj.username or "",
        "body": _text(obj.get_category_display(), obj.url, obj.notes),
    }


def _checklist(obj):
    tasks = " ".join(task.name for task in obj.tasks.all())
    owner = getattr(obj.owner, "effective_display_name", "") if obj.owner_id else ""
    return {
        "label": "Checklist",
        "module": "checklists",
        "title": obj.name,
        "subtitle": owner,
        "body": _text(obj.description, tasks),
    }


BUILDERS = {
    "assets.Configuration": _configuration,
    "assets.Contact": _contact,
    "assets.Document": _document,
    "assets.Domain": _domain,
    "assets.SslCertificate": _ssl_certificate,
    "assets.FlexibleAsset": _flexible_asset,
    "assets.FlexibleAssetType": _flexible_asset_type,
    "core.Organization": _organization,
    "core.Location": _location,
    "assets.Template": _template,
    "vault.VaultItem": _vault_item,
    "checklists.Checklist": _checklist,
}

# Labels whose changes should reindex the parent object instead of themselves.
PARENT_RELABEL = {
    "assets.ConfigurationInterface": ("assets.Configuration", "configuration_id"),
    "checklists.ChecklistTask": ("checklists.Checklist", "checklist_id"),
}

MODEL_MODULES = {
    "assets.Configuration": "configurations",
    "assets.Contact": "contacts",
    "assets.Document": "documents",
    "assets.Domain": "domains",
    "assets.SslCertificate": "ssl",
    "assets.FlexibleAsset": "assets",
    "assets.FlexibleAssetType": "asset-types",
    "core.Organization": "organizations",
    "core.Location": "locations",
    "assets.Template": "templates",
    "vault.VaultItem": "passwords",
    "checklists.Checklist": "checklists",
}
MODULE_LABELS = {
    "configurations": "Configuration",
    "contacts": "Contact",
    "documents": "Document",
    "domains": "Domain",
    "ssl": "SSL certificate",
    "assets": "Asset",
    "asset-types": "Asset type",
    "organizations": "Organization",
    "locations": "Location",
    "templates": "Template",
    "passwords": "Password",
    "checklists": "Checklist",
}
SEARCH_MODULES = set(MODULE_LABELS)


def _organization_id(obj):
    if obj._meta.label == "core.Organization":
        return obj.pk
    return getattr(obj, "organization_id", None)


def reindex_object(obj):
    """Upsert one object into the search index. Never raises into the caller."""
    builder = BUILDERS.get(obj._meta.label)
    if builder is None:
        return None
    try:
        data = builder(obj)
        title = (data.get("title") or "").strip()[:255]
        subtitle = (data.get("subtitle") or "").strip()[:255]
        body = (data.get("body") or "").strip()[:MAX_BODY]
        doc, _ = SearchDocument.objects.update_or_create(
            object_type=obj._meta.label,
            object_id=obj.pk,
            defaults={
                "organization_id": _organization_id(obj),
                "module": data["module"],
                "label": data["label"],
                "title": title,
                "subtitle": subtitle,
                "body": body,
            },
        )
        vector = (
            SearchVector(Value(title), weight="A", config="simple")
            + SearchVector(Value(subtitle), weight="B", config="simple")
            + SearchVector(Value(body), weight="C", config="simple")
        )
        SearchDocument.objects.filter(pk=doc.pk).update(search_vector=vector)
        return doc
    except Exception:  # noqa: BLE001 - indexing must never break a save
        logger.exception("search reindex failed for %s pk=%s", obj._meta.label, getattr(obj, "pk", None))
        return None


def reindex_by_label(label: str, pk: int):
    model = apps.get_model(label)
    try:
        obj = model.objects.get(pk=pk)
    except model.DoesNotExist:
        remove_object(label, pk)
        return None
    return reindex_object(obj)


def remove_object(label: str, pk: int):
    SearchDocument.objects.filter(object_type=label, object_id=pk).delete()


def reindex_queryset(queryset, batch_size: int = 500) -> int:
    count = 0
    for obj in queryset.iterator(chunk_size=batch_size):
        if reindex_object(obj):
            count += 1
    return count


def rebuild_search_index():
    """Nightly drift repair (bulk writes bypass model signals)."""
    from django.core.management import call_command

    call_command("search_reindex", verbosity=0)

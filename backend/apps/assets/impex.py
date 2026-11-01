"""CSV import/export for core asset modules.

Export: GET /api/impex/export/?module=configurations&organization=1
Import: POST /api/impex/import/  multipart: file, module, organization, dry_run
"""

import csv
import io

from django.db import transaction
from django.http import HttpResponse

from apps.assets.models import (
    Configuration,
    ConfigurationType,
    Contact,
    Domain,
    FlexibleAsset,
    FlexibleAssetField,
    FlexibleAssetType,
    SslCertificate,
)
from apps.assets.os_catalog import FAMILY_LABELS, parse_os, resolve_family

MODULES = ("configurations", "contacts", "domains", "ssl-certificates", "documents", "flexible-assets", "locations")

BOOL_FIELDS = {"auto_renew", "lock_enabled", "visibility", "is_primary"}
DATE_FIELDS = {"purchase_date", "warranty_expires", "installed", "expiration_date", "installation_date"}
REQUIRED_HEADERS = {"configurations": {"hostname"}}


def _headers(module, org):
    if module == "configurations":
        return ["hostname", "display_name", "type", "operating_system", "os_family", "os_version",
                "os_notes", "serial_number", "asset_tag", "model", "manufacturer", "position",
                "installed_by", "installed", "purchased_by", "purchase_date", "warranty_expires",
                "username", "password_ref", "status", "contact", "notes"]
    if module == "contacts":
        return ["first_name", "last_name", "title", "email", "phone", "mobile", "notes"]
    if module == "domains":
        return ["domain", "registrar", "register_nameserver", "expiration_date",
                "auto_renew", "lock_enabled", "notes"]
    if module == "ssl-certificates":
        return ["common_name", "issuer", "subject_alternative_names", "key_size",
                "signature_algorithm", "expiration_date", "installation_date", "notes"]
    if module == "documents":
        return ["title", "body", "folder", "visibility"]
    if module == "flexible-assets":
        keys = []
        for f in FlexibleAssetField.objects.filter(organization=org).order_by("order", "id"):
            if f.key not in keys:
                keys.append(f.key)
        return ["name", "type", *keys]
    if module == "locations":
        return ["name", "address1", "address2", "city", "state", "postal_code",
                "country", "is_primary", "notes"]
    raise ValueError(f"Unknown module: {module}")


def export(module, org):
    from apps.assets.models import Document

    headers = _headers(module, org)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(headers)

    if module == "configurations":
        rows = Configuration.objects.filter(organization=org, archived=False).select_related("configuration_type", "contact")
        for c in rows:
            row = []
            for h in headers:
                if h == "type":
                    row.append(c.configuration_type.name if c.configuration_type else "")
                elif h == "contact":
                    row.append(c.contact.full_name if c.contact else "")
                elif h == "os_family":
                    row.append(FAMILY_LABELS.get(c.os_family, c.os_family))
                elif h == "installed":
                    row.append(c.installed_at or "")
                else:
                    row.append(getattr(c, h))
            w.writerow(row)
    elif module == "contacts":
        for c in Contact.objects.filter(organization=org, archived=False):
            w.writerow([getattr(c, h) for h in headers])
    elif module == "domains":
        for d in Domain.objects.filter(organization=org, archived=False):
            w.writerow([_bool(getattr(d, h)) if h in BOOL_FIELDS else getattr(d, h) for h in headers])
    elif module == "ssl-certificates":
        for s in SslCertificate.objects.filter(organization=org, archived=False):
            w.writerow([getattr(s, h) for h in headers])
    elif module == "documents":
        for d in Document.objects.filter(organization=org, archived=False).select_related("folder"):
            w.writerow([d.title, d.body, d.folder.name if d.folder else "", d.visibility])
    elif module == "flexible-assets":
        for a in FlexibleAsset.objects.filter(organization=org, archived=False).select_related("asset_type"):
            w.writerow([a.name, a.asset_type.name] + [a.values.get(h, "") for h in headers[2:]])
    elif module == "locations":
        from apps.core.models import Location

        for loc in Location.objects.filter(organization=org, archived=False):
            w.writerow([_bool(getattr(loc, h)) if h in BOOL_FIELDS else getattr(loc, h) for h in headers])

    resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
    resp["Content-Disposition"] = f'attachment; filename="it-adhesive-{module}.csv"'
    return resp


def _bool(v):
    return "true" if v else "false"


def _parse_bool(v):
    return str(v).strip().lower() in ("true", "1", "yes", "y", "on")


def import_csv(module, org, user, file, dry_run=False):
    """Returns (created, updated, rows) where rows is a per-row report."""
    from apps.core.models import Organization

    if not isinstance(org, Organization):
        org = Organization.objects.get(pk=org)
    raw = file.read().decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(raw))
    expected = set(_headers(module, org))
    required = REQUIRED_HEADERS.get(module, expected)
    missing = required - set(reader.fieldnames or [])
    if missing:
        return 0, 0, [{"row": 1, "status": "error", "message": f"Missing columns: {', '.join(sorted(missing))}"}]

    created, updated = 0, 0
    rows = []

    def handle(idx, row):
        nonlocal created, updated
        fn = _HANDLERS[module]
        try:
            action = fn(org, user, row, dry_run)
            if action == "created":
                created += 1
            elif action == "updated":
                updated += 1
            rows.append({"row": idx, "status": action, "name": _row_name(module, row)})
        except Exception as e:  # noqa: BLE001 — row-level errors become report entries
            rows.append({"row": idx, "status": "error", "name": _row_name(module, row), "message": str(e)})

    if dry_run:
        # Run every row inside one transaction, then roll it all back.
        try:
            with transaction.atomic():
                for i, row in enumerate(reader, start=2):
                    handle(i, row)
                raise _Rollback
        except _Rollback:
            pass
    else:
        for i, row in enumerate(reader, start=2):
            handle(i, row)
    return created, updated, rows


class _Rollback(Exception):
    pass


def _row_name(module, row):
    return row.get("hostname") or row.get("domain") or row.get("common_name") or row.get("name") or row.get("title") or row.get("email") or ""


def _clean(module, row):
    out = {}
    for k, v in row.items():
        if k is None:
            continue
        v = (v or "").strip()
        if k in BOOL_FIELDS:
            out[k] = _parse_bool(v) if v else False
        elif k in DATE_FIELDS:
            out[k] = v or None  # date columns are nullable
        else:
            out[k] = v  # text columns use "" (NOT NULL with blank default)
    return out


def _imp_configuration(org, user, row, dry_run):
    data = _clean("configurations", row)
    type_name = data.pop("type", None)
    contact_name = data.pop("contact", None)
    hostname = data.pop("hostname")
    if not hostname:
        raise ValueError("hostname is required")

    installed = data.pop("installed", None)
    family_raw = (data.pop("os_family", "") or "").strip()
    version = (data.pop("os_version", "") or "").strip()
    family = resolve_family(family_raw) if family_raw else ""
    if family:
        data["os_family"] = family
        data["os_version"] = version
        data.pop("operating_system", None)  # composed by Configuration.save()
    else:
        data["os_family"] = ""
        data["os_version"] = version
        if family_raw:
            # Unknown family label: keep it as the free-text OS name.
            data["operating_system"] = f"{family_raw} {version}".strip()
        elif not data.get("os_version"):
            parsed_family, parsed_version = parse_os(data.get("operating_system") or "")
            if parsed_family:
                data["os_family"] = parsed_family
                data["os_version"] = parsed_version
                data.pop("operating_system", None)

    if installed is not None:
        data["installed_at"] = installed or None

    # Ignore unknown CSV columns instead of passing them to the model.
    allowed = {f.name for f in Configuration._meta.fields}
    data = {k: v for k, v in data.items() if k in allowed}

    ctype = None
    if type_name:
        ctype, _ = ConfigurationType.objects.get_or_create(organization=org, name=type_name)
    contact = _find_contact(org, contact_name) if contact_name else None
    obj = Configuration.objects.filter(organization=org, hostname=hostname).first()
    if obj:
        for k, v in data.items():
            setattr(obj, k, v)
        if ctype:
            obj.configuration_type = ctype
        obj.contact = contact
        obj.save()
        return "updated"
    Configuration.objects.create(
        organization=org, hostname=hostname, configuration_type=ctype, contact=contact, created_by=user, **data
    )
    return "created"


def _find_contact(org, name):
    """Resolve a contact by 'First Last' or email; returns None when not found."""
    name = (name or "").strip()
    if not name:
        return None
    if "@" in name:
        existing = Contact.objects.filter(organization=org, email__iexact=name).first()
        if existing:
            return existing
    first, _, last = name.partition(" ")
    return Contact.objects.filter(organization=org, first_name__iexact=first, last_name__iexact=last).first()


def _imp_contact(org, user, row, dry_run):
    data = _clean("contacts", row)
    if not data.get("first_name"):
        raise ValueError("first_name is required")
    email = data.get("email")
    obj = None
    if email:
        obj = Contact.objects.filter(organization=org, email=email).first()
    if not obj:
        obj = Contact.objects.filter(
            organization=org, first_name=data["first_name"], last_name=data.get("last_name") or ""
        ).first()
    if obj:
        for k, v in data.items():
            setattr(obj, k, v)
        obj.save()
        return "updated"
    Contact.objects.create(organization=org, **data)
    return "created"


def _imp_domain(org, user, row, dry_run):
    data = _clean("domains", row)
    name = data.pop("domain", None)
    if not name:
        raise ValueError("domain is required")
    obj, created = Domain.objects.update_or_create(domain=name, defaults={"organization": org, **data})
    return "created" if created else "updated"


def _imp_ssl(org, user, row, dry_run):
    data = _clean("ssl-certificates", row)
    cn = data.pop("common_name", None)
    if not cn:
        raise ValueError("common_name is required")
    obj, created = SslCertificate.objects.update_or_create(
        organization=org, common_name=cn, defaults=data
    )
    return "created" if created else "updated"


def _imp_document(org, user, row, dry_run):
    from apps.assets.models import Document, DocumentFolder

    data = _clean("documents", row)
    title = data.pop("title", None)
    if not title:
        raise ValueError("title is required")
    folder_name = data.pop("folder", None)
    body = data.pop("body", None) or ""
    visibility = data.pop("visibility", None) or "internal"
    folder = None
    if folder_name:
        folder, _ = DocumentFolder.objects.get_or_create(organization=org, name=folder_name)
    obj, created = Document.objects.update_or_create(
        organization=org, title=title,
        defaults={"body": body, "folder": folder, "visibility": visibility,
                  "created_by": user, "updated_by": user},
    )
    return "created" if created else "updated"


def _imp_location(org, user, row, dry_run):
    from apps.core.models import Location

    data = _clean("locations", row)
    name = data.pop("name", None)
    if not name:
        raise ValueError("name is required")
    obj, created = Location.objects.update_or_create(
        organization=org, name=name, defaults=data
    )
    return "created" if created else "updated"


def _imp_flexible(org, user, row, dry_run):
    name = (row.get("name") or "").strip()
    type_name = (row.get("type") or "").strip()
    if not name or not type_name:
        raise ValueError("name and type are required")
    atype = FlexibleAssetType.objects.filter(organization=org, name=type_name).first()
    if not atype:
        raise ValueError(f"Unknown asset type '{type_name}' — create the type first")
    fields = {f.key: f for f in atype.fields.all()}
    values = {}
    for k, v in row.items():
        if k in ("name", "type") or k is None:
            continue
        v = (v or "").strip()
        f = fields.get(k)
        if not f:
            continue  # ignore unknown columns
        if f.field_type == "boolean":
            values[k] = _parse_bool(v)
        else:
            values[k] = v or None
    required = [f.label for f in atype.fields.all() if f.required and not values.get(f.key)]
    if required:
        raise ValueError(f"Missing required fields: {', '.join(required)}")
    obj, created = FlexibleAsset.objects.update_or_create(
        organization=org, asset_type=atype, name=name,
        defaults={"values": values, "updated_by": user},
    )
    return "created" if created else "updated"


_HANDLERS = {
    "configurations": _imp_configuration,
    "contacts": _imp_contact,
    "domains": _imp_domain,
    "ssl-certificates": _imp_ssl,
    "documents": _imp_document,
    "flexible-assets": _imp_flexible,
    "locations": _imp_location,
}

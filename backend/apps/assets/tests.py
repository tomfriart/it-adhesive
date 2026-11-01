import csv
import io

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.assets.models import FlexibleAssetField, FlexibleAssetType, Template
from apps.assets.views import SYSTEM_TEMPLATES, ensure_system_templates
from apps.core.models import Organization


def make_user(email, role="administrator", **kw):
    return User.objects.create(username=email, email=email, role=role, **kw)


def make_org(name="Acme", slug="acme"):
    return Organization.objects.create(name=name, slug=slug)


class TemplateSerializerTests(TestCase):
    def setUp(self):
        self.org = make_org()

    def test_document_template_requires_body(self):
        from apps.assets.serializers import TemplateSerializer

        s = TemplateSerializer(data={"organization": self.org.pk, "kind": "document", "name": "T", "body": "   "})
        self.assertFalse(s.is_valid())
        self.assertIn("body", s.errors)

    def test_asset_type_template_requires_fields(self):
        from apps.assets.serializers import TemplateSerializer

        s = TemplateSerializer(data={"organization": self.org.pk, "kind": "asset_type", "name": "T", "data": {"fields": []}})
        self.assertFalse(s.is_valid())
        self.assertIn("data", s.errors)

    def test_asset_type_template_rejects_duplicate_keys(self):
        from apps.assets.serializers import TemplateSerializer

        s = TemplateSerializer(data={
            "organization": self.org.pk, "kind": "asset_type", "name": "T",
            "data": {"fields": [
                {"label": "A", "key": "k", "field_type": "text"},
                {"label": "B", "key": "k", "field_type": "text"},
            ]},
        })
        self.assertFalse(s.is_valid())
        self.assertIn("data", s.errors)

    def test_valid_document_template(self):
        from apps.assets.serializers import TemplateSerializer

        s = TemplateSerializer(data={"organization": self.org.pk, "kind": "document", "name": "T", "body": "<p>x</p>"})
        self.assertTrue(s.is_valid(), s.errors)


class FlexibleAssetFieldTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("admin@t.local"))
        self.org = make_org()
        self.atype = FlexibleAssetType.objects.create(organization=self.org, name="Firewall")

    def test_duplicate_key_rejected(self):
        FlexibleAssetField.objects.create(
            asset_type=self.atype, organization=self.org, label="A", key="mgmt_ip", field_type="ip"
        )
        r = self.client.post(
            f"/api/asset-types/{self.atype.pk}/fields/",
            {"label": "B", "key": "mgmt_ip", "field_type": "text", "order": 1},
            format="json",
        )
        self.assertEqual(r.status_code, 400)

    def test_field_created(self):
        r = self.client.post(
            f"/api/asset-types/{self.atype.pk}/fields/",
            {"label": "Model", "key": "model", "field_type": "text"},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)


class SystemTemplateGuardTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = make_user("admin@t.local")
        self.client.force_authenticate(self.admin)
        self.org = make_org()
        ensure_system_templates()
        self.system_tpl = Template.objects.filter(is_system=True, kind="document").first()

    def test_admin_can_edit_system_template(self):
        r = self.client.patch(f"/api/templates/{self.system_tpl.pk}/", {"name": "Customized"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.system_tpl.refresh_from_db()
        self.assertEqual(self.system_tpl.name, "Customized")
        self.assertTrue(self.system_tpl.is_system)
        self.assertIsNone(self.system_tpl.organization)

    def test_non_admin_cannot_edit_system_template(self):
        self.client.force_authenticate(make_user("editor@t.local", "editor"))
        r = self.client.patch(f"/api/templates/{self.system_tpl.pk}/", {"name": "Nope"}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_system_template_cannot_be_deleted(self):
        r = self.client.delete(f"/api/templates/{self.system_tpl.pk}/")
        self.assertEqual(r.status_code, 403)

    def test_renaming_system_template_does_not_reseed(self):
        self.system_tpl.name = "Renamed"
        self.system_tpl.save()
        ensure_system_templates()
        self.assertEqual(Template.objects.filter(is_system=True).count(), len(SYSTEM_TEMPLATES))
        self.assertEqual(
            Template.objects.filter(system_key="server_build_documentation").count(), 1
        )
        self.assertEqual(Template.objects.filter(name="Server Build Documentation").count(), 0)

    def test_instantiate_system_template_with_organization_succeeds(self):
        """Regression: the POST body carries an org, but the system template
        (organization=None) must still be found."""
        r = self.client.post(
            f"/api/templates/{self.system_tpl.pk}/instantiate/",
            {"organization": self.org.pk, "title": "Doc from template"},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["title"], "Doc from template")

    def test_instantiate_document_template_into_folder(self):
        from apps.assets.models import DocumentFolder

        folder = DocumentFolder.objects.create(organization=self.org, name="Ops")
        r = self.client.post(
            f"/api/templates/{self.system_tpl.pk}/instantiate/",
            {"organization": self.org.pk, "title": "Filed", "folder": folder.pk},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["folder"], folder.pk)


class ConfigurationStatusContactTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("configadmin@t.local"))
        self.org = make_org("Status Org", "status-org")

    def test_create_with_status_and_contact(self):
        from apps.assets.models import Contact

        contact = Contact.objects.create(organization=self.org, first_name="Ada", last_name="Lovelace")
        r = self.client.post(
            "/api/configurations/",
            {
                "organization": self.org.pk,
                "hostname": "srv1",
                "status": "in_repair",
                "contact": contact.pk,
            },
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["status"], "in_repair")
        self.assertEqual(r.data["contact"], contact.pk)
        self.assertEqual(r.data["contact_name"], "Ada Lovelace")

    def test_list_exposes_status_and_contact_name(self):
        from apps.assets.models import Configuration, Contact

        contact = Contact.objects.create(organization=self.org, first_name="Grace", last_name="Hopper")
        Configuration.objects.create(organization=self.org, hostname="srv2", status="retired", contact=contact)
        r = self.client.get(f"/api/configurations/?organization={self.org.pk}")
        rows = r.data["results"] if isinstance(r.data, dict) else r.data
        row = next(x for x in rows if x["hostname"] == "srv2")
        self.assertEqual(row["status"], "retired")
        self.assertEqual(row["contact_name"], "Grace Hopper")

    def test_default_status_is_active(self):
        from apps.assets.models import Configuration

        c = Configuration.objects.create(organization=self.org, hostname="srv3")
        self.assertEqual(c.status, "active")


class ConfigurationOsVersionTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("osadmin@t.local"))
        self.org = make_org("OS Org", "os-org")

    def test_create_composes_operating_system(self):
        r = self.client.post(
            "/api/configurations/",
            {
                "organization": self.org.pk,
                "hostname": "os-srv1",
                "os_family": "ubuntu",
                "os_version": "24.04 LTS",
            },
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["os_family"], "ubuntu")
        self.assertEqual(r.data["os_version"], "24.04 LTS")
        self.assertEqual(r.data["operating_system"], "Ubuntu 24.04 LTS")

    def test_legacy_operating_system_is_parsed(self):
        r = self.client.post(
            "/api/configurations/",
            {"organization": self.org.pk, "hostname": "os-srv2", "operating_system": "Debian 12"},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["os_family"], "debian")
        self.assertEqual(r.data["os_version"], "12")
        self.assertEqual(r.data["operating_system"], "Debian 12")

    def test_list_exposes_extended_fields_and_primary_mac(self):
        from apps.assets.models import Configuration, ConfigurationInterface

        c = Configuration.objects.create(
            organization=self.org,
            hostname="os-srv3",
            display_name="Primary Server",
            serial_number="SN-3",
            position="Rack 2, U14",
            installed_by="Ada",
            purchased_by="Grace",
            os_notes="Patch weekly",
        )
        ConfigurationInterface.objects.create(configuration=c, name="eth0", ip_address="10.0.0.5", mac_address="aa:bb:cc:dd:ee:01", position=0)
        ConfigurationInterface.objects.create(configuration=c, name="eth1", ip_address="10.0.0.6", mac_address="aa:bb:cc:dd:ee:02", position=1)
        r = self.client.get(f"/api/configurations/?organization={self.org.pk}")
        rows = r.data["results"] if isinstance(r.data, dict) else r.data
        row = next(x for x in rows if x["hostname"] == "os-srv3")
        self.assertEqual(row["name"], "Primary Server")
        self.assertEqual(row["primary_ip"], "10.0.0.5")
        self.assertEqual(row["primary_mac"], "aa:bb:cc:dd:ee:01")
        self.assertEqual(row["position"], "Rack 2, U14")
        self.assertEqual(row["installed_by"], "Ada")
        self.assertEqual(row["purchased_by"], "Grace")
        self.assertEqual(row["os_notes"], "Patch weekly")

    def test_catalog_lists_seeds_and_accepts_custom_versions(self):
        from apps.assets.models import OperatingSystemVersion

        r = self.client.get(f"/api/os-versions/?organization={self.org.pk}&family=ubuntu")
        self.assertEqual(r.status_code, 200, r.data)
        versions = [v["version"] for v in r.data]
        self.assertIn("24.04 LTS", versions)
        self.assertTrue(all(v["is_system"] for v in r.data))

        r = self.client.post(
            "/api/os-versions/",
            {"organization": self.org.pk, "family": "ubuntu", "version": "99.9"},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        custom = OperatingSystemVersion.objects.get(pk=r.data["id"])
        self.assertFalse(custom.is_system)
        self.assertEqual(custom.organization_id, self.org.pk)

        r = self.client.post(
            "/api/os-versions/",
            {"organization": self.org.pk, "family": "ubuntu", "version": "99.9"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)

        r = self.client.delete(f"/api/os-versions/{custom.pk}/")
        self.assertEqual(r.status_code, 204)

    def test_system_versions_cannot_be_deleted(self):
        from apps.assets.models import OperatingSystemVersion
        from apps.assets.os_catalog import ensure_system_os_versions

        ensure_system_os_versions()
        system = OperatingSystemVersion.objects.filter(organization__isnull=True, family="ubuntu").first()
        r = self.client.delete(f"/api/os-versions/{system.pk}/")
        self.assertEqual(r.status_code, 403)

    def test_os_families_endpoint(self):
        r = self.client.get("/api/os-families/")
        self.assertEqual(r.status_code, 200)
        slugs = [f["slug"] for f in r.data]
        self.assertIn("ubuntu", slugs)
        self.assertIn("windows", slugs)


class ConfigurationImpexTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(make_user("impexadmin@t.local"))
        self.org = make_org("Impex Org", "impex-org")

    @staticmethod
    def _csv(text, name="configs.csv"):
        return SimpleUploadedFile(name, text.encode("utf-8"), content_type="text/csv")

    def test_export_includes_os_and_asset_fields_and_round_trips(self):
        from apps.assets.models import Configuration

        Configuration.objects.create(
            organization=self.org,
            hostname="imp-srv1",
            display_name="Imported Server",
            os_family="ubuntu",
            os_version="24.04 LTS",
            os_notes="LTS only",
            serial_number="SN-IMP",
            position="Rack 1, U2",
            installed_by="Ada",
            purchased_by="Grace",
            installed_at="2024-01-02",
            purchase_date="2023-12-01",
        )
        r = self.client.get(f"/api/impex/export/?module=configurations&organization={self.org.pk}")
        self.assertEqual(r.status_code, 200)
        text = r.content.decode("utf-8-sig")
        reader = csv.DictReader(io.StringIO(text))
        self.assertIn("os_family", reader.fieldnames)
        self.assertIn("installed", reader.fieldnames)
        exported = next(reader)
        self.assertEqual(exported["os_family"], "Ubuntu")
        self.assertEqual(exported["os_version"], "24.04 LTS")
        self.assertEqual(exported["os_notes"], "LTS only")
        self.assertEqual(exported["position"], "Rack 1, U2")
        self.assertEqual(exported["installed"], "2024-01-02")

        org2 = make_org("Impex Org 2", "impex-org-2")
        r = self.client.post(
            "/api/impex/import/",
            {"module": "configurations", "organization": org2.pk, "file": self._csv(text)},
            format="multipart",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["created"], 1, r.data)
        c = Configuration.objects.get(organization=org2, hostname="imp-srv1")
        self.assertEqual(c.display_name, "Imported Server")
        self.assertEqual(c.os_family, "ubuntu")
        self.assertEqual(c.os_version, "24.04 LTS")
        self.assertEqual(c.operating_system, "Ubuntu 24.04 LTS")
        self.assertEqual(c.os_notes, "LTS only")
        self.assertEqual(c.position, "Rack 1, U2")
        self.assertEqual(str(c.installed_at), "2024-01-02")
        self.assertEqual(c.purchased_by, "Grace")

    def test_import_hostname_only(self):
        r = self.client.post(
            "/api/impex/import/",
            {"module": "configurations", "organization": self.org.pk, "file": self._csv("hostname\nimp-legacy\n")},
            format="multipart",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["created"], 1, r.data)

    def test_import_parses_legacy_operating_system(self):
        from apps.assets.models import Configuration

        r = self.client.post(
            "/api/impex/import/",
            {
                "module": "configurations",
                "organization": self.org.pk,
                "file": self._csv("hostname,operating_system\nimp-legacy-os,Debian 12\n"),
            },
            format="multipart",
        )
        self.assertEqual(r.status_code, 200, r.data)
        c = Configuration.objects.get(organization=self.org, hostname="imp-legacy-os")
        self.assertEqual(c.os_family, "debian")
        self.assertEqual(c.os_version, "12")
        self.assertEqual(c.operating_system, "Debian 12")


class DocumentVersionAttachmentTests(TestCase):
    def setUp(self):
        from django.contrib.contenttypes.models import ContentType

        from apps.assets.models import Attachment, Document

        self.client = APIClient()
        self.user = make_user("doc-admin@t.local")
        self.client.force_authenticate(self.user)
        self.org = make_org("Doc Org", "doc-org")
        self.doc = Document.objects.create(
            organization=self.org,
            title="Versioned doc",
            body="<p>old</p>",
            created_by=self.user,
        )
        self.ct = ContentType.objects.get_for_model(Document)
        self.data = b"original bytes"
        self.attachment = Attachment.objects.create(
            organization=self.org,
            content_type=self.ct,
            object_id=self.doc.pk,
            filename="original.txt",
            mime_type="text/plain",
            size=len(self.data),
            sha256=Attachment.compute_hash(self.data),
            data=self.data,
            uploaded_by=self.user,
        )
        self.doc.body = f'<p>old</p><img src="/api/attachments/{self.attachment.pk}/view/">'
        self.doc.save(update_fields=["body"])

    def _publish(self, body):
        return self.client.post(
            f"/api/documents/{self.doc.pk}/publish/",
            {"title": self.doc.title, "body": body},
            format="json",
        )

    def _version(self, version_id):
        r = self.client.get(f"/api/documents/{self.doc.pk}/versions/{version_id}/")
        self.assertEqual(r.status_code, 200, r.data)
        return r.data

    def test_publish_snapshots_files_and_rewrites_inline_preview_urls(self):
        r = self._publish("<p>new</p>")
        self.assertEqual(r.status_code, 200, r.data)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.version, 2)

        version = self._version(self._version_id(1))
        self.assertTrue(version["attachments_snapshotted"])
        self.assertEqual(len(version["attachments"]), 1)
        snap = version["attachments"][0]
        self.assertEqual(snap["filename"], "original.txt")
        self.assertEqual(
            version["body"],
            f'<p>old</p><img src="/api/documents/{self.doc.pk}/versions/{version["id"]}/attachments/{snap["id"]}/view/">',
        )

        download = self.client.get(
            f"/api/documents/{self.doc.pk}/versions/{version['id']}/attachments/{snap['id']}/download/"
        )
        self.assertEqual(download.status_code, 200)
        self.assertEqual(b"".join(download.streaming_content), self.data)

    def test_snapshot_keeps_inline_images_referenced_by_the_version(self):
        from apps.assets.models import Attachment

        inline = Attachment.objects.create(
            organization=self.org,
            content_type=self.ct,
            object_id=self.doc.pk,
            filename="inline.png",
            mime_type="image/png",
            size=4,
            sha256=Attachment.compute_hash(b"\x89PNG"),
            data=b"\x89PNG",
            is_inline=True,
            uploaded_by=self.user,
        )
        self.doc.body += f'<img src="/api/attachments/{inline.pk}/view/">'
        self.doc.save(update_fields=["body"])
        self.assertEqual(self._publish("<p>new</p>").status_code, 200)
        version = self._version(self._version_id(1))
        names = {a["filename"] for a in version["attachments"]}
        self.assertEqual(names, {"original.txt", "inline.png"})
        self.assertIn(f"/versions/{version['id']}/attachments/", version["body"])

    def test_snapshot_ignores_unreferenced_draft_inline_images(self):
        from apps.assets.models import Attachment

        Attachment.objects.create(
            organization=self.org,
            content_type=self.ct,
            object_id=self.doc.pk,
            filename="draft-only.png",
            mime_type="image/png",
            size=4,
            sha256=Attachment.compute_hash(b"draft"),
            data=b"draft",
            is_inline=True,
            uploaded_by=self.user,
        )
        self.assertEqual(self._publish("<p>new</p>").status_code, 200)
        version = self._version(self._version_id(1))
        names = {a["filename"] for a in version["attachments"]}
        self.assertEqual(names, {"original.txt"})

    def test_snapshot_survives_live_attachment_deletion(self):
        self.assertEqual(self._publish("<p>new</p>").status_code, 200)
        version = self._version(self._version_id(1))
        snap = version["attachments"][0]
        self.attachment.delete()
        download = self.client.get(
            f"/api/documents/{self.doc.pk}/versions/{version['id']}/attachments/{snap['id']}/download/"
        )
        self.assertEqual(download.status_code, 200)
        self.assertEqual(b"".join(download.streaming_content), self.data)

    def test_rollback_restores_attachments_and_remaps_inline_urls(self):
        self.assertEqual(self._publish("<p>new</p>").status_code, 200)
        version = self._version(self._version_id(1))
        old_id = self.attachment.pk
        self.attachment.delete()

        r = self.client.post(f"/api/documents/{self.doc.pk}/rollback/{version['id']}/", {}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.doc.refresh_from_db()

        from apps.assets.models import Attachment

        restored = Attachment.objects.get(
            content_type=self.ct, object_id=self.doc.pk, filename="original.txt"
        )
        self.assertNotEqual(restored.pk, old_id)
        self.assertEqual(bytes(restored.payload()), self.data)
        self.assertIn(f"/api/attachments/{restored.pk}/view/", self.doc.body)
        self.assertNotIn(f"/api/attachments/{old_id}/view/", self.doc.body)

    def test_legacy_version_without_snapshot_leaves_attachments_alone(self):
        from apps.assets.models import Attachment, DocumentVersion

        self.doc.version = 2
        self.doc.body = "<p>current</p>"
        self.doc.save(update_fields=["version", "body"])
        legacy = DocumentVersion.objects.create(
            document=self.doc,
            version=1,
            title=self.doc.title,
            body="<p>legacy</p>",
            created_by=self.user,
        )
        r = self.client.post(f"/api/documents/{self.doc.pk}/rollback/{legacy.pk}/", {}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(Attachment.objects.filter(object_id=self.doc.pk).count(), 1)

    def _upload(self, name, data, *, inline=False, document=None):
        document = document or self.doc
        payload = {
            "file": SimpleUploadedFile(name, data, content_type="text/plain"),
            "content_type": "assets.document",
            "object_id": document.pk,
        }
        if inline:
            payload["is_inline"] = "true"
        return self.client.post("/api/attachments/", payload, format="multipart")

    def test_file_upload_creates_version_and_preserves_previous_files(self):
        from apps.assets.models import Attachment, DocumentVersion

        r = self._upload("new.txt", b"new bytes")
        self.assertEqual(r.status_code, 201, r.data)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.version, 2)

        snapshot = DocumentVersion.objects.get(document=self.doc, version=1)
        self.assertTrue(snapshot.attachments_snapshotted)
        self.assertEqual(
            list(snapshot.attachments.values_list("filename", flat=True)),
            ["original.txt"],
        )
        live = set(
            Attachment.objects.filter(object_id=self.doc.pk).values_list("filename", flat=True)
        )
        self.assertEqual(live, {"original.txt", "new.txt"})

    def test_file_delete_creates_version_with_the_deleted_file(self):
        from apps.assets.models import Attachment, DocumentVersion

        r = self.client.delete(f"/api/attachments/{self.attachment.pk}/")
        self.assertEqual(r.status_code, 204, r.data)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.version, 2)
        self.assertFalse(Attachment.objects.filter(pk=self.attachment.pk).exists())

        snapshot = DocumentVersion.objects.get(document=self.doc, version=1)
        self.assertEqual(
            list(snapshot.attachments.values_list("filename", flat=True)),
            ["original.txt"],
        )
        snap = snapshot.attachments.get()
        download = self.client.get(
            f"/api/documents/{self.doc.pk}/versions/{snapshot.pk}/attachments/{snap.pk}/download/"
        )
        self.assertEqual(download.status_code, 200)
        self.assertEqual(b"".join(download.streaming_content), self.data)

    def test_initial_upload_on_new_uploaded_document_stays_v1(self):
        from apps.assets.models import Document, DocumentVersion

        doc = Document.objects.create(
            organization=self.org,
            title="Fresh upload",
            body="<p></p>",
            is_uploaded=True,
            created_by=self.user,
        )
        r = self._upload("fresh.txt", b"fresh bytes", document=doc)
        self.assertEqual(r.status_code, 201, r.data)
        doc.refresh_from_db()
        self.assertEqual(doc.version, 1)
        self.assertFalse(DocumentVersion.objects.filter(document=doc).exists())

    def test_inline_upload_does_not_create_version(self):
        from apps.assets.models import DocumentVersion

        r = self._upload("inline.png", b"inline bytes", inline=True)
        self.assertEqual(r.status_code, 201, r.data)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.version, 1)
        self.assertFalse(DocumentVersion.objects.filter(document=self.doc).exists())

    def test_reuploading_existing_file_does_not_create_version(self):
        from apps.assets.models import DocumentVersion

        r = self._upload("duplicate.txt", self.data)
        self.assertEqual(r.status_code, 200, r.data)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.version, 1)
        self.assertFalse(DocumentVersion.objects.filter(document=self.doc).exists())

    def _version_id(self, number):
        r = self.client.get(f"/api/documents/{self.doc.pk}/versions/")
        self.assertEqual(r.status_code, 200)
        return next(v["id"] for v in r.data if v["version"] == number)


class PaginationOrderingTests(TestCase):
    def setUp(self):
        from apps.assets.models import Configuration

        self.client = APIClient()
        self.client.force_authenticate(make_user("admin@t.local"))
        self.org = make_org("Paged", "paged")
        for host, display in (("c1", "Zulu"), ("c2", "Alpha"), ("c3", "")):
            Configuration.objects.create(organization=self.org, hostname=host, display_name=display)

    def test_list_is_array_without_pagination_params(self):
        r = self.client.get(f"/api/configurations/?organization={self.org.pk}")
        self.assertEqual(r.status_code, 200)
        self.assertIsInstance(r.json(), list)

    def test_opt_in_pagination_shape(self):
        r = self.client.get(f"/api/configurations/?organization={self.org.pk}&limit=2&offset=0")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["count"], 3)
        self.assertEqual(len(body["results"]), 2)
        self.assertIsNotNone(body["next"])
        self.assertIsNone(body["previous"])

        r2 = self.client.get(f"/api/configurations/?organization={self.org.pk}&limit=2&offset=2")
        self.assertEqual(len(r2.json()["results"]), 1)
        self.assertIsNotNone(r2.json()["previous"])

    def test_name_ordering_uses_display_name_then_hostname(self):
        r = self.client.get(f"/api/configurations/?organization={self.org.pk}&ordering=name")
        names = [row["name"] for row in r.json()]
        self.assertEqual(names, ["Alpha", "c3", "Zulu"])

        r = self.client.get(f"/api/configurations/?organization={self.org.pk}&ordering=-name")
        names = [row["name"] for row in r.json()]
        self.assertEqual(names, ["Zulu", "c3", "Alpha"])

    def test_invalid_ordering_is_rejected(self):
        r = self.client.get(f"/api/configurations/?organization={self.org.pk}&ordering=password")
        self.assertEqual(r.status_code, 400)

    def test_primary_ip_ordering(self):
        from apps.assets.models import Configuration, ConfigurationInterface

        cfg = Configuration.objects.get(hostname="c1")
        ConfigurationInterface.objects.create(configuration=cfg, ip_address="10.0.0.2")
        r = self.client.get(f"/api/configurations/?organization={self.org.pk}&ordering=primary_ip")
        self.assertEqual(r.status_code, 200)


class ContactFilterPaginationTests(TestCase):
    def setUp(self):
        from apps.assets.models import Contact

        self.client = APIClient()
        self.client.force_authenticate(make_user("admin@t.local"))
        self.org = make_org("ContactPaged", "contact-paged")
        Contact.objects.create(organization=self.org, first_name="Ada", last_name="Lovelace", is_important=True)
        Contact.objects.create(organization=self.org, first_name="Grace", last_name="Hopper", is_important=False)

    def test_important_filter_and_pagination(self):
        r = self.client.get(f"/api/contacts/?organization={self.org.pk}&important=true&limit=10&offset=0")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["count"], 1)
        self.assertEqual(body["results"][0]["last_name"], "Lovelace")


class BlobDedupTests(TestCase):
    def setUp(self):
        from django.contrib.contenttypes.models import ContentType

        from apps.assets.models import Document

        self.client = APIClient()
        self.user = make_user("blob-admin@t.local")
        self.client.force_authenticate(self.user)
        self.org = make_org("Blob Org", "blob-org")
        self.doc = Document.objects.create(organization=self.org, title="Blob doc", body="<p>old</p>", created_by=self.user)
        self.ct = ContentType.objects.get_for_model(Document)

    def _upload(self, data, name="file.txt"):
        return self.client.post(
            "/api/attachments/",
            {
                "file": SimpleUploadedFile(name, data, content_type="text/plain"),
                "content_type": "assets.document",
                "object_id": self.doc.pk,
            },
            format="multipart",
        )

    def test_same_bytes_share_one_blob_and_download(self):
        from apps.assets.models import Blob

        payload = b"shared blob payload" * 10
        first = self._upload(payload, "one.txt")
        second = self._upload(payload, "two.txt")
        self.assertEqual(first.status_code, 201)
        # The same bytes on the same parent reuse the attachment row.
        self.assertEqual(second.status_code, 200)
        self.assertEqual(Blob.objects.count(), 1)
        self.assertEqual(Blob.objects.get().size, len(payload))

        download = self.client.get(f"/api/attachments/{first.json()['id']}/download/")
        self.assertEqual(download.status_code, 200)
        self.assertEqual(b"".join(download.streaming_content), payload)

    def test_version_snapshot_reuses_the_blob(self):
        from apps.assets.models import Attachment, Blob, DocumentVersion

        payload = b"versioned payload"
        uploaded = self._upload(payload)
        attachment = Attachment.objects.get(pk=uploaded.json()["id"])
        self.assertEqual(Blob.objects.count(), 1)

        publish = self.client.post(
            f"/api/documents/{self.doc.pk}/publish/",
            {"title": self.doc.title, "body": f'<p>x</p><img src="/api/attachments/{attachment.pk}/view/">'},
            format="json",
        )
        self.assertEqual(publish.status_code, 200, publish.data)
        # The upload itself snapshots the pre-existing body; publish snapshots
        # the upload state, so the newest version is the one carrying the file.
        version = DocumentVersion.objects.filter(document=self.doc).order_by("-version").first()
        self.assertTrue(version.attachments_snapshotted)
        self.assertEqual(Attachment.objects.count(), 1)
        snap = version.attachments.get()
        self.assertEqual(snap.blob_id, attachment.blob_id)
        self.assertEqual(Blob.objects.count(), 1)

    def test_blob_gc_keeps_referenced_blobs(self):
        from django.core.management import call_command

        from apps.assets.models import Blob

        self._upload(b"kept")
        orphan = Blob.objects.create(sha256="0" * 64, size=4, data=b"orphan")
        call_command("blob_gc", hours=0, verbosity=0)
        self.assertTrue(Blob.objects.filter(pk=orphan.pk).exists() is False)
        self.assertEqual(Blob.objects.count(), 1)


class PdfExportJobTests(TestCase):
    def setUp(self):
        from apps.assets.models import Document

        self.client = APIClient()
        self.user = make_user("pdf-admin@t.local")
        self.client.force_authenticate(self.user)
        self.org = make_org("PDF Org", "pdf-org")
        self.doc = Document.objects.create(
            organization=self.org, title="PDF doc", body="<p>Hello</p>", created_by=self.user
        )

    def test_queue_returns_job_and_download(self):
        from unittest.mock import patch

        from django.utils import timezone

        from apps.assets.models import PdfExport, get_or_create_blob

        with patch("django_q.tasks.async_task") as task:
            r = self.client.post(
                f"/api/documents/{self.doc.pk}/pdf-jobs/",
                {"theme": "dark", "accent": "violet", "width": 800},
                format="json",
            )
        self.assertEqual(r.status_code, 202, r.data)
        self.assertEqual(r.data["status"], "pending")
        task.assert_called_once()
        job = PdfExport.objects.get(pk=r.data["id"])

        payload = b"%PDF-1.4 test"
        job.blob = get_or_create_blob("a" * 64, payload)
        job.status = PdfExport.Status.DONE
        job.expires_at = timezone.now() + timezone.timedelta(hours=1)
        job.save(update_fields=["blob", "status", "expires_at"])

        download = self.client.get(f"/api/pdf-jobs/{job.pk}/download/")
        self.assertEqual(download.status_code, 200)
        self.assertEqual(b"".join(download.streaming_content), payload)
        self.assertEqual(download["Content-Type"], "application/pdf")

    def test_download_before_ready_is_409(self):
        from unittest.mock import patch

        from apps.assets.models import PdfExport

        with patch("django_q.tasks.async_task"):
            r = self.client.post(f"/api/documents/{self.doc.pk}/pdf-jobs/", {}, format="json")
        job = PdfExport.objects.get(pk=r.data["id"])
        download = self.client.get(f"/api/pdf-jobs/{job.pk}/download/")
        self.assertEqual(download.status_code, 409)

    def test_task_marks_job_done(self):
        from unittest.mock import patch

        from apps.assets.models import PdfExport

        job = PdfExport.objects.create(document=self.doc, version=self.doc.version)
        with patch("apps.assets.pdf.render_document_pdf", return_value=b"%PDF-1.7 ok"):
            from apps.assets.pdf_tasks import render_pdf_job

            render_pdf_job(job.pk)
        job.refresh_from_db()
        self.assertEqual(job.status, PdfExport.Status.DONE)
        self.assertEqual(bytes(job.blob.data), b"%PDF-1.7 ok")


class PdfHardeningTests(TestCase):
    def test_external_and_protocol_relative_media_are_removed(self):
        from apps.assets.pdf import strip_external_media_src

        for src in [
            "http://127.0.0.1/x",
            "//127.0.0.1/x",
            "  http://127.0.0.1/x  ",
            "\\\\127.0.0.1\\x",
        ]:
            out = strip_external_media_src(f'<img src="{src}">')
            self.assertEqual(out, '<img src="">', src)

    def test_url_fetcher_rejects_non_data_resources(self):
        from apps.assets.pdf import _pdf_url_fetcher

        for url in ("http://127.0.0.1/x", "//127.0.0.1/x", "file:///etc/passwd"):
            with self.assertRaises(ValueError):
                _pdf_url_fetcher(url)

    def test_inline_attachments_are_scoped_to_the_document_org(self):
        from django.contrib.contenttypes.models import ContentType

        from apps.assets.models import Attachment
        from apps.assets.pdf import inline_attachments

        org_a = make_org("Pdf A", "pdf-a")
        org_b = make_org("Pdf B", "pdf-b")
        ct = ContentType.objects.get_for_model(Organization)
        attachment = Attachment.objects.create(
            organization=org_b,
            content_type=ct,
            object_id=1,
            filename="other.gif",
            mime_type="image/gif",
            size=3,
            sha256="a" * 64,
            data=b"GIF",
            is_inline=True,
        )
        body = f'<img src="/api/attachments/{attachment.pk}/view/">'
        self.assertNotIn("data:", inline_attachments(body, org_a.pk))
        self.assertIn("data:", inline_attachments(body, org_b.pk))


class AttachmentMimeTests(TestCase):
    def test_client_mime_is_not_trusted(self):
        from apps.assets.views import _detect_attachment_mime

        upload = SimpleUploadedFile("evil.txt", b"<script>alert(1)</script>", content_type="text/html")
        self.assertEqual(_detect_attachment_mime(upload), "application/octet-stream")

    def test_real_pdf_is_detected(self):
        from apps.assets.views import _detect_attachment_mime

        upload = SimpleUploadedFile("x.pdf", b"%PDF-1.7\n", content_type="text/plain")
        self.assertEqual(_detect_attachment_mime(upload), "application/pdf")


class TenantFKValidationTests(TestCase):
    def setUp(self):
        from apps.assets.models import Configuration, Contact, DocumentFolder
        from apps.core.models import Location

        self.org_a = make_org("FK A", "fk-a")
        self.org_b = make_org("FK B", "fk-b")
        self.location_b = Location.objects.create(organization=self.org_b, name="B location")
        self.contact_b = Contact.objects.create(organization=self.org_b, first_name="B")
        self.folder_b = DocumentFolder.objects.create(organization=self.org_b, name="B folder")
        self.config_a = Configuration.objects.create(organization=self.org_a, hostname="a.example")

    def _request(self, org=None):
        from types import SimpleNamespace

        return SimpleNamespace(query_params={}, data={"organization": org.pk} if org else {})

    def test_configuration_cannot_link_another_orgs_location_or_contact(self):
        from apps.assets.serializers import ConfigurationDetailSerializer

        for field, value in (("location", self.location_b), ("contact", self.contact_b)):
            s = ConfigurationDetailSerializer(
                self.config_a,
                data={field: value.pk},
                partial=True,
                context={"request": self._request()},
            )
            self.assertFalse(s.is_valid(), field)
            self.assertIn(field, s.errors)

    def test_document_cannot_use_another_orgs_folder(self):
        from apps.assets.serializers import DocumentDetailSerializer

        s = DocumentDetailSerializer(
            data={"title": "x", "organization": self.org_a.pk, "folder": self.folder_b.pk},
            context={"request": self._request(self.org_a)},
        )
        self.assertFalse(s.is_valid())
        self.assertIn("folder", s.errors)

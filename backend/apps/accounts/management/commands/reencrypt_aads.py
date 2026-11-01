"""One-shot re-encryption of all envelope-encrypted blobs from the pre-rebrand
AADs (wikiwire:v1 / wikiwire-wrap:v1) to the current ones
(itadhesive:v1 / itadhesive-wrap:v1). Idempotent: blobs already under the new
AADs are left untouched. Run once after upgrading a pre-rebrand database.
"""

from django.core.management.base import BaseCommand

from apps.accounts.crypto import encrypt, is_legacy_blob
from apps.accounts.models import OidcConfig
from apps.governance.models import BackupRecord
from apps.vault.models import VaultItem, VaultItemRevision, Webhook


class Command(BaseCommand):
    help = "Re-encrypt legacy wikiwire-AAD blobs to itadhesive AADs (idempotent)."

    def _reencrypt_field(self, queryset, field_name: str, label: str) -> int:
        reencrypted = 0
        for obj in queryset:
            blob = getattr(obj, field_name)
            if not blob or not is_legacy_blob(bytes(blob)):
                continue
            from apps.accounts.crypto import decrypt

            plaintext = decrypt(bytes(blob))
            setattr(obj, field_name, encrypt(plaintext))
            obj.save(update_fields=[field_name])
            reencrypted += 1
        self.stdout.write(f"  {label}: {reencrypted} re-encrypted")
        return reencrypted

    def handle(self, *args, **options):
        total = 0
        total += self._reencrypt_field(
            VaultItem.objects.exclude(secret=None), "secret", "vault items (secret)"
        )
        total += self._reencrypt_field(
            VaultItem.objects.exclude(otp_seed=None), "otp_seed", "vault items (otp seed)"
        )
        total += self._reencrypt_field(
            VaultItemRevision.objects.exclude(secret=None), "secret", "vault item revisions (secret)"
        )
        total += self._reencrypt_field(
            VaultItemRevision.objects.exclude(otp_seed=None), "otp_seed", "vault item revisions (otp seed)"
        )
        total += self._reencrypt_field(
            Webhook.objects.exclude(secret=None), "secret", "webhooks"
        )
        total += self._reencrypt_field(
            OidcConfig.objects.exclude(encrypted_client_secret=None),
            "encrypted_client_secret",
            "OIDC configs",
        )
        total += self._reencrypt_field(
            BackupRecord.objects.exclude(data=None), "data", "backup records"
        )
        self.stdout.write(self.style.SUCCESS(f"Done: {total} blobs re-encrypted."))

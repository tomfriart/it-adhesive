from django.conf import settings
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.accounts import oidc as oidc_service
from apps.accounts.models import Role, User


class Command(BaseCommand):
    help = "Bootstrap the break-glass super admin and OIDC config from env vars (idempotent)."

    def handle(self, *args, **options):
        email = settings.ITADHESIVE_ADMIN_EMAIL
        if email and not User.objects.filter(email__iexact=email).exists():
            password = settings.ITADHESIVE_ADMIN_PASSWORD
            user = User.objects.create_user(
                username=email.split("@")[0],
                email=email,
                role=Role.ADMINISTRATOR,
                is_break_glass=True,
                # The break-glass account must not be able to enter Django
                # admin: that path bypasses the application's MFA, throttling,
                # and audit trail. Application admin access comes from `role`.
                is_staff=False,
                is_superuser=False,
            )
            if password:
                user.set_password(password)
                user.password_changed_at = timezone.now()
            else:
                user.set_unusable_password()
            user.save()
            self.stdout.write(self.style.SUCCESS(f"Created break-glass admin {email}"))
        elif email:
            # Do not re-promote an existing account into Django admin on every
            # container start. The application role is enough for platform
            # administration; /admin/ stays reserved for a separately-created
            # staff user behind the nginx network restriction.
            User.objects.filter(email__iexact=email).update(
                is_break_glass=True,
                role=Role.ADMINISTRATOR,
                is_superuser=False,
                is_staff=False,
            )

        cfg = oidc_service.get_or_bootstrap_config()
        if cfg.configured:
            self.stdout.write(self.style.SUCCESS(f"OIDC configured for issuer {cfg.issuer}"))
        else:
            self.stdout.write("OIDC not configured (set OIDC_ISSUER or configure in Admin -> SSO)")

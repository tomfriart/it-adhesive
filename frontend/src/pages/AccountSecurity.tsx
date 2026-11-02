import { FormEvent, useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PageHeader } from "../components/ui";
import { MfaEnrollment } from "../components/MfaEnrollment";

export function AccountSecurityPage() {
  const { user, refresh } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [startingSetup, setStartingSetup] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [disableError, setDisableError] = useState<string | null>(null);
  const [disableBusy, setDisableBusy] = useState(false);

  if (!user) return null;

  // SSO accounts are normally covered by Authentik. Only an explicit per-user
  // "Required" override (or an unmet platform policy) asks for local TOTP.
  const ssoManaged = user.sso_linked && user.mfa_policy !== "required" && !user.mfa_setup_required;

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordSaved(false);
    if (newPassword !== confirmPassword) {
      setPasswordError("The new passwords do not match.");
      return;
    }
    setPasswordBusy(true);
    try {
      await api("/api/auth/me", {
        method: "PUT",
        json: { current_password: currentPassword, new_password: newPassword },
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSaved(true);
      await refresh();
    } catch (err: any) {
      const fieldErrors = err.errors || {};
      setPasswordError(
        err.detail ||
          (fieldErrors.new_password || fieldErrors.current_password || []).join(" ") ||
          "Could not change password."
      );
    } finally {
      setPasswordBusy(false);
    }
  };

  const disableMfa = async (event: FormEvent) => {
    event.preventDefault();
    setDisableError(null);
    setDisableBusy(true);
    try {
      await api("/api/auth/mfa/disable", {
        method: "POST",
        json: /^[0-9]{6}$/.test(disableCode.trim())
          ? { otp: disableCode.trim() }
          : { backup_code: disableCode.trim() },
      });
      setDisableOpen(false);
      setDisableCode("");
      await refresh();
    } catch (err: any) {
      setDisableError(err.detail || "Verification failed.");
    } finally {
      setDisableBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Account security"
        description="Manage your password and multi-factor authentication."
      />

      <section className="card p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-muted text-primary-600">
            <KeyRound className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Password</h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              {user.has_usable_password
                ? "Use a long, unique password. Changing it signs out other sessions."
                : "Password login is managed by your identity provider."}
            </p>
          </div>
        </div>

        {user.must_change_password && (
          <div className="mt-4 rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-xs text-warning-fg">
            An administrator requires you to change your password before continuing.
          </div>
        )}

        {user.has_usable_password && (
          <form className="mt-4 max-w-md space-y-3" onSubmit={changePassword}>
            {!user.must_change_password && (
              <div>
                <label className="label" htmlFor="current-password">Current password</label>
                <input
                  id="current-password"
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </div>
            )}
            <div>
              <label className="label" htmlFor="new-password">New password</label>
              <input
                id="new-password"
                className="input"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="confirm-password">Confirm new password</label>
              <input
                id="confirm-password"
                className="input"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
            {passwordError && <div className="text-xs text-danger-fg">{passwordError}</div>}
            {passwordSaved && <div className="text-xs text-success-fg">Password changed.</div>}
            <button type="submit" className="btn-primary" disabled={passwordBusy}>
              {passwordBusy ? "Saving…" : "Change password"}
            </button>
          </form>
        )}
      </section>

      <section className="card p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-muted text-primary-600">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Multi-factor authentication</h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              {user.mfa_enabled
                ? "Local authenticator is enabled."
                : ssoManaged
                  ? "MFA is managed by your SSO identity provider."
                  : "Add an authenticator app as a second factor."}
            </p>
          </div>
        </div>

        {user.mfa_required && !user.mfa_enabled && !ssoManaged && (
          <div className="mt-4 rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-xs text-warning-fg">
            Your administrator requires MFA. Set up an authenticator before continuing.
          </div>
        )}

        {user.mfa_grace_until && !user.mfa_enabled && !ssoManaged && !user.mfa_required && (
          <div className="mt-4 rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-xs text-warning-fg">
            Local MFA becomes mandatory on{" "}
            {new Date(user.mfa_grace_until).toLocaleDateString()}. You can set it up now to avoid
            the deadline.
          </div>
        )}

        {startingSetup ? (
          <div className="mt-4">
            <MfaEnrollment
              onComplete={() => {
                setStartingSetup(false);
                refresh();
              }}
              onCancel={() => setStartingSetup(false)}
            />
          </div>
        ) : user.mfa_enabled ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="badge-success">Enabled</span>
            {!disableOpen ? (
              <button type="button" className="btn-secondary text-xs" onClick={() => setDisableOpen(true)}>
                Disable MFA
              </button>
            ) : (
              <form className="flex w-full flex-wrap items-end gap-2" onSubmit={disableMfa}>
                <div className="min-w-48 flex-1">
                  <label className="label" htmlFor="disable-code">Authenticator or backup code</label>
                  <input
                    id="disable-code"
                    className="input font-mono"
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value)}
                    required
                  />
                </div>
                <button className="btn-danger" disabled={disableBusy}>Disable</button>
                <button type="button" className="btn-secondary" onClick={() => setDisableOpen(false)}>
                  Cancel
                </button>
              </form>
            )}
            {disableError && <div className="w-full text-xs text-danger-fg">{disableError}</div>}
          </div>
        ) : ssoManaged ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="badge-neutral">SSO MFA</span>
            <span className="text-xs text-ink-muted">
              Authenticator enrollment is handled by Authentik.
            </span>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {user.sso_mfa_verified_at && <span className="badge-neutral">SSO MFA</span>}
            <button type="button" className="btn-primary text-xs" onClick={() => setStartingSetup(true)}>
              Set up authenticator
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

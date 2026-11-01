import { useEffect, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { api, MePayload } from "../lib/api";
import { useAuth } from "../lib/auth";

interface SetupData {
  secret: string;
  otpauth_url: string;
  device_id: number;
}

interface ConfirmData {
  backup_codes: string[];
  session?: MePayload;
}

/**
 * Shared TOTP enrolment card. Used by the self-service account page and the
 * forced-setup page reached after a login that requires MFA.
 */
export function MfaEnrollment({
  onComplete,
  onCancel,
  forced = false,
}: {
  onComplete: () => void;
  onCancel?: () => void;
  forced?: boolean;
}) {
  const { setSession } = useAuth();
  const [setup, setSetup] = useState<SetupData | null>(null);
  const [otp, setOtp] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api<SetupData>("/api/auth/mfa/setup", { method: "POST", json: {} })
      .then((data) => {
        if (active) setSetup(data);
      })
      .catch((err: any) => {
        if (active) setError(err.detail || "Could not start MFA setup.");
      });
    return () => {
      active = false;
    };
  }, []);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await api<ConfirmData>("/api/auth/mfa/confirm", {
        method: "POST",
        json: { otp },
      });
      if (data.session) setSession(data.session);
      setBackupCodes(data.backup_codes);
    } catch (err: any) {
      setError(err.detail || (err.errors?.otp || ["Invalid code. Try again."]).join(" "));
    } finally {
      setBusy(false);
    }
  };

  if (error && !setup) {
    return (
      <div className="card mx-auto max-w-md p-6 text-center">
        <h1 className="text-base font-semibold">MFA setup unavailable</h1>
        <p className="mt-2 text-sm text-ink-muted">{error}</p>
        <a className="btn-secondary mt-4 inline-flex" href="/login">
          Back to sign in
        </a>
      </div>
    );
  }

  if (backupCodes) {
    return (
      <div className={`card p-6 ${forced ? "mx-auto max-w-lg" : ""}`}>
        <h2 className="text-base font-semibold">MFA enabled</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Save these backup codes somewhere safe. Each code can be used once if you lose
          your authenticator.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 rounded-md border border-surface-border bg-surface-muted p-3 font-mono text-xs sm:grid-cols-5">
          {backupCodes.map((code) => (
            <span key={code}>{code}</span>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              navigator.clipboard?.writeText(backupCodes.join("\n")).catch(() => undefined);
              onComplete();
            }}
          >
            Copy codes and continue
          </button>
          <button type="button" className="btn-secondary" onClick={onComplete}>
            Done
          </button>
        </div>
      </div>
    );
  }

  if (!setup) {
    return <div className="card p-6 text-sm text-ink-muted">Preparing authenticator setup…</div>;
  }

  return (
    <div className={`card p-6 ${forced ? "mx-auto max-w-lg" : ""}`}>
      <h2 className="text-base font-semibold">Set up an authenticator</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Scan the QR code with your authenticator app, then enter the 6-digit code.
      </p>
      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="w-fit rounded-md bg-white p-3">
          <QRCodeCanvas value={setup.otpauth_url} size={176} />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <div className="text-xs text-ink-muted">Can't scan? Enter this secret:</div>
            <code className="mt-1 block break-all rounded bg-surface-muted px-2 py-1 text-xs">
              {setup.secret}
            </code>
          </div>
          <div>
            <label className="label" htmlFor="mfa-setup-code">
              Verification code
            </label>
            <input
              id="mfa-setup-code"
              className="input font-mono tracking-[0.2em]"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
              autoFocus
            />
          </div>
        </div>
      </div>
      {error && <div className="mt-3 text-xs text-danger-fg">{error}</div>}
      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={busy || otp.length !== 6}
          onClick={confirm}
        >
          {busy ? "Verifying…" : "Enable MFA"}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

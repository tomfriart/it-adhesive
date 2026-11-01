import { FormEvent, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { api, ensureCsrf, MePayload } from "../lib/api";
import { AuthBackground } from "../components/AuthBackground";
import { useAuth } from "../lib/auth";

export function MfaPage() {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const [otp, setOtp] = useState("");
  const [backup, setBackup] = useState("");
  const [mode, setMode] = useState<"otp" | "backup">("otp");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const email = sessionStorage.getItem("mfa_email");

  if (!email) return <Navigate to="/login" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await ensureCsrf();
      const res = await api<MePayload>("/api/auth/mfa/verify", {
        method: "POST",
        json: mode === "otp" ? { otp } : { backup_code: backup },
      });
      sessionStorage.removeItem("mfa_email");
      sessionStorage.removeItem("mfa_password");
      setSession(res);
      navigate("/");
    } catch (err: any) {
      setError(err.detail || (err.errors?.non_field_errors || ["Verification failed"]).join(" "));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthBackground>
      <div className="card w-full max-w-sm p-6">
        <h1 className="mb-1 text-base font-semibold">Two-factor authentication</h1>
        <p className="mb-4 text-xs text-ink-muted">
          Enter the 6-digit code from your authenticator app for <strong>{email}</strong>.
        </p>
        <div className="mb-3 flex gap-2 text-xs">
          <button
            className={mode === "otp" ? "btn-primary py-1" : "btn-secondary py-1"}
            onClick={() => setMode("otp")}
            type="button"
          >
            Authenticator
          </button>
          <button
            className={mode === "backup" ? "btn-primary py-1" : "btn-secondary py-1"}
            onClick={() => setMode("backup")}
            type="button"
          >
            Backup code
          </button>
        </div>
        <form onSubmit={submit} className="space-y-3">
          {mode === "otp" ? (
            <input
              className="input font-mono text-center text-lg tracking-[0.3em]"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
              autoFocus
              required
            />
          ) : (
            <input
              className="input font-mono text-center"
              placeholder="XXXX-XXXX"
              value={backup}
              onChange={(e) => setBackup(e.target.value)}
              autoFocus
              required
            />
          )}
          {error && <div className="text-xs text-danger-fg">{error}</div>}
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? "Verifying…" : "Verify"}
          </button>
        </form>
      </div>
    </AuthBackground>
  );
}

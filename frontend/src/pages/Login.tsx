import { FormEvent, useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { api, ensureCsrf, MePayload, OidcPublic } from "../lib/api";
import { AuthBackground } from "../components/AuthBackground";
import { useAuth } from "../lib/auth";

export function LoginPage({ breakGlass }: { breakGlass: boolean }) {
  const { user, loading, setSession } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [oidc, setOidc] = useState<OidcPublic | null>(null);
  const [branding, setBranding] = useState<{ title: string; tagline: string; background: string } | null>(null);

  useEffect(() => {
    api<OidcPublic>("/api/auth/oidc/config").then(setOidc).catch(() => setOidc(null));
    api<{ title: string; tagline: string; background: string }>("/api/login-branding")
      .then(setBranding)
      .catch(() => setBranding(null));
  }, []);

  useEffect(() => {
    // OIDC callback landing: exchange happens server-side via /api/auth/oidc/login redirect.
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "mfa_required") {
      setError(
        "Your identity provider did not assert MFA. Administrator sign-in requires MFA at the identity provider."
      );
    }
  }, []);

  if (loading) return null;
  if (user) return <Navigate to="/" replace />;

  const enforced = oidc?.enforced && !breakGlass;
  const showPassword = breakGlass || !enforced;
  const showOidc = oidc?.configured && !breakGlass;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await ensureCsrf();
      const res = await api<
        MePayload | { requires_mfa: boolean } | { requires_mfa_setup: boolean }
      >("/api/auth/login", {
        method: "POST",
        json: { email, password },
      });
      if ((res as { requires_mfa_setup?: boolean }).requires_mfa_setup) {
        navigate("/mfa/setup");
        return;
      }
      if ((res as { requires_mfa?: boolean }).requires_mfa) {
        sessionStorage.setItem("mfa_email", email);
        sessionStorage.setItem("mfa_password", password);
        navigate("/mfa");
        return;
      }
      setSession(res as MePayload);
      navigate("/");
    } catch (err: any) {
      setError(err.detail || "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  const startOidc = async () => {
    window.location.href = "/api/auth/oidc/login";
  };

  return (
    <AuthBackground background={branding?.background}>
      <div className="flex w-full max-w-sm flex-col items-center">
        <img src="/logo-horizontal-for-dark-bg.svg" alt="IT-Adhesive" className="mb-6 h-40 w-auto max-w-none" />
        {branding?.title && branding.title !== "IT-Adhesive" && (
          <span className="mb-2 text-center text-lg font-semibold text-white">{branding.title}</span>
        )}
        <div className="card w-full p-6">
          {breakGlass && (
            <div className="mb-4 rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-xs text-warning-fg">
              Break-glass access. Sign-ins from this page are recorded in the audit log.
            </div>
          )}
          <h1 className="mb-1 text-base font-semibold">
            {breakGlass ? "Local administrator sign-in" : "Sign in"}
          </h1>
          {error && <div className="mb-3 text-xs text-danger-fg">{error}</div>}
          {showOidc && (
            <>
              <button onClick={startOidc} className="btn-primary mb-3 w-full">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                {oidc?.button_label || "Sign in with SSO"}
              </button>
              {showPassword && <div className="my-3 text-center text-xs text-ink-faint">or</div>}
            </>
          )}
          {showPassword && (
            <form onSubmit={submit} className="space-y-3">
              <div>
                <label className="label">Email</label>
                <input
                  className="input"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="label">Password</label>
                <input
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <button className="btn-primary w-full" disabled={busy}>
                {busy ? "Signing in…" : "Sign in"}
              </button>
          </form>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-white/60">
          {branding?.tagline || "Documentation · Passwords · Assets — one source of truth."}
        </p>
      </div>
    </AuthBackground>
  );
}

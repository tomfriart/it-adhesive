import { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, OidcConfig } from "../lib/api";
import { useToast } from "../lib/toast";
import { PageHeader } from "../components/ui";

const ROLES = ["administrator", "editor", "reader"];

export function SsoSettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<OidcConfig | null>(null);
  const [secret, setSecret] = useState("");
  const [testResult, setTestResult] = useState<any>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["sso-config"],
    queryFn: () => api<OidcConfig>("/api/auth/sso/config"),
  });

  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  const save = useMutation({
    mutationFn: () =>
      api("/api/auth/sso/config", {
        method: "PUT",
        json: { ...form, client_secret: secret || undefined },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sso-config"] });
      toast.push("SSO configuration saved", "success");
      setSecret("");
    },
    onError: (e: any) => toast.push(e.detail || "Save failed", "error"),
  });

  const test = useMutation({
    mutationFn: () => api<{ ok: boolean }>("/api/auth/sso/config/test", { method: "POST", json: {} }),
    onSuccess: (res) => {
      setTestResult(res);
      toast.push(res.ok ? "Discovery & JWKS OK" : "Test failed", res.ok ? "success" : "error");
    },
    onError: (e: any) => {
      setTestResult({ detail: e.detail });
      toast.push(e.detail || "Test failed", "error");
    },
  });

  if (isLoading || !form) return <div className="text-ink-muted">Loading…</div>;

  const set = <K extends keyof OidcConfig>(k: K, v: OidcConfig[K]) => setForm({ ...form, [k]: v });

  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader
        title="Single Sign-On (OIDC)"
        description="Connect Authentik (or any OIDC provider). Users sign in via Authorization Code + PKCE; roles map from IdP groups."
      />

      <form
        className="card space-y-4 p-5"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div>
          <label className="label">Issuer URL</label>
          <input
            className="input font-mono text-xs"
            placeholder="https://authentik.example.com/application/o/it-adhesive"
            value={form.issuer}
            onChange={(e) => set("issuer", e.target.value)}
          />
          <p className="mt-1 text-xs text-ink-faint">
            Discovery: {form.issuer || "(issuer)"}/.well-known/openid-configuration
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Client ID</label>
            <input className="input font-mono text-xs" value={form.client_id} onChange={(e) => set("client_id", e.target.value)} />
          </div>
          <div>
            <label className="label">Client secret {form.has_secret && <span className="text-success-fg">(saved · leave blank to keep)</span>}</label>
            <input
              className="input font-mono text-xs"
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={form.has_secret ? "••••••••" : ""}
            />
          </div>
        </div>
        <div>
          <label className="label">Scopes</label>
          <input className="input font-mono text-xs" value={form.scopes} onChange={(e) => set("scopes", e.target.value)} />
        </div>
        <div>
          <label className="label">Redirect URI</label>
          <input
            className="input font-mono text-xs"
            placeholder="https://itadhesive.example.com/api/auth/oidc/callback"
            value={form.redirect_uri || ""}
            onChange={(e) => set("redirect_uri", e.target.value)}
          />
          <p className="mt-1 text-xs text-ink-faint">
            Must match the Redirect URI registered at the IdP exactly.
            Leave blank to derive it from PUBLIC_BASE_URL — currently{" "}
            <span className="font-mono text-ink">{form.redirect_uri_effective}</span>.
          </p>
        </div>
        <div>
          <label className="label">Trusted origins (CSRF)</label>
          <textarea
            className="input font-mono text-xs"
            rows={3}
            placeholder={"https://itadhesive.example.com\nhttps://another-domain.example.com"}
            value={form.trusted_origins || ""}
            onChange={(e) => set("trusted_origins", e.target.value)}
          />
          <p className="mt-1 text-xs text-ink-faint">
            One origin per line (or comma separated). Scheme optional — https is assumed.
            Add every domain you serve this site on, otherwise logins from those domains fail
            with “CSRF Origin checking failed”. http://localhost:8080 is always allowed.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Button label</label>
            <input className="input" value={form.button_label} onChange={(e) => set("button_label", e.target.value)} />
          </div>
          <div>
            <label className="label">Default role (JIT)</label>
            <select className="input" value={form.default_role} onChange={(e) => set("default_role", e.target.value)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.enforce_sso} onChange={(e) => set("enforce_sso", e.target.checked)} />
            Enforce SSO (hide password login except break-glass URL)
          </label>
          {form.enforce_sso && (
            <p className="rounded-md border border-surface-border bg-surface-muted px-3 py-2 text-xs text-ink-muted">
              Password login is hidden for all regular users. Break-glass accounts can always sign in at{" "}
              <a
                className="font-mono text-primary-600 underline"
                href={`${window.location.origin}${form.break_glass_path}`}
              >
                {window.location.origin}{form.break_glass_path}
              </a>
              .
            </p>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.jit_provision} onChange={(e) => set("jit_provision", e.target.checked)} />
            Just-in-time provisioning (create users on first login)
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.backchannel_logout} onChange={(e) => set("backchannel_logout", e.target.checked)} />
            Back-channel logout (revoke sessions when user is disabled in IdP)
          </label>
        </div>
        <div className="rounded-md bg-surface-muted p-3 text-xs text-ink-muted">
          <div className="mb-1 font-medium text-ink">Authentik setup</div>
          <ol className="list-decimal space-y-0.5 pl-4">
            <li>Create an OAuth2/OpenID provider in Authentik (Type: Confidential + PKCE).</li>
            <li>
              Redirect URI: <code className="font-mono">{form.redirect_uri || form.redirect_uri_effective}</code>
            </li>
            <li>Copy the Client ID / Secret above and add users/groups to the application.</li>
            <li>Enable the <code className="font-mono">groups</code> claim to drive role mapping.</li>
            <li>
              Require MFA on every login and keep the signed <code className="font-mono">amr</code> claim
              in the ID token; IT-Adhesive records whether MFA was asserted and shows it on the Users
              page.
            </li>
          </ol>
        </div>
        <div className="flex gap-2">
          <button className="btn-primary" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save configuration"}
          </button>
          <button type="button" className="btn-secondary" onClick={() => test.mutate()} disabled={test.isPending || !form.configured}>
            {test.isPending ? "Testing…" : "Test connection"}
          </button>
        </div>
        {testResult && (
          <pre className="overflow-auto rounded bg-code p-3 text-xs text-code-fg">
            {JSON.stringify(testResult, null, 2)}
          </pre>
        )}
      </form>

    </div>
  );
}

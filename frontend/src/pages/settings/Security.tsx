import { ReactNode, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  KeyRound,
  LockKeyhole,
  LogOut,
  MonitorSmartphone,
  ShieldCheck,
  Unlock,
  Users,
} from "lucide-react";
import {
  api,
  PlatformSecurityData,
  SecurityPolicy,
  SecuritySession,
} from "../../lib/api";
import { PageHeader, useConfirm } from "../../components/ui";
import { useToast } from "../../lib/toast";

const HISTORY_OPTIONS = [0, 3, 5, 10, 15];
const AGE_OPTIONS = [0, 30, 60, 90, 180, 365];
const GRACE_OPTIONS = [0, 1, 3, 7, 14, 30];

type Section = "password" | "login" | "mfa" | "session" | "";

export function SecuritySettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [form, setForm] = useState<SecurityPolicy | null>(null);
  const [saving, setSaving] = useState<Section>("");
  const [unlockEmail, setUnlockEmail] = useState("");

  const { data: security } = useQuery({
    queryKey: ["platform-security"],
    queryFn: () => api<PlatformSecurityData>("/api/settings/security/"),
  });
  const { data: policy } = useQuery({
    queryKey: ["security-policy"],
    queryFn: () => api<SecurityPolicy>("/api/settings/security-policy/"),
  });
  const { data: sessionData } = useQuery({
    queryKey: ["security-sessions"],
    queryFn: () => api<{ sessions: SecuritySession[] }>("/api/settings/security/sessions/"),
  });

  useEffect(() => {
    if (policy) setForm(policy);
  }, [policy]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["security-policy"] });
    qc.invalidateQueries({ queryKey: ["platform-security"] });
    qc.invalidateQueries({ queryKey: ["security-sessions"] });
  };

  const savePolicy = useMutation({
    mutationFn: ({ payload }: { section: Section; payload: Partial<SecurityPolicy> }) =>
      api<SecurityPolicy>("/api/settings/security-policy/", { method: "PATCH", json: payload }),
    onSuccess: (data, variables) => {
      setForm(data);
      invalidate();
      toast.push(
        variables.section === "password"
          ? "Password policy saved"
          : variables.section === "login"
            ? "Login protection saved"
            : variables.section === "mfa"
              ? "MFA policy saved"
              : "Session policy saved",
        "success"
      );
    },
    onError: (e: any) => toast.push(e.detail || "Could not save policy", "error"),
    onSettled: () => setSaving(""),
  });

  const save = (section: Section, payload: Partial<SecurityPolicy>) => {
    setSaving(section);
    savePolicy.mutate({ section, payload });
  };

  const forceChange = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; count: number }>("/api/settings/security-policy/force-password-change/", {
        method: "POST",
        json: { include_break_glass: false },
      }),
    onSuccess: (data) => {
      invalidate();
      toast.push(
        data.count
          ? `${data.count} local ${data.count === 1 ? "user" : "users"} must change password`
          : "No local password accounts to update",
        "success"
      );
    },
    onError: (e: any) => toast.push(e.detail || "Could not force password change", "error"),
  });

  const unlock = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; found: boolean }>("/api/settings/security-policy/unlock-account/", {
        method: "POST",
        json: { email: unlockEmail },
      }),
    onSuccess: (data) => {
      toast.push(
        data.found ? "Account unlocked" : "No matching account; failure counters cleared",
        data.found ? "success" : "error"
      );
      setUnlockEmail("");
    },
    onError: (e: any) => toast.push(e.detail || "Could not unlock account", "error"),
  });

  const signOutAll = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; revoked: number }>("/api/settings/security-policy/sign-out-all/", {
        method: "POST",
        json: {},
      }),
    onSuccess: (data) => {
      invalidate();
      toast.push(`${data.revoked} session${data.revoked === 1 ? "" : "s"} signed out`, "success");
    },
    onError: (e: any) => toast.push(e.detail || "Could not sign out sessions", "error"),
  });

  const revokeSession = useMutation({
    mutationFn: (id: number) =>
      api(`/api/settings/security/sessions/${id}/revoke/`, { method: "POST", json: {} }),
    onSuccess: () => {
      invalidate();
      toast.push("Session revoked", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Could not revoke session", "error"),
  });

  const set = <K extends keyof SecurityPolicy>(key: K, value: SecurityPolicy[K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));

  if (!form) return <div className="text-ink-muted">Loading…</div>;

  const counts = form.counts;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Security & MFA"
        description="Authentication policy, login protection, MFA and platform sessions."
      />
      {dialog}

      <section className="card flex items-start gap-3 p-4">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-muted text-primary-600">
          <ShieldCheck className="h-4 w-4" />
        </span>
        <div className="min-w-0 text-xs text-ink-muted">
          <div className="text-sm font-semibold text-ink">Policy scope</div>
          Local password rules apply only to accounts with a usable local password.
          SSO-only accounts are managed by your identity provider; the platform does not
          reset their passwords, enrol their MFA or manage their IdP lockout. Sessions and
          administrator MFA-assertion checks apply to both account types.
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Local password accounts" value={counts.local_password_accounts} />
        <Stat label="SSO-only accounts" value={counts.sso_only_accounts} />
        <Stat label="Pending accounts" value={counts.pending_accounts} />
        <Stat label="Expired passwords" value={counts.password_expired} />
        <Stat label="MFA coverage" value={`${security?.mfa.coverage ?? 0}%`} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <section className="card p-5">
          <CardTitle
            icon={<KeyRound className="h-4 w-4" />}
            title="Local password policy"
            description="Applies to local password accounts only. SSO-only accounts are skipped."
          />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="password-min-length">Minimum length</label>
              <input
                id="password-min-length"
                className="input"
                type="number"
                min={8}
                max={64}
                value={form.password_min_length}
                onChange={(e) => set("password_min_length", Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label" htmlFor="password-history">Password history</label>
              <select
                id="password-history"
                className="input"
                value={form.password_history_count}
                onChange={(e) => set("password_history_count", Number(e.target.value))}
              >
                {HISTORY_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? "Disabled" : `Last ${value} passwords`}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="password-age">Maximum age</label>
              <select
                id="password-age"
                className="input"
                value={form.password_max_age_days}
                onChange={(e) => set("password_max_age_days", Number(e.target.value))}
              >
                {AGE_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? "Never" : `${value} days`}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.password_block_common}
                  onChange={(e) => set("password_block_common", e.target.checked)}
                />
                Block common passwords
              </label>
            </div>
          </div>

          <div className="mt-4">
            <div className="label">Required character classes</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Check label="Uppercase letter" checked={form.password_require_upper} onChange={(v) => set("password_require_upper", v)} />
              <Check label="Lowercase letter" checked={form.password_require_lower} onChange={(v) => set("password_require_lower", v)} />
              <Check label="Number" checked={form.password_require_number} onChange={(v) => set("password_require_number", v)} />
              <Check label="Symbol" checked={form.password_require_symbol} onChange={(v) => set("password_require_symbol", v)} />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-surface-border pt-4">
            <button
              className="btn-primary text-xs"
              disabled={saving === "password"}
              onClick={() =>
                save("password", {
                  password_min_length: form.password_min_length,
                  password_require_upper: form.password_require_upper,
                  password_require_lower: form.password_require_lower,
                  password_require_number: form.password_require_number,
                  password_require_symbol: form.password_require_symbol,
                  password_block_common: form.password_block_common,
                  password_history_count: form.password_history_count,
                  password_max_age_days: form.password_max_age_days,
                })
              }
            >
              {saving === "password" ? "Saving…" : "Save password policy"}
            </button>
            <button
              className="btn-secondary text-xs"
              disabled={forceChange.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: "Force password change?",
                    message:
                      "Every active local-password account will be asked to change its password at the next sign-in. SSO-only accounts and the break-glass account are not affected.",
                    confirmLabel: "Force change",
                    danger: true,
                  })
                ) {
                  forceChange.mutate();
                }
              }}
            >
              Force local password change
            </button>
          </div>
        </section>

        <section className="card p-5">
          <CardTitle
            icon={<LockKeyhole className="h-4 w-4" />}
            title="Login protection"
            description="Per-account lockout for local password sign-ins. SSO sign-ins are governed by your identity provider."
          />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Check
                label="Enable account lockout"
                checked={form.lockout_enabled}
                onChange={(v) => set("lockout_enabled", v)}
              />
            </div>
            <div>
              <label className="label" htmlFor="lockout-failures">Failed attempts</label>
              <input
                id="lockout-failures"
                className="input"
                type="number"
                min={3}
                max={100}
                value={form.lockout_max_failures}
                onChange={(e) => set("lockout_max_failures", Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label" htmlFor="lockout-window">Failure window (minutes)</label>
              <input
                id="lockout-window"
                className="input"
                type="number"
                min={5}
                max={1440}
                value={form.lockout_window_minutes}
                onChange={(e) => set("lockout_window_minutes", Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label" htmlFor="lockout-minutes">Lockout duration (minutes)</label>
              <input
                id="lockout-minutes"
                className="input"
                type="number"
                min={5}
                max={1440}
                value={form.lockout_minutes}
                onChange={(e) => set("lockout_minutes", Number(e.target.value))}
              />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-surface-border pt-4">
            <button
              className="btn-primary text-xs"
              disabled={saving === "login"}
              onClick={() =>
                save("login", {
                  lockout_enabled: form.lockout_enabled,
                  lockout_max_failures: form.lockout_max_failures,
                  lockout_window_minutes: form.lockout_window_minutes,
                  lockout_minutes: form.lockout_minutes,
                })
              }
            >
              {saving === "login" ? "Saving…" : "Save login protection"}
            </button>
          </div>

          <div className="mt-4 border-t border-surface-border pt-4">
            <div className="label">Unlock a local account</div>
            <p className="mb-2 text-xs text-ink-muted">
              Clears failed sign-in and MFA counters for this email.
            </p>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                unlock.mutate();
              }}
            >
              <input
                className="input max-w-xs flex-1"
                type="email"
                placeholder="user@example.com"
                value={unlockEmail}
                onChange={(e) => setUnlockEmail(e.target.value)}
                required
              />
              <button className="btn-secondary text-xs" disabled={unlock.isPending || !unlockEmail}>
                <Unlock className="h-3.5 w-3.5" />
                {unlock.isPending ? "Unlocking…" : "Unlock"}
              </button>
            </form>
          </div>
        </section>

        <section className="card p-5">
          <CardTitle
            icon={<Users className="h-4 w-4" />}
            title="MFA policy"
            description="Local TOTP applies to local password accounts. SSO-only accounts are governed by your identity provider."
          />
          <div className="mt-4 space-y-3">
            <Check
              label="Require local MFA for password users"
              checked={form.require_local_mfa}
              onChange={(v) => set("require_local_mfa", v)}
            />
            <Check
              label="Require MFA for administrators"
              checked={form.require_admin_mfa}
              onChange={(v) => set("require_admin_mfa", v)}
            />
            <p className="text-xs text-ink-muted">
              Local administrators need TOTP. SSO administrators must present an MFA
              assertion from the identity provider; the platform does not enrol their MFA.
            </p>
            <div>
              <label className="label" htmlFor="mfa-grace">Local MFA grace period</label>
              <select
                id="mfa-grace"
                className="input max-w-xs"
                value={form.mfa_grace_days}
                onChange={(e) => set("mfa_grace_days", Number(e.target.value))}
              >
                {GRACE_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? "No grace period" : `${value} days`}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-ink-faint">
                Grace is measured from the account creation date.
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-surface-border pt-4">
            <button
              className="btn-primary text-xs"
              disabled={saving === "mfa"}
              onClick={() =>
                save("mfa", {
                  require_local_mfa: form.require_local_mfa,
                  require_admin_mfa: form.require_admin_mfa,
                  mfa_grace_days: form.mfa_grace_days,
                })
              }
            >
              {saving === "mfa" ? "Saving…" : "Save MFA policy"}
            </button>
          </div>

          {(security?.users_required_missing_mfa.length ?? 0) > 0 && (
            <Advisory
              title="Users required to configure local MFA"
              rows={security!.users_required_missing_mfa.map((user) => `${user.email} · ${user.role}`)}
            />
          )}
          {(counts.users_mfa_grace.length ?? 0) > 0 && (
            <Advisory
              title="Local users in the MFA grace period"
              rows={counts.users_mfa_grace.map(
                (user) => `${user.email} · until ${new Date(user.until).toLocaleDateString()}`
              )}
            />
          )}
          {(counts.sso_admins_without_mfa.length ?? 0) > 0 && (
            <Advisory
              title="SSO administrators without a recorded MFA assertion"
              rows={counts.sso_admins_without_mfa.map((user) => user.email)}
            />
          )}
        </section>

        <section className="card p-5">
          <CardTitle
            icon={<MonitorSmartphone className="h-4 w-4" />}
            title="Sessions"
            description="Applies to both local and SSO sessions. The identity provider still controls the SSO sign-in itself."
          />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="session-idle">Idle timeout (hours)</label>
              <input
                id="session-idle"
                className="input"
                type="number"
                min={1}
                max={168}
                value={form.session_idle_hours}
                onChange={(e) => set("session_idle_hours", Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label" htmlFor="session-absolute">Absolute lifetime (hours)</label>
              <input
                id="session-absolute"
                className="input"
                type="number"
                min={0}
                max={8760}
                value={form.session_absolute_hours}
                onChange={(e) => set("session_absolute_hours", Number(e.target.value))}
              />
              <p className="mt-1 text-xs text-ink-faint">0 = no absolute limit.</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-surface-border pt-4">
            <button
              className="btn-primary text-xs"
              disabled={saving === "session"}
              onClick={() =>
                save("session", {
                  session_idle_hours: form.session_idle_hours,
                  session_absolute_hours: form.session_absolute_hours,
                })
              }
            >
              {saving === "session" ? "Saving…" : "Save session policy"}
            </button>
            <button
              className="btn-danger text-xs"
              disabled={signOutAll.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: "Sign out all sessions?",
                    message:
                      "Every other local and SSO session will be signed out immediately. Your current session stays signed in.",
                    confirmLabel: "Sign out all",
                    danger: true,
                  })
                ) {
                  signOutAll.mutate();
                }
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out all sessions
            </button>
          </div>
          <p className="mt-3 text-xs text-ink-faint">
            Timeout changes apply to new sessions. The absolute limit starts from the next sign-in.
          </p>
        </section>
      </div>

      <section className="card table-wrap">
        <div className="flex items-center gap-2 border-b border-surface-border px-4 py-3">
          <MonitorSmartphone className="h-4 w-4 text-primary-600" />
          <h2 className="text-sm font-semibold">Active sessions</h2>
          <span className="ml-auto text-xs text-ink-faint">
            {sessionData?.sessions.length ?? 0} active
          </span>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>User</th>
              <th>Device</th>
              <th>IP</th>
              <th>Last seen</th>
              <th>Expires</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(sessionData?.sessions ?? []).map((session) => (
              <tr key={session.id}>
                <td>
                  <span className="font-medium">{session.user_email}</span>
                  {session.is_current && <span className="badge-primary ml-2 text-[10px]">this session</span>}
                </td>
                <td className="text-ink-muted">
                  <span title={session.user_agent}>
                    {session.browser || "Browser"} · {session.os || "Unknown"}
                  </span>
                </td>
                <td className="font-mono text-xs text-ink-muted">{session.ip || "—"}</td>
                <td className="whitespace-nowrap text-ink-muted">
                  {new Date(session.last_seen_at).toLocaleString()}
                </td>
                <td className="whitespace-nowrap text-ink-muted">
                  {session.expires_at ? new Date(session.expires_at).toLocaleString() : "—"}
                </td>
                <td className="text-right">
                  <button
                    className="btn-secondary text-xs"
                    disabled={session.is_current || revokeSession.isPending}
                    onClick={() => revokeSession.mutate(session.id)}
                  >
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
            {(sessionData?.sessions.length ?? 0) === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-ink-faint">
                  No active sessions.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-ink-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function CardTitle({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-muted text-primary-600">
        {icon}
      </span>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-1 text-xs text-ink-muted">{description}</p>
      </div>
    </div>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function Advisory({ title, rows }: { title: string; rows: string[] }) {
  return (
    <div className="mt-4 rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-xs text-warning-fg">
      <div className="font-medium">{title}</div>
      <ul className="mt-1 space-y-0.5">
        {rows.slice(0, 8).map((row) => (
          <li key={row}>{row}</li>
        ))}
      </ul>
    </div>
  );
}

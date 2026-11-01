import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { api, PlatformSecurityData } from "../../lib/api";
import { PageHeader } from "../../components/ui";
import { useToast } from "../../lib/toast";

export function SecuritySettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [saving, setSaving] = useState(false);

  const { data: security } = useQuery({
    queryKey: ["platform-security"],
    queryFn: () => api<PlatformSecurityData>("/api/settings/security/"),
  });
  const { data: policy } = useQuery({
    queryKey: ["security-policy"],
    queryFn: () => api<{ require_local_mfa: boolean }>("/api/settings/security-policy/"),
  });

  const update = useMutation({
    mutationFn: (require_local_mfa: boolean) =>
      api("/api/settings/security-policy/", {
        method: "PATCH",
        json: { require_local_mfa },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["security-policy"] });
      qc.invalidateQueries({ queryKey: ["platform-security"] });
      toast.push("Security policy updated", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Could not update policy", "error"),
    onSettled: () => setSaving(false),
  });

  const requireLocalMfa = policy?.require_local_mfa ?? false;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Security & MFA"
        description="Local authentication policy and multi-factor coverage."
      />

      <section className="card p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-muted text-primary-600">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Require MFA for local password users</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Users with a usable local password must configure an authenticator before they can
              use the application. SSO MFA satisfies the inherited policy; a per-user
              “Required” override forces local TOTP. Break-glass accounts are always exempt.
            </p>
            <label className="mt-4 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={requireLocalMfa}
                disabled={saving || !policy}
                onChange={(e) => {
                  setSaving(true);
                  update.mutate(e.target.checked);
                }}
              />
              Enabled
            </label>
          </div>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card p-4">
          <div className="text-xs text-ink-muted">Local MFA</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{security?.mfa.local ?? 0}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-muted">SSO MFA</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{security?.mfa.sso ?? 0}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-muted">Coverage</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{security?.mfa.coverage ?? 0}%</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-muted">Required, not configured</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">
            {security?.mfa.required_missing ?? 0}
          </div>
        </div>
      </div>

      {(security?.users_required_missing_mfa?.length ?? 0) > 0 && (
        <section className="card">
          <div className="border-b border-surface-border px-4 py-3 text-sm font-semibold">
            Users required to configure MFA
          </div>
          <ul className="divide-y divide-surface-border">
            {security!.users_required_missing_mfa.map((user) => (
              <li key={user.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span>{user.email}</span>
                <span className="text-xs text-ink-faint">{user.role}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, asList, BackupRecord, CompletionStatus, IpAllowlistEntry, Notification, Organization } from "../lib/api";
import { useToast } from "../lib/toast";
import { PageHeader, useConfirm } from "../components/ui";

function bytes(n: number) {
  if (!n) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

export function GovernancePage({ organizationId }: { organizationId?: number } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [orgId, setOrgId] = useState(organizationId ?? 1);
  const [cidr, setCidr] = useState("");
  const [note, setNote] = useState("");
  const [notifPage, setNotifPage] = useState<"unread" | "all">("unread");

  const { data: orgsRaw } = useQuery({
    queryKey: ["orgs"],
    queryFn: () => api<Organization[]>("/api/organizations/"),
  });
  const orgs = asList(orgsRaw);
  // Fall back to a real organization when the default id isn't visible.
  useEffect(() => {
    if (organizationId) {
      if (orgId !== organizationId) setOrgId(organizationId);
      return;
    }
    if (orgs.length && !orgs.some((o) => o.id === orgId)) setOrgId(orgs[0].id);
  }, [organizationId, orgId, orgs, orgsRaw]);

  const { data: completion } = useQuery({
    queryKey: ["completion", orgId],
    queryFn: () => api<CompletionStatus>(`/api/completion-profiles/status/?organization=${orgId}`),
  });
  const { data: backups } = useQuery({
    queryKey: ["backups", orgId],
    queryFn: () => api<BackupRecord[]>(`/api/backups/?organization=${orgId}`),
  });
  const { data: allowlist } = useQuery({
    queryKey: ["allowlist", orgId],
    queryFn: () => api<IpAllowlistEntry[]>(`/api/ip-allowlist/?organization=${orgId}`),
  });
  const { data: notifications } = useQuery({
    queryKey: ["notif-all", notifPage],
    queryFn: () =>
      api<Notification[]>(`/api/notifications/?user=me${notifPage === "unread" ? "&unread=true" : ""}`),
  });

  const err = (e: any) => toast.push(e?.detail || JSON.stringify(e?.errors || "") || "Failed", "error");

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["backups", orgId] });
    qc.invalidateQueries({ queryKey: ["allowlist", orgId] });
    qc.invalidateQueries({ queryKey: ["completion", orgId] });
    qc.invalidateQueries({ queryKey: ["notif-all"] });
  };

  const createBackup = useMutation({
    mutationFn: () => api<BackupRecord>("/api/backups/", { method: "POST", json: { organization: orgId } }),
    onSuccess: (b) => {
      invalidate();
      if (b.status === "complete") toast.push("Backup created", "success");
      else toast.push(`Backup failed: ${b.error}`, "error");
    },
    onError: err,
  });

  const downloadBackup = async (id: number) => {
    try {
      const res = await fetch(`/api/backups/${id}/download/`, { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `it-adhesive-backup-org${orgId}-${id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.push("Download failed", "error");
    }
  };

  const addEntry = useMutation({
    mutationFn: () =>
      api<IpAllowlistEntry>("/api/ip-allowlist/", {
        method: "POST",
        json: { organization: orgId, cidr, note, active: true },
      }),
    onSuccess: () => { invalidate(); setCidr(""); setNote(""); toast.push("Allowlist entry added", "success"); },
    onError: err,
  });

  const toggleEntry = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      api(`/api/ip-allowlist/${id}/`, { method: "PATCH", json: { active } }),
    onSuccess: invalidate,
    onError: err,
  });

  const deleteEntry = useMutation({
    mutationFn: (id: number) => api(`/api/ip-allowlist/${id}/`, { method: "DELETE" }),
    onSuccess: () => { invalidate(); toast.push("Entry removed", "success"); },
    onError: err,
  });

  const markRead = useMutation({
    mutationFn: (ids: number[]) =>
      api("/api/notifications/mark_read/", { method: "POST", json: { ids } }),
    onSuccess: invalidate,
    onError: err,
  });

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader
        breadcrumbs={
          organizationId
            ? [
                { label: "Organization", to: "/organizations" },
                { label: orgs.find((o) => o.id === orgId)?.name || "Organization", to: `/organizations/${orgId}` },
                { label: "Governance" },
              ]
            : undefined
        }
        title={organizationId ? "Governance" : "Organization governance"}
        description="IP allowlist, backups and documentation completion."
      />

      {!organizationId && (
        <label className="flex items-center gap-2 text-sm">
          Organization
          <select
            className="input w-auto py-1"
            value={orgId}
            onChange={(e) => setOrgId(Number(e.target.value))}
          >
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
            {orgs.length === 0 && <option value={orgId}>Organization {orgId}</option>}
          </select>
        </label>
      )}

      <section className="rounded-lg border border-surface-border bg-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Documentation completion</h2>
          <span className="text-2xl font-semibold text-primary-600">{completion?.percent ?? "—"}%</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded bg-surface-muted">
          <div className="h-full bg-primary-600" style={{ width: `${completion?.percent ?? 0}%` }} />
        </div>
        <ul className="mt-3 grid gap-1 sm:grid-cols-2">
          {(completion?.modules || []).map((m) => (
            <li key={m.module} className="flex items-center justify-between rounded px-2 py-1 text-sm">
              <span className="capitalize text-ink-muted">{m.module.replace(/-/g, " ")}</span>
              <span className={m.complete ? "text-success-fg" : "text-warning-fg"}>
                {m.count}/{m.minimum}
                {!m.complete && m.required ? " (required)" : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border border-surface-border bg-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Backups</h2>
          <button className="btn-primary py-1" onClick={() => createBackup.mutate()} disabled={createBackup.isPending}>
            {createBackup.isPending ? "Backing up…" : "Create backup"}
          </button>
        </div>
        {(!backups || backups.length === 0) ? (
          <div className="text-sm text-ink-faint">No backups yet. Nightly backups run automatically.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-border text-left text-xs text-ink-faint">
                <th className="py-1">#</th><th>Status</th><th>Size</th><th>By</th><th>When</th><th />
              </tr>
            </thead>
            <tbody>
              {backups.map((b) => (
                <tr key={b.id} className="border-b border-surface-border last:border-0">
                  <td className="py-1.5">{b.id}</td>
                  <td>
                    <span className={b.status === "complete" ? "text-success-fg" : b.status === "failed" ? "text-danger-fg" : "text-ink-muted"}>
                      {b.status}
                    </span>
                  </td>
                  <td>{bytes(b.size)}</td>
                  <td className="text-ink-muted">{b.created_by_name}</td>
                  <td className="text-ink-muted">{new Date(b.created_at).toLocaleString()}</td>
                  <td className="text-right">
                    {b.status === "complete" && (
                      <button className="text-primary-600 hover:underline" onClick={() => downloadBackup(b.id)}>
                        Download
                      </button>
                    )}
                    {b.status === "failed" && <span className="text-xs text-danger-fg">{b.error}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="rounded-lg border border-surface-border bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold">IP allowlist</h2>
        <p className="mb-3 text-xs text-ink-faint">
          When entries are active, only matching source IPs can access IT-Adhesive (superusers are exempt). Requests arrive
          from your reverse proxy, so add your proxy/network CIDR.
        </p>
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <label className="text-xs text-ink-muted">
            CIDR
            <input className="input block w-48 py-1" placeholder="10.0.0.0/24" value={cidr} onChange={(e) => setCidr(e.target.value)} />
          </label>
          <label className="text-xs text-ink-muted">
            Note
            <input className="input block w-56 py-1" placeholder="Office network" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button className="btn-primary py-1" onClick={() => addEntry.mutate()} disabled={!cidr || addEntry.isPending}>
            Add
          </button>
        </div>
        {allowlist && allowlist.length > 0 ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-border text-left text-xs text-ink-faint">
                <th className="py-1">CIDR</th><th>Note</th><th>Active</th><th />
              </tr>
            </thead>
            <tbody>
              {allowlist.map((e) => (
                <tr key={e.id} className="border-b border-surface-border last:border-0">
                  <td className="py-1.5 font-mono text-xs">{e.cidr}</td>
                  <td className="text-ink-muted">{e.note}</td>
                  <td>
                    <input type="checkbox" checked={e.active} onChange={() => toggleEntry.mutate({ id: e.id, active: !e.active })} />
                  </td>
                  <td className="text-right">
                    <button
                      className="text-danger-fg hover:underline"
                      onClick={async () => {
                        if (await confirm({ title: "Remove allowlist entry", message: `Remove ${e.cidr}? Access from this range will no longer be allowed.`, confirmLabel: "Remove", danger: true })) deleteEntry.mutate(e.id);
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="text-sm text-ink-faint">No allowlist entries — access is unrestricted by IP.</div>
        )}
      </section>

      <section className="rounded-lg border border-surface-border bg-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Notifications</h2>
          <div className="flex gap-2 text-xs">
            <button
              className={notifPage === "unread" ? "text-primary-600" : "text-ink-muted"}
              onClick={() => setNotifPage("unread")}
            >
              Unread
            </button>
            <button
              className={notifPage === "all" ? "text-primary-600" : "text-ink-muted"}
              onClick={() => setNotifPage("all")}
            >
              All
            </button>
            <button
              className="text-primary-600 hover:underline"
              onClick={() => markRead.mutate((notifications || []).filter((n) => !n.read).map((n) => n.id))}
            >
              Mark all read
            </button>
          </div>
        </div>
        {(!notifications || notifications.length === 0) ? (
          <div className="text-sm text-ink-faint">Nothing here.</div>
        ) : (
          <ul className="space-y-2">
            {notifications.map((n) => (
              <li key={n.id} className={`rounded border border-surface-border px-3 py-2 ${n.read ? "opacity-60" : ""}`}>
                <div className="text-sm font-medium">{n.title}</div>
                {n.body && <div className="text-xs text-ink-muted">{n.body}</div>}
                <div className="mt-0.5 text-[11px] text-ink-faint">
                  {n.kind} · {new Date(n.created_at).toLocaleString()}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {dialog}
    </div>
  );
}

import { FormEvent, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, asList, Organization, OsFamilyDef, OsVersion } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import { OrgLogoUpload } from "../components/OrgBits";
import { ConfirmDialog, Field, PageHeader } from "../components/ui";
import { Trash2 } from "lucide-react";

/**
 * Organization Admin — administrator-only page (sidebar Administration block).
 * Holds the organization edit form, logo config and the delete danger zone.
 */
export function OrganizationAdminPage() {
  const { orgId } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === "administrator" || user?.capabilities.includes("*");

  const [form, setForm] = useState({ name: "", slug: "", status: "active", notes: "", contract_start: "", contract_end: "", parent: "" });
  const [throttle, setThrottle] = useState({ enabled: false, limit: "30", block: "1" });
  const [deleteStep, setDeleteStep] = useState<0 | 2>(0);
  const [deleteName, setDeleteName] = useState("");
  const [osFamily, setOsFamily] = useState("");
  const [osVersion, setOsVersion] = useState("");
  const [deleteOsVersion, setDeleteOsVersion] = useState<OsVersion | null>(null);

  const { data: org, isLoading } = useQuery({
    queryKey: ["org", orgId],
    queryFn: () => api<Organization>(`/api/organizations/${orgId}/`),
    enabled: isAdmin,
  });
  const { data: orgList } = useQuery({
    queryKey: ["orgs", "picker"],
    queryFn: () => api<{ id: number; name: string }[]>("/api/organizations/"),
    enabled: isAdmin,
  });
  const orgOptions = asList(orgList).filter((o) => o.id !== Number(orgId));

  const { data: osFamilies } = useQuery({
    queryKey: ["os-families"],
    queryFn: () => api<OsFamilyDef[]>("/api/os-families/"),
    enabled: isAdmin,
    staleTime: Infinity,
  });
  const { data: osVersions } = useQuery({
    queryKey: ["os-versions-admin", orgId],
    queryFn: () => api<OsVersion[]>(`/api/os-versions/?organization=${orgId}`),
    enabled: isAdmin,
  });
  const familyList = asList(osFamilies);
  const familyMap = useMemo(() => new Map(familyList.map((f) => [f.slug, f.label])), [familyList]);
  const familyLabel = (slug?: string) => (slug ? familyMap.get(slug) || slug : "");
  const familyGroups = useMemo(() => {
    const groups = new Map<string, OsFamilyDef[]>();
    for (const f of familyList) {
      if (!groups.has(f.group)) groups.set(f.group, []);
      groups.get(f.group)!.push(f);
    }
    return [...groups.entries()];
  }, [familyList]);
  const versionList = asList(osVersions);
  const customVersions = versionList.filter((v) => !v.is_system);
  const systemVersions = versionList.filter((v) => v.is_system);

  useEffect(() => {
    if (org) {
      setForm({
        name: org.name,
        slug: org.slug,
        status: org.status,
        notes: org.notes || "",
        contract_start: org.contract_start || "",
        contract_end: org.contract_end || "",
        parent: org.parent != null ? String(org.parent) : "",
      });
      setThrottle({
        enabled: !!org.password_reveal_throttle_enabled,
        limit: String(org.password_reveal_limit ?? 30),
        block: String(org.password_reveal_block_minutes ?? 1),
      });
    }
  }, [org]);

  const save = useMutation({
    mutationFn: () =>
      api<Organization>(`/api/organizations/${orgId}/`, {
        method: "PATCH",
        json: {
          name: form.name,
          slug: form.slug,
          status: form.status,
          notes: form.notes,
          contract_start: form.contract_start || null,
          contract_end: form.contract_end || null,
          parent: form.parent ? Number(form.parent) : null,
          password_reveal_throttle_enabled: throttle.enabled,
          password_reveal_limit: Number(throttle.limit) || 0,
          password_reveal_block_minutes: Number(throttle.block) || 0,
        },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org", orgId] });
      qc.invalidateQueries({ queryKey: ["orgs"] });
      toast.push("Organization saved", "success");
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed to save", "error"),
  });

  const addVersion = useMutation({
    mutationFn: () =>
      api<OsVersion>("/api/os-versions/", {
        method: "POST",
        json: { organization: Number(orgId), family: osFamily, version: osVersion.trim() },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["os-versions"] });
      qc.invalidateQueries({ queryKey: ["os-versions-admin", orgId] });
      setOsVersion("");
      toast.push("OS version added", "success");
    },
    onError: (e: any) => {
      const detail = e?.version?.[0] || e?.family?.[0] || e?.detail || "Failed to add version";
      toast.push(detail, "error");
    },
  });

  const deleteVersion = useMutation({
    mutationFn: (id: number) => api(`/api/os-versions/${id}/`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["os-versions"] });
      qc.invalidateQueries({ queryKey: ["os-versions-admin", orgId] });
      setDeleteOsVersion(null);
      toast.push("OS version deleted", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to delete version", "error"),
  });

  const del = useMutation({
    mutationFn: () => api(`/api/organizations/${orgId}/`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orgs"] });
      toast.push("Organization deleted", "success");
      navigate("/organizations");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to delete organization", "error"),
  });

  if (!isAdmin) {
    return (
      <div className="space-y-5">
        <PageHeader breadcrumbs={[{ label: "Organization", to: `/organizations` }, { label: "Administration" }]} title="Organization admin" />
        <div className="card p-6 text-sm text-ink-muted">Administrator access required.</div>
      </div>
    );
  }
  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!org) return <div className="text-ink-muted">Organization not found.</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations` },
          { label: org.name, to: `/organizations/${org.id}` },
          { label: "Administration" },
        ]}
        title="Organization admin"
        description="Edit organization details, branding and lifecycle."
        actions={
          <Link className="btn-secondary text-xs" to={`/organizations/${org.id}/governance`}>
            Governance
          </Link>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card p-4">
          <h2 className="mb-3 text-sm font-semibold">Details</h2>
          <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
            <Field label="Name *">
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="Slug *">
              <input className="input font-mono text-xs" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} required />
            </Field>
            <Field label="Status">
              <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </Field>
            <Field label="Parent organization">
              <select className="input" value={form.parent} onChange={(e) => setForm({ ...form, parent: e.target.value })}>
                <option value="">— none (top level) —</option>
                {orgOptions.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Contract start">
                <input className="input" type="date" value={form.contract_start} onChange={(e) => setForm({ ...form, contract_start: e.target.value })} />
              </Field>
              <Field label="Contract end">
                <input className="input" type="date" value={form.contract_end} onChange={(e) => setForm({ ...form, contract_end: e.target.value })} />
              </Field>
            </div>
            <Field label="Notes">
              <textarea className="input" rows={4} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
            <button className="btn-primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>
          </form>
        </div>

        <div className="space-y-4">
          <div className="card p-4">
            <h2 className="mb-3 text-sm font-semibold">Logo</h2>
            <OrgLogoUpload org={org} />
          </div>

          <div className="card p-4">
            <h2 className="mb-3 text-sm font-semibold">Password access</h2>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={throttle.enabled}
                onChange={(e) => setThrottle({ ...throttle, enabled: e.target.checked })}
              />
              Rate-limit password reveals
            </label>
            <p className="mt-1 text-xs text-ink-muted">
              When enabled, a user who reveals this organization's secrets more than the allowed number of times is blocked from
              revealing again until the block period passes. Generating OTP codes is not affected.
            </p>
            {throttle.enabled && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Field label="Reveals allowed">
                  <input
                    className="input"
                    type="number"
                    min={1}
                    value={throttle.limit}
                    onChange={(e) => setThrottle({ ...throttle, limit: e.target.value })}
                  />
                </Field>
                <Field label="Block duration (minutes)">
                  <input
                    className="input"
                    type="number"
                    min={1}
                    value={throttle.block}
                    onChange={(e) => setThrottle({ ...throttle, block: e.target.value })}
                  />
                </Field>
              </div>
            )}
            <p className="mt-3 text-xs text-ink-faint">Saved with the organization details.</p>
          </div>

          <div className="card p-4">
            <h2 className="mb-3 text-sm font-semibold">OS versions</h2>
            <p className="text-xs text-ink-muted">
              Custom operating system versions are available in this organization only. Built-in versions are shared by all
              organizations.
            </p>

            {customVersions.length > 0 ? (
              <div className="mt-3 space-y-1">
                {customVersions.map((v) => (
                  <div key={v.id} className="flex items-center justify-between rounded-md border border-surface-border px-2 py-1 text-sm">
                    <span className="truncate">
                      <span className="text-ink-muted">{familyLabel(v.family)}</span> {v.version}
                    </span>
                    <button
                      type="button"
                      className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-danger-fg"
                      title="Delete version"
                      onClick={() => setDeleteOsVersion(v)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs text-ink-faint">No custom versions yet.</p>
            )}

            <form
              className="mt-3 space-y-2 border-t border-surface-border pt-3"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                addVersion.mutate();
              }}
            >
              <Field label="Family">
                <select className="input" value={osFamily} onChange={(e) => setOsFamily(e.target.value)}>
                  <option value="">Select family…</option>
                  {familyGroups.map(([group, items]) => (
                    <optgroup key={group} label={group}>
                      {items.map((f) => <option key={f.slug} value={f.slug}>{f.label}</option>)}
                    </optgroup>
                  ))}
                </select>
              </Field>
              <Field label="Version">
                <input
                  className="input"
                  value={osVersion}
                  onChange={(e) => setOsVersion(e.target.value)}
                  placeholder="e.g. 24.04 LTS"
                />
              </Field>
              <button className="btn-secondary text-xs" disabled={!osFamily || !osVersion.trim() || addVersion.isPending}>
                {addVersion.isPending ? "Adding…" : "Add version"}
              </button>
            </form>

            {systemVersions.length > 0 && (
              <details className="mt-3 text-xs">
                <summary className="cursor-pointer text-ink-muted">Built-in versions ({systemVersions.length})</summary>
                <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                  {systemVersions.map((v) => (
                    <div key={v.id} className="flex justify-between gap-2 text-ink-muted">
                      <span>{familyLabel(v.family)}</span>
                      <span>{v.version}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>

          <div className="card border-danger-600/30 p-4">
            <h2 className="text-sm font-semibold text-danger-fg">Danger zone</h2>
            {deleteStep === 0 ? (
              <>
                <p className="mt-1 text-xs text-ink-muted">
                  Permanently delete this organization and every item inside it.
                </p>
                <button type="button" className="btn-danger mt-3" onClick={() => {
                  if (confirm(`Delete “${org.name}”? All of its items will be removed. This is the first of two confirmations.`)) {
                    setDeleteStep(2);
                  }
                }}>
                  Delete organization
                </button>
              </>
            ) : (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-ink-muted">
                  This is permanent. Type <span className="font-mono font-semibold text-ink">{org.name}</span> to confirm.
                </p>
                <input
                  className="input max-w-sm"
                  placeholder={org.name}
                  value={deleteName}
                  onChange={(e) => setDeleteName(e.target.value)}
                  autoFocus
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-danger"
                    disabled={deleteName.trim() !== org.name || del.isPending}
                    onClick={() => del.mutate()}
                  >
                    {del.isPending ? "Deleting…" : "Delete permanently"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => { setDeleteStep(0); setDeleteName(""); }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={!!deleteOsVersion}
        title="Delete OS version"
        message={
          <>
            Delete <strong>{deleteOsVersion?.version}</strong> for {familyLabel(deleteOsVersion?.family)}? Configurations already
            using it keep their text.
          </>
        }
        confirmLabel="Delete"
        danger
        pending={deleteVersion.isPending}
        onConfirm={() => deleteOsVersion && deleteVersion.mutate(deleteOsVersion.id)}
        onCancel={() => setDeleteOsVersion(null)}
      />
    </div>
  );
}

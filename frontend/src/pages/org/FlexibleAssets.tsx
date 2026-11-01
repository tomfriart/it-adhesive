import { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, asList, FlexibleAsset, FlexibleAssetField, FlexibleAssetType, TypedField } from "../../lib/api";
import { usePagedList } from "../../lib/usePagedList";
import { useToast } from "../../lib/toast";
import { PageHeader, Drawer, Field, ArchivedBadge, LoadMore } from "../../components/ui";
import { ListFilterBar, useListFilter } from "../../components/ListFilter";
import { RevisionsDrawer } from "../../components/Revisions";
import { ImpexButtons } from "../../components/ImpexButtons";
import { AssetFormDrawer } from "../../components/ItemForms";
import { IconGlyph } from "../../lib/icons";

export function AssetTypesPage() {
  const { orgId } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", description: "" });

  const { data: types } = useQuery({
    queryKey: ["asset-types", orgId],
    queryFn: () => api<FlexibleAssetType[]>(`/api/asset-types/?organization=${orgId}`),
  });

  const create = useMutation({
    mutationFn: () => api<FlexibleAssetType>("/api/asset-types/", { method: "POST", json: { organization: Number(orgId), ...form } }),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["asset-types", orgId] });
      toast.push(`Type "${t.name}" created`, "success");
      setCreating(false);
      setForm({ name: "", description: "" });
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Asset Types" },
        ]}
        title="Flexible asset types"
        description="Custom asset classes with their own field definitions."
        actions={<button className="btn-primary" onClick={() => setCreating(true)}>New type</button>}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(types || []).map((t) => (
          <Link key={t.id} to={`/organizations/${orgId}/asset-types/${t.id}`} className="card p-4 transition-colors hover:bg-surface-hover">
            <div className="flex items-center gap-2">
              <IconGlyph value={t.icon} fallback="package" className="h-5 w-5 shrink-0 text-primary-600" />
              <span className="font-medium">{t.name}</span>
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-ink-muted">{t.description || "No description"}</p>
            <div className="mt-2 text-[11px] text-ink-faint">{t.field_count} fields</div>
          </Link>
        ))}
        {(types || []).length === 0 && (
          <div className="col-span-full py-10 text-center text-ink-faint">
            <div className="space-y-3">
              <p>No asset types yet.</p>
              <button className="btn-primary text-xs hidden md:inline-flex" onClick={() => setCreating(true)}>New type</button>
            </div>
          </div>
        )}
      </div>

      <Drawer open={creating} onClose={() => setCreating(false)} title="New asset type">
        <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}>
          <Field label="Name *"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus /></Field>
          <Field label="Description"><textarea className="input" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <button className="btn-primary" disabled={create.isPending}>Create</button>
        </form>
      </Drawer>
    </div>
  );
}

const FIELD_TYPES = [
  ["text", "Text"], ["long_text", "Long text"], ["number", "Number"], ["date", "Date"],
  ["boolean", "Yes/No"], ["select", "Select"], ["url", "URL"], ["email", "Email"], ["ip", "IP address"],
];

export function AssetTypeDetailPage() {
  const { orgId, id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ label: "", key: "", field_type: "text", required: false, options: "", help_text: "" });

  const { data: atype } = useQuery({
    queryKey: ["asset-type", id],
    queryFn: () => api<FlexibleAssetType>(`/api/asset-types/${id}/`),
  });

  const addField = useMutation({
    mutationFn: () =>
      api(`/api/asset-types/${id}/fields/`, {
        method: "POST",
        json: { ...form, key: form.key || form.label.toLowerCase().replace(/[^a-z0-9]+/g, "_") },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["asset-type", id] });
      qc.invalidateQueries({ queryKey: ["asset-types", orgId] });
      toast.push("Field added", "success");
      setAdding(false);
      setForm({ label: "", key: "", field_type: "text", required: false, options: "", help_text: "" });
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  const delField = useMutation({
    mutationFn: (fieldId: number) => api(`/api/asset-types/${id}/fields/${fieldId}/`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["asset-type", id] });
      qc.invalidateQueries({ queryKey: ["asset-types", orgId] });
    },
  });

  const toggleRequired = useMutation({
    mutationFn: ({ fieldId, required }: { fieldId: number; required: boolean }) =>
      api(`/api/asset-types/${id}/fields/${fieldId}/`, { method: "PATCH", json: { required } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["asset-type", id] }),
  });

  if (!atype) return <div className="text-ink-muted">Loading…</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Asset Types", to: `/organizations/${orgId}/asset-types` },
          { label: atype.name },
        ]}
        title={<span className="flex items-center gap-2"><IconGlyph value={atype.icon} fallback="package" className="h-5 w-5" /><span>{atype.name}</span></span>}
        description={atype.description}
        actions={<button className="btn-primary" onClick={() => setAdding(true)}>Add field</button>}
      />

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Label</th><th>Key</th><th>Type</th><th>Required</th><th>Options</th><th></th></tr>
          </thead>
          <tbody>
            {atype.fields.map((f) => (
              <tr key={f.id}>
                <td className="font-medium">{f.label}</td>
                <td className="font-mono text-xs text-ink-muted">{f.key}</td>
                <td className="text-ink-muted">{FIELD_TYPES.find(([v]) => v === f.field_type)?.[1] || f.field_type}</td>
                <td>
                  <input
                    type="checkbox"
                    checked={f.required}
                    onChange={(e) => toggleRequired.mutate({ fieldId: f.id, required: e.target.checked })}
                  />
                </td>
                <td className="text-xs text-ink-muted">{f.options_list.join(", ") || "—"}</td>
                <td>
                  <button className="text-xs text-danger-fg hover:underline" onClick={() => delField.mutate(f.id)}>Delete</button>
                </td>
              </tr>
            ))}
            {atype.fields.length === 0 && (
              <tr><td colSpan={6} className="py-10 text-center text-ink-faint">No fields yet — add one.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Drawer open={adding} onClose={() => setAdding(false)} title="Add field">
        <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); addField.mutate(); }}>
          <Field label="Label *"><input className="input" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required autoFocus /></Field>
          <Field label="Key (CSV column; defaults from label)">
            <input className="input font-mono text-xs" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="auto-generated" />
          </Field>
          <Field label="Type">
            <select className="input" value={form.field_type} onChange={(e) => setForm({ ...form, field_type: e.target.value })}>
              {FIELD_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          {form.field_type === "select" && (
            <Field label="Options (comma-separated) *">
              <input className="input" value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} required placeholder="gold, silver, bronze" />
            </Field>
          )}
          <Field label="Help text"><input className="input" value={form.help_text} onChange={(e) => setForm({ ...form, help_text: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} /> Required
          </label>
          <button className="btn-primary" disabled={addField.isPending}>Add</button>
        </form>
      </Drawer>
    </div>
  );
}

export function AssetsPage() {
  const { orgId } = useParams();
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const { search, setSearch, includeArchived, setIncludeArchived } = useListFilter();

  const { data: types } = useQuery({
    queryKey: ["asset-types", orgId],
    queryFn: () => api<FlexibleAssetType[]>(`/api/asset-types/?organization=${orgId}`),
  });
  const { items: assets, total, hasMore, loadMore, isFetchingMore } = usePagedList<FlexibleAsset>({
    queryKey: ["assets", orgId, typeFilter, search, includeArchived],
    url: "/api/assets/",
    params: {
      organization: orgId,
      asset_type: typeFilter,
      search,
      include_archived: includeArchived,
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Flexible Assets" },
        ]}
        title="Flexible assets"
        description="Assets defined by custom types."
        actions={
          <>
            <ImpexButtons module="flexible-assets" organization={Number(orgId)} />
            <Link to={`/organizations/${orgId}/asset-types`} className="btn-secondary text-xs">Manage types</Link>
            <button className="btn-primary" onClick={() => setCreating(true)} disabled={!types?.length}>New asset</button>
          </>
        }
      />

      <ListFilterBar
        search={search}
        onSearch={setSearch}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        shown={assets.length}
        total={total}
        placeholder="Search…"
      >
        <select className="input max-w-xs" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="">All types</option>
          {(types || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </ListFilterBar>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>Type</th><th>Fields</th></tr>
          </thead>
          <tbody>
            {assets.map((a) => (
              <tr key={a.id} className={a.archived ? "row-archived" : undefined}>
                <td>
                  <Link to={`/organizations/${orgId}/assets/${a.id}`} className="font-medium text-primary-600 hover:underline">
                    {a.name}
                  </Link>
                  {a.archived && <span className="ml-2"><ArchivedBadge /></span>}
                </td>
                <td className="text-ink-muted">{a.asset_type_name}</td>
                <td className="max-w-md truncate text-xs text-ink-muted">
                  {Object.entries(a.values).filter(([, v]) => v != null && v !== "").map(([k, v]) => `${k}: ${v}`).join(" · ") || "—"}
                </td>
              </tr>
            ))}
            {assets.length === 0 && (
              <tr><td colSpan={3} className="py-10 text-center text-ink-faint">
                {search || includeArchived || typeFilter ? (
                  "No assets match your filter."
                ) : types?.length ? (
                  <div className="space-y-3">
                    <p>No assets yet.</p>
                    <button className="btn-primary text-xs hidden md:inline-flex" onClick={() => setCreating(true)}>New asset</button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p>No asset types defined yet.</p>
                    <Link className="btn-primary text-xs" to={`/organizations/${orgId}/asset-types`}>Create an asset type</Link>
                  </div>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
        <LoadMore shown={assets.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} />
      </div>

      <AssetFormDrawer
        open={creating}
        editing={null}
        organization={Number(orgId)}
        types={types || []}
        onClose={() => setCreating(false)}
      />
    </div>
  );
}

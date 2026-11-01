import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { api, Template } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useToast } from "../../lib/toast";
import { ConfirmDialog, Drawer, Field, PageHeader } from "../../components/ui";
import { FileText, Package, Pencil, Plus, Trash2 } from "lucide-react";

const FIELD_TYPES = [
  ["text", "Text"],
  ["long_text", "Long text"],
  ["number", "Number"],
  ["date", "Date"],
  ["boolean", "Yes/No"],
  ["select", "Select"],
  ["url", "URL"],
  ["email", "Email"],
  ["ip", "IP address"],
] as const;

interface TemplateField {
  key: string;
  label: string;
  field_type: string;
  required: boolean;
  options: string;
  help_text: string;
}

interface TemplateForm {
  kind: "document" | "asset_type";
  name: string;
  category: string;
  description: string;
  body: string;
  icon: string;
  fields: TemplateField[];
}

const emptyForm = (): TemplateForm => ({
  kind: "document",
  name: "",
  category: "",
  description: "",
  body: "",
  icon: "",
  fields: [],
});

function formFromTemplate(t: Template): TemplateForm {
  const data = (t.data || {}) as any;
  return {
    kind: t.kind,
    name: t.name,
    category: t.category,
    description: t.description,
    body: t.body,
    icon: t.kind === "asset_type" ? data.icon || "" : "",
    fields:
      t.kind === "asset_type"
        ? (data.fields || []).map((f: any) => ({
            key: f.key || "",
            label: f.label || "",
            field_type: f.field_type || "text",
            required: !!f.required,
            options: typeof f.options === "string" ? f.options : (f.options || []).join(", "),
            help_text: f.help_text || "",
          }))
        : [],
  };
}

export function TemplatesPage() {
  const { orgId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = user?.role === "administrator";
  const [kind, setKind] = useState<"" | "document" | "asset_type">("");
  const [instantiating, setInstantiating] = useState<Template | null>(null);
  const [title, setTitle] = useState("");
  const [editing, setEditing] = useState<Template | "new" | null>(null);
  const [form, setForm] = useState<TemplateForm>(emptyForm());
  const [deleting, setDeleting] = useState<Template | null>(null);

  const { data: templates } = useQuery({
    queryKey: ["templates", orgId, kind],
    queryFn: () => api<Template[]>(`/api/templates/?organization=${orgId}${kind ? `&kind=${kind}` : ""}`),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["templates", orgId] });

  const instantiate = useMutation({
    mutationFn: () =>
      api<{ id: number }>(`/api/templates/${instantiating?.id}/instantiate/`, {
        method: "POST",
        json: {
          organization: Number(orgId),
          ...(title ? (instantiating?.kind === "document" ? { title } : { name: title }) : {}),
        },
      }),
    onSuccess: (created) => {
      toast.push("Created from template", "success");
      setInstantiating(null);
      setTitle("");
      if (instantiating?.kind === "document") navigate(`/organizations/${orgId}/documents/${created.id}`);
      else navigate(`/organizations/${orgId}/asset-types/${created.id}`);
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const save = useMutation({
    mutationFn: () => {
      const isAsset = form.kind === "asset_type";
      const payload: any = {
        organization: Number(orgId),
        kind: form.kind,
        name: form.name,
        category: form.category,
        description: form.description,
        body: isAsset ? "" : form.body,
        data: isAsset
          ? {
              icon: form.icon,
              description: form.description,
              fields: form.fields.map((f, i) => ({
                key: f.key,
                label: f.label,
                field_type: f.field_type,
                required: f.required,
                options: f.options,
                help_text: f.help_text,
                order: i,
              })),
            }
          : {},
      };
      if (editing && editing !== "new") {
        return api(`/api/templates/${editing.id}/`, { method: "PATCH", json: payload });
      }
      return api(`/api/templates/`, { method: "POST", json: payload });
    },
    onSuccess: () => {
      invalidate();
      toast.push(editing === "new" ? "Template created" : "Template saved", "success");
      setEditing(null);
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e) || "Failed", "error"),
  });

  const remove = useMutation({
    mutationFn: () => api(`/api/templates/${deleting?.id}/`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      toast.push("Template deleted", "success");
      setDeleting(null);
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const openCreate = () => {
    setForm(emptyForm());
    setEditing("new");
  };
  const openEdit = (t: Template) => {
    setForm(formFromTemplate(t));
    setEditing(t);
  };

  const grouped = (templates || []).reduce<Record<string, Template[]>>((acc, t) => {
    (acc[t.category || "Uncategorized"] ||= []).push(t);
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Templates" },
        ]}
        title="Templates"
        description="Reusable document and asset-type templates for this organization."
        actions={
          <div className="flex items-center gap-2">
            <div className="flex gap-1 rounded-md border border-surface-border p-0.5">
              {([["", "All"], ["document", "Documents"], ["asset_type", "Asset types"]] as const).map(([v, l]) => (
                <button
                  key={v}
                  onClick={() => setKind(v)}
                  className={`rounded px-3 py-1 text-xs ${kind === v ? "bg-surface-hover font-medium text-primary-600" : "text-ink-muted hover:text-ink"}`}
                >
                  {l}
                </button>
              ))}
            </div>
            <button className="btn-primary text-xs" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" /> New template
            </button>
          </div>
        }
      />

      {Object.entries(grouped).map(([category, items]) => (
        <div key={category}>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">{category}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((t) => (
              <div key={t.id} className="card flex flex-col p-4">
                <div className="flex items-center gap-2">
                  {t.kind === "document" ? <FileText className="h-4 w-4 shrink-0 text-ink-muted" /> : <Package className="h-4 w-4 shrink-0 text-ink-muted" />}
                  <span className="font-medium">{t.name}</span>
                  {t.is_system && <span className="badge-neutral">system</span>}
                </div>
                <p className="mt-1 line-clamp-2 flex-1 text-xs text-ink-muted">{t.description}</p>
                <div className="mt-3 flex items-center gap-2">
                  <button className="btn-secondary py-1 text-xs" onClick={() => { setInstantiating(t); setTitle(""); }}>
                    Use template
                  </button>
                  {(!t.is_system || isAdmin) && (
                    <>
                      <button
                        className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                        title={t.is_system ? "Edit system template" : "Edit template"}
                        onClick={() => openEdit(t)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {!t.is_system && (
                        <button
                          className="rounded p-1 text-danger-fg hover:bg-surface-hover"
                          title="Delete template"
                          onClick={() => setDeleting(t)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      {(templates || []).length === 0 && (
        <div className="py-10 text-center text-ink-faint">
          No templates yet.
          <div className="mt-3">
            <button className="btn-primary text-xs" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" /> New template
            </button>
          </div>
        </div>
      )}

      <Drawer open={!!instantiating} onClose={() => setInstantiating(null)} title={`Use "${instantiating?.name}"`}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); instantiate.mutate(); }}>
          <p className="text-sm text-ink-muted">
            {instantiating?.kind === "document"
              ? "Creates a new document pre-filled with this template's content. You can edit it afterwards."
              : "Creates a new flexible asset type with the template's field definitions."}
          </p>
          <Field label={instantiating?.kind === "document" ? "Document title (optional)" : "Type name (optional)"}>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={instantiating?.name}
              autoFocus
            />
          </Field>
          <button className="btn-primary" disabled={instantiate.isPending}>
            {instantiate.isPending ? "Creating…" : "Create"}
          </button>
        </form>
      </Drawer>

      <Drawer
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === "new" ? "New template" : editing ? `Edit "${editing.name}"` : "Template"}
        wide
      >
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Kind">
              <select
                className="input"
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value as TemplateForm["kind"] })}
              >
                <option value="document">Document</option>
                <option value="asset_type">Asset type</option>
              </select>
            </Field>
            <Field label="Category">
              <input className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="e.g. Processes" />
            </Field>
          </div>
          <Field label="Name">
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <Field label="Description">
            <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>

          {form.kind === "document" ? (
            <Field label="Body (HTML)">
              <textarea
                className="input min-h-[180px] font-mono text-xs"
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
                placeholder="<h2>Heading</h2><p>Content…</p>"
              />
            </Field>
          ) : (
            <div className="space-y-3">
              <Field label="Icon (optional)">
                <input className="input" value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} placeholder="e.g. server" />
              </Field>
              <div className="flex items-center justify-between">
                <label className="label mb-0">Fields</label>
                <button
                  type="button"
                  className="btn-secondary py-1 text-xs"
                  onClick={() => setForm({ ...form, fields: [...form.fields, { key: "", label: "", field_type: "text", required: false, options: "", help_text: "" }] })}
                >
                  <Plus className="h-3 w-3" /> Add field
                </button>
              </div>
              {form.fields.length === 0 && <p className="text-xs text-ink-faint">No fields yet — add at least one.</p>}
              {form.fields.map((f, i) => (
                <div key={i} className="space-y-2 rounded-md border border-surface-border p-2">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      className="input"
                      placeholder="Label"
                      value={f.label}
                      onChange={(e) => {
                        const fields = [...form.fields];
                        fields[i] = { ...f, label: e.target.value };
                        setForm({ ...form, fields });
                      }}
                    />
                    <input
                      className="input font-mono text-xs"
                      placeholder="key"
                      value={f.key}
                      onChange={(e) => {
                        const fields = [...form.fields];
                        fields[i] = { ...f, key: e.target.value };
                        setForm({ ...form, fields });
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      className="input"
                      value={f.field_type}
                      onChange={(e) => {
                        const fields = [...form.fields];
                        fields[i] = { ...f, field_type: e.target.value };
                        setForm({ ...form, fields });
                      }}
                    >
                      {FIELD_TYPES.map(([v, l]) => (
                        <option key={v} value={v}>{l}</option>
                      ))}
                    </select>
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={f.required}
                        onChange={(e) => {
                          const fields = [...form.fields];
                          fields[i] = { ...f, required: e.target.checked };
                          setForm({ ...form, fields });
                        }}
                      />
                      Required
                    </label>
                  </div>
                  {f.field_type === "select" && (
                    <input
                      className="input text-xs"
                      placeholder="gold, silver, bronze"
                      value={f.options}
                      onChange={(e) => {
                        const fields = [...form.fields];
                        fields[i] = { ...f, options: e.target.value };
                        setForm({ ...form, fields });
                      }}
                    />
                  )}
                  <button
                    type="button"
                    className="text-xs text-danger-fg hover:underline"
                    onClick={() => setForm({ ...form, fields: form.fields.filter((_, j) => j !== i) })}
                  >
                    Remove field
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn-primary" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={!!deleting}
        title={`Delete "${deleting?.name}"?`}
        message="This template will be permanently removed. Documents or asset types already created from it are unaffected."
        confirmLabel="Delete"
        danger
        pending={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

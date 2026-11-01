import { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, asList, VaultItem } from "../../lib/api";
import { usePagedList } from "../../lib/usePagedList";
import { useToast } from "../../lib/toast";
import { PageHeader, Drawer, Field, ArchivedBadge, LoadMore } from "../../components/ui";
import { ListFilterBar, useListFilter } from "../../components/ListFilter";
import { ChevronDown, ChevronUp, Check, ExternalLink, FileText, KeyRound, LoaderCircle, Monitor, User } from "lucide-react";

const CATEGORIES: Record<string, string> = {
  password: "Password",
  ssh_key: "SSH key",
  api_key: "API key",
  certificate: "Certificate",
  other: "Other",
};

type SortKey = "title" | "username" | "category";

export function PasswordsPage() {
  const { orgId } = useParams();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<VaultItem | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "title", dir: 1 });
  const [category, setCategory] = useState("");
  const { search: filter, setSearch: setFilter, includeArchived, setIncludeArchived } = useListFilter();

  const base = `/organizations/${orgId}/passwords`;

  const { items: rows, total, hasMore, loadMore, isFetchingMore } = usePagedList<VaultItem>({
    queryKey: ["vault", orgId, includeArchived, filter, category, sort.key, sort.dir],
    url: "/api/vault/items/",
    params: {
      organization: orgId,
      include_archived: includeArchived,
      search: filter,
      category,
      ordering: `${sort.dir === 1 ? "" : "-"}${sort.key}`,
    },
  });

  const toggleSort = (key: SortKey) =>
    setSort((s) => ({ key, dir: s.key === key && s.dir === 1 ? -1 : 1 }));

  const sortArrow = (key: SortKey) =>
    sort.key === key ? (sort.dir === 1 ? <ChevronUp className="inline h-3 w-3" /> : <ChevronDown className="inline h-3 w-3" />) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Passwords" },
        ]}
        title="Passwords"
        actions={
          <>
            <button className="btn-secondary text-xs" onClick={() => setReportOpen(true)}>
              At-risk report
            </button>
            <button
              className="btn-primary"
              onClick={() => { setEditing(null); setCreating(true); }}
            >
              + New
            </button>
          </>
        }
      />

      <ListFilterBar
        search={filter}
        onSearch={setFilter}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        shown={rows.length}
        total={total}
        placeholder="Search title, username or URL…"
      >
        <select
          className="input w-auto shrink-0 py-1 text-xs"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">All categories</option>
          {Object.entries(CATEGORIES).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
      </ListFilterBar>

      <div className="space-y-2 md:hidden">
        {rows.map((it) => (
          <Link key={it.id} to={`${base}/${it.id}`} className={`card block p-3 ${it.archived ? "opacity-60" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{it.title}</div>
                <div className="truncate text-xs text-ink-muted">{it.username || "No username"}</div>
              </div>
              <span className={
                it.rotation_status === "overdue" ? "badge-danger" :
                it.rotation_status === "due" ? "badge-warning" :
                it.rotation_status === "ok" ? "badge-success" : "badge-neutral"
              }>{it.rotation_status}</span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-ink-faint">
              <span>{CATEGORIES[it.category] || it.category}</span>
              <span>{it.document_title || it.configuration_title || "Not linked"}</span>
            </div>
          </Link>
        ))}
        {rows.length === 0 && (
          <div className="card px-4 py-10 text-center text-sm text-ink-faint">
            {filter || includeArchived || category ? "No items match your filter." : "No vault items yet."}
          </div>
        )}
        <div className="card"><LoadMore shown={rows.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} /></div>
      </div>

      <div className="card overflow-x-auto hidden md:block">
        <table className="table">
          <thead>
            <tr>
              <th className="cursor-pointer select-none" onClick={() => toggleSort("title")}>
                Name {sortArrow("title")}
              </th>
              <th className="w-28">Actions</th>
              <th className="cursor-pointer select-none" onClick={() => toggleSort("username")}>
                Username {sortArrow("username")}
              </th>
              <th className="cursor-pointer select-none" onClick={() => toggleSort("category")}>
                Category {sortArrow("category")}
              </th>
              <th>Links</th>
              <th>Rotation</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((it) => (
              <tr key={it.id} className={`group hover:bg-surface-muted ${it.archived ? "row-archived" : ""}`}>
                <td>
                  <Link to={`${base}/${it.id}`} className="font-medium text-primary-700 hover:underline">
                    {it.title}
                  </Link>
                  {it.archived && <span className="ml-2"><ArchivedBadge /></span>}
                </td>
                <td className="whitespace-nowrap">
                  <RowActions item={it} />
                </td>
                <td className="text-ink-muted">{it.username || "—"}</td>
                <td className="text-ink-muted">{CATEGORIES[it.category] || it.category}</td>
                <td>
                  <div className="flex flex-wrap gap-1 text-[11px] text-ink-faint">
                    {it.document_title && (
                      <Link className="inline-flex items-center gap-1 rounded bg-surface-muted px-1 hover:text-ink" to={`/organizations/${orgId}/documents/${it.document}`}>
                        <FileText className="h-3 w-3 shrink-0" />
                        {it.document_title}
                      </Link>
                    )}
                    {it.configuration_title && (
                      <Link className="inline-flex items-center gap-1 rounded bg-surface-muted px-1 hover:text-ink" to={`/organizations/${orgId}/configurations/${it.configuration}`}>
                        <Monitor className="h-3 w-3 shrink-0" />
                        {it.configuration_title}
                      </Link>
                    )}
                  </div>
                </td>
                <td>
                  <span
                    className={
                      it.rotation_status === "overdue" ? "badge-danger" :
                      it.rotation_status === "due" ? "badge-warning" :
                      it.rotation_status === "ok" ? "badge-success" : "badge-neutral"
                    }
                  >
                    {it.rotation_status}
                  </span>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-10 text-center text-ink-faint">
                  {filter || includeArchived || category ? (
                    "No items match your filter."
                  ) : (
                    <div className="space-y-3">
                      <p>No vault items yet.</p>
                      <button className="btn-primary text-xs" onClick={() => { setEditing(null); setCreating(true); }}>New vault item</button>
                    </div>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <LoadMore shown={rows.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} />
      </div>

      <ItemFormDrawer
        open={creating}
        editing={editing}
        orgId={Number(orgId)}
        onClose={() => { setCreating(false); setEditing(null); }}
        onEdit={(it) => { setEditing(it); setCreating(true); }}
      />

      <AtRiskDrawer open={reportOpen} onClose={() => setReportOpen(false)} orgId={Number(orgId)} />
    </div>
  );
}

/** Copy-username / copy-password / open-url icons (IT Glue Actions column). */
function RowActions({ item }: { item: VaultItem }) {
  const toast = useToast();

  const reveal = useMutation({
    mutationFn: () => api<{ secret: string }>(`/api/vault/items/${item.id}/reveal/`),
    onSuccess: (d) => {
      navigator.clipboard?.writeText(d.secret).then(
        () => toast.push(`Password for “${item.title}” copied`, "success"),
        () => toast.push("Clipboard unavailable", "error")
      );
    },
    onError: (e: any) => toast.push(e.detail || "Reveal failed", "error"),
  });

  const copyUser = () => {
    if (!item.username) return;
    navigator.clipboard?.writeText(item.username).then(
      () => toast.push("Username copied", "success"),
      () => toast.push("Clipboard unavailable", "error")
    );
  };

  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        className={`rounded p-1 hover:bg-surface-hover ${item.username ? "text-ink-muted" : "text-ink-faint/40"}`}
        title={item.username ? "Copy username" : "No username"}
        disabled={!item.username}
        onClick={copyUser}
      >
        <User className="h-4 w-4" />
      </button>
      <button
        className={`rounded p-1 hover:bg-surface-hover ${item.has_secret ? "text-ink-muted" : "text-ink-faint/40"}`}
        title={item.has_secret ? "Copy password" : "No password stored"}
        disabled={!item.has_secret || reveal.isPending}
        onClick={() => reveal.mutate()}
      >
        {reveal.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
      </button>
      {item.url && (
        <a
          className="rounded p-1 text-ink-muted hover:bg-surface-hover"
          title="Open URL"
          href={item.url}
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink className="h-4 w-4" />
        </a>
      )}
    </span>
  );
}

const EMPTY = { title: "", category: "password", username: "", url: "", secret: "", otp_seed: "", notes: "", rotation_period_days: "0", document: "", configuration: "" };

function ItemFormDrawer({
  open,
  editing,
  orgId,
  onClose,
  onEdit,
}: {
  open: boolean;
  editing: VaultItem | null;
  orgId: number;
  onClose: () => void;
  onEdit: (it: VaultItem) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [loadedFor, setLoadedFor] = useState<number | null>(null);
  const [genOpts, setGenOpts] = useState({ length: 20, symbols: true, digits: true });

  // sync form when opening for edit
  const editId = editing?.id ?? null;
  if (editId && loadedFor !== editId) {
    setLoadedFor(editId);
    setForm({
      ...EMPTY,
      title: editing!.title,
      category: editing!.category,
      username: editing!.username,
      url: editing!.url,
      notes: editing!.notes,
      rotation_period_days: String(editing!.rotation_period_days),
      document: editing!.document ? String(editing!.document) : "",
      configuration: editing!.configuration ? String(editing!.configuration) : "",
      secret: "",
      otp_seed: "",
    });
  }
  if (!editId && loadedFor !== null) {
    setLoadedFor(null);
    setForm(EMPTY);
  }

  const { data: documents } = useQuery({
    queryKey: ["documents-select", orgId],
    queryFn: () => api<{ id: number; title: string }[]>(`/api/documents/?organization=${orgId}`),
    enabled: open,
  });
  const { data: configurations } = useQuery({
    queryKey: ["configurations-select", orgId],
    queryFn: () => api<{ id: number; hostname: string; display_name: string }[]>(`/api/configurations/?organization=${orgId}`),
    enabled: open,
  });

  const save = useMutation({
    mutationFn: () => {
      const json: Record<string, unknown> = {
        organization: orgId,
        title: form.title,
        category: form.category,
        username: form.username,
        url: form.url,
        notes: form.notes,
        rotation_period_days: Number(form.rotation_period_days) || 0,
        document: form.document ? Number(form.document) : null,
        configuration: form.configuration ? Number(form.configuration) : null,
      };
      if (form.secret) json.secret = form.secret;
      if (form.otp_seed) json.otp_seed = form.otp_seed;
      return editing
        ? api(`/api/vault/items/${editing.id}/`, { method: "PATCH", json })
        : api("/api/vault/items/", { method: "POST", json });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vault", String(orgId)] });
      qc.invalidateQueries({ queryKey: ["sidebar"] });
      toast.push(editing ? "Saved" : "Item created", "success");
      onClose();
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  const generate = () => {
    const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz",
      genOpts.digits ? "23456789" : "", genOpts.symbols ? "!@#$%^&*()-_=+" : ""].filter(Boolean);
    const alphabet = sets.join("");
    const arr = new Uint32Array(genOpts.length);
    crypto.getRandomValues(arr);
    let out = sets.map((s) => s[arr[0] % s.length]).join("");
    for (let i = out.length; i < genOpts.length; i++) out += alphabet[arr[i] % alphabet.length];
    setForm((f) => ({ ...f, secret: out.split("").sort(() => Math.random() - 0.5).join("") }));
  };

  return (
    <Drawer open={open} onClose={onClose} title={editing ? "Edit item" : "New vault item"} wide>
      <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Title *">
          <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label="Username">
            <input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
          </Field>
        </div>
        <Field label="URL"><input className="input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></Field>
        <Field label={editing ? "New password (leave blank to keep)" : "Password"}>
          <div className="flex gap-2">
            <input className="input font-mono text-xs" type="text" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
            <button type="button" className="btn-secondary shrink-0 text-xs" onClick={generate}>Generate</button>
          </div>
          <div className="mt-1 flex items-center gap-3 text-xs text-ink-muted">
            <label className="flex items-center gap-1">length
              <input type="number" min={8} max={64} className="input w-16 py-0.5" value={genOpts.length}
                onChange={(e) => setGenOpts({ ...genOpts, length: Number(e.target.value) })} />
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={genOpts.symbols} onChange={(e) => setGenOpts({ ...genOpts, symbols: e.target.checked })} /> symbols
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={genOpts.digits} onChange={(e) => setGenOpts({ ...genOpts, digits: e.target.checked })} /> digits
            </label>
          </div>
        </Field>
        <Field label="OTP seed (base32, optional)">
          <input className="input font-mono text-xs" value={form.otp_seed} onChange={(e) => setForm({ ...form, otp_seed: e.target.value })} placeholder="JBSWY3DPEHPK3PXP" />
        </Field>
        <Field label="Rotation period (days, 0 = none)">
          <input className="input" type="number" min={0} value={form.rotation_period_days} onChange={(e) => setForm({ ...form, rotation_period_days: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Linked document">
            <select className="input" value={form.document} onChange={(e) => setForm({ ...form, document: e.target.value })}>
              <option value="">— none —</option>
              {asList(documents).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </Field>
          <Field label="Linked configuration">
            <select className="input" value={form.configuration} onChange={(e) => setForm({ ...form, configuration: e.target.value })}>
              <option value="">— none —</option>
              {asList(configurations).map((c) => (
                <option key={c.id} value={c.id}>{c.display_name || c.hostname}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Notes"><textarea className="input" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <button className="btn-primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>
      </form>
    </Drawer>
  );
}

function AtRiskDrawer({ open, onClose, orgId }: { open: boolean; onClose: () => void; orgId: number }) {
  const { data: report } = useQuery({
    queryKey: ["vault-report", orgId],
    queryFn: () => api(`/api/vault/report/?organization=${orgId}`),
    enabled: open,
  });

  return (
    <Drawer open={open} onClose={onClose} title="At-risk report" wide>
      {report ? (
        <div className="space-y-4 text-sm">
          <div className="flex items-center gap-3">
            <div className={`grid h-14 w-14 place-items-center rounded-full text-lg font-bold ${(report as any).score >= 80 ? "bg-success-bg text-success-fg" : (report as any).score >= 50 ? "bg-warning-bg text-warning-fg" : "bg-danger-bg text-danger-fg"}`}>
              {(report as any).score}
            </div>
            <div>
              <div className="font-semibold">Vault health score</div>
              <div className="text-ink-muted">{(report as any).total} items tracked</div>
            </div>
          </div>
          <ReportGroup title="Reused secrets" rows={(report as any).reused.map((g: VaultItem[]) => g.map((i) => i.title).join(" = "))} tone="danger" />
          <ReportGroup title="Overdue rotation" rows={(report as any).overdue.map((i: VaultItem) => i.title)} tone="warning" />
          <ReportGroup title="No rotation policy" rows={(report as any).no_rotation_policy.map((i: VaultItem) => i.title)} tone="neutral" />
          <ReportGroup title="Stale (>1y, no policy)" rows={(report as any).stale.map((i: VaultItem) => i.title)} tone="neutral" />
        </div>
      ) : (
        <div className="text-ink-muted">Loading…</div>
      )}
    </Drawer>
  );
}

function ReportGroup({ title, rows, tone }: { title: string; rows: string[]; tone: "danger" | "warning" | "neutral" }) {
  return (
    <div>
      <div className="mb-1 font-medium">{title} <span className="text-ink-faint">({rows.length})</span></div>
      {rows.length === 0 ? (
        <div className="flex items-center gap-1 text-xs text-ink-faint"><Check className="h-3.5 w-3.5 text-success-fg" />None</div>
      ) : (
        <ul className="space-y-0.5">
          {rows.map((r, i) => (
            <li key={i} className={tone === "danger" ? "text-danger-fg" : tone === "warning" ? "text-warning-fg" : "text-ink-muted"}>• {r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import * as Popover from "@radix-ui/react-popover";
import { Configuration } from "../../lib/api";
import { usePagedList } from "../../lib/usePagedList";
import { useAuth } from "../../lib/auth";
import { useToast } from "../../lib/toast";
import { ImpexButtons } from "../../components/ImpexButtons";
import { ArchivedBadge, LoadMore, PageHeader } from "../../components/ui";
import { ListFilterBar, useListFilter } from "../../components/ListFilter";
import { ConfigurationFormDrawer } from "../../components/ItemForms";
import { OsIcon } from "../../components/OsIcon";
import { ChevronDown, ChevronUp, Copy, GripVertical, Hash, SlidersHorizontal } from "lucide-react";

type ColumnId =
  | "name"
  | "status"
  | "type"
  | "os"
  | "version"
  | "primary_ip"
  | "serial_number"
  | "expires"
  | "location"
  | "contact"
  | "updated"
  | "created"
  | "hostname"
  | "primary_mac"
  | "position"
  | "installed_by"
  | "installed"
  | "purchased_by"
  | "notes"
  | "os_notes"
  | "purchased"
  | "manufacturer"
  | "model";

type ColumnDef = {
  id: ColumnId;
  label: string;
  defaultVisible?: boolean;
  locked?: boolean;
};

const COLUMNS: ColumnDef[] = [
  { id: "name", label: "Name", defaultVisible: true, locked: true },
  { id: "status", label: "Status", defaultVisible: true },
  { id: "type", label: "Type", defaultVisible: true },
  { id: "os", label: "OS", defaultVisible: true },
  { id: "version", label: "Version", defaultVisible: true },
  { id: "primary_ip", label: "Primary IP", defaultVisible: true },
  { id: "serial_number", label: "Serial Number", defaultVisible: true },
  { id: "expires", label: "Expires", defaultVisible: true },
  { id: "location", label: "Location", defaultVisible: true },
  { id: "contact", label: "Contact", defaultVisible: true },
  { id: "updated", label: "Updated" },
  { id: "created", label: "Created" },
  { id: "hostname", label: "Hostname" },
  { id: "primary_mac", label: "Primary MAC Address" },
  { id: "position", label: "Position" },
  { id: "installed_by", label: "Installed By" },
  { id: "installed", label: "Installed" },
  { id: "purchased_by", label: "Purchased By" },
  { id: "notes", label: "Notes" },
  { id: "os_notes", label: "OS Notes" },
  { id: "purchased", label: "Purchased" },
  { id: "manufacturer", label: "Manufacturer" },
  { id: "model", label: "Model" },
];

const COLUMN_BY_ID = Object.fromEntries(COLUMNS.map((c) => [c.id, c])) as Record<ColumnId, ColumnDef>;
const DEFAULT_ORDER = COLUMNS.map((c) => c.id);
const DEFAULT_HIDDEN = COLUMNS.filter((c) => !c.defaultVisible).map((c) => c.id);

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  inactive: "Inactive",
  in_repair: "In Repair",
  retired: "Retired",
};

const statusLabel = (s: string) => STATUS_LABELS[s] || s;

const fmtDate = (value?: string | null) => (value ? new Date(value).toLocaleString() : "—");

type Prefs = { order: ColumnId[]; hidden: ColumnId[] };

function loadPrefs(key: string): Prefs | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    const known = new Set<ColumnId>(DEFAULT_ORDER);
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((id): id is ColumnId => known.has(id as ColumnId))
      : [];
    for (const id of DEFAULT_ORDER) if (!order.includes(id)) order.push(id);
    const hidden = Array.isArray(parsed.hidden)
      ? parsed.hidden.filter((id): id is ColumnId => known.has(id as ColumnId))
      : [...DEFAULT_HIDDEN];
    return { order, hidden: hidden.filter((id) => id !== "name") };
  } catch {
    return null;
  }
}

function useColumnPrefs(key: string) {
  const [order, setOrder] = useState<ColumnId[]>(DEFAULT_ORDER);
  const [hidden, setHidden] = useState<ColumnId[]>(DEFAULT_HIDDEN);
  const loadedKey = useRef<string | null>(null);

  useEffect(() => {
    const stored = loadPrefs(key);
    setOrder(stored?.order ?? DEFAULT_ORDER);
    setHidden(stored?.hidden ?? DEFAULT_HIDDEN);
    loadedKey.current = key;
  }, [key]);

  useEffect(() => {
    if (loadedKey.current !== key) return;
    localStorage.setItem(key, JSON.stringify({ order, hidden } satisfies Prefs));
  }, [key, order, hidden]);

  const reset = () => {
    setOrder(DEFAULT_ORDER);
    setHidden(DEFAULT_HIDDEN);
  };

  return { order, setOrder, hidden, setHidden, reset };
}

export function ConfigurationsPage() {
  const { orgId } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [sort, setSort] = useState<{ key: ColumnId; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [dragId, setDragId] = useState<ColumnId | null>(null);
  const { search, setSearch, includeArchived, setIncludeArchived } = useListFilter();
  const storageKey = `config-columns:${user?.email || "anon"}:${orgId}`;
  const { order, setOrder, hidden, setHidden, reset } = useColumnPrefs(storageKey);

  const {
    items: rows,
    total,
    hasMore,
    loadMore,
    isFetchingMore,
  } = usePagedList<Configuration>({
    queryKey: ["configs", orgId, search, includeArchived, sort.key, sort.dir],
    url: "/api/configurations/",
    params: {
      organization: orgId,
      search,
      include_archived: includeArchived,
      ordering: `${sort.dir === 1 ? "" : "-"}${sort.key}`,
    },
  });

  const visible = useMemo(() => {
    const hiddenSet = new Set(hidden);
    return order.filter((id) => !hiddenSet.has(id)).map((id) => COLUMN_BY_ID[id]);
  }, [order, hidden]);

  const toggleSort = (key: ColumnId) =>
    setSort((s) => ({ key, dir: s.key === key && s.dir === 1 ? -1 : 1 }));
  const sortArrow = (key: ColumnId) =>
    sort.key === key ? (sort.dir === 1 ? <ChevronUp className="inline h-3 w-3" /> : <ChevronDown className="inline h-3 w-3" />) : null;

  const toggleVisible = (id: ColumnId) => {
    if (COLUMN_BY_ID[id]?.locked) return;
    setHidden((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const moveColumn = (from: ColumnId, to: ColumnId) => {
    setOrder((prev) => {
      const fromIdx = prev.indexOf(from);
      const toIdx = prev.indexOf(to);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
      const next = [...prev];
      next.splice(fromIdx, 1);
      next.splice(toIdx, 0, from);
      return next;
    });
  };

  const copy = (value: string | null, label: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).then(
      () => toast.push(`${label} copied`, "success"),
      () => toast.push("Clipboard unavailable", "error")
    );
  };

  const th = (col: ColumnDef) => (
    <th key={col.id} className="cursor-pointer select-none whitespace-nowrap" onClick={() => toggleSort(col.id)}>
      {col.label} {sortArrow(col.id)}
    </th>
  );

  const cell = (c: Configuration, id: ColumnId) => {
    switch (id) {
      case "name":
        return (
          <td key={id}>
            <Link to={`/organizations/${orgId}/configurations/${c.id}`} className="font-medium text-primary-600 hover:underline">
              {c.name || c.hostname}
            </Link>
            {c.archived && <span className="ml-2"><ArchivedBadge /></span>}
          </td>
        );
      case "status":
        return <td key={id} className="text-ink-muted whitespace-nowrap">{statusLabel(c.status || "") || "—"}</td>;
      case "type":
        return <td key={id} className="text-ink-muted">{c.configuration_type_name || "—"}</td>;
      case "os":
        return (
          <td key={id}>
            {c.operating_system || c.os_version ? (
              <OsIcon os={c.operating_system || c.os_version} />
            ) : (
              <span className="text-ink-muted">—</span>
            )}
          </td>
        );
      case "version":
        return <td key={id} className="text-ink-muted whitespace-nowrap">{c.os_version || "—"}</td>;
      case "primary_ip":
        return <td key={id} className="font-mono text-xs">{c.primary_ip || "—"}</td>;
      case "serial_number":
        return <td key={id} className="text-ink-muted">{c.serial_number || "—"}</td>;
      case "expires":
        return <td key={id} className="text-ink-muted whitespace-nowrap">{c.warranty_expires || "—"}</td>;
      case "location":
        return <td key={id} className="text-ink-muted">{c.location_name || "—"}</td>;
      case "contact":
        return <td key={id} className="text-ink-muted">{c.contact_name || "—"}</td>;
      case "updated":
        return <td key={id} className="text-ink-muted whitespace-nowrap">{fmtDate(c.updated_at)}</td>;
      case "created":
        return <td key={id} className="text-ink-muted whitespace-nowrap">{fmtDate(c.created_at)}</td>;
      case "hostname":
        return <td key={id} className="font-mono text-xs">{c.hostname || "—"}</td>;
      case "primary_mac":
        return <td key={id} className="font-mono text-xs">{c.primary_mac || "—"}</td>;
      case "position":
        return <td key={id} className="text-ink-muted">{c.position || "—"}</td>;
      case "installed_by":
        return <td key={id} className="text-ink-muted">{c.installed_by || "—"}</td>;
      case "installed":
        return <td key={id} className="text-ink-muted whitespace-nowrap">{c.installed_at || "—"}</td>;
      case "purchased_by":
        return <td key={id} className="text-ink-muted">{c.purchased_by || "—"}</td>;
      case "notes":
        return (
          <td key={id} className="text-ink-muted">
            {c.notes ? <span className="block max-w-[18rem] truncate" title={c.notes}>{c.notes}</span> : "—"}
          </td>
        );
      case "os_notes":
        return (
          <td key={id} className="text-ink-muted">
            {c.os_notes ? <span className="block max-w-[18rem] truncate" title={c.os_notes}>{c.os_notes}</span> : "—"}
          </td>
        );
      case "purchased":
        return <td key={id} className="text-ink-muted whitespace-nowrap">{c.purchase_date || "—"}</td>;
      case "manufacturer":
        return <td key={id} className="text-ink-muted">{c.manufacturer || "—"}</td>;
      case "model":
        return <td key={id} className="text-ink-muted">{c.model || "—"}</td>;
      default:
        return <td key={id} />;
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Configurations" },
        ]}
        title="Configurations"
        description="Devices and assets with an IP or serial identity."
        actions={
          <>
            <Popover.Root>
              <Popover.Trigger asChild>
                <button className="btn-secondary flex items-center gap-1.5">
                  <SlidersHorizontal className="h-4 w-4" /> List view
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  sideOffset={6}
                  className="z-50 w-80 rounded-lg border border-surface-border bg-surface p-3 shadow-popover"
                >
                  <div className="mb-1 text-sm font-semibold">List View Options</div>
                  <p className="mb-3 text-xs text-ink-muted">Customize column visibility and order. Show/hide columns with checkboxes. Drag and drop to reorder.</p>
                  <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
                    {order.map((id) => {
                      const col = COLUMN_BY_ID[id];
                      return (
                        <div
                          key={id}
                          draggable
                          onDragStart={(e) => {
                            setDragId(id);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (dragId) moveColumn(dragId, id);
                            setDragId(null);
                          }}
                          onDragEnd={() => setDragId(null)}
                          className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-hover ${
                            dragId === id ? "opacity-50" : ""
                          }`}
                        >
                          <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-ink-faint" />
                          <input
                            type="checkbox"
                            checked={!hidden.includes(id)}
                            disabled={col.locked}
                            onChange={() => toggleVisible(id)}
                          />
                          <span className={col.locked ? "text-ink-muted" : ""}>{col.label}</span>
                          {col.locked && <span className="ml-auto text-[10px] uppercase tracking-wide text-ink-faint">Always</span>}
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-3 flex justify-end border-t border-surface-border pt-3">
                    <button className="btn-secondary text-xs" onClick={reset}>Reset to defaults</button>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
            <ImpexButtons module="configurations" organization={Number(orgId)} />
            <button className="btn-primary" onClick={() => setCreating(true)}>New configuration</button>
          </>
        }
      />
      <ListFilterBar
        search={search}
        onSearch={setSearch}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        shown={rows.length}
        total={total}
        placeholder="Search hostname, IP, serial…"
      />
      <div className="space-y-2 md:hidden">
        {rows.map((c) => (
          <Link
            key={c.id}
            to={`/organizations/${orgId}/configurations/${c.id}`}
            className="card block p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-medium text-primary-600">{c.name || c.hostname}</div>
                <div className="truncate text-xs text-ink-muted">
                  {c.configuration_type_name || "Configuration"} · {c.primary_ip || "No IP"}
                </div>
              </div>
              <span className={c.status === "active" ? "badge-success" : c.status === "in_repair" ? "badge-warning" : "badge-neutral"}>
                {statusLabel(c.status || "")}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-faint">
              <span>{c.location_name || "No location"}</span>
              <span>{c.operating_system || c.os_version || "No OS"}</span>
              {c.archived && <span className="badge-archived">Archived</span>}
            </div>
          </Link>
        ))}
        {rows.length === 0 && (
          <div className="card px-4 py-10 text-center text-sm text-ink-faint">
            {search || includeArchived ? "No configurations match your filter." : "No configurations yet."}
          </div>
        )}
        <div className="card">
          <LoadMore shown={rows.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} />
        </div>
      </div>

      <div className="card table-wrap hidden md:block">
        <table className="table min-w-max">
          <thead>
            <tr>
              {visible.map(th)}
              <th className="w-24 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className={c.archived ? "row-archived" : undefined}>
                {visible.map((col) => cell(c, col.id))}
                <td className="text-right">
                  <span className="inline-flex items-center gap-1.5">
                    {c.serial_number && (
                      <button
                        className="rounded p-1 text-ink-muted hover:bg-surface-hover"
                        title="Copy serial number"
                        onClick={() => copy(c.serial_number, "Serial number")}
                      >
                        <Hash className="h-4 w-4" />
                      </button>
                    )}
                    {c.primary_ip && (
                      <button
                        className="rounded p-1 text-ink-muted hover:bg-surface-hover"
                        title="Copy primary IP"
                        onClick={() => copy(c.primary_ip, "Primary IP")}
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                    )}
                  </span>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={visible.length + 1} className="py-10 text-center text-ink-faint">
                {search || includeArchived ? (
                  "No configurations match your filter."
                ) : (
                  <div className="space-y-3">
                    <p>No configurations yet.</p>
                    <button className="btn-primary text-xs" onClick={() => setCreating(true)}>New configuration</button>
                  </div>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
        <LoadMore shown={rows.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} />
      </div>

      <ConfigurationFormDrawer
        open={creating}
        editing={null}
        organization={Number(orgId)}
        onClose={() => setCreating(false)}
      />
    </div>
  );
}

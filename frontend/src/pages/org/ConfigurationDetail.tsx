import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { api, Configuration, ConfigurationInterface, useRecordView } from "../../lib/api";
import { useToast } from "../../lib/toast";
import { useIsMobile } from "../../lib/useIsMobile";
import { ArchivedBadge, ConfirmDialog, Drawer, Field, PageHeader, useItemArchive } from "../../components/ui";
import { Attachments } from "../../components/Attachments";
import { LinkedItems } from "../../components/OrgBits";
import { ItemFields, ItemLayout, NoteCard } from "../../components/ItemLayout";
import { ConfigurationFormDrawer } from "../../components/ItemForms";
import { RestoreRevisionConfirm, RevisionPreview, VersionHistoryCard, VersionPreviewActions, useRevisionHistory } from "../../components/Revisions";

type IfaceField = "name" | "ip_address" | "mac_address" | "vlan";

export function ConfigurationDetailPage() {
  const { orgId, id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const isMobile = useIsMobile();
  const [ifaceOpen, setIfaceOpen] = useState(false);
  const [ifaceDelete, setIfaceDelete] = useState<ConfigurationInterface | null>(null);
  const [editing, setEditing] = useState(false);
  const [iface, setIface] = useState({ name: "", ip_address: "", mac_address: "", vlan: "", subnet: "", port: "", notes: "" });
  // Inline interface editing: pending field changes per interface id, plus the
  // cell currently in edit mode. Edits are staged locally; Save persists them
  // (one new revision). Clicking outside a cell commits the typed value to the
  // pending set, it does not hit the server.
  const [pendingEdits, setPendingEdits] = useState<Record<number, Partial<ConfigurationInterface>>>({});
  const pendingRef = useRef(pendingEdits);
  pendingRef.current = pendingEdits;
  const [activeCell, setActiveCell] = useState<{ id: number; field: IfaceField } | null>(null);
  const [cellValue, setCellValue] = useState("");
  const cellRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (activeCell && cellRef.current) {
      cellRef.current.focus();
      cellRef.current.select();
    }
  }, [activeCell]);

  const { data: config } = useQuery({
    queryKey: ["config", id],
    queryFn: () => api<Configuration>(`/api/configurations/${id}/`),
  });

  useRecordView({
    organization: config?.organization,
    content_type: "assets.configuration",
    object_id: config?.id,
    label: config?.hostname || "",
    path: `/organizations/${orgId}/configurations/${id}`,
  });

  const hist = useRevisionHistory({
    contentType: "assets.configuration",
    objectId: config?.id ?? null,
    organization: config?.organization ?? 0,
    onRestored: () => qc.invalidateQueries({ queryKey: ["config", id] }),
  });
  const arch = useItemArchive({
    endpoint: "/api/configurations",
    id: config?.id ?? null,
    archived: !!config?.archived,
    label: config?.hostname || "",
    queryKey: ["config", id],
    listQueryKey: ["configurations", orgId],
  });

  const addInterface = useMutation({
    mutationFn: () => api<ConfigurationInterface>(`/api/configurations/${id}/interfaces/`, { method: "POST", json: { ...iface, ip_address: iface.ip_address || null } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["config", id] });
      qc.invalidateQueries({ queryKey: ["revisions", "assets.configuration"] });
      toast.push("Interface added", "success");
      setIfaceOpen(false);
      setIface({ name: "", ip_address: "", mac_address: "", vlan: "", subnet: "", port: "", notes: "" });
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const delInterface = useMutation({
    mutationFn: (ifaceId: number) => api(`/api/configurations/${id}/interfaces/${ifaceId}/`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["config", id] });
      qc.invalidateQueries({ queryKey: ["revisions", "assets.configuration"] });
      setIfaceDelete(null);
    },
  });

  const copyConfig = useMutation({
    mutationFn: () => api<Configuration>(`/api/configurations/${id}/copy/`, { method: "POST", json: {} }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["configs", orgId] });
      qc.invalidateQueries({ queryKey: ["sidebar"] });
      toast.push("Configuration copied", "success");
      navigate(`/organizations/${orgId}/configurations/${created.id}`);
    },
    onError: (e: any) => toast.push(e.detail || "Failed to copy", "error"),
  });

  // Save replaces Edit as soon as a cell is being edited or changes are staged.
  const hasPendingEdits = activeCell != null || Object.keys(pendingEdits).length > 0;

  const startCellEdit = (i: ConfigurationInterface, field: IfaceField) => {
    if (isMobile) return;
    const current = pendingEdits[i.id]?.[field] ?? i[field] ?? "";
    setCellValue(String(current));
    setActiveCell({ id: i.id, field });
  };

  // Commit the typed value into the pending set (click-outside / Enter).
  // A value equal to the original is not a change — drop it so Save reverts
  // to Edit when nothing is actually modified.
  const commitCell = () => {
    if (!activeCell) return;
    const { id: ifaceId, field } = activeCell;
    const original = (config?.interfaces || []).find((x) => x.id === ifaceId);
    const origVal = original ? String(original[field] ?? "") : "";
    const next = { ...pendingRef.current };
    if (cellValue === origVal) {
      if (next[ifaceId]) {
        const rest = { ...next[ifaceId] };
        delete rest[field];
        if (Object.keys(rest).length) next[ifaceId] = rest;
        else delete next[ifaceId];
      }
    } else {
      next[ifaceId] = { ...next[ifaceId], [field]: cellValue };
    }
    pendingRef.current = next;
    setPendingEdits(next);
    setActiveCell(null);
  };

  const cancelCell = () => setActiveCell(null);

  const saveEdits = useMutation({
    mutationFn: () => {
      // read from the ref: the Save click's mousedown blurs the cell first,
      // and its setState may not have flushed into this closure yet.
      const updates = Object.entries(pendingRef.current).map(([ifaceId, fields]) => ({ id: Number(ifaceId), ...fields }));
      return api(`/api/configurations/${id}/interfaces/save/`, { method: "POST", json: { updates } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["config", id] });
      qc.invalidateQueries({ queryKey: ["revisions", "assets.configuration"] });
      pendingRef.current = {};
      setPendingEdits({});
      setActiveCell(null);
      toast.push("Interfaces saved — new version created", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to save", "error"),
  });

  // Double-click value → edit; Save button persists. Clicking outside commits.
  const displayValue = (i: ConfigurationInterface, field: IfaceField) => {
    const v = pendingEdits[i.id]?.[field] ?? i[field];
    return v == null ? "" : String(v);
  };

  // Manual interface order. Up/down persists immediately; a local override keeps
  // the list in the new order until the server echo arrives (avoids flicker).
  const [orderOverride, setOrderOverride] = useState<number[] | null>(null);
  const serverOrderKey = (config?.interfaces || []).map((i) => i.id).join(",");
  useEffect(() => {
    setOrderOverride(null);
  }, [serverOrderKey]);

  const reorder = useMutation({
    mutationFn: (order: number[]) =>
      api(`/api/configurations/${id}/interfaces/reorder/`, { method: "POST", json: { order } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["config", id] });
      qc.invalidateQueries({ queryKey: ["revisions", "assets.configuration"] });
    },
    onError: (e: any) => {
      setOrderOverride(null);
      toast.push(e.detail || "Failed to reorder interfaces", "error");
    },
  });

  const ifaceList = useMemo(() => {
    const base = config?.interfaces || [];
    if (!orderOverride) return base;
    const byId = new Map(base.map((i) => [i.id, i]));
    return orderOverride.map((id) => byId.get(id)).filter(Boolean) as ConfigurationInterface[];
  }, [config?.interfaces, orderOverride]);

  // First row holds the configuration's primary IP.
  const moveIface = (ifaceId: number, dir: -1 | 1) => {
    const ids = ifaceList.map((i) => i.id);
    const idx = ids.indexOf(ifaceId);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= ids.length) return;
    [ids[idx], ids[to]] = [ids[to], ids[idx]];
    setOrderOverride(ids);
    reorder.mutate(ids);
  };

  if (!config) return <div className="text-ink-muted">Loading…</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Configurations", to: `/organizations/${orgId}/configurations` },
          { label: config.hostname },
        ]}
        title={
          <span className="flex items-center gap-3">
            {config.hostname}
            {config.configuration_type_name && <span className="badge-neutral">{config.configuration_type_name}</span>}
            {hist.previewRev && <span className="badge-warning">Preview</span>}
            {config.archived && <ArchivedBadge />}
          </span>
        }
        description={
          <>
            {config.primary_ip && <span className="font-mono text-xs">{config.primary_ip}</span>}
            {config.primary_mac && <> · MAC <span className="font-mono text-xs">{config.primary_mac}</span></>}
            {config.serial_number && <> · SN <span className="font-mono text-xs">{config.serial_number}</span></>}
          </>
        }
        actions={
          hist.previewRev ? (
            <VersionPreviewActions onRestore={() => hist.setRestoreConfirm(hist.previewRev)} onClose={hist.closePreview} />
          ) : (
            <>
              <button
                className="btn-secondary text-xs"
                onClick={() => copyConfig.mutate()}
                disabled={copyConfig.isPending}
              >
                Copy
              </button>
              {hasPendingEdits ? (
                <button
                  className="btn-primary text-xs"
                  onClick={() => saveEdits.mutate()}
                  disabled={saveEdits.isPending}
                >
                  {saveEdits.isPending ? "Saving…" : "Save"}
                </button>
              ) : (
                <button className="btn-primary text-xs" onClick={() => setEditing(true)}>Edit</button>
              )}
              {arch.button}
            </>
          )
        }
      />

      <ItemLayout
        rail={
          <>
            <Attachments contentType="assets.configuration" objectId={Number(id)} organization={config.organization} />
            <LinkedItems contentType="assets.configuration" objectId={Number(id)} organization={config.organization} />
            <VersionHistoryCard
              current={hist.current}
              revisions={hist.past}
              previewingId={hist.previewRev?.id ?? null}
              onPreview={hist.setPreviewRev}
              onShowCurrent={hist.closePreview}
            />
          </>
        }
      >
        {hist.previewRev ? (
          <RevisionPreview rev={hist.previewRev} />
        ) : (
          <div className="space-y-4">
            <ItemFields
              fields={[
                ["Display name", config.display_name],
                ["Type", config.configuration_type_name],
                ["Status", config.status === "in_repair" ? "In Repair" : (config.status ? config.status[0].toUpperCase() + config.status.slice(1) : "")],
                ["Contact", config.contact_name],
                ["OS", config.operating_system],
                ["Version", config.os_version],
                ["Primary MAC", config.primary_mac],
                ["Serial", config.serial_number],
                ["Asset tag", config.asset_tag],
                ["Position", config.position],
                ["Model", config.model],
                ["Manufacturer", config.manufacturer],
                ["Purchased", config.purchase_date],
                ["Purchased by", config.purchased_by],
                ["Installed", config.installed_at],
                ["Installed by", config.installed_by],
                ["Expires", config.warranty_expires],
                ["Location", config.location_name],
              ]}
            />

            {config.os_notes && (
              <div className="card p-4">
                <h2 className="mb-2 text-sm font-semibold">OS notes</h2>
                <p className="text-sm text-ink-muted whitespace-pre-wrap">{config.os_notes}</p>
              </div>
            )}

            <div className="card">
              <div className="flex items-center justify-between border-b border-surface-border px-4 py-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  Interfaces
                  <span className="hidden text-xs font-normal text-ink-faint md:inline">Double-click a cell to edit · ↑↓ to reorder (first is the primary IP)</span>
                </h2>
                {!isMobile && <button className="btn-secondary py-1 text-xs" onClick={() => setIfaceOpen(true)}>Add</button>}
              </div>
              <table className="table">
                <thead>
                  <tr><th>Name</th><th>IP</th><th>MAC</th><th>VLAN</th><th className="hidden w-20 md:table-cell"></th></tr>
                </thead>
                <tbody>
                  {ifaceList.map((i, idx) => {
                    const cell = (field: IfaceField, cls: string, extra?: React.ReactNode) => {
                      const active = activeCell?.id === i.id && activeCell?.field === field;
                      if (active) {
                        return (
                          <td className={cls}>
                            <input
                              ref={cellRef}
                              className="input w-full py-0.5 text-xs"
                              value={cellValue}
                              onChange={(e) => setCellValue(e.target.value)}
                              onBlur={commitCell}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") commitCell();
                                if (e.key === "Escape") cancelCell();
                              }}
                            />
                          </td>
                        );
                      }
                      const v = displayValue(i, field);
                      const dirty = pendingEdits[i.id] && field in pendingEdits[i.id];
                      return (
                        <td
                          className={`${cls} cursor-text ${dirty ? "text-primary-600" : ""}`}
                          title="Double-click to edit"
                          onDoubleClick={() => startCellEdit(i, field)}
                        >
                          {v || "—"}
                          {extra}
                        </td>
                      );
                    };
                    return (
                      <tr key={i.id} className="group">
                        {cell("name", "", idx === 0 ? <span className="badge-neutral ml-2 align-middle">Primary</span> : undefined)}
                        {cell("ip_address", "font-mono text-xs")}
                        {cell("mac_address", "font-mono text-xs")}
                        {cell("vlan", "text-ink-muted")}
                        <td className="hidden w-20 text-right md:table-cell">
                          <div className="flex items-center justify-end gap-0.5">
                            <button
                              className="tbtn"
                              title="Move up"
                              disabled={idx === 0}
                              onClick={() => moveIface(i.id, -1)}
                            >
                              <ChevronUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              className="tbtn"
                              title="Move down"
                              disabled={idx === ifaceList.length - 1}
                              onClick={() => moveIface(i.id, 1)}
                            >
                              <ChevronDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              className="text-danger-fg opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                              title="Delete interface"
                              onClick={() => setIfaceDelete(i)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {ifaceList.length === 0 && (
                    <tr><td colSpan={5} className="py-6 text-center text-ink-faint">No interfaces.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <NoteCard notes={config.notes} />
          </div>
        )}
      </ItemLayout>

      <ConfigurationFormDrawer
        open={editing}
        editing={config}
        organization={config.organization}
        onClose={() => setEditing(false)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ["config", id] });
          qc.invalidateQueries({ queryKey: ["revisions", "assets.configuration"] });
        }}
        hideArchive
      />

      {arch.dialog}
      <RestoreRevisionConfirm
        rev={hist.restoreConfirm}
        pending={hist.restore.isPending}
        onCancel={() => hist.setRestoreConfirm(null)}
        onConfirm={() => hist.restoreConfirm && hist.restore.mutate(hist.restoreConfirm.id)}
      />
      <ConfirmDialog
        open={!!ifaceDelete}
        title={`Remove interface “${ifaceDelete?.name || ifaceDelete?.ip_address || ifaceDelete?.mac_address || "?"}”?`}
        message="The interface will be deleted from this configuration. You can restore it from Version history."
        confirmLabel="Remove"
        danger
        pending={delInterface.isPending}
        onCancel={() => setIfaceDelete(null)}
        onConfirm={() => ifaceDelete && delInterface.mutate(ifaceDelete.id)}
      />

      <Drawer open={ifaceOpen} onClose={() => setIfaceOpen(false)} title="Add interface">
        <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); addInterface.mutate(); }}>
          <Field label="Name"><input className="input" value={iface.name} onChange={(e) => setIface({ ...iface, name: e.target.value })} autoFocus /></Field>
          <Field label="IP address"><input className="input font-mono text-xs" value={iface.ip_address} onChange={(e) => setIface({ ...iface, ip_address: e.target.value })} /></Field>
          <Field label="MAC"><input className="input font-mono text-xs" value={iface.mac_address} onChange={(e) => setIface({ ...iface, mac_address: e.target.value })} /></Field>
          <Field label="VLAN"><input className="input" value={iface.vlan} onChange={(e) => setIface({ ...iface, vlan: e.target.value })} /></Field>
          <button className="btn-primary" disabled={addInterface.isPending}>Add</button>
        </form>
      </Drawer>
    </div>
  );
}

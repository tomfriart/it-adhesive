import { ReactNode, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, RevisionEntry } from "../lib/api";
import { useToast } from "../lib/toast";
import { Check, ChevronDown, ChevronRight, FileText, History } from "lucide-react";
import { ConfirmDialog, Drawer, useConfirm } from "./ui";
import { useIsMobile } from "../lib/useIsMobile";

export type { RevisionEntry };

const SKIP_KEYS = new Set([
  "id", "created_at", "updated_at", "archived_at", "created_by", "updated_by",
  "organization",
]);

function fieldLabel(key: string): string {
  return key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Item-style rows from a generic snapshot dict (skips technical fields). */
export function snapshotRows(snapshot: Record<string, unknown>): [string, ReactNode][] {
  return Object.entries(snapshot)
    .filter(([k]) => !SKIP_KEYS.has(k) && !k.endsWith("_id"))
    // Related-row lists (interfaces) render as their own table, not field rows.
    .filter(([, v]) => !(Array.isArray(v) && v.length > 0 && typeof v[0] === "object"))
    .map(([k, v]) => [fieldLabel(k), formatValue(v)]);
}

function formatValue(v: unknown): ReactNode {
  if (v == null || v === "") return <span className="text-ink-faint">—</span>;
  if (typeof v === "boolean") return v ? <Check className="h-4 w-4 text-success-fg" /> : "—";
  // Related-row lists (e.g. configuration interfaces) are rendered as their
  // own table below — skip them here so they don't show as raw JSON.
  if (Array.isArray(v) && v.length > 0 && typeof v[0] === "object") return null;
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/**
 * Full item-style revision view: the item as it was at this revision,
 * with Restore + Close actions.
 */
export function RevisionViewDrawer({
  open,
  onClose,
  title,
  kind,
  createdAt,
  createdBy,
  rows,
  extra,
  restoring,
  canRestore,
  onRestore,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  kind: string;
  createdAt: string;
  createdBy: string;
  rows: [string, ReactNode][];
  /** Item-specific extras (e.g. revealable password / OTP for vault items). */
  extra?: ReactNode;
  restoring?: boolean;
  canRestore: boolean;
  onRestore: () => void;
}) {
  const { confirm, dialog } = useConfirm();
  const isMobile = useIsMobile();
  return (
    <Drawer open={open} onClose={onClose} title={`Revision — ${title}`} wide>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base font-semibold">{title}</span>
          <span className="badge-neutral">{kind}</span>
          <span className="text-xs text-ink-muted">
            {new Date(createdAt).toLocaleString()} · {createdBy || "unknown"}
          </span>
        </div>

        {extra}

        <div className="card p-4">
          <h2 className="mb-3 text-sm font-semibold">Fields</h2>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className={k === "Notes" ? "col-span-2" : ""}>
                <dt className="text-xs text-ink-faint">{k}</dt>
                <dd className="whitespace-pre-wrap break-words">{v}</dd>
              </div>
            ))}
            {rows.length === 0 && <div className="text-sm text-ink-faint">Empty snapshot.</div>}
          </dl>
        </div>

        <div className="flex items-center gap-2">
          {canRestore && !isMobile && (
            <button
              className="btn-primary"
              disabled={restoring}
              onClick={async () => {
                if (await confirm({ title: "Restore snapshot", message: "Restore this snapshot? Current values will be replaced.", confirmLabel: "Restore" })) onRestore();
              }}
            >
              {restoring ? "Restoring…" : "Restore this revision"}
            </button>
          )}
          <button className="btn-secondary" onClick={onClose}>Close</button>
        </div>
        {dialog}
      </div>
    </Drawer>
  );
}

export function RevisionsPanel({
  contentType,
  objectId,
  organization,
  onRestored,
}: {
  contentType: string;
  objectId: number;
  organization?: number;
  onRestored?: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [viewing, setViewing] = useState<RevisionEntry | null>(null);
  const isMobile = useIsMobile();

  const key = ["revisions", contentType, objectId];
  const { data: revisions } = useQuery({
    queryKey: key,
    queryFn: () =>
      api<RevisionEntry[]>(
        `/api/revisions/?content_type=${contentType}&object_id=${objectId}${organization ? `&organization=${organization}` : ""}`
      ),
  });

  const restore = useMutation({
    mutationFn: (revId: number) => api<RevisionEntry>(`/api/revisions/${revId}/restore/`, { method: "POST", json: {} }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      toast.push("Restored", "success");
      setViewing(null);
      onRestored?.();
    },
    onError: (e: any) => toast.push(e.detail || "Restore failed", "error"),
  });

  const list = revisions || [];

  return (
    <div>
      <h2 className="mb-1 text-sm font-semibold">Revisions</h2>
      <p className="mb-2 text-[11px] text-ink-faint">Snapshots are made on save only.</p>
      {list.length === 0 ? (
        <div className="text-sm text-ink-faint">No revisions yet.</div>
      ) : (
        <ul className="max-h-64 divide-y divide-surface-border overflow-y-auto">
          {list.map((r, i) => (
            <li key={r.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <span className="mr-1.5 inline-block rounded bg-surface-muted px-1.5 py-0.5 text-[10px] uppercase">{r.kind}</span>
                <div className="text-xs text-ink-muted">
                  {new Date(r.created_at).toLocaleString()} · {r.created_by_name || "unknown"}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button className="text-xs text-primary-600 hover:underline" onClick={() => setViewing(r)}>
                  View
                </button>
                {i === 0 ? (
                  <span className="text-[11px] text-ink-faint">current</span>
                ) : !isMobile ? (
                  <button
                    className="btn-secondary px-2 py-1 text-[11px]"
                    disabled={restore.isPending}
                    onClick={async () => {
                      if (await confirm({ title: "Restore snapshot", message: `Restore the snapshot from ${new Date(r.created_at).toLocaleString()}? Current values will be replaced.`, confirmLabel: "Restore" })) {
                        restore.mutate(r.id);
                      }
                    }}
                  >
                    Restore
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <RevisionViewDrawer
        open={viewing != null}
        onClose={() => setViewing(null)}
        title={viewing?.object_label || "Item"}
        kind={viewing?.kind || ""}
        createdAt={viewing?.created_at || ""}
        createdBy={viewing?.created_by_name || ""}
        rows={snapshotRows((viewing?.snapshot || {}) as Record<string, unknown>)}
        restoring={restore.isPending}
        canRestore={viewing != null && viewing.id !== list[0]?.id}
        onRestore={() => viewing && restore.mutate(viewing.id)}
      />
      {dialog}
    </div>
  );
}

export function RevisionsDrawer({
  open,
  onClose,
  contentType,
  objectId,
  organization,
  title,
  onRestored,
}: {
  open: boolean;
  onClose: () => void;
  contentType: string;
  objectId: number | null;
  organization?: number;
  title: string;
  onRestored?: () => void;
}) {
  return (
    <Drawer open={open} onClose={onClose} title={`Revisions — ${title}`}>
      {objectId != null && (
        <RevisionsPanel contentType={contentType} objectId={objectId} organization={organization} onRestored={onRestored} />
      )}
    </Drawer>
  );
}

/**
 * Version history rail block — identical to the documents page: clock header
 * with a collapse toggle; the newest snapshot is pinned as "Current version"
 * and rows show date+time with the author on the right (full detail on hover).
 * Clicking a past snapshot previews it in the content area.
 */
export function VersionHistoryCard({
  current,
  revisions,
  previewingId,
  onPreview,
  onShowCurrent,
}: {
  current: RevisionEntry | null;
  revisions: RevisionEntry[];
  previewingId: number | null;
  onPreview: (r: RevisionEntry) => void;
  onShowCurrent: () => void;
}) {
  const [open, setOpen] = useState(true);

  return (
    <div className="card p-4">
      <button
        type="button"
        className="mb-1 flex w-full items-center justify-between text-left"
        onClick={() => setOpen((o) => !o)}
      >
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <History className="h-4 w-4 text-ink-faint" /> Version history
        </h2>
        <span className="text-xs text-ink-faint">{open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}</span>
      </button>

      {open && (
        <ul className="max-h-[176px] overflow-y-auto">
          <li>
            <button
              type="button"
              title={current ? `${new Date(current.created_at).toLocaleString()} — ${current.created_by_name || "unknown"} (${current.kind})` : "Current version"}
              className={`flex w-full items-center justify-between gap-2 px-1 py-1.5 text-left text-sm ${
                previewingId == null ? "text-ink" : "text-primary-600 hover:underline"
              }`}
              onClick={onShowCurrent}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <FileText className="h-4 w-4 shrink-0" />
                <span className="truncate">Current version</span>
              </span>
              {current && (
                <span className="shrink-0 truncate text-xs text-ink-faint">{new Date(current.created_at).toLocaleString()}</span>
              )}
            </button>
          </li>
          {revisions.map((r) => {
            const when = new Date(r.created_at).toLocaleString();
            return (
              <li key={r.id}>
                <button
                  type="button"
                  title={`${when} — ${r.created_by_name || "unknown"} (${r.kind})`}
                  className={`flex w-full items-center justify-between gap-2 px-1 py-1.5 text-left text-sm ${
                    previewingId === r.id ? "text-ink" : "text-primary-600 hover:underline"
                  }`}
                  onClick={() => onPreview(r)}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <FileText className="h-4 w-4 shrink-0" />
                    <span className="truncate">{when}</span>
                  </span>
                  <span className="shrink-0 truncate text-xs text-ink-faint">{r.created_by_name || "unknown"}</span>
                </button>
              </li>
            );
          })}
          {revisions.length === 0 && (
            <li className="py-3 text-center text-xs text-ink-faint">No previous versions yet.</li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Shared state + queries + restore mutation for the documents-style version flow. */
export function useRevisionHistory({
  contentType,
  objectId,
  organization,
  onRestored,
}: {
  contentType: string;
  objectId: number | null;
  organization: number;
  onRestored?: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [previewRev, setPreviewRev] = useState<RevisionEntry | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState<RevisionEntry | null>(null);

  const key = ["revisions", contentType, objectId];
  const { data: revisions } = useQuery({
    queryKey: key,
    queryFn: () =>
      api<RevisionEntry[]>(
        `/api/revisions/?content_type=${contentType}&object_id=${objectId}${organization ? `&organization=${organization}` : ""}`
      ),
    enabled: objectId != null,
  });

  const restore = useMutation({
    mutationFn: (revId: number) => api<RevisionEntry>(`/api/revisions/${revId}/restore/`, { method: "POST", json: {} }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      setPreviewRev(null);
      setRestoreConfirm(null);
      toast.push("Restored", "success");
      onRestored?.();
    },
    onError: (e: any) => toast.push(e.detail || "Restore failed", "error"),
  });

  const list = revisions || [];
  return {
    current: list[0] || null,
    past: list.slice(1),
    previewRev,
    setPreviewRev,
    restoreConfirm,
    setRestoreConfirm,
    restore,
    closePreview: () => setPreviewRev(null),
  };
}

/** Header actions shown while a past version is previewing (Restore + Close). */
export function VersionPreviewActions({ onRestore, onClose }: { onRestore: () => void; onClose: () => void }) {
  const isMobile = useIsMobile();
  return (
    <>
      {!isMobile && <button className="btn-primary text-xs" onClick={onRestore}>Restore</button>}
      <button className="btn-secondary text-xs" onClick={onClose}>Close</button>
    </>
  );
}

/** Confirm dialog for restoring a generic revision. */
export function RestoreRevisionConfirm({
  rev,
  pending,
  onCancel,
  onConfirm,
}: {
  rev: RevisionEntry | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      open={!!rev}
      title={rev ? `Restore the snapshot from ${new Date(rev.created_at).toLocaleString()}?` : ""}
      message="Current values will be replaced by this snapshot."
      confirmLabel="Restore"
      pending={pending}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

/** Inline content-area preview of a generic revision (documents-style). */
export function RevisionPreview({ rev }: { rev: RevisionEntry }) {
  const snapshot = rev.snapshot || {};
  const fields = snapshotRows(snapshot).filter(([k]) => k.toLowerCase() !== "notes");
  const notes = snapshot.notes;
  const interfaces = Array.isArray(snapshot.interfaces)
    ? (snapshot.interfaces as Record<string, unknown>[])
    : null;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 rounded-lg border border-surface-border bg-surface px-4 py-3 text-sm text-ink-muted">
        <History className="h-4 w-4 shrink-0 text-ink-faint" />
        Previewing snapshot from {new Date(rev.created_at).toLocaleString()}
        {rev.created_by_name && <span className="text-ink-faint">by {rev.created_by_name}</span>}
      </div>
      <div className="card p-4">
        <h2 className="mb-3 text-sm font-semibold">Fields</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {fields.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-ink-faint">{k}</dt>
              <dd>{v || "—"}</dd>
            </div>
          ))}
        </dl>
      </div>
      {interfaces && (
        <div className="card">
          <h2 className="border-b border-surface-border px-4 py-3 text-sm font-semibold">Interfaces</h2>
          <table className="table">
            <thead>
              <tr><th>Name</th><th>IP</th><th>VLAN</th><th>MAC</th></tr>
            </thead>
            <tbody>
              {interfaces.map((iface, i) => (
                <tr key={i}>
                  <td>{String(iface.name || "—")}</td>
                  <td className="font-mono text-xs">{String(iface.ip_address || "—")}</td>
                  <td className="text-ink-muted">{String(iface.vlan || "—")}</td>
                  <td className="font-mono text-xs">{String(iface.mac_address || "—")}</td>
                </tr>
              ))}
              {interfaces.length === 0 && (
                <tr><td colSpan={4} className="py-6 text-center text-ink-faint">No interfaces.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {typeof notes === "string" && notes && (
        <div className="card p-4">
          <h2 className="mb-2 text-sm font-semibold">Notes</h2>
          <p className="text-sm text-ink-muted whitespace-pre-wrap">{notes}</p>
        </div>
      )}
    </div>
  );
}

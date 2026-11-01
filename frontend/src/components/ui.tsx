import { ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";
import { Portal } from "./Portal";
import { X } from "lucide-react";

/** Centered confirmation dialog. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  danger,
  onConfirm,
  onCancel,
  pending,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  pending?: boolean;
}) {
  if (!open) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
        <div className="w-full max-w-sm rounded-lg border border-surface-border bg-surface shadow-xl">
          <div className="px-4 pt-4">
            <h2 className="text-sm font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-ink-muted">{message}</p>
          </div>
          <div className="flex justify-end gap-2 p-4">
            <button className="btn-secondary text-xs" onClick={onCancel} disabled={pending}>Cancel</button>
            <button
              className={`${danger ? "btn-danger" : "btn-primary"} text-xs`}
              onClick={onConfirm}
              disabled={pending}
            >
              {pending ? "Working…" : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}

/**
 * Imperative confirmation helper — replaces native `confirm()`.
 * Usage: `const { confirm, dialog } = useConfirm();` then
 * `if (await confirm({ title, message, danger })) …` and render `{dialog}`.
 */
export function useConfirm() {
  const [req, setReq] = useState<{
    title: string;
    message: ReactNode;
    confirmLabel?: string;
    danger?: boolean;
  } | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const confirm = (opts: { title: string; message: ReactNode; confirmLabel?: string; danger?: boolean }) =>
    new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setReq(opts);
    });

  const settle = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setReq(null);
  };

  const dialog = (
    <ConfirmDialog
      open={!!req}
      title={req?.title || ""}
      message={req?.message || ""}
      confirmLabel={req?.confirmLabel}
      danger={req?.danger}
      onCancel={() => settle(false)}
      onConfirm={() => settle(true)}
    />
  );

  return { confirm, dialog };
}

/** Shared archive state + mutations for any asset list page. */export function useArchive(endpoint: string, queryKey: unknown[]) {
  const [showArchived, setShowArchived] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();

  const invalidate = () => qc.invalidateQueries({ queryKey });

  const archive = useMutation({
    mutationFn: (id: number) => api(`${endpoint}/${id}/archive/`, { method: "POST" }),
    onSuccess: () => {
      invalidate();
      toast.push("Item archived", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to archive", "error"),
  });

  const unarchive = useMutation({
    mutationFn: (id: number) => api(`${endpoint}/${id}/unarchive/`, { method: "POST" }),
    onSuccess: () => {
      invalidate();
      toast.push("Item restored from archive", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to restore", "error"),
  });

  return { showArchived, setShowArchived, archive, unarchive };
}

/**
 * Archive/unarchive toggle for a detail page header (documents-style).
 * Returns the toggle mutation, a confirm dialog, and the header button.
 */
export function useItemArchive({
  endpoint,
  id,
  archived,
  label,
  queryKey,
  listQueryKey,
}: {
  endpoint: string;
  id: number | null;
  archived: boolean;
  label: string;
  queryKey: unknown[];
  listQueryKey: unknown[];
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();

  const toggle = useMutation({
    mutationFn: () => api(`${endpoint}/${id}/${archived ? "unarchive" : "archive"}/`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey });
      qc.invalidateQueries({ queryKey: listQueryKey });
      qc.invalidateQueries({ queryKey: ["sidebar"] });
      toast.push(archived ? "Restored from archive" : "Archived", "success");
      setConfirmOpen(false);
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const dialog = (
    <ConfirmDialog
      open={confirmOpen}
      title={archived ? `Restore “${label}”?` : `Archive “${label}”?`}
      message={archived ? "The item will reappear in lists." : "It will be hidden from lists until you show the archive."}
      confirmLabel={archived ? "Restore" : "Archive"}
      danger={!archived}
      pending={toggle.isPending}
      onCancel={() => setConfirmOpen(false)}
      onConfirm={() => toggle.mutate()}
    />
  );

  return { button: (
    <button className="btn-secondary text-xs" onClick={() => setConfirmOpen(true)}>
      {archived ? "Unarchive" : "Archive"}
    </button>
  ), dialog, request: () => setConfirmOpen(true) };
}

export function Breadcrumbs({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <div className="text-xs text-ink-faint">
      {items.map((it, i) => (
        <span key={i}>
          {i > 0 && <span className="mx-1.5">/</span>}
          {it.to ? (
            <Link to={it.to} className="hover:underline">{it.label}</Link>
          ) : (
            <span className="text-ink-muted">{it.label}</span>
          )}
        </span>
      ))}
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
        <div className="absolute inset-0 bg-black/40" onClick={onClose} />
        <div className={`relative flex h-full flex-col bg-surface shadow-popover w-full ${wide ? "sm:w-[560px]" : "sm:w-[480px]"}`}>
          <div className="flex items-center justify-between border-b border-surface-border px-4 py-3">
            <h2 className="text-sm font-semibold">{title}</h2>
            <button onClick={onClose} className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">{children}</div>
        </div>
      </div>
    </Portal>
  );
}

export function ExpiryBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    ok: "badge-success",
    warning: "badge-warning",
    critical: "badge-warning",
    expired: "badge-danger",
    unknown: "badge-neutral",
  };
  return <span className={map[status] || "badge-neutral"}>{status}</span>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}

/**
 * Canonical page header used on every page: breadcrumbs, title, description
 * on the left; action buttons on the right. Keeps the platform coherent.
 */
export function PageHeader({
  breadcrumbs,
  title,
  description,
  actions,
  mobileActions,
}: {
  breadcrumbs?: { label: string; to?: string }[];
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  mobileActions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
        {title != null && <h1 className={`text-lg font-semibold ${breadcrumbs ? "mt-1" : ""}`}>{title}</h1>}
        {description && <p className="text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="hidden shrink-0 items-center gap-2 md:flex">{actions}</div>}
      {mobileActions && <div className="flex w-full flex-wrap items-center gap-2 md:hidden">{mobileActions}</div>}
    </div>
  );
}

/**
 * Canonical form footer used in every item edit drawer: Delete on the left,
 * Archive/Restore + Save on the right. Archiving is only available here —
 * while editing an item.
 */
export function FormActions({
  saving,
  saveLabel,
  archived,
  onToggleArchive,
  onDelete,
}: {
  saving?: boolean;
  saveLabel?: string;
  archived?: boolean;
  onToggleArchive?: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="mt-6 hidden items-center justify-between gap-2 border-t border-surface-border pt-4 md:flex">
      <div>
        {onDelete && (
          <button type="button" className="text-xs text-danger-fg hover:underline" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
      <div className="flex items-center gap-2">
        {onToggleArchive && (
          <button type="button" className="btn-secondary" onClick={onToggleArchive}>
            {archived ? "Restore" : "Archive"}
          </button>
        )}
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Saving…" : saveLabel ?? "Save"}
        </button>
      </div>
    </div>
  );
}

export function ArchivedBadge() {
  return <span className="badge-archived">Archived</span>;
}

/** Footer for opt-in paginated tables. Hidden when everything is loaded. */
export function LoadMore({
  shown,
  total,
  hasMore,
  onLoadMore,
  busy,
}: {
  shown: number;
  total: number;
  hasMore: boolean;
  onLoadMore: () => void;
  busy?: boolean;
}) {
  if (!hasMore) return null;
  return (
    <div className="flex items-center justify-center gap-3 border-t border-surface-border px-4 py-3 text-xs text-ink-muted">
      <span>
        Showing {shown} of {total}
      </span>
      <button type="button" className="btn-secondary text-xs" onClick={onLoadMore} disabled={busy}>
        {busy ? "Loading…" : "Load more"}
      </button>
    </div>
  );
}

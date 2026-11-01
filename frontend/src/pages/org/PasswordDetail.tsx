import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, asList, SafeShare, VaultItem, VaultItemRevision, useRecordView } from "../../lib/api";
import { useToast } from "../../lib/toast";
import { ArchivedBadge, ConfirmDialog, Drawer, FormActions, PageHeader } from "../../components/ui";
import { ItemLayout } from "../../components/ItemLayout";
import { LinkedItems } from "../../components/OrgBits";
import { ArrowLeft, ChevronDown, ChevronRight, Eye, FileText, History, KeyRound, Monitor } from "lucide-react";

const CATEGORIES: Record<string, string> = {
  password: "Password",
  ssh_key: "SSH key",
  api_key: "API key",
  certificate: "Certificate",
  other: "Other",
};

function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(days / 365);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

export function PasswordDetailPage() {
  const { orgId, itemId } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [secret, setSecret] = useState("");
  const [editing, setEditing] = useState(false);
  const [archiveConfirm, setArchiveConfirm] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [otp, setOtp] = useState<{ code: string; expiresAt: number } | null>(null);
  const [otpRemaining, setOtpRemaining] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [previewRev, setPreviewRev] = useState<VaultItemRevision | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState<VaultItemRevision | null>(null);
  const otpFetchInFlight = useRef(false);

  const base = `/organizations/${orgId}/passwords`;

  const { data: item, isLoading } = useQuery({
    queryKey: ["vault-item", itemId],
    queryFn: () => api<VaultItem>(`/api/vault/items/${itemId}/`),
  });

  useRecordView({
    organization: item?.organization,
    content_type: "vault.vaultitem",
    object_id: item?.id,
    label: item?.title || "",
    path: `/organizations/${orgId}/passwords/${itemId}`,
  });


  const err = (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error");

  const reveal = useMutation({
    mutationFn: () => api<{ secret: string }>(`/api/vault/items/${itemId}/reveal/`),
    onSuccess: (d) => setSecret(d.secret),
    onError: err,
  });

  // copy without revealing in the UI
  const copyPassword = () => {
    if (secret) {
      copy(secret, "Password");
      return;
    }
    api<{ secret: string }>(`/api/vault/items/${itemId}/reveal/`).then(
      (d) => copy(d.secret, "Password"),
      (e) => err(e)
    );
  };

  const fetchOtpCode = async () => {
    if (otpFetchInFlight.current) return;
    otpFetchInFlight.current = true;
    try {
      const d = await api<{ code: string; remaining: number; period: number }>(`/api/vault/items/${itemId}/otp/`);
      setOtp({ code: d.code, expiresAt: Date.now() + d.remaining * 1000 });
      setOtpRemaining(d.remaining);
    } catch (e: any) {
      err(e);
    } finally {
      otpFetchInFlight.current = false;
    }
  };

  // live countdown: tick every second, fetch a fresh code when the old one rolls over
  useEffect(() => {
    if (!item?.has_otp) return;
    fetchOtpCode();
    const iv = setInterval(() => {
      if (!otp) return;
      const remaining = Math.max(0, Math.ceil((otp.expiresAt - Date.now()) / 1000));
      setOtpRemaining(remaining);
      if (remaining <= 0) fetchOtpCode();
    }, 1000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.has_otp, otp?.expiresAt]);

  const { data: revisions } = useQuery({
    queryKey: ["vault-revisions", itemId],
    queryFn: () => api<VaultItemRevision[]>(`/api/vault/items/${itemId}/revisions/`),
  });

  const { data: shares } = useQuery({
    queryKey: ["vault-shares", itemId],
    queryFn: () => api<SafeShare[]>(`/api/vault/shares/?item=${itemId}`),
    enabled: shareOpen,
  });

  const restore = useMutation({
    mutationFn: (revId: number) => api<{ restored: boolean }>(`/api/vault/items/${itemId}/revisions/${revId}/restore/`, { method: "POST", json: {} }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vault-item", itemId] });
      qc.invalidateQueries({ queryKey: ["vault-revisions", itemId] });
      qc.invalidateQueries({ queryKey: ["vault", orgId] });
      qc.invalidateQueries({ queryKey: ["sidebar"] });
      setSecret("");
      setPreviewRev(null);
      setRestoreConfirm(null);
      toast.push("Revision restored", "success");
    },
    onError: err,
  });

  const toggleArchive = useMutation({
    mutationFn: () => api(`/api/vault/items/${itemId}/${item?.archived ? "unarchive" : "archive"}/`, { method: "POST", json: {} }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vault-item", itemId] });
      qc.invalidateQueries({ queryKey: ["vault-revisions", itemId] });
      qc.invalidateQueries({ queryKey: ["vault", orgId] });
      qc.invalidateQueries({ queryKey: ["sidebar"] });
      toast.push(item?.archived ? "Restored from archive" : "Archived", "success");
      setArchiveConfirm(false);
    },
    onError: err,
  });

  const copy = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.push(`${label} copied`, "success"),
      () => toast.push("Clipboard unavailable", "error")
    );
  };

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!item) return <div className="text-ink-muted">Item not found.</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Passwords", to: base },
          { label: item.title },
        ]}
        title={
          <span className="flex items-center gap-3">
            {item.title}
            <span className="badge-neutral">{CATEGORIES[item.category] || item.category}</span>
            {previewRev && <span className="badge-warning">Preview</span>}
            {item.archived && <ArchivedBadge />}
          </span>
        }
        actions={
          previewRev ? (
            <>
              <button className="btn-primary text-xs" onClick={() => setRestoreConfirm(previewRev)}>Restore</button>
              <button className="btn-secondary text-xs" onClick={() => setPreviewRev(null)}>Close</button>
            </>
          ) : (
            <>
              {item.has_secret && (
                <button className="btn-secondary text-xs" onClick={() => setRotateOpen(true)}>Rotate</button>
              )}
              {item.has_secret && (
                <button className="btn-secondary text-xs" onClick={() => setShareOpen(true)}>Share</button>
              )}
              <button className="btn-primary text-xs" onClick={() => setEditing(true)}>Edit</button>
              <button className="btn-secondary text-xs" onClick={() => setArchiveConfirm(true)}>
                {item.archived ? "Unarchive" : "Archive"}
              </button>
            </>
          )
        }
      />

      <ItemLayout
        rail={(
          <>
            <LinkedItems contentType="vault.vaultitem" objectId={Number(itemId)} organization={Number(orgId)} />
            <VersionHistoryCard
              current={revisions?.[0] || null}
              revisions={(revisions || []).slice(1)}
              previewingId={previewRev?.id ?? null}
              onPreview={setPreviewRev}
              onShowCurrent={() => setPreviewRev(null)}
            />
          </>
        )}
      >
        {previewRev ? (
          <div className="min-w-0 flex-1">
            <div className="divide-y divide-surface-border rounded-lg border border-surface-border bg-surface">
              <div className="flex items-center gap-2 px-4 py-3 text-sm text-ink-muted">
                <History className="h-4 w-4 shrink-0 text-ink-faint" />
                Previewing snapshot from {new Date(previewRev.created_at).toLocaleString()}
                {previewRev.created_by_name && <span className="text-ink-faint">by {previewRev.created_by_name}</span>}
              </div>

              <FieldRow label="Username">
                {previewRev.username ? (
                  <span className="inline-flex items-center gap-2">
                    <span>{previewRev.username}</span>
                    <CopyButton onClick={() => copy(previewRev.username, "Username")} title="Copy username" />
                  </span>
                ) : (
                  <span className="text-ink-faint">—</span>
                )}
              </FieldRow>

              <RevisionSecretRow itemId={item.id} revisionId={previewRev.id} hasSecret={previewRev.has_secret} />

              {item.has_otp && <RevisionOtpRow itemId={item.id} revisionId={previewRev.id} />}

              <FieldRow label="URL">
                {previewRev.url ? (
                  <span className="inline-flex items-center gap-2">
                    <a className="text-primary-600 hover:underline" href={previewRev.url} target="_blank" rel="noreferrer">{previewRev.url}</a>
                    <CopyButton onClick={() => copy(previewRev.url, "URL")} title="Copy URL" />
                  </span>
                ) : (
                  <span className="text-ink-faint">—</span>
                )}
              </FieldRow>

              <FieldRow label="Notes">
                {previewRev.notes ? <span className="whitespace-pre-wrap">{previewRev.notes}</span> : <span className="text-ink-faint">—</span>}
              </FieldRow>

              <FieldRow label="Password Changed">
                <span className="inline-flex items-center gap-2">
                  {timeAgo(previewRev.password_changed_at)}
                  {previewRev.rotation_period_days > 0 && (
                    <span className="text-xs text-ink-faint">every {previewRev.rotation_period_days} days</span>
                  )}
                </span>
              </FieldRow>

              {(previewRev.document || previewRev.configuration) && (
                <FieldRow label="Linked to">
                  <span className="flex flex-wrap gap-2 text-sm">
                    {previewRev.document && (
                      <Link className="inline-flex items-center gap-1 rounded bg-surface-muted px-2 py-0.5 hover:text-ink" to={`/organizations/${orgId}/documents/${previewRev.document}`}>
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        {previewRev.document_title}
                      </Link>
                    )}
                    {previewRev.configuration && (
                      <Link className="inline-flex items-center gap-1 rounded bg-surface-muted px-2 py-0.5 hover:text-ink" to={`/organizations/${orgId}/configurations/${previewRev.configuration}`}>
                        <Monitor className="h-3.5 w-3.5 shrink-0" />
                        {previewRev.configuration_title}
                      </Link>
                    )}
                  </span>
                </FieldRow>
              )}
            </div>
          </div>
        ) : (
        <div className="min-w-0 flex-1">
          <div className="divide-y divide-surface-border rounded-lg border border-surface-border bg-surface">
        <FieldRow label="Username">
          {item.username ? (
            <span className="inline-flex items-center gap-2">
              <span>{item.username}</span>
              <CopyButton onClick={() => copy(item.username, "Username")} title="Copy username" />
            </span>
          ) : (
            <span className="text-ink-faint">—</span>
          )}
        </FieldRow>

        <FieldRow label="Password">
          {item.has_secret ? (
            <span className="inline-flex w-full max-w-xl items-center gap-2">
              <code className="flex-1 select-all rounded border border-surface-border bg-surface-muted px-2 py-1 font-mono text-sm">
                {secret || "••••••••••••••••••••"}
              </code>
              {!secret && (
                <button className="btn-secondary shrink-0 py-1 text-xs" onClick={() => reveal.mutate()} disabled={reveal.isPending}>
                  {reveal.isPending ? "Revealing…" : "Reveal"}
                </button>
              )}
              {secret && (
                <button className="btn-secondary shrink-0 py-1 text-xs" onClick={() => setSecret("")}>Hide</button>
              )}
              <CopyButton
                onClick={copyPassword}
                title="Copy password"
              />
            </span>
          ) : (
            <span className="text-ink-faint">No password stored</span>
          )}
        </FieldRow>

        {item.has_otp && (
          <FieldRow label="One-Time Password">
            {otp ? (
              <span className="inline-flex items-center gap-3">
                <span className="rounded border border-surface-border bg-surface-muted px-3 py-1.5">
                  <span className="mb-1 block h-1.5 w-32 overflow-hidden rounded bg-surface">
                    <span
                      className="block h-full bg-primary-500 transition-all duration-1000 ease-linear"
                      style={{ width: `${(otpRemaining / 30) * 100}%` }}
                    />
                  </span>
                  <span className="block font-mono text-xl tracking-[0.25em]">{otp.code.replace(/(\d{3})(\d{3})/, "$1 $2")}</span>
                  <span className="mt-0.5 block text-center text-[11px] text-ink-faint">{otpRemaining}s</span>
                </span>
                <CopyButton onClick={() => copy(otp.code.replace(/\s/g, ""), "OTP code")} title="Copy OTP" />
              </span>
            ) : (
              <button className="btn-secondary py-1 text-xs" onClick={() => fetchOtpCode()}>Show OTP</button>
            )}
          </FieldRow>
        )}

        <FieldRow label="URL">
          {item.url ? (
            <span className="inline-flex items-center gap-2">
              <a className="text-primary-600 hover:underline" href={item.url} target="_blank" rel="noreferrer">{item.url}</a>
              <CopyButton onClick={() => copy(item.url, "URL")} title="Copy URL" />
            </span>
          ) : (
            <span className="text-ink-faint">—</span>
          )}
        </FieldRow>

        <FieldRow label="Notes">
          {item.notes ? <span className="whitespace-pre-wrap">{item.notes}</span> : <span className="text-ink-faint">—</span>}
        </FieldRow>

        <FieldRow label="Password Changed">
          <span className="inline-flex items-center gap-2">
            {timeAgo(item.password_changed_at)}
            <span
              className={
                item.rotation_status === "overdue" ? "badge-danger" :
                item.rotation_status === "due" ? "badge-warning" :
                item.rotation_status === "ok" ? "badge-success" : "badge-neutral"
              }
            >
              rotation {item.rotation_status}
            </span>
            {item.rotation_period_days > 0 && (
              <span className="text-xs text-ink-faint">every {item.rotation_period_days} days</span>
            )}
          </span>
        </FieldRow>

        {(item.document || item.configuration) && (
          <FieldRow label="Linked to">
            <span className="flex flex-wrap gap-2 text-sm">
              {item.document && (
                <Link className="inline-flex items-center gap-1 rounded bg-surface-muted px-2 py-0.5 hover:text-ink" to={`/organizations/${orgId}/documents/${item.document}`}>
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  {item.document_title}
                </Link>
              )}
              {item.configuration && (
                <Link className="inline-flex items-center gap-1 rounded bg-surface-muted px-2 py-0.5 hover:text-ink" to={`/organizations/${orgId}/configurations/${item.configuration}`}>
                  <Monitor className="h-3.5 w-3.5 shrink-0" />
                  {item.configuration_title}
                </Link>
              )}
            </span>
          </FieldRow>
        )}
        </div>
        </div>
        )}
      </ItemLayout>

      <ItemEditDrawer open={editing} item={item} orgId={Number(orgId)} onClose={() => setEditing(false)} />

      <RotateDrawer
        open={rotateOpen}
        item={item}
        onClose={() => setRotateOpen(false)}
        onRotated={(newSecret) => {
          qc.invalidateQueries({ queryKey: ["vault-item", itemId] });
          qc.invalidateQueries({ queryKey: ["vault-revisions", itemId] });
          qc.invalidateQueries({ queryKey: ["vault", orgId] });
      qc.invalidateQueries({ queryKey: ["sidebar"] });
        }}
      />

      <ShareDrawer open={shareOpen} item={item} shares={shares || []} onClose={() => setShareOpen(false)} />

      <ConfirmDialog
        open={archiveConfirm}
        title={item.archived ? `Restore “${item.title}”?` : `Archive “${item.title}”?`}
        message={item.archived ? "The item will reappear in lists." : "It will be hidden from lists until you show the archive."}
        confirmLabel={item.archived ? "Restore" : "Archive"}
        danger={!item.archived}
        pending={toggleArchive.isPending}
        onCancel={() => setArchiveConfirm(false)}
        onConfirm={() => toggleArchive.mutate()}
      />

      <ConfirmDialog
        open={!!restoreConfirm}
        title={restoreConfirm ? `Restore the snapshot from ${new Date(restoreConfirm.created_at).toLocaleString()}?` : ""}
        message="Current values (including the password) will be replaced by this snapshot."
        confirmLabel="Restore"
        pending={restore.isPending}
        onCancel={() => setRestoreConfirm(null)}
        onConfirm={() => {
          if (!restoreConfirm) return;
          restore.mutate(restoreConfirm.id);
        }}
      />
    </div>
  );
}

/**
 * Version history rail block — identical to the documents page: clock header
 * with a collapse toggle; the newest snapshot is pinned as "Current version"
 * and rows show kind · date with the author on the right. Clicking a past
 * snapshot previews it in the content area.
 */
function VersionHistoryCard({
  current,
  revisions,
  previewingId,
  onPreview,
  onShowCurrent,
}: {
  current: VaultItemRevision | null;
  revisions: VaultItemRevision[];
  previewingId: number | null;
  onPreview: (r: VaultItemRevision) => void;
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

function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-6">
      <div className="w-44 shrink-0 pt-0.5 text-sm font-medium text-ink-muted">{label}</div>
      <div className="min-w-0 flex-1 text-sm">{children}</div>
    </div>
  );
}

function CopyButton({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button
      className="shrink-0 rounded border border-surface-border px-1.5 py-1 text-xs text-ink-muted hover:bg-surface-hover hover:text-ink"
      title={title}
      onClick={onClick}
    >
      ⧉
    </button>
  );
}

/** Password row inside a revision view: reveal the password as it was then. */
function RevisionSecretRow({ itemId, revisionId, hasSecret }: { itemId: number; revisionId: number; hasSecret: boolean }) {
  const toast = useToast();
  const [secret, setSecret] = useState<string | null>(null);

  const reveal = useMutation({
    mutationFn: () => api<{ secret: string }>(`/api/vault/items/${itemId}/revisions/${revisionId}/reveal/`),
    onSuccess: (d) => setSecret(d.secret),
    onError: (e: any) => toast.push(e.detail || "Reveal failed", "error"),
  });

  return (
    <FieldRow label="Password">
      {!hasSecret ? (
        <span className="text-ink-faint">No password stored in this revision.</span>
      ) : secret == null ? (
        <button className="btn-secondary py-1 text-xs" disabled={reveal.isPending} onClick={() => reveal.mutate()}>
          {reveal.isPending ? "Revealing…" : <><Eye className="mr-1 inline h-3.5 w-3.5" />Reveal password</>}
        </button>
      ) : (
        <span className="inline-flex items-center gap-2">
          <span className="select-all font-mono text-xs">{secret}</span>
          <CopyButton
            title="Copy password"
            onClick={() =>
              navigator.clipboard?.writeText(secret).then(
                () => toast.push("Password copied", "success"),
                () => toast.push("Clipboard unavailable", "error")
              )
            }
          />
          <button className="text-xs text-ink-muted hover:underline" onClick={() => setSecret(null)}>Hide</button>
        </span>
      )}
    </FieldRow>
  );
}

/** OTP row inside a revision view: the code from the OTP seed as it was then. */
function RevisionOtpRow({ itemId, revisionId }: { itemId: number; revisionId: number }) {
  const toast = useToast();
  const [otp, setOtp] = useState<{ code: string; remaining: number } | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [missing, setMissing] = useState(false);

  const fetchOtp = useMutation({
    mutationFn: () => api<{ code: string; remaining: number }>(`/api/vault/items/${itemId}/revisions/${revisionId}/otp/`),
    onSuccess: (d) => {
      setOtp(d);
      setRemaining(d.remaining);
    },
    onError: (e: any) => {
      if (e.status === 404 || e.detail?.includes("No OTP")) setMissing(true);
      else toast.push(e.detail || "OTP failed", "error");
    },
  });

  useEffect(() => {
    if (!otp) return;
    const t = setInterval(() => {
      setRemaining((r) => {
        if (r <= 1) {
          fetchOtp.mutate();
          return 30;
        }
        return r - 1;
      });
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otp]);

  return (
    <FieldRow label="OTP">
      {missing ? (
        <span className="text-ink-faint">No OTP seed stored in this revision.</span>
      ) : otp ? (
        <span className="inline-flex items-center gap-2">
          <span className="font-mono text-base tracking-widest">{otp.code}</span>
          <span className="text-[11px] text-ink-faint">{remaining}s</span>
          <button className="text-xs text-ink-muted hover:underline" onClick={() => setOtp(null)}>Hide</button>
        </span>
      ) : (
        <button className="btn-secondary py-1 text-xs" disabled={fetchOtp.isPending} onClick={() => fetchOtp.mutate()}>
          {fetchOtp.isPending ? "Loading…" : <><KeyRound className="mr-1 inline h-3.5 w-3.5" />Show OTP</>}
        </button>
      )}
    </FieldRow>
  );
}

function RotateDrawer({
  open,
  item,
  onClose,
  onRotated,
}: {
  open: boolean;
  item: VaultItem;
  onClose: () => void;
  onRotated: (secret: string) => void;
}) {
  const toast = useToast();
  const [length, setLength] = useState(20);

  const rotate = useMutation({
    mutationFn: () =>
      api<{ secret: string }>(`/api/vault/items/${item.id}/rotate/`, {
        method: "POST",
        json: { return_secret: true, length },
      }),
    onSuccess: (d) => onRotated(d.secret),
    onError: (e: any) => toast.push(e.detail || "Rotate failed", "error"),
  });

  return (
    <Drawer open={open} onClose={onClose} title={`Rotate “${item.title}”`}>
      <div className="space-y-4 text-sm">
        {rotatedSecretBlock(rotate.data?.secret)}
        {!rotate.data?.secret && (
          <>
            <p className="text-ink-muted">
              A new random password will be generated and stored. The old password is replaced immediately —
              make sure you update it wherever it is used. The new secret is shown once after rotation.
            </p>
            <label className="flex items-center gap-2 text-sm">
              New password length
              <input
                type="number"
                min={8}
                max={64}
                className="input w-20 py-1"
                value={length}
                onChange={(e) => setLength(Number(e.target.value) || 20)}
              />
            </label>
            <button
              className="btn-primary"
              disabled={rotate.isPending}
              onClick={() => {
                if (confirm("Rotate this password now? The old password will no longer work.")) rotate.mutate();
              }}
            >
              {rotate.isPending ? "Rotating…" : "Rotate password"}
            </button>
          </>
        )}
      </div>
    </Drawer>
  );
}

function rotatedSecretBlock(secret?: string) {
  if (!secret) return null;
  return (
    <div className="space-y-2">
      <div className="rounded-md border border-warning-600/40 bg-warning-bg p-3">
        <div className="font-medium text-warning-fg">New password — copy it now, it will not be shown again.</div>
        <div className="mt-2 flex items-center gap-2">
          <code className="flex-1 select-all rounded bg-surface px-2 py-1 font-mono text-sm">{secret}</code>
          <CopyButton
            onClick={() => navigator.clipboard?.writeText(secret)}
            title="Copy new password"
          />
        </div>
      </div>
    </div>
  );
}

/** Edit drawer reused from the list page pattern. */
function ItemEditDrawer({ open, item, orgId, onClose }: { open: boolean; item: VaultItem; orgId: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({
    title: item.title,
    category: item.category,
    username: item.username,
    url: item.url,
    notes: item.notes,
    secret: "",
    otp_seed: "",
    rotation_period_days: String(item.rotation_period_days),
    document: item.document ? String(item.document) : "",
    configuration: item.configuration ? String(item.configuration) : "",
  });
  const [genLength, setGenLength] = useState(20);

  const generate = () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const arr = new Uint32Array(genLength);
    crypto.getRandomValues(arr);
    const out = Array.from(arr, (n) => alphabet[n % alphabet.length]).join("");
    setForm((f) => ({ ...f, secret: out }));
  };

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
      const { secret, otp_seed, ...rest } = form;
      const json: Record<string, unknown> = {
        organization: orgId,
        ...rest,
        rotation_period_days: Number(form.rotation_period_days) || 0,
        document: form.document ? Number(form.document) : null,
        configuration: form.configuration ? Number(form.configuration) : null,
      };
      if (secret) json.secret = secret;
      if (otp_seed) json.otp_seed = otp_seed;
      return api(`/api/vault/items/${item.id}/`, { method: "PATCH", json });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vault-item", String(item.id)] });
      qc.invalidateQueries({ queryKey: ["vault-revisions", String(item.id)] });
      qc.invalidateQueries({ queryKey: ["vault", String(orgId)] });
      qc.invalidateQueries({ queryKey: ["sidebar"] });
      toast.push("Saved", "success");
      onClose();
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  return (
    <Drawer open={open} onClose={onClose} title="Edit item" wide>
      <form
        className="space-y-3"
        onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}
      >
        <label className="label">Title *</label>
        <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Category</label>
            <select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Username</label>
            <input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
          </div>
        </div>
        <div>
          <label className="label">URL</label>
          <input className="input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Linked document</label>
            <select className="input" value={form.document} onChange={(e) => setForm({ ...form, document: e.target.value })}>
              <option value="">— none —</option>
              {asList(documents).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Linked configuration</label>
            <select className="input" value={form.configuration} onChange={(e) => setForm({ ...form, configuration: e.target.value })}>
              <option value="">— none —</option>
              {asList(configurations).map((c) => (
                <option key={c.id} value={c.id}>{c.display_name || c.hostname}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="label">New password (leave blank to keep)</label>
          <div className="flex gap-2">
            <input className="input font-mono text-xs" type="text" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
            <button type="button" className="btn-secondary shrink-0 text-xs" onClick={generate}>Generate</button>
            <input type="number" min={8} max={64} className="input w-20 py-1 text-xs" value={genLength} onChange={(e) => setGenLength(Number(e.target.value) || 20)} title="Password length" />
          </div>
        </div>
        <div>
          <label className="label">New OTP seed (base32, leave blank to keep)</label>
          <input className="input font-mono text-xs" value={form.otp_seed} onChange={(e) => setForm({ ...form, otp_seed: e.target.value })} placeholder="JBSWY3DPEHPK3PXP" />
          {item.has_otp && (
            <p className="mt-1 text-xs text-ink-faint">An OTP is already set — enter a new seed to replace it.</p>
          )}
        </div>
        <div>
          <label className="label">Rotation period (days, 0 = none)</label>
          <input className="input" type="number" min={0} value={form.rotation_period_days} onChange={(e) => setForm({ ...form, rotation_period_days: e.target.value })} />
        </div>
        <div>
          <label className="label">Notes</label>
          <textarea className="input" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
        <FormActions saving={save.isPending} />
      </form>
    </Drawer>
  );
}


function ShareDrawer({
  open,
  item,
  shares,
  onClose,
}: {
  open: boolean;
  item: VaultItem;
  shares: SafeShare[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [hours, setHours] = useState(24);
  const [maxViews, setMaxViews] = useState(5);
  const [share, setShare] = useState<SafeShare | null>(null);

  const create = useMutation({
    mutationFn: () => api<SafeShare>("/api/vault/shares/", { method: "POST", json: { item: item.id, hours, max_views: maxViews } }),
    onSuccess: (s) => {
      setShare(s);
      qc.invalidateQueries({ queryKey: ["vault-shares", String(item.id)] });
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const revoke = useMutation({
    mutationFn: (id: number) => api(`/api/vault/shares/${id}/revoke/`, { method: "POST", json: {} }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vault-shares", String(item.id)] });
      toast.push("Link revoked", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const url = share?.token ? `${location.origin}/share/${share.token}` : "";
  const active = shares.filter((s) => s.is_valid);

  return (
    <Drawer open={open} onClose={() => { setShare(null); onClose(); }} title={`Share “${item.title}”`} wide>
      <div className="space-y-5 text-sm">
        {share ? (
          <div className="space-y-3">
            <p>This link works without login, expires after {hours}h or {share.max_views} views, whichever comes first.</p>
            <div className="flex gap-2">
              <input className="input font-mono text-xs" readOnly value={url} onFocus={(e) => e.target.select()} />
              <button
                className="btn-secondary shrink-0 text-xs"
                onClick={() =>
                  navigator.clipboard
                    ?.writeText(url)
                    .then(() => toast.push("Link copied", "success"))
                    .catch(() => toast.push("Could not copy — copy it manually", "error"))
                }
              >
                Copy
              </button>
            </div>
            <button className="text-xs text-ink-muted hover:text-ink" onClick={() => setShare(null)}>
              <ArrowLeft className="mr-1 inline h-3.5 w-3.5" />Create another link
            </button>
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Expires after (hours)</label>
                <input className="input" type="number" min={1} max={720} value={hours} onChange={(e) => setHours(Number(e.target.value))} />
              </div>
              <div>
                <label className="label">Max views</label>
                <input className="input" type="number" min={1} max={100} value={maxViews} onChange={(e) => setMaxViews(Number(e.target.value))} />
              </div>
            </div>
            <button className="btn-primary" disabled={create.isPending}>Create share link</button>
          </form>
        )}

        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
            Existing links {active.length > 0 && <span className="text-primary-600">({active.length} active)</span>}
          </h3>
          {shares.length === 0 ? (
            <div className="text-xs text-ink-faint">No share links created for this item.</div>
          ) : (
            <ul className="divide-y divide-surface-border rounded border border-surface-border">
              {shares.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0 text-xs">
                    <div className="font-mono text-ink-muted">
                      {s.token ? `/share/${s.token.slice(0, 12)}…` : "link hidden"}
                    </div>
                    <div className="text-ink-faint">
                      expires {new Date(s.expires_at).toLocaleString()} · {s.views}/{s.max_views} views
                    </div>
                  </div>
                  {s.is_valid ? (
                    <button
                      className="shrink-0 rounded border border-danger-600/40 px-2 py-1 text-xs text-danger-fg hover:bg-danger-bg"
                      disabled={revoke.isPending}
                      onClick={() => revoke.mutate(s.id)}
                    >
                      Revoke
                    </button>
                  ) : (
                    <span className="shrink-0 text-xs text-ink-faint">
                      {s.revoked ? "revoked" : "expired"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="text-xs text-ink-faint">Every view is audited. Revoked links stop working immediately.</p>
      </div>
    </Drawer>
  );
}

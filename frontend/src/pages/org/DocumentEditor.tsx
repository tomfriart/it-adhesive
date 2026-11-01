import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router-dom";
import { diffWords } from "diff";
import { api, DocumentDetail, DocumentFolder, DocumentVersion, getCookie, useRecordView } from "../../lib/api";
import { useTheme } from "../../lib/theme";
import { downloadPdf as requestPdf } from "../../lib/pdf";
import { useIsMobile } from "../../lib/useIsMobile";
import { MobileDocumentView } from "./MobileDocumentView";
import { sanitizeDocHtml } from "../../lib/docHtml";
import { useToast } from "../../lib/toast";
import { ConfirmDialog, PageHeader } from "../../components/ui";
import { ItemLayout } from "../../components/ItemLayout";
import { Attachments } from "../../components/Attachments";
import { LinkedItems } from "../../components/OrgBits";
import { FlagsCard } from "../../components/FlagsCard";
import { DocOutline } from "../../components/DocOutline";
import { Check, ChevronDown, ChevronRight, Download, FileText, History } from "lucide-react";

// Code-split the heavy editor/highlighter: the documents list should not pay
// for TipTap + lowlight until a document is actually opened.
const RichTextEditor = lazy(() =>
  import("../../components/Editor/RichTextEditor").then((m) => ({ default: m.RichTextEditor }))
);
const DocView = lazy(() => import("../../components/DocView").then((m) => ({ default: m.DocView })));

export function DocumentEditorPage() {
  const isMobile = useIsMobile();
  return isMobile ? <MobileDocumentView /> : <DocumentEditorDesktop />;
}

function DocumentEditorDesktop() {
  const { orgId, id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { mode: themeMode, accent: themeAccent } = useTheme();
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [previewVersion, setPreviewVersion] = useState<DocumentVersion | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState<DocumentVersion | null>(null);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [archiveConfirm, setArchiveConfirm] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [visibility, setVisibility] = useState("internal");
  // Stable initial editor content per edit session. Passing doc.draft_body/body
  // straight into RichTextEditor let query refetches (window focus, invalidate)
  // push stale server content into the editor mid-typing and clobber edits.
  const [editInitial, setEditInitial] = useState("");
  const [searchParams] = useSearchParams();

  // editing-session state
  const bodyRef = useRef("");
  const titleRef = useRef("");
  // Mirrors the visibility state so keyboard/unmount save paths (whose event
  // closures are stale by design) always publish the current value.
  const visibilityRef = useRef("internal");
  const dirtyRef = useRef(false);
  const publishedRef = useRef(false);
  const publishPendingRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Tracks the in-flight draft autosave so cancel can wait for it to settle
  // before discarding (otherwise a late PATCH resurrects the discarded draft).
  const inflightDraft = useRef<Promise<unknown> | null>(null);

  const { data: doc } = useQuery({
    queryKey: ["doc", id],
    queryFn: () => api<DocumentDetail>(`/api/documents/${id}/`),
  });

  useRecordView({
    organization: doc?.organization,
    content_type: "assets.document",
    object_id: doc?.id,
    label: doc?.title || "",
    path: `/organizations/${orgId}/documents/${id}`,
  });

  const { data: folders } = useQuery({
    queryKey: ["doc-folders", orgId],
    queryFn: () => api<DocumentFolder[]>(`/api/document-folders/?organization=${orgId}`),
    enabled: !!doc?.folder,
  });

  const { data: versions } = useQuery({
    queryKey: ["doc-versions", id],
    queryFn: () => api<DocumentVersion[]>(`/api/documents/${id}/versions/`),
    enabled: !!id,
  });

  /* ------------------------------ editing session ------------------------------ */

  const enterEdit = () => {
    const initial = doc?.draft_body || doc?.body || "";
    bodyRef.current = initial;
    setEditInitial(initial);
    titleRef.current = doc?.title || "";
    setTitleDraft(doc?.title || "");
    const vis = doc?.visibility || "internal";
    setVisibility(vis);
    visibilityRef.current = vis;
    setPreviewVersion(null);
    setShowDiff(false);
    dirtyRef.current = false;
    publishedRef.current = false;
    setMode("edit");
  };

  // Open straight into the editor when arriving with ?edit=1 (e.g. from the list).
  useEffect(() => {
    if (doc && searchParams.get("edit") === "1" && mode === "view" && !doc.is_uploaded) {
      enterEdit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, searchParams]);

  const draftMutation = useMutation({
    mutationFn: (html: string) =>
      api<DocumentDetail>(`/api/documents/${id}/`, { method: "PATCH", json: { draft_body: html } }),
    onSuccess: () => {
      setSaveState("saved");
      setTimeout(() => setSaveState("idle"), 1500);
    },
    onError: (e: any) => {
      setSaveState("error");
      toast.push(`Draft autosave failed — ${e.detail || "your changes are only local"}`, "error");
    },
  });

  const publishMutation = useMutation({
    mutationFn: (payload: { body: string; title: string; visibility: string }) =>
      api<DocumentDetail>(`/api/documents/${id}/publish/`, { method: "POST", json: payload }),
    onSuccess: (updated) => {
      publishedRef.current = true;
      dirtyRef.current = false;
      qc.setQueryData(["doc", id], updated);
      qc.invalidateQueries({ queryKey: ["docs", orgId] });
      qc.invalidateQueries({ queryKey: ["doc-versions", id] });
      setMode("view");
    },
    onError: (e: any) => {
      publishedRef.current = false;
      toast.push(e.detail || "Failed to save", "error");
    },
  });

  const discardMutation = useMutation({
    mutationFn: () => api(`/api/documents/${id}/discard_draft/`, { method: "POST", json: {} }),
    onSuccess: () => {
      dirtyRef.current = false;
      qc.invalidateQueries({ queryKey: ["doc", id] });
      setMode("view");
      toast.push("Draft discarded", "info");
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const onBodyChange = (html: string) => {
    bodyRef.current = html;
    dirtyRef.current = true;
    setSaveState("saving");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      inflightDraft.current = draftMutation.mutateAsync(bodyRef.current).catch(() => {});
    }, 1200);
  };

  const saveAndClose = () => {
    if (publishPendingRef.current) return;
    publishPendingRef.current = true;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    publishedRef.current = true;
    publishMutation.mutate(
      { body: bodyRef.current, title: titleRef.current, visibility: visibilityRef.current },
      { onSettled: () => (publishPendingRef.current = false) }
    );
  };

  const cancelEdit = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (!dirtyRef.current) {
      setMode("view");
      return;
    }
    setDiscardConfirm(true);
  };

  // Version rows are summary-only (no body) — fetch the full row on preview.
  const openPreview = async (v: DocumentVersion) => {
    setPreviewLoading(true);
    setShowDiff(false);
    try {
      const full = await api<DocumentVersion>(`/api/documents/${id}/versions/${v.id}/`);
      setPreviewVersion(full);
    } catch (e: any) {
      toast.push(e.detail || "Failed to load version", "error");
    } finally {
      setPreviewLoading(false);
    }
  };

  // Wait for any in-flight draft PATCH to settle before discarding, otherwise
  // a late autosave can resurrect the draft we just threw away.
  const doDiscard = () => {
    setDiscardConfirm(false);
    const pending = inflightDraft.current;
    if (pending) pending.finally(() => discardMutation.mutate());
    else discardMutation.mutate();
  };

  // Auto-publish when leaving the page while a session is dirty (navigation/unmount).
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (dirtyRef.current && !publishedRef.current && bodyRef.current !== undefined) {
        const csrf = decodeURIComponent(getCookie("csrftoken") || "");
        fetch(`/api/documents/${id}/publish/`, {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
          body: JSON.stringify({ body: bodyRef.current, title: titleRef.current, visibility: visibilityRef.current }),
        }).catch(() => {});
      }
    };
  }, [id]);

  // Cmd/Ctrl+S saves & closes the editing session.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (mode === "edit" && !publishMutation.isPending) saveAndClose();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Auto-publish on tab close/refresh as well (draft survives if this fails).
  useEffect(() => {
    const flush = () => {
      if (mode === "edit" && dirtyRef.current && !publishedRef.current) {
        const csrf = decodeURIComponent(getCookie("csrftoken") || "");
        fetch(`/api/documents/${id}/publish/`, {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
          body: JSON.stringify({ body: bodyRef.current, title: titleRef.current, visibility: visibilityRef.current }),
        }).catch(() => {});
      }
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [id, mode]);

  /* --------------------------------- mutations -------------------------------- */

  const rollback = useMutation({
    mutationFn: (versionId: number) => api<DocumentDetail>(`/api/documents/${id}/rollback/${versionId}/`, { method: "POST", json: {} }),
    onSuccess: (updated) => {
      qc.setQueryData(["doc", id], updated);
      qc.invalidateQueries({ queryKey: ["doc-versions", id] });
      qc.invalidateQueries({ queryKey: ["attachments", "assets.document", Number(id)] });
      toast.push("Rolled back", "success");
    },
  });

  const toggleArchive = useMutation({
    mutationFn: () =>
      api(`/api/documents/${id}/${doc?.archived ? "unarchive" : "archive"}/`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["doc", id] });
      qc.invalidateQueries({ queryKey: ["docs", orgId] });
      toast.push(doc?.archived ? "Restored from archive" : "Archived", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  if (!doc) return <div className="text-ink-muted">Loading…</div>;

  // Server-side PDF export (WeasyPrint) — authored documents only.
  // The active theme and the on-screen column width are passed so the PDF
  // matches what's rendered in the app (same wrapping, table and image sizes).
  const downloadPdf = async () => {
    setPdfBusy(true);
    try {
      const cols = Math.round(document.querySelector<HTMLElement>("main .doc-view")?.clientWidth || 0) || 800;
      await requestPdf(Number(id), doc.title || "document", {
        theme: themeMode,
        accent: themeAccent,
        width: cols,
      });
    } catch (e: any) {
      toast.push(`PDF export failed — ${e.message || "unknown error"}`, "error");
    } finally {
      setPdfBusy(false);
    }
  };

  const hasDraft = !!doc.draft_updated_at;
  const editingSession = mode === "edit";

  // Ancestor chain of the document's folder (root → … → parent) for breadcrumbs.
  const folderChain = (() => {
    const out: DocumentFolder[] = [];
    let cur = doc.folder != null ? (folders || []).find((f) => f.id === doc.folder) : undefined;
    const guard = new Set<number>();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      out.unshift(cur);
      cur = cur.parent != null ? (folders || []).find((f) => f.id === cur!.parent) : undefined;
    }
    return out;
  })();

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Documents", to: `/organizations/${orgId}/documents` },
          ...folderChain.map((f) => ({
            label: f.name,
            to: `/organizations/${orgId}/documents?folder=${f.id}`,
          })),
          { label: doc.title },
        ]}
        title={
          editingSession ? null : (
            <span className="flex items-center gap-3">
              {previewVersion ? previewVersion.title || doc.title : doc.title}
              <span className="badge-neutral font-mono">v{previewVersion ? previewVersion.version : doc.version}</span>
              {previewVersion && <span className="badge-warning">Preview</span>}
              {!previewVersion && doc.visibility === "external" && <span className="badge-warning">External</span>}
              {doc.archived && <span className="badge-archived">Archived</span>}
            </span>
          )
        }
        actions={
          <>
            {editingSession && (
              <span className="text-xs text-ink-faint">
                {saveState === "saving" ? (
                  "Saving draft…"
                ) : saveState === "saved" ? (
                  <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5 text-success-fg" />Draft saved</span>
                ) : saveState === "error" ? (
                  <span className="text-danger-fg">Draft save failed</span>
                ) : (
                  ""
                )}
              </span>
            )}
            {previewVersion ? (
              <>
                <button className="btn-primary text-xs" onClick={() => setRestoreConfirm(previewVersion)}>Restore</button>
                <button className="btn-secondary text-xs" onClick={() => { setPreviewVersion(null); setShowDiff(false); }}>Close</button>
              </>
            ) : editingSession ? (
              <>
                <button className="btn-secondary text-xs" onClick={cancelEdit}>Cancel</button>
                <button className="btn-primary text-xs" onClick={saveAndClose} disabled={publishMutation.isPending}>
                  {publishMutation.isPending ? "Saving…" : "Save"}
                </button>
              </>
            ) : (
              <>
                {!doc.is_uploaded && (
                  <button className="btn-secondary text-xs" onClick={downloadPdf} disabled={pdfBusy}>
                    {pdfBusy ? "Preparing…" : "Download PDF"}
                  </button>
                )}
                <button className="btn-primary text-xs" onClick={enterEdit}>Edit</button>
                <button className="btn-secondary text-xs" onClick={() => setArchiveConfirm(true)}>
                  {doc.archived ? "Unarchive" : "Archive"}
                </button>
              </>
            )}
          </>
        }
      />

      {!editingSession && hasDraft && (
        <div className="card flex flex-wrap items-center gap-3 border-warning px-4 py-3" style={{ borderLeft: "3px solid var(--warning-fg)" }}>
          <span className="text-sm">
            <span className="font-semibold text-warning-fg">Draft in progress</span>
            <span className="text-ink-muted">
              {doc.draft_updated_at ? ` — last edited ${new Date(doc.draft_updated_at).toLocaleString()}` : ""}. This draft is not yet saved as a version.
            </span>
          </span>
          <div className="ml-auto flex gap-2">
            <button className="btn-primary py-1 text-xs" onClick={enterEdit}>Continue editing</button>
            <button className="btn-secondary py-1 text-xs" onClick={() => discardMutation.mutate()}>Discard draft</button>
          </div>
        </div>
      )}

      {/* The rail steps aside while editing: full width for the writing surface. */}
      <ItemLayout
        rail={
          editingSession ? undefined : (
            <>
              {previewVersion ? (
                <VersionAttachments version={previewVersion} documentId={doc.id} />
              ) : (
                <Attachments
                  contentType="assets.document"
                  objectId={Number(id)}
                  organization={doc.organization}
                  onChanged={() => {
                    qc.invalidateQueries({ queryKey: ["doc", id] });
                    qc.invalidateQueries({ queryKey: ["doc-versions", id] });
                    qc.invalidateQueries({ queryKey: ["docs", orgId] });
                  }}
                />
              )}
              <LinkedItems contentType="assets.document" objectId={Number(id)} organization={doc.organization} />
              <FlagsCard documentId={doc.id} highlightFlagId={Number(searchParams.get("flag")) || null} />
              <VersionHistoryCard
                current={{ version: doc.version, body: doc.body, title: doc.title }}
                versions={versions || []}
                previewingId={previewVersion?.id ?? null}
                onPreview={(v: DocumentVersion) => void openPreview(v)}
                onShowCurrent={() => { setPreviewVersion(null); setShowDiff(false); }}
              />
            </>
          )
        }
      >
        <div className="space-y-4">
          {editingSession && (
            <div className="card flex flex-wrap items-end gap-3 p-3">
              <div className="min-w-[220px] flex-1">
                <label className="label">Title</label>
                <input
                  className="input"
                  value={titleDraft}
                  onChange={(e) => {
                    setTitleDraft(e.target.value);
                    titleRef.current = e.target.value;
                    dirtyRef.current = true;
                  }}
                />
              </div>
              <div>
                <label className="label">Visibility</label>
                <select
                  className="input"
                  value={visibility}
                  onChange={(e) => {
                    setVisibility(e.target.value);
                    visibilityRef.current = e.target.value;
                    dirtyRef.current = true;
                  }}
                >
                  <option value="internal">Internal</option>
                  {/* Hidden from the UI by decision — legacy docs keep their value. */}
                  {visibility === "external" && <option value="external">External</option>}
                </select>
              </div>
            </div>
          )}
          {!editingSession && !doc.is_uploaded && (
            <DocOutline html={previewVersion ? previewVersion.body || "" : doc.body || ""} />
          )}
          {doc.is_uploaded ? (
            <div className="card p-4">
              <h2 className="text-sm font-semibold">Content</h2>
              <p className="mt-1 text-sm text-ink-muted">
                This is an uploaded file — its content lives in the attached file and cannot be edited here.
                Use the <span className="font-medium text-ink">Attachments</span> panel on the right to download or replace it,
                or create a separate document to write notes.
              </p>
            </div>
          ) : editingSession ? (
            <div className="card">
              <Suspense fallback={<div className="p-6 text-sm text-ink-muted">Loading editor…</div>}>
                <RichTextEditor
                  key={`editor-${doc.id}`}
                  content={editInitial}
                  onChange={onBodyChange}
                  placeholder="Write the document content…"
                  uploadContext={{ organization: doc.organization, objectId: doc.id }}
                  onSave={saveAndClose}
                  onCancel={cancelEdit}
                  savePending={publishMutation.isPending}
                />
              </Suspense>
            </div>
          ) : previewLoading ? (
            <div className="card p-6 text-sm text-ink-muted">Loading version…</div>
          ) : previewVersion ? (
            <div className="card px-[3.75rem] py-6 sm:px-[4.5rem]">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-faint">
                <span>
                  Saved {new Date(previewVersion.created_at).toLocaleString()} · {previewVersion.created_by_name || "unknown"}
                </span>
                <button
                  type="button"
                  className="btn-secondary px-1.5 py-0.5 text-xs"
                  onClick={() => setShowDiff((v) => !v)}
                >
                  {showDiff ? "Hide changes" : "Compare with current"}
                </button>
              </div>
              {showDiff && (
                <DiffView
                  label={`Changes from v${previewVersion.version} to current`}
                  oldText={htmlToText(previewVersion.body || "")}
                  newText={htmlToText(doc.body || "")}
                />
              )}
              {(previewVersion.body || "").trim() ? (
                <Suspense fallback={null}>
                  <DocView html={previewVersion.body || ""} />
                </Suspense>
              ) : (
                <p className="text-sm text-ink-muted">This version had no content.</p>
              )}
            </div>
          ) : (
            <div className="card px-[3.75rem] py-6 sm:px-[4.5rem]">
              {(doc.body || "").trim() ? (
                <Suspense fallback={null}>
                  <DocView html={doc.body || ""} />
                </Suspense>
              ) : (
                <p className="text-sm text-ink-muted">
                  This document is empty. Click <span className="font-medium text-ink">Edit</span> to start writing.
                </p>
              )}
            </div>
          )}
        </div>
      </ItemLayout>

      <ConfirmDialog
        open={!!restoreConfirm}
        title={`Restore version ${restoreConfirm?.version ?? ""}?`}
        message="The current content will be saved as a new version first, then this version's content will be applied."
        confirmLabel="Restore"
        pending={rollback.isPending}
        onCancel={() => setRestoreConfirm(null)}
        onConfirm={() => {
          if (!restoreConfirm) return;
          rollback.mutate(restoreConfirm.id, {
            onSuccess: () => {
              setRestoreConfirm(null);
              setPreviewVersion(null);
            },
          });
        }}
      />

      <ConfirmDialog
        open={discardConfirm}
        title="Discard your changes?"
        message="Your unsaved edits to this document will be lost."
        confirmLabel="Discard"
        danger
        pending={discardMutation.isPending}
        onCancel={() => setDiscardConfirm(false)}
        onConfirm={doDiscard}
      />

      <ConfirmDialog
        open={archiveConfirm}
        title={doc.archived ? `Restore “${doc.title}”?` : `Archive “${doc.title}”?`}
        message={doc.archived ? "The document will reappear in lists." : "It will be hidden from lists until you show the archive."}
        confirmLabel={doc.archived ? "Restore" : "Archive"}
        danger={!doc.archived}
        pending={toggleArchive.isPending}
        onCancel={() => setArchiveConfirm(false)}
        onConfirm={() => {
          setArchiveConfirm(false);
          toggleArchive.mutate();
        }}
      />

    </div>
  );
}

/** Plain text of a document HTML fragment (for diffing versions). */
function htmlToText(html: string): string {
  return new DOMParser().parseFromString(sanitizeDocHtml(html), "text/html").body.textContent || "";
}

/** Word-level diff of two document texts: green = added since, red = removed since. */
function DiffView({ label, oldText, newText }: { label: string; oldText: string; newText: string }) {
  const parts = diffWords(oldText, newText);
  const changed = parts.some((p) => p.added || p.removed);
  return (
    <div className="mb-4 rounded border border-surface-border bg-surface-muted p-3">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">{label}</p>
      {changed ? (
        <p className="whitespace-pre-wrap break-words font-mono text-xs leading-5">
          {parts.map((p, i) =>
            p.added ? (
              <span key={i} className="bg-success-bg text-success-fg">{p.value}</span>
            ) : p.removed ? (
              <span key={i} className="bg-danger-bg text-danger-fg line-through">{p.value}</span>
            ) : (
              <span key={i} className="text-ink-muted">{p.value}</span>
            )
          )}
        </p>
      ) : (
        <p className="text-xs text-ink-muted">No textual changes from this version to current.</p>
      )}
    </div>
  );
}

/**
 * Version history rail block — Revisions-panel style: clock header with a
 * collapse toggle; rows show version, a blue date link and the author on the
 * right. Clicking a past version previews it in the content area.
 */
function VersionHistoryCard({
  current,
  versions,
  previewingId,
  onPreview,
  onShowCurrent,
}: {
  current: { version: number; body: string; title: string };
  versions: DocumentVersion[];
  previewingId: number | null;
  onPreview: (v: DocumentVersion) => void;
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
              className={`flex w-full items-center justify-between gap-2 px-1 py-1.5 text-left text-sm ${
                previewingId == null ? "text-ink" : "text-primary-600 hover:underline"
              }`}
              onClick={onShowCurrent}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <FileText className="h-4 w-4 shrink-0" />
                <span className="truncate">Published version</span>
                <span className="badge-neutral shrink-0 font-mono">v{current.version}</span>
              </span>
            </button>
          </li>
          {versions.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                title={`${new Date(v.created_at).toLocaleString()} — ${v.created_by_name || "unknown"} (v${v.version})`}
                className={`flex w-full items-center justify-between gap-2 px-1 py-1.5 text-left text-sm ${
                  previewingId === v.id ? "text-ink" : "text-primary-600 hover:underline"
                }`}
                onClick={() => onPreview(v)}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <FileText className="h-4 w-4 shrink-0" />
                  <span className="truncate">{new Date(v.created_at).toLocaleString()}</span>
                </span>
                <span className="shrink-0 truncate text-xs text-ink-faint">{v.created_by_name || "unknown"}</span>
              </button>
            </li>
          ))}
          {versions.length === 0 && (
            <li className="py-3 text-center text-xs text-ink-faint">No previous versions yet.</li>
          )}
        </ul>
      )}
    </div>
  );
}


/** Attachment list as it existed when a past version was saved. */
function VersionAttachments({ version, documentId }: { version: DocumentVersion; documentId: number }) {
  const files = (version.attachments || []).filter((a) => !a.is_inline);
  const legacy = version.attachments_snapshotted === false;
  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Attachments</h2>
        <span className="badge-neutral font-mono">v{version.version}</span>
      </div>
      {legacy ? (
        <p className="py-3 text-xs text-ink-faint">
          Attachment snapshots are unavailable for this older version.
        </p>
      ) : (
        <ul className="divide-y divide-surface-border">
          {files.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 px-1 py-2 text-sm">
              <span className="min-w-0 truncate" title={a.filename}>{a.filename}</span>
              <a
                className="shrink-0 rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                title={`Download ${a.filename} (${Math.round(a.size / 1024)} KB)`}
                href={`/api/documents/${documentId}/versions/${version.id}/attachments/${a.id}/download/`}
                download
              >
                <Download className="h-4 w-4" />
              </a>
            </li>
          ))}
          {files.length === 0 && (
            <li className="py-3 text-center text-xs text-ink-faint">No file attachments at this version.</li>
          )}
        </ul>
      )}
    </div>
  );
}

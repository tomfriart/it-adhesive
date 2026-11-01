import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, asList, AttachmentBrief, DocumentFolder, DocumentSummary, getCookie, Template } from "../../lib/api";
import { useToast } from "../../lib/toast";
import { useIsMobile } from "../../lib/useIsMobile";
import { useTheme } from "../../lib/theme";
import { downloadPdf as requestPdf } from "../../lib/pdf";
import { ArchivedBadge, Drawer, Field, PageHeader } from "../../components/ui";
import { ImpexButtons } from "../../components/ImpexButtons";
import { FileViewer, isViewable } from "../../components/FileViewer";
import { Portal } from "../../components/Portal";
import { uploadWithProgress } from "../../lib/upload";
import { ListFilterBar } from "../../components/ListFilter";
import { ChevronDown, ChevronRight, ChevronUp, Download, File, FileImage, FileSpreadsheet, FileText, Folder, Pencil, Trash, Upload } from "lucide-react";

type SortKey = "title" | "updated_at" | "updated_by_name" | "owner_name";

/** True when `candidate` is a descendant of (or equal to) `root` — guards folder-in-folder drags. */
function isDescendant(root: number, candidate: number, folders: DocumentFolder[]): boolean {
  let cur: DocumentFolder | undefined = folders.find((f) => f.id === candidate);
  const guard = new Set<number>();
  while (cur && !guard.has(cur.id)) {
    if (cur.id === root) return true;
    guard.add(cur.id);
    cur = cur.parent != null ? folders.find((f) => f.id === cur!.parent) : undefined;
  }
  return false;
}

/** Create a document from a file and attach the file to it (uploaded files are read-only). */
async function uploadDocWithFile({
  file,
  title,
  folder,
  organization,
}: {
  file: File;
  title?: string;
  folder: number | null;
  organization: number;
}): Promise<{ id: number }> {
  const doc = await api<{ id: number }>("/api/documents/", {
    method: "POST",
    json: {
      organization,
      title: (title || "").trim() || file.name,
      body: "<p></p>",
      folder,
      is_uploaded: true,
    },
  });
  const fd = new FormData();
  fd.append("file", file);
  fd.append("content_type", "assets.document");
  fd.append("object_id", String(doc.id));
  fd.append("organization", String(organization));
  try {
    await uploadWithProgress("/api/attachments/", fd, file.name);
  } catch (err: any) {
    // Never leave an empty wrapper document behind on a failed upload.
    await fetch(`/api/documents/${doc.id}/`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRFToken": decodeURIComponent(getCookie("csrftoken") || "") },
    }).catch(() => {});
    throw new Error(err?.message || "Upload failed");
  }
  return doc;
}

export function DocumentsPage() {
  const { orgId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isMobile = useIsMobile();
  const toast = useToast();
  const { mode, accent } = useTheme();
  // Folder lives in the URL (?folder=N) so breadcrumbs/refresh behave correctly.
  const [params, setParams] = useSearchParams();
  const folder = params.get("folder") ? Number(params.get("folder")) : null;
  const setFolder = (id: number | null) => {
    const next = new URLSearchParams(params);
    if (id == null) next.delete("folder");
    else next.set("folder", String(id));
    setParams(next);
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const [newDocOpen, setNewDocOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderEdit, setFolderEdit] = useState<DocumentFolder | null>(null);
  const [folderDelete, setFolderDelete] = useState<DocumentFolder | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(true);
  const [folderParent, setFolderParent] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [folderName, setFolderName] = useState("");
  const [search, setSearch] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "title", dir: 1 });
  const [viewing, setViewing] = useState<AttachmentBrief | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [menuOpen]);

  const { data: folders } = useQuery({
    queryKey: ["doc-folders", orgId],
    queryFn: () => api<DocumentFolder[]>(`/api/document-folders/?organization=${orgId}`),
  });
  const { data: docsRaw } = useQuery({
    queryKey: ["docs", orgId, folder, includeArchived],
    queryFn: () =>
      api<DocumentSummary[]>(
        // root view shows only unfiled docs (folder=root); folders appear as rows
        `/api/documents/?organization=${orgId}&folder=${folder != null ? folder : "root"}${includeArchived ? "&include_archived=true" : ""}`
      ),
  });
  // The documents API returns a bare array (no pagination).
  const docs = useMemo(() => asList(docsRaw), [docsRaw]);

  const { data: templateDocsRaw } = useQuery({
    queryKey: ["doc-templates", orgId],
    queryFn: () => api<Template[]>(`/api/templates/?organization=${orgId}&kind=document`),
    enabled: templateOpen,
  });
  const templateDocs = useMemo(() => asList(templateDocsRaw), [templateDocsRaw]);

  const allFolders = folders || [];
  const currentFolder = folder != null ? allFolders.find((f) => f.id === folder) : null;
  // Ancestor chain (root → … → current) for nested-folder breadcrumbs.
  const chain = useMemo(() => {
    const out: DocumentFolder[] = [];
    let cur = currentFolder;
    const guard = new Set<number>();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      out.unshift(cur);
      cur = cur.parent != null ? allFolders.find((f) => f.id === cur!.parent) : null;
    }
    return out;
  }, [currentFolder, allFolders]);
  const subFolders = useMemo(
    () => allFolders.filter((f) => (folder == null ? !f.parent : f.parent === folder)),
    [allFolders, folder]
  );

  const rows = useMemo(() => {
    let list = docs;
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (d) =>
          d.title.toLowerCase().includes(q) ||
          (d.updated_by_name || "").toLowerCase().includes(q) ||
          (d.owner_name || "").toLowerCase().includes(q)
      );
    }
    return [...list].sort((a, b) => {
      const av = (a[sort.key] || "").toLowerCase();
      const bv = (b[sort.key] || "").toLowerCase();
      return av < bv ? -sort.dir : av > bv ? sort.dir : 0;
    });
  }, [docs, search, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => ({ key, dir: s.key === key && s.dir === 1 ? -1 : 1 }));
  const sortArrow = (key: SortKey) =>
    sort.key === key ? (sort.dir === 1 ? <ChevronUp className="inline h-3 w-3" /> : <ChevronDown className="inline h-3 w-3" />) : null;

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["docs", orgId] });
    qc.invalidateQueries({ queryKey: ["doc-folders", orgId] });
    qc.invalidateQueries({ queryKey: ["attachments"] });
    qc.invalidateQueries({ queryKey: ["sidebar"] });
  };

  const createDoc = useMutation({
    mutationFn: () =>
      api<{ id: number }>("/api/documents/", {
        method: "POST",
        json: { organization: Number(orgId), title, body: "<p></p>", folder: folder ?? null },
      }),
    onSuccess: (d) => {
      invalidate();
      toast.push("Document created", "success");
      setNewDocOpen(false);
      setTitle("");
      navigate(`/organizations/${orgId}/documents/${d.id}?edit=1`);
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const createFromTemplate = useMutation({
    mutationFn: (templateId: number) =>
      api<{ id: number }>(`/api/templates/${templateId}/instantiate/`, {
        method: "POST",
        json: { organization: Number(orgId), folder: folder ?? null },
      }),
    onSuccess: (d) => {
      invalidate();
      toast.push("Document created from template", "success");
      setTemplateOpen(false);
      navigate(`/organizations/${orgId}/documents/${d.id}?edit=1`);
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const createFolder = useMutation({
    mutationFn: () =>
      api<DocumentFolder>("/api/document-folders/", {
        method: "POST",
        json: { organization: Number(orgId), name: folderName, parent: folder ?? null },
      }),
    onSuccess: () => {
      invalidate();
      toast.push("Folder created", "success");
      setNewFolderOpen(false);
      setFolderName("");
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  const deleteFolder = useMutation({
    mutationFn: ({ id, deleteFiles }: { id: number; deleteFiles: boolean }) =>
      api(`/api/document-folders/${id}/?delete_files=${deleteFiles}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      setFolderDelete(null);
      toast.push("Folder deleted", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Delete failed", "error"),
  });

  // Rename and/or re-parent a folder.
  const saveFolder = useMutation({
    mutationFn: ({ id, name, parent }: { id: number; name: string; parent: number | null }) =>
      api(`/api/document-folders/${id}/`, { method: "PATCH", json: { name, parent } }),
    onSuccess: () => {
      invalidate();
      toast.push("Folder saved", "success");
      setFolderEdit(null);
    },
    onError: (e: any) => toast.push(e.detail || "Save failed", "error"),
  });

  // Stable callbacks for the window-level drop handler (mutations change identity).
  const moveManyRef = useRef<(v: { docs: number[]; folders: number[]; toFolder: number | null }) => void>(() => {});

  /** Read multi-select drag payloads (falls back to the legacy single-id fields). */
  const readDragPayload = (dt: DataTransfer): { docs: number[]; folders: number[] } => {
    const parse = (key: string): number[] => {
      try {
        const v = JSON.parse(dt.getData(key));
        return Array.isArray(v) ? v.filter((n) => Number.isFinite(n)) : [];
      } catch {
        return [];
      }
    };
    let docs = parse("text/doc-ids");
    let folders = parse("text/folder-ids");
    if (!docs.length && !folders.length) {
      const d = Number(dt.getData("text/doc-id"));
      const f = Number(dt.getData("text/folder-id"));
      if (d) docs = [d];
      if (f) folders = [f];
    }
    return { docs, folders };
  };

  const downloadDoc = async (d: DocumentSummary) => {
    try {
      if (d.is_uploaded) {
        // Uploaded documents ARE their file — download the original(s).
        if (d.attachments.length > 0) {
          for (const a of d.attachments) {
            const link = document.createElement("a");
            link.href = `/api/attachments/${a.id}/download/`;
            link.download = a.filename;
            link.click();
          }
          return;
        }
        // Uploaded file without its file (upload failed midway) — never fake a .html.
        toast.push("No file is attached to this document.", "error");
        return;
      }
      // Platform-authored document: always export a PDF (matching the theme
      // you're viewing in), even when it also has file attachments. 800px is the
      // app's typical document column width when no page is open to measure.
      // Rendering runs on the worker; this polls until the file is ready.
      await requestPdf(d.id, d.title, { theme: mode, accent, width: 800 });
    } catch (e: any) {
      toast.push(e?.message && e.message !== "Download failed" ? e.message : "Download failed", "error");
    }
  };

  // ---- drag & drop: drop files anywhere to upload; drag a row onto a folder to move it ----
  const [dragOverFolder, setDragOverFolder] = useState<number | null>(null);
  const [dropActive, setDropActive] = useState(false);
  // "files" = OS files being dragged in; "items" = an existing row/folder being moved.
  const [dragKind, setDragKind] = useState<"files" | "items" | null>(null);
  // Set to the folder id while hovering an illegal target (folder into itself/descendant).
  const [dragInvalidFolder, setDragInvalidFolder] = useState<number | null>(null);
  // Payload captured at dragstart (dataTransfer is unreadable during dragover).
  const dragIdsRef = useRef<{ docs: number[]; folders: number[] }>({ docs: [], folders: [] });
  const dragCancelledRef = useRef(false);
  const folderRef = useRef(folder);
  folderRef.current = folder;
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [selectedFolders, setSelectedFolders] = useState<Set<number>>(new Set());
  const [bulkMenu, setBulkMenu] = useState(false);
  const [bulkPos, setBulkPos] = useState<{ top: number; left: number } | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<number | null | undefined>(undefined);
  const bulkRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelected(new Set());
    setSelectedFolders(new Set());
  }, [folder, search, includeArchived]);

  useEffect(() => {
    if (!bulkMenu) return;
    const onClick = (e: MouseEvent) => {
      if (bulkRef.current && !bulkRef.current.contains(e.target as Node)) setBulkMenu(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [bulkMenu]);

  const uploadFiles = async (files: FileList | File[], targetFolder?: number | null) => {
    const list = Array.from(files);
    if (!list.length) return;
    for (const f of list) {
      try {
        await uploadDocWithFile({ file: f, folder: targetFolder ?? folder, organization: Number(orgId) });
        toast.push(`“${f.name}” uploaded`, "success");
      } catch (err: any) {
        toast.push(`${f.name}: ${err.message || "Upload failed"}`, "error");
      }
    }
    invalidate();
  };
  const uploadFilesRef = useRef(uploadFiles);
  uploadFilesRef.current = uploadFiles;

  // Reset every drag visual/cancel flag (used after drop, dragend and Escape).
  const resetDrag = () => {
    setDropActive(false);
    setDragOverFolder(null);
    setDragInvalidFolder(null);
    setDragKind(null);
  };

  // File drop anywhere on the page (window-level so empty space counts too).
  useEffect(() => {
    const kindOf = (t: readonly string[]): "files" | "items" | null => {
      if (t.includes("Files")) return "files";
      if (t.includes("text/doc-id") || t.includes("text/folder-id")) return "items";
      return null;
    };
    const onDragOver = (e: DragEvent) => {
      const kind = kindOf(e.dataTransfer?.types || []);
      if (!kind) return;
      const claimedByRow = e.defaultPrevented;
      e.preventDefault();
      setDragKind(kind);
      setDropActive(true);
      // A folder row may have already claimed this dragover (and set its own
      // dropEffect, e.g. "none" for an illegal target) — don't override it.
      if (e.dataTransfer && !claimedByRow) e.dataTransfer.dropEffect = kind === "files" ? "copy" : "move";
    };
    const onDrop = (e: DragEvent) => {
      if (e.defaultPrevented) return; // handled by a folder row
      const dt = e.dataTransfer;
      if (!dt) return;
      if (dragCancelledRef.current) {
        e.preventDefault();
        resetDrag();
        return;
      }
      if (dt.files?.length) {
        e.preventDefault();
        resetDrag();
        uploadFilesRef.current(dt.files);
        return;
      }
      // Dropping items on the background moves them to Documents root — but
      // only from inside a subfolder. Dropping at the root is a silent no-op.
      const { docs, folders } = readDragPayload(dt);
      if ((docs.length || folders.length) && folderRef.current != null) {
        e.preventDefault();
        resetDrag();
        moveManyRef.current({ docs, folders, toFolder: null });
      } else {
        resetDrag();
      }
    };
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropActive(false);
    };
    // Escape cancels the pending drop; dragend always clears the visuals.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dragKind !== null) {
        dragCancelledRef.current = true;
        resetDrag();
      }
    };
    const onDragEnd = () => {
      resetDrag();
      dragCancelledRef.current = false;
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("keydown", onKey);
    window.addEventListener("dragend", onDragEnd);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("dragend", onDragEnd);
    };
  }, [dragKind]);

  // Move any mix of documents and folders in one go: documents go through the
  // bulk endpoint, folders via PATCH. Powers drag-drop and the Move dialog.
  const moveMany = useMutation({
    mutationFn: ({ docs, folders, toFolder }: { docs: number[]; folders: number[]; toFolder: number | null }) =>
      Promise.all([
        docs.length
          ? api<{ count: number }>(`/api/documents/bulk/`, {
              method: "POST",
              json: { action: "move", ids: docs, folder: toFolder },
            })
          : Promise.resolve(null),
        ...folders.map((id) => api(`/api/document-folders/${id}/`, { method: "PATCH", json: { parent: toFolder } })),
      ]),
    onSuccess: (_r, v) => {
      invalidate();
      const n = v.docs.length + v.folders.length;
      toast.push(
        n === 0
          ? "Nothing to move"
          : v.toFolder == null
            ? `Moved ${n} item(s) to Documents root`
            : `Moved ${n} item(s)`,
        "success"
      );
      setSelected(new Set());
      setSelectedFolders(new Set());
      setBulkMenu(false);
      setMoveOpen(false);
      setMoveTarget(undefined);
    },
    onError: (e: any) => toast.push(e?.detail || "Move failed", "error"),
  });
  moveManyRef.current = (v) => moveMany.mutate(v);

  // Copy/delete operate on selected documents (folders only move via drag or Move).
  const bulk = useMutation({
    mutationFn: ({ action }: { action: "copy" | "delete" }) =>
      api<{ count: number }>(`/api/documents/bulk/`, {
        method: "POST",
        json: { action, ids: [...selected] },
      }),
    onSuccess: (r, v) => {
      invalidate();
      setSelected(new Set());
      setBulkMenu(false);
      toast.push(v.action === "copy" ? `Copied ${r.count} document(s)` : `Deleted ${r.count} document(s)`, "success");
    },
    onError: (e: any) => toast.push(e.detail || "Bulk action failed", "error"),
  });

  const selIds = [...selected];
  const selFolderIds = [...selectedFolders];
  const totalSel = selIds.length + selFolderIds.length;
  const toggle = (id: number) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleFolder = (id: number) =>
    setSelectedFolders((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allSelected =
    rows.length + subFolders.length > 0 &&
    rows.every((r) => selected.has(r.id)) &&
    subFolders.every((f) => selectedFolders.has(f.id));
  const oneSelected = selIds.length === 1 ? rows.find((r) => r.id === selIds[0]) : undefined;
  const oneViewable = oneSelected?.attachments.find((a) => isViewable(a.mime_type));
  const dragCount = dragIdsRef.current.docs.length + dragIdsRef.current.folders.length;
  const hoverFolderName = allFolders.find((f) => f.id === (dragOverFolder ?? dragInvalidFolder))?.name;

  return (
    <div className="space-y-5">
      {dropActive && dragKind === "files" && (
        <Portal>
          <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-primary-600/10">
            <div className="rounded-xl border-2 border-dashed border-primary-600 bg-surface px-8 py-6 text-center shadow-popover">
              <div className="flex justify-center text-primary-600"><Upload className="h-7 w-7" /></div>
              <div className="mt-1 text-sm font-medium">
                Drop files to upload into “{allFolders.find((f) => f.id === dragOverFolder)?.name ?? currentFolder?.name ?? "Documents"}”
              </div>
            </div>
          </div>
        </Portal>
      )}
      {dropActive && dragKind === "items" && (
        <Portal>
          <div className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-4">
            <div
              className={`rounded-lg border px-4 py-2 text-center text-sm shadow-popover ${
                dragInvalidFolder != null
                  ? "border-danger-fg bg-surface text-danger-fg"
                  : "border-primary-600 bg-surface text-ink"
              }`}
            >
              {dragInvalidFolder != null ? (
                "A folder can't be moved into itself or its own subfolder"
              ) : hoverFolderName != null ? (
                <>Move {dragCount} item(s) into “{hoverFolderName}”</>
              ) : (
                <>
                  Drag onto a folder to move {dragCount} item(s)
                  {folder != null && <span className="text-ink-muted"> — or drop on the background to move to the Documents root</span>}
                </>
              )}
              <div className="mt-0.5 text-xs font-normal text-ink-muted">Press Esc to cancel</div>
            </div>
          </div>
        </Portal>
      )}
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          ...(chain.length > 0
            ? [
                { label: "Documents", to: `/organizations/${orgId}/documents` },
                ...chain.map((f, i) => ({
                  label: f.name,
                  to: i < chain.length - 1 ? `/organizations/${orgId}/documents?folder=${f.id}` : undefined,
                })),
              ]
            : [{ label: "Documents" }]),
        ]}
        title="Documents"
        actions={
          <>
            <ImpexButtons module="documents" organization={Number(orgId)} />
            <button className="btn-secondary" onClick={() => setNewFolderOpen(true)}>New folder</button>
            <div className="relative" ref={menuRef}>
              <button className="btn-primary" onClick={() => setMenuOpen((o) => !o)}>
                New document
                <ChevronDown className="ml-1 inline h-3.5 w-3.5 align-[-2px]" />
              </button>
              {menuOpen && (
                <div className="absolute right-0 z-40 mt-1 w-48 rounded-md border border-surface-border bg-surface py-1 shadow-popover">
                  <button
                    className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted"
                    onClick={() => { setMenuOpen(false); setUploadOpen(true); }}
                  >
                    Upload document
                  </button>
                  <button
                    className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted"
                    onClick={() => { setMenuOpen(false); setNewDocOpen(true); }}
                  >
                    Create document
                  </button>
                  <button
                    className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted"
                    onClick={() => { setMenuOpen(false); setTemplateOpen(true); }}
                  >
                    New from template
                  </button>
                </div>
              )}
            </div>
          </>
        }
      />

      <ListFilterBar
        search={search}
        onSearch={setSearch}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        shown={rows.length}
        total={docs.length}
        placeholder="Filter columns or search keywords…"
      />

      {/* Bulk actions: a visible, labelled control above the table — the old
          tiny caret tucked beside the select-all checkbox was too easy to miss. */}
      <div className="hidden flex-wrap items-center justify-between gap-3 md:flex">
        <p className="text-sm text-ink-muted">
          {totalSel > 0
            ? `${selIds.length} document${selIds.length === 1 ? "" : "s"} and ${selFolderIds.length} folder${selFolderIds.length === 1 ? "" : "s"} selected`
            : "Tick documents or folders below, then use Bulk actions"}
        </p>
        <div className="relative" ref={bulkRef}>
          <button
            className={totalSel > 0 ? "btn-primary" : "btn-secondary"}
            title="Bulk actions"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setBulkPos({ top: r.bottom + 4, left: Math.min(r.left, window.innerWidth - 190) });
              setBulkMenu((o) => !o);
            }}
          >
            Bulk actions{totalSel > 0 ? ` (${totalSel})` : ""}
            <ChevronDown className="ml-1 inline h-3.5 w-3.5 align-[-2px]" />
          </button>
          {bulkMenu && bulkPos && (
            <div
              className="fixed z-50 w-44 rounded-md border border-surface-border bg-surface py-1 shadow-popover"
              style={{ top: bulkPos.top, left: bulkPos.left }}
            >
              <button
                className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted disabled:opacity-40"
                disabled={!oneViewable}
                onClick={() => {
                  if (oneViewable) {
                    setViewing(oneViewable);
                    setBulkMenu(false);
                  }
                }}
              >
                View
              </button>
              <button
                className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted disabled:opacity-40"
                disabled={totalSel === 0}
                onClick={() => { setMoveOpen(true); setBulkMenu(false); }}
              >
                Move…
              </button>
              <button
                className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-muted disabled:opacity-40"
                disabled={selIds.length === 0}
                onClick={() => bulk.mutate({ action: "copy" })}
              >
                Copy
              </button>
              <button
                className="block w-full px-3 py-1.5 text-left text-sm text-danger-fg hover:bg-surface-muted disabled:opacity-40"
                disabled={selIds.length === 0}
                onClick={() => {
                  if (confirm(`Delete ${selIds.length} selected document(s)? This cannot be undone.`)) {
                    bulk.mutate({ action: "delete" });
                  }
                }}
              >
                Delete
              </button>
              <div className="mt-1 border-t border-surface-border px-3 py-1.5 text-xs text-ink-faint">
                {selIds.length} Documents, {selFolderIds.length} Folders selected
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2 md:hidden">
        {subFolders.map((f) => (
          <button key={`mobile-folder-${f.id}`} type="button" onClick={() => setFolder(f.id)} className="card flex w-full items-center gap-3 p-3 text-left">
            <Folder className="h-5 w-5 shrink-0 text-primary-600" />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{f.name}</span><span className="block text-xs text-ink-faint">{f.document_count} document{f.document_count === 1 ? "" : "s"}</span></span>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" />
          </button>
        ))}
        {rows.map((d) => (
          <Link key={`mobile-doc-${d.id}`} to={`/organizations/${orgId}/documents/${d.id}`} className={`card flex items-start gap-3 p-3 ${d.archived ? "opacity-60" : ""}`}>
            <FileIcon d={d} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{d.title}</span>
              <span className="block truncate text-xs text-ink-muted">Updated {new Date(d.updated_at).toLocaleDateString()} · {d.updated_by_name || "—"}</span>
              <span className="mt-1 flex flex-wrap gap-1">
                {d.archived && <span className="badge-archived">Archived</span>}
                {d.open_flags > 0 && <span className="badge-warning">{d.open_flags} open</span>}
                {d.attachments.length > 0 && <span className="badge-neutral">{d.attachments.length} file{d.attachments.length === 1 ? "" : "s"}</span>}
              </span>
            </span>
            <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-ink-faint" />
          </Link>
        ))}
        {rows.length === 0 && subFolders.length === 0 && (
          <div className="card px-4 py-10 text-center text-sm text-ink-faint">
            {search || includeArchived ? "No documents match your filter." : "No documents in this folder."}
          </div>
        )}
      </div>

      <div className="card table-wrap hidden md:block">
        <table className="table">
          <thead>
            <tr>
              <th className={isMobile ? "hidden" : "w-10"}>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() => {
                    if (allSelected) {
                      setSelected(new Set());
                      setSelectedFolders(new Set());
                    } else {
                      setSelected(new Set(rows.map((r) => r.id)));
                      setSelectedFolders(new Set(subFolders.map((f) => f.id)));
                    }
                  }}
                  title={allSelected ? "Clear selection" : "Select all"}
                />
              </th>
              <th className="cursor-pointer select-none" onClick={() => toggleSort("title")}>Name {sortArrow("title")}</th>
              <th className="cursor-pointer select-none" onClick={() => toggleSort("updated_at")}>Updated {sortArrow("updated_at")}</th>
              <th className="cursor-pointer select-none" onClick={() => toggleSort("updated_by_name")}>Updated By {sortArrow("updated_by_name")}</th>
              <th className="cursor-pointer select-none" onClick={() => toggleSort("owner_name")}>Owner {sortArrow("owner_name")}</th>
              <th className="w-16 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {subFolders.map((f) => (
              <tr
                key={`f-${f.id}`}
                className={`hover:bg-surface-hover cursor-grab active:cursor-grabbing ${
                  dragInvalidFolder === f.id
                    ? "ring-2 ring-inset ring-danger-fg"
                    : dragOverFolder === f.id
                      ? "bg-primary-500/5 ring-2 ring-inset ring-primary-500"
                      : ""
                }`}
                draggable
                onDragStart={(e) => {
                  // Dragging a selected folder takes the whole selection with it.
                  const includeSelection = selectedFolders.has(f.id);
                  const folders = includeSelection ? [...selectedFolders] : [f.id];
                  const docs = includeSelection ? [...selected] : [];
                  // Remember the payload — dataTransfer values are unreadable in dragover.
                  dragIdsRef.current = { docs, folders };
                  dragCancelledRef.current = false;
                  setDragKind("items");
                  e.dataTransfer.setData("text/folder-id", String(folders[0]));
                  e.dataTransfer.setData("text/folder-ids", JSON.stringify(folders));
                  e.dataTransfer.setData("text/doc-ids", JSON.stringify(docs));
                  e.dataTransfer.effectAllowed = "move";
                }}
                title={
                  selectedFolders.has(f.id) && totalSel > 1
                    ? `Drag onto a folder to move ${totalSel} selected items`
                    : "Drag onto a folder to move it"
                }
                onDragOver={(e) => {
                  const types = e.dataTransfer.types;
                  const files = types.includes("Files");
                  const items = types.includes("text/doc-id") || types.includes("text/folder-id");
                  if (!files && !items) return;
                  // A folder can never move into itself or its own descendants.
                  const invalid =
                    !files &&
                    dragIdsRef.current.folders.some((id) => isDescendant(id, f.id, allFolders));
                  e.preventDefault();
                  e.dataTransfer.dropEffect = invalid ? "none" : files ? "copy" : "move";
                  setDragInvalidFolder(invalid ? f.id : null);
                  setDragOverFolder(invalid ? null : f.id);
                }}
                onDragLeave={() => {
                  setDragOverFolder((v) => (v === f.id ? null : v));
                  setDragInvalidFolder((v) => (v === f.id ? null : v));
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const cancelled = dragCancelledRef.current;
                  resetDrag();
                  dragCancelledRef.current = false;
                  if (cancelled) return;
                  // OS files dropped onto a folder upload straight into it.
                  if (e.dataTransfer.files?.length) {
                    uploadFiles(e.dataTransfer.files, f.id);
                    return;
                  }
                  // Move every dragged document/folder here; folders cannot land
                  // in themselves or their own descendants.
                  const { docs, folders } = readDragPayload(e.dataTransfer);
                  const validFolders = folders.filter((id) => !isDescendant(id, f.id, allFolders));
                  if (docs.length || validFolders.length) {
                    moveMany.mutate({ docs, folders: validFolders, toFolder: f.id });
                  } else if (folders.length) {
                    toast.push("A folder can't be moved into itself or its own subfolder", "error");
                  }
                }}
              >
                <td className={isMobile ? "hidden" : ""}>
                  <input
                    type="checkbox"
                    checked={selectedFolders.has(f.id)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleFolder(f.id)}
                    title="Select folder"
                  />
                </td>
                <td>
                  <button className="flex items-center gap-2 text-left" onClick={() => setFolder(f.id)}>
                    <Folder className="h-5 w-5 shrink-0 text-primary-600" />
                    <span>
                      <span className="font-medium text-primary-600 hover:underline">{f.name}</span>
                      <div className="text-xs text-ink-faint">
                        {f.document_count} Document{f.document_count === 1 ? "" : "s"}
                        {f.child_count ? `, ${f.child_count} Folder${f.child_count === 1 ? "" : "s"}` : ""}
                      </div>
                    </span>
                  </button>
                </td>
                <td>—</td><td>—</td><td>—</td>
                <td className="hidden whitespace-nowrap text-right md:table-cell">
                  <button
                    className="mr-1 rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                    title="Rename / move folder"
                    onClick={() => { setFolderEdit(f); setFolderName(f.name); setFolderParent(f.parent ?? null); }}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-danger-fg"
                    title="Delete folder"
                    onClick={() => { setFolderDelete(f); setDeleteFiles(true); }}
                  >
                    <Trash className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
            {rows.map((d) => {
              const viewable = d.attachments.find((a) => isViewable(a.mime_type));
              const openDoc = (e: React.MouseEvent) => {
                if (!d.is_uploaded) return;
                e.preventDefault();
                if (viewable) setViewing(viewable);
                else downloadDoc(d);
              };
              return (
                <tr
                  key={d.id}
                  className={`${d.archived ? "row-archived" : ""} cursor-grab active:cursor-grabbing ${selected.has(d.id) ? "bg-primary-500/5" : ""}`}
                  draggable
                  onDragStart={(e) => {
                    // Dragging a selected row takes the whole selection with it.
                    const includeSelection = selected.has(d.id);
                    const docs = includeSelection ? [...selected] : [d.id];
                    const folders = includeSelection ? [...selectedFolders] : [];
                    dragIdsRef.current = { docs, folders };
                    dragCancelledRef.current = false;
                    setDragKind("items");
                    e.dataTransfer.setData("text/doc-id", String(docs[0]));
                    e.dataTransfer.setData("text/doc-ids", JSON.stringify(docs));
                    e.dataTransfer.setData("text/folder-ids", JSON.stringify(folders));
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  title={
                    selected.has(d.id) && totalSel > 1
                      ? `Drag onto a folder to move ${totalSel} selected items`
                      : "Drag onto a folder to move it"
                  }
                >
                  <td className={isMobile ? "hidden" : ""}>
                    <input
                      type="checkbox"
                      checked={selected.has(d.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggle(d.id)}
                    />
                  </td>
                  <td>
                    <Link to={`/organizations/${orgId}/documents/${d.id}`} onClick={openDoc} className="flex items-center gap-2 font-medium text-primary-600 hover:underline">
                      <FileIcon d={d} />
                      <span>
                        {d.title}
                        {d.archived && <span className="ml-2"><ArchivedBadge /></span>}
                        {d.open_flags > 0 && <span className="badge-warning ml-2">{d.open_flags} open</span>}
                      </span>
                    </Link>
                  </td>
                  <td className="text-ink-muted">{new Date(d.updated_at).toLocaleString()}</td>
                  <td className="text-ink-muted">{d.updated_by_name || "—"}</td>
                  <td className="text-ink-muted">{d.owner_name || "—"}</td>
                <td className="whitespace-nowrap text-right">
                  {/* View/Edit row shortcuts are hidden for now — open the row
                      to view, then use Edit on the document page. Download stays. */}
                  <button
                    className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                    title="Download"
                    onClick={() => downloadDoc(d)}
                  >
                    <Download className="h-4 w-4" />
                  </button>
                </td>
                </tr>
              );
            })}
            {rows.length === 0 && subFolders.length === 0 && (
              <tr><td colSpan={6} className="py-10 text-center text-ink-faint">
                {search || includeArchived ? (
                  "No documents match your filter."
                ) : (
                  <div className="space-y-3">
                    <p>No documents yet.</p>
                    <div className="flex justify-center gap-2">
                      <button className="btn-secondary text-xs" onClick={() => setUploadOpen(true)}>Upload document</button>
                      <button className="btn-primary text-xs" onClick={() => setNewDocOpen(true)}>Create document</button>
                    </div>
                  </div>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      <UploadDocumentDrawer
        open={uploadOpen}
        folder={folder}
        organization={Number(orgId)}
        onClose={() => setUploadOpen(false)}
        onUploaded={invalidate}
      />

      <Drawer open={newDocOpen} onClose={() => setNewDocOpen(false)} title="Create document">
        <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); createDoc.mutate(); }}>
          <Field label="Title *">
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus />
          </Field>
          <button className="btn-primary" disabled={createDoc.isPending}>Create & edit</button>
        </form>
      </Drawer>

      <Drawer open={templateOpen} onClose={() => setTemplateOpen(false)} title="New from template">
        {templateDocs.length === 0 ? (
          <p className="text-sm text-ink-muted">
            No document templates yet. Create one on the{" "}
            <Link className="text-primary-600 hover:underline" to={`/organizations/${orgId}/templates`}>
              Templates
            </Link>{" "}
            page.
          </p>
        ) : (
          <div className="space-y-2">
            {templateDocs.map((t) => (
              <button
                key={t.id}
                className="card flex w-full items-start gap-3 p-3 text-left hover:bg-surface-hover"
                disabled={createFromTemplate.isPending}
                onClick={() => createFromTemplate.mutate(t.id)}
              >
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{t.name}</span>
                  {t.description && <span className="mt-0.5 block truncate text-xs text-ink-muted">{t.description}</span>}
                </span>
              </button>
            ))}
          </div>
        )}
      </Drawer>

      <Drawer open={!!folderEdit} onClose={() => setFolderEdit(null)} title={`Edit folder “${folderEdit?.name}”`}>
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (folderEdit) saveFolder.mutate({ id: folderEdit.id, name: folderName, parent: folderParent });
          }}
        >
          <Field label="Folder name *">
            <input className="input" value={folderName} onChange={(e) => setFolderName(e.target.value)} required autoFocus />
          </Field>
          <Field label="Parent folder">
            <select className="input" value={folderParent ?? ""} onChange={(e) => setFolderParent(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Documents root</option>
              {(folderEdit
                ? allFolders.filter((f) => f.id !== folderEdit.id && !isDescendant(f.id, folderEdit.id, allFolders))
                : []
              ).map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
            </select>
          </Field>
          <button className="btn-primary" disabled={saveFolder.isPending}>
            {saveFolder.isPending ? "Saving…" : "Save folder"}
          </button>
        </form>
      </Drawer>

      <Drawer open={!!folderDelete} onClose={() => setFolderDelete(null)} title={`Delete folder “${folderDelete?.name}”`}>
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">
            Choose what happens to the documents inside this folder. Subfolders always move to{" "}
            {folderDelete?.parent ? "the parent folder" : "Documents root"}.
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={deleteFiles}
              onChange={(e) => setDeleteFiles(e.target.checked)}
            />
            <span>
              <span className="font-medium">Delete documents inside this folder</span>
              <span className="block text-xs text-ink-faint">
                The folder and the {folderDelete?.document_count ?? 0} document(s) inside are permanently removed.
              </span>
            </span>
          </label>
          {!deleteFiles && (
            <p className="text-xs text-ink-muted">
              Documents will be moved to {folderDelete?.parent ? "the parent folder" : "Documents root"} instead.
            </p>
          )}
          <div className="flex gap-2">
            <button
              className="btn-danger"
              disabled={deleteFolder.isPending}
              onClick={() => folderDelete && deleteFolder.mutate({ id: folderDelete.id, deleteFiles })}
            >
              {deleteFolder.isPending ? "Deleting…" : deleteFiles ? "Delete folder & documents" : "Delete folder only"}
            </button>
            <button className="btn-secondary" onClick={() => setFolderDelete(null)}>Cancel</button>
          </div>
        </div>
      </Drawer>

      <Drawer open={newFolderOpen} onClose={() => setNewFolderOpen(false)} title="New folder">
        <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); createFolder.mutate(); }}>
          <Field label="Folder name *">
            <input className="input" value={folderName} onChange={(e) => setFolderName(e.target.value)} required autoFocus />
          </Field>
          <button className="btn-primary" disabled={createFolder.isPending}>Create</button>
        </form>
      </Drawer>

      <Drawer open={moveOpen} onClose={() => setMoveOpen(false)} title={`Move ${totalSel} item(s)`}>
        <div className="space-y-3">
          <p className="text-sm text-ink-muted">Choose the destination folder.</p>
          <div className="max-h-72 space-y-1 overflow-y-auto border border-surface-border rounded-md p-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="move-target"
                checked={moveTarget === null}
                onChange={() => setMoveTarget(null)}
              />
              Documents root
            </label>
            {allFolders.map((f) => (
              <label key={f.id} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="move-target"
                  checked={moveTarget === f.id}
                  onChange={() => setMoveTarget(f.id)}
                />
                <Folder className="h-4 w-4 shrink-0 text-primary-600" />
                <span>{f.name}</span>
                <span className="text-xs text-ink-faint">({f.document_count})</span>
              </label>
            ))}
            {allFolders.length === 0 && <p className="px-1 text-xs text-ink-faint">No folders yet.</p>}
          </div>
          <button
            className="btn-primary"
            disabled={moveMany.isPending || moveTarget === undefined}
            onClick={() => moveMany.mutate({ docs: selIds, folders: selFolderIds, toFolder: moveTarget ?? null })}
          >
            {moveMany.isPending ? "Moving…" : "Move here"}
          </button>
        </div>
      </Drawer>

      {viewing && <FileViewer attachment={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** Upload a file as a new document: creates the document and attaches the file. */
function UploadDocumentDrawer({
  open,
  folder,
  organization,
  onClose,
  onUploaded,
}: {
  open: boolean;
  folder: number | null;
  organization: number;
  onClose: () => void;
  onUploaded: () => void;
}) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setFile(null);
      setTitle("");
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    try {
      await uploadDocWithFile({ file, title, folder, organization });
      toast.push(`“${title.trim() || file.name}” uploaded`, "success");
      onUploaded();
      onClose();
    } catch (err: any) {
      toast.push(err.message || "Upload failed", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open={open} onClose={onClose} title="Upload document">
      <form className="space-y-3" onSubmit={submit}>
        <Field label="File *">
          <input
            className="input"
            type="file"
            required
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              setFile(f);
              if (f && !title) setTitle(f.name);
            }}
          />
        </Field>
        <Field label="Title">
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={file?.name || "Defaults to file name"}
          />
        </Field>
        <button className="btn-primary" disabled={busy || !file}>
          {busy ? "Uploading…" : "Upload"}
        </button>
      </form>
    </Drawer>
  );
}

function FileIcon({ d, className = "h-4 w-4 shrink-0" }: { d: DocumentSummary; className?: string }) {
  // Authored documents are documents; only uploaded files show a file-type icon.
  if (!d.is_uploaded) return <FileText className={className} aria-hidden />;
  const a = d.attachments[0];
  if (!a) return <FileText className={className} aria-hidden />;
  const name = a.filename.toLowerCase();
  if (name.endsWith(".pdf")) return <FileText className={className} aria-hidden />;
  if (name.endsWith(".xlsx") || name.endsWith(".xls") || name.endsWith(".csv")) return <FileSpreadsheet className={className} aria-hidden />;
  if (name.endsWith(".docx") || name.endsWith(".doc")) return <FileText className={className} aria-hidden />;
  if (a.mime_type.startsWith("image/")) return <FileImage className={className} aria-hidden />;
  return <File className={className} aria-hidden />;
}

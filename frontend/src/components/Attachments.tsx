import { ChangeEvent, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, Attachment } from "../lib/api";
import { uploadWithProgress } from "../lib/upload";
import { useToast } from "../lib/toast";
import { useIsMobile } from "../lib/useIsMobile";
import { useConfirm } from "./ui";
import { Download, Trash, X } from "lucide-react";

export function Attachments({
  contentType,
  objectId,
  organization,
  compact,
  onChanged,
}: {
  contentType: string;
  objectId: number;
  organization?: number;
  compact?: boolean;
  /** Called after a successful upload or delete (e.g. to refresh version history). */
  onChanged?: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const isMobile = useIsMobile();
  const { confirm, dialog } = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const key = ["attachments", contentType, objectId];
  const { data: attachments } = useQuery({
    queryKey: key,
    queryFn: () => api<Attachment[]>(`/api/attachments/?content_type=${contentType}&object_id=${objectId}`),
  });

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("content_type", contentType);
      fd.append("object_id", String(objectId));
      if (organization) fd.append("organization", String(organization));
      await uploadWithProgress("/api/attachments/", fd, file.name);
      qc.invalidateQueries({ queryKey: key });
      onChanged?.();
      toast.push("Uploaded", "success");
    } catch (e: any) {
      toast.push(e.message || "Upload failed", "error");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const remove = useMutation({
    mutationFn: (id: number) => api<void>(`/api/attachments/${id}/`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      onChanged?.();
      toast.push("Attachment deleted", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to delete", "error"),
  });

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) upload(f);
  };

  const list = attachments || [];

  if (compact) {
    if (!list.length) return null;
    return (
      <>
        <ul className="flex flex-wrap gap-2">
          {list.map((a) => (
            <li key={a.id} className="flex items-center gap-1">
              <a className="btn-secondary py-1 text-xs" href={`/api/attachments/${a.id}/download/`} download>
                {a.filename} ({Math.round(a.size / 1024)} KB)
              </a>
              {!isMobile && (
                <button
                  className="rounded p-1 text-ink-faint hover:bg-danger-bg hover:text-danger-fg"
                  title="Delete attachment"
                  onClick={async () => { if (await confirm({ title: "Delete attachment", message: `Delete "${a.filename}"?`, confirmLabel: "Delete", danger: true })) remove.mutate(a.id); }}
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
        {dialog}
      </>
    );
  }

  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Attachments</h2>
        {!isMobile && (
          <label className="btn-secondary cursor-pointer py-1 text-xs">
            {uploading ? "Uploading…" : "Upload"}
            <input ref={fileRef} type="file" hidden onChange={onPick} disabled={uploading} />
          </label>
        )}
      </div>
      <ul className="divide-y divide-surface-border">
        {list.map((a) => (
          <li key={a.id} className="flex items-center justify-between px-1 py-2 text-sm">
            <span className="min-w-0 truncate" title={a.filename}>{a.filename}</span>
            <span className="flex shrink-0 items-center gap-1">
              <a
                className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                title={`Download ${a.filename} (${Math.round(a.size / 1024)} KB)`}
                href={`/api/attachments/${a.id}/download/`}
                download
              >
                <Download className="h-4 w-4" />
              </a>
              {!isMobile && (
                <button
                  className="rounded p-1 text-ink-muted hover:bg-danger-bg hover:text-danger-fg"
                  title={`Delete ${a.filename}`}
                  onClick={async () => { if (await confirm({ title: "Delete attachment", message: `Delete "${a.filename}"? This cannot be undone.`, confirmLabel: "Delete", danger: true })) remove.mutate(a.id); }}
                >
                  <Trash className="h-4 w-4" />
                </button>
              )}
            </span>
          </li>
        ))}
        {!list.length && (
          <li className="py-6 text-center text-ink-faint">No attachments (stored in database).</li>
        )}
      </ul>
      {dialog}
    </div>
  );
}

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { getCookie } from "./api";

export interface UploadEntry {
  id: number;
  name: string;
  /** 0..1 */
  progress: number;
  done: boolean;
  error?: string;
}

let seq = 0;
let entries: UploadEntry[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function set(id: number, patch: Partial<UploadEntry>) {
  entries = entries.map((e) => (e.id === id ? { ...e, ...patch } : e));
  emit();
}

export function subscribeUploads(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getUploads(): UploadEntry[] {
  return entries;
}

export function dismissUpload(id: number) {
  entries = entries.filter((e) => e.id !== id);
  emit();
}

/** POST multipart with real progress events; feeds the upload indicator. */
export function uploadWithProgress(url: string, fd: FormData, name: string): Promise<any> {
  const id = ++seq;
  entries = [...entries, { id, name, progress: 0, done: false }];
  emit();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-CSRFToken", decodeURIComponent(getCookie("csrftoken") || ""));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) set(id, { progress: Math.min(0.99, e.loaded / e.total) });
    };
    xhr.onload = () => {
      const body = (() => {
        try {
          return JSON.parse(xhr.responseText || "{}");
        } catch {
          return {};
        }
      })();
      if (xhr.status >= 200 && xhr.status < 300) {
        set(id, { progress: 1, done: true });
        // auto-dismiss completed uploads
        setTimeout(() => dismissUpload(id), 2500);
        resolve(body);
      } else {
        set(id, { done: true, error: body.detail || `Upload failed (${xhr.status})` });
        reject(new Error(body.detail || "Upload failed"));
      }
    };
    xhr.onerror = () => {
      set(id, { done: true, error: "Network error" });
      reject(new Error("Network error"));
    };
    xhr.send(fd);
  });
}

/** Fixed lower-right upload progress indicator. */
export function UploadProgress() {
  const [, force] = useState(0);
  useEffect(() => subscribeUploads(() => force((n) => n + 1)), []);
  const list = getUploads();
  if (list.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 w-80 space-y-2">
      {list.map((u) => (
        <div key={u.id} className="rounded-lg border border-surface-border bg-surface p-3 shadow-popover">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{u.name}</span>
            {u.done && (
              <button className="text-xs text-ink-faint hover:text-ink" onClick={() => dismissUpload(u.id)} aria-label="Dismiss"><X className="h-3.5 w-3.5" /></button>
            )}
          </div>
          {u.error ? (
            <div className="mt-1 text-xs text-danger-fg">{u.error}</div>
          ) : (
            <>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                <div
                  className={`h-full rounded-full transition-all ${u.done ? "bg-success-fg" : "bg-primary-600"}`}
                  style={{ width: `${Math.round(u.progress * 100)}%` }}
                />
              </div>
              <div className="mt-1 text-[11px] text-ink-faint">
                {u.done ? "Complete" : `${Math.round(u.progress * 100)}%`}
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

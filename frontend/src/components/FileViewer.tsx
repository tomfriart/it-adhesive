import { AttachmentBrief } from "../lib/api";
import { Portal } from "./Portal";

/** True when the file can render inside the platform viewer (PDF/image). */
export function isViewable(mimeType: string): boolean {
  return mimeType === "application/pdf" || mimeType.startsWith("image/");
}

/**
 * Full-screen in-platform file viewer: PDFs and images render inside the app
 * (like IT-Glue), with download always available.
 */
export function FileViewer({
  attachment,
  onClose,
}: {
  attachment: AttachmentBrief;
  onClose: () => void;
}) {
  const src = `/api/attachments/${attachment.id}/view/`;
  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex flex-col bg-black/90" role="dialog" aria-modal="true">
        <div className="flex items-center gap-3 border-b border-white/10 bg-surface px-4 py-2.5">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
            {attachment.filename}
          </span>
          <span className="shrink-0 text-xs text-ink-muted">{Math.round(attachment.size / 1024)} KB</span>
          <a className="btn-secondary shrink-0 py-1 text-xs" href={`/api/attachments/${attachment.id}/download/`} download>
            Download
          </a>
          <button className="btn-secondary shrink-0 py-1 text-xs" onClick={onClose}>Close</button>
        </div>
        <div className="min-h-0 flex-1">
          {attachment.mime_type === "application/pdf" ? (
            <iframe title={attachment.filename} src={src} className="h-full w-full border-0 bg-white" />
          ) : attachment.mime_type.startsWith("image/") ? (
            <img src={src} alt={attachment.filename} className="mx-auto h-full object-contain" />
          ) : (
            <div className="grid h-full place-items-center text-sm text-white/70">
              Preview not available — use Download.
            </div>
          )}
        </div>
      </div>
    </Portal>
  );
}

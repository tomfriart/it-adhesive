import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download, FileText, Paperclip } from "lucide-react";
import { api, DocumentDetail, useRecordView } from "../../lib/api";
import { downloadPdf } from "../../lib/pdf";
import { DocView } from "../../components/DocView";
import { PageHeader } from "../../components/ui";
import { timeAgo } from "../../lib/format";

export function MobileDocumentView() {
  const { orgId, id } = useParams();
  const { data: doc, isLoading } = useQuery({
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

  const attachments = doc?.attachments ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Documents", to: `/organizations/${orgId}/documents` },
          { label: doc?.title || "Document" },
        ]}
        title={doc?.title || "Document"}
        description={
          doc
            ? `Updated ${timeAgo(doc.updated_at)}`
            : undefined
        }
        mobileActions={
          <Link className="btn-secondary flex items-center gap-1.5 text-xs" to={`/organizations/${orgId}/documents`}>
            <ArrowLeft className="h-3.5 w-3.5" /> Documents
          </Link>
        }
      />

      {isLoading ? (
        <div className="card p-6 text-sm text-ink-muted">Loading document…</div>
      ) : !doc ? (
        <div className="card p-6 text-sm text-ink-muted">Document not found.</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-faint">
            <span className="badge-neutral">Read-only</span>
            <span>v{doc.version}</span>
            {doc.is_uploaded && <span>· Uploaded file</span>}
          </div>

          {doc.is_uploaded ? (
            <section className="card p-4">
              <h2 className="text-sm font-semibold">Attached file</h2>
              <p className="mt-1 text-sm text-ink-muted">
                This document is an uploaded file. Download it below.
              </p>
              {attachments.length === 0 && <p className="mt-3 text-sm text-ink-faint">No file is attached.</p>}
            </section>
          ) : (
            <section className="card p-4">
              <DocView html={doc.body || ""} />
            </section>
          )}

          {attachments.length > 0 && (
            <section className="card overflow-hidden">
              <div className="flex items-center gap-2 border-b border-surface-border px-4 py-3">
                <Paperclip className="h-4 w-4 text-ink-faint" />
                <h2 className="text-sm font-semibold">Attachments</h2>
              </div>
              {attachments.map((attachment) => (
                <a
                  key={attachment.id}
                  href={`/api/attachments/${attachment.id}/download/`}
                  className="flex items-center gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover"
                >
                  <FileText className="h-4 w-4 shrink-0 text-ink-faint" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{attachment.filename}</div>
                    <div className="text-xs text-ink-faint">{Math.max(1, Math.round(attachment.size / 1024))} KB</div>
                  </div>
                  <Download className="h-4 w-4 shrink-0 text-ink-faint" />
                </a>
              ))}
            </section>
          )}

          {!doc.is_uploaded && (
            <button
              type="button"
              className="btn-secondary flex w-full items-center justify-center gap-1.5 text-xs"
              onClick={() =>
                downloadPdf(doc.id, doc.title, {
                  theme: document.documentElement.dataset.mode || "dark",
                  accent: document.documentElement.dataset.accent || "blue",
                  width: 800,
                }).catch(() => undefined)
              }
            >
              <Download className="h-3.5 w-3.5" /> Download PDF
            </button>
          )}
        </>
      )}
    </div>
  );
}

import { api } from "./api";

export type PdfJob = {
  id: number;
  status: "pending" | "running" | "done" | "failed";
  error?: string;
};

const POLL_MS = 1000;
const TIMEOUT_MS = 180_000;

/**
 * Queue a server-side PDF render and poll until it is ready, then download it.
 * Rendering happens on the django-q worker so the web request stays fast.
 */
export async function downloadPdf(
  documentId: number,
  title: string,
  params: { theme?: string; accent?: string; width?: number },
  onProgress?: (message: string) => void
): Promise<void> {
  let job = await api<PdfJob>(`/api/documents/${documentId}/pdf-jobs/`, {
    method: "POST",
    json: params,
  });

  const deadline = Date.now() + TIMEOUT_MS;
  while (job.status === "pending" || job.status === "running") {
    if (Date.now() > deadline) throw new Error("PDF rendering timed out");
    onProgress?.("Rendering PDF…");
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    job = await api<PdfJob>(`/api/pdf-jobs/${job.id}/`);
  }
  if (job.status !== "done") throw new Error(job.error || "PDF rendering failed");

  const res = await fetch(`/api/pdf-jobs/${job.id}/download/`, { credentials: "include" });
  if (!res.ok) {
    let detail = "Download failed";
    try {
      detail = (await res.json()).detail || detail;
    } catch {
      /* non-JSON error */
    }
    throw new Error(detail);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const safeTitle = (title || "document").replace(/[^\w\s.-]+/g, "").trim() || "document";
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeTitle}.pdf`;
  link.click();
  URL.revokeObjectURL(url);
}

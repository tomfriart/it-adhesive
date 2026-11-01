import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, ExternalLink, ShieldCheck, X } from "lucide-react";
import { api, VersionInfo } from "../lib/api";
import { Portal } from "./Portal";

function formatBuildDate(value: string | undefined): string {
  if (!value || value === "unknown") return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

export function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ["app-version"],
    queryFn: () => api<VersionInfo>("/api/version"),
    enabled: open,
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const version = data?.version || "unknown";
  const commit = data?.commit || "unknown";
  const copyText = `IT-Adhesive ${version} (${commit}) · ${data?.channel || "unknown"} · built ${formatBuildDate(data?.build_date)}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
    } catch {
      const area = document.createElement("textarea");
      area.value = copyText;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Portal>
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        onMouseDown={(event) => event.target === event.currentTarget && onClose()}
      >
        <div className="w-full max-w-md overflow-hidden rounded-xl border border-surface-border bg-surface shadow-xl">
          <div className="flex items-center justify-between border-b border-surface-border px-4 py-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary-600" />
              <h2 id="about-title" className="text-sm font-semibold">About IT-Adhesive</h2>
            </div>
            <button type="button" onClick={onClose} className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="space-y-4 p-5">
            <div className="flex items-center gap-3">
              <img src="/icon.svg" alt="" className="h-11 w-11 rounded-xl" />
              <div>
                <div className="text-sm font-semibold">IT-Adhesive</div>
                <div className="text-xs text-ink-muted">Self-hosted IT documentation, passwords and assets.</div>
              </div>
            </div>

            <dl className="grid grid-cols-[110px_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-ink-faint">Version</dt>
              <dd className="font-mono">{isLoading ? "…" : version}</dd>
              <dt className="text-ink-faint">Commit</dt>
              <dd className="font-mono">{isLoading ? "…" : commit}</dd>
              <dt className="text-ink-faint">Build date</dt>
              <dd>{isLoading ? "…" : formatBuildDate(data?.build_date)}</dd>
              <dt className="text-ink-faint">Channel</dt>
              <dd>{isLoading ? "…" : data?.channel || "—"}</dd>
            </dl>

            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary text-xs" onClick={copy}>
                <Copy className="h-3.5 w-3.5" />
                {copied ? "Copied" : "Copy version info"}
              </button>
              <a
                className="btn-secondary text-xs"
                href="https://github.com/tomfriart/it-adhesive"
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                GitHub
              </a>
            </div>

            <p className="text-xs leading-relaxed text-ink-faint">
              AI-generated reference implementation. Review the repository’s security and deployment guidance before
              exposing it to the internet.
            </p>
          </div>
        </div>
      </div>
    </Portal>
  );
}

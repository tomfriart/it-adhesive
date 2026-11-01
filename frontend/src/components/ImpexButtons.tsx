import { useRef, useState } from "react";
import { useToast } from "../lib/toast";
import { ImpexResult } from "../lib/api";
import { Portal } from "./Portal";
import { X } from "lucide-react";

function getCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

/** CSV export/import controls for an organization-scoped module page. */
export function ImpexButtons({ module, organization }: { module: string; organization: number }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImpexResult | null>(null);

  const doExport = async () => {
    try {
      const res = await fetch(`/api/impex/export/?module=${module}&organization=${organization}`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.json()).detail || "Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `it-adhesive-${module}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.push("Export downloaded", "success");
    } catch (e: any) {
      toast.push(e.message, "error");
    }
  };

  const doImport = async (file: File, dryRun: boolean) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("module", module);
      fd.append("organization", String(organization));
      fd.append("dry_run", dryRun ? "true" : "false");
      const res = await fetch("/api/impex/import/", {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRFToken": getCookie("csrftoken") || "" },
        body: fd,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail || "Import failed");
      setReport(body);
      if (!dryRun) toast.push(`Import: ${body.created} created, ${body.updated} updated, ${body.errors} errors`, body.errors ? "error" : "success");
    } catch (e: any) {
      toast.push(e.message, "error");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="flex items-center gap-2">
      <button className="btn-secondary text-xs" onClick={doExport}>Export CSV</button>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) doImport(f, false);
        }}
      />
      <button className="btn-secondary text-xs" disabled={busy} onClick={() => fileRef.current?.click()}>
        {busy ? "Importing…" : "Import CSV"}
      </button>
      {report && (
        <Portal>
          <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog">
            <div className="absolute inset-0 bg-black/40" onClick={() => setReport(null)} />
            <div className="relative w-[560px] max-w-[92vw] rounded-lg bg-surface shadow-popover">
              <div className="flex items-center justify-between border-b border-surface-border px-4 py-3">
                <h3 className="text-sm font-semibold">
                  Import report {report.dry_run ? "(dry run — nothing saved)" : ""}
                </h3>
                <button className="rounded p-1 text-ink-muted hover:bg-surface-hover" onClick={() => setReport(null)} aria-label="Close report"><X className="h-4 w-4" /></button>
              </div>
              <div className="max-h-[60vh] overflow-y-auto p-4">
                <div className="mb-3 flex gap-3 text-sm">
                  <span className="badge-success">{report.created} created</span>
                  <span className="badge-neutral">{report.updated} updated</span>
                  <span className={report.errors ? "badge-danger" : "badge-neutral"}>{report.errors} errors</span>
                </div>
                <table className="table">
                  <thead>
                    <tr><th>Row</th><th>Status</th><th>Name</th><th>Message</th></tr>
                  </thead>
                  <tbody>
                    {report.rows.map((r, i) => (
                      <tr key={i}>
                        <td className="text-ink-muted">{r.row}</td>
                        <td>
                          <span className={r.status === "error" ? "badge-danger" : r.status === "created" ? "badge-success" : "badge-neutral"}>
                            {r.status}
                          </span>
                        </td>
                        <td>{r.name}</td>
                        <td className="text-xs text-danger-fg">{r.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
}

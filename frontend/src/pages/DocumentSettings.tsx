import { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";
import { Field, PageHeader } from "../components/ui";

interface DocumentSettingsData {
  max_upload_mb: number;
  allowed_extensions: string;
}

export function DocumentSettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<DocumentSettingsData>({ max_upload_mb: 100, allowed_extensions: "" });

  const { data, isLoading } = useQuery({
    queryKey: ["document-settings"],
    queryFn: () => api<DocumentSettingsData>("/api/document-settings"),
  });

  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  const save = useMutation({
    mutationFn: () => api("/api/document-settings", { method: "PUT", json: form }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["document-settings"] });
      toast.push("Document settings saved", "success");
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;

  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader
        title="Documents"
        description="Upload limits and allowed file types for attachments across the platform."
      />
      <form
        className="card space-y-4 p-5"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Maximum upload size (MB)">
          <input
            className="input max-w-xs"
            type="number"
            min={1}
            max={10240}
            value={form.max_upload_mb}
            onChange={(e) => setForm({ ...form, max_upload_mb: Number(e.target.value) })}
            required
          />
          <p className="mt-1 text-xs text-ink-faint">Per file, in megabytes. Default 100 MB.</p>
        </Field>
        <Field label="Allowed file types">
          <textarea
            className="input min-h-[110px] font-mono text-xs"
            value={form.allowed_extensions}
            onChange={(e) => setForm({ ...form, allowed_extensions: e.target.value })}
            placeholder="pdf,doc,docx,zip,rar,7z,iso,exe,dmg,…"
          />
          <p className="mt-1 text-xs text-ink-faint">
            Comma-separated extensions without dots. Leave blank to allow every file type.
          </p>
        </Field>
        <button className="btn-primary" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save settings"}
        </button>
      </form>
    </div>
  );
}

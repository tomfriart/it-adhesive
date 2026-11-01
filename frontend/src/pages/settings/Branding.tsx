import { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Palette } from "lucide-react";
import { api } from "../../lib/api";
import { useToast } from "../../lib/toast";
import { Field, PageHeader } from "../../components/ui";

export function BrandingPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ title: "", tagline: "", background: "" });

  const { data, isLoading } = useQuery({
    queryKey: ["login-branding"],
    queryFn: () => api<{ title: string; tagline: string; background: string }>("/api/login-branding/admin"),
  });

  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  const save = useMutation({
    mutationFn: () => api("/api/login-branding/admin", { method: "PUT", json: form }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["login-branding"] });
      toast.push("Login page updated", "success");
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Branding & login"
        description="Appearance of the public sign-in page. Changes are visible before authentication."
      />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <form
          className="card space-y-4 p-5"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-md bg-primary-50 text-primary-600">
              <Palette className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold">Login page</h2>
              <p className="text-xs text-ink-muted">Title, tagline and background shown before sign-in.</p>
            </div>
          </div>

          <Field label="Title">
            <input
              className="input"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              required
            />
          </Field>
          <Field label="Tagline">
            <input
              className="input"
              value={form.tagline}
              onChange={(event) => setForm({ ...form, tagline: event.target.value })}
            />
          </Field>
          <Field label="Background (CSS)">
            <input
              className="input font-mono text-xs"
              value={form.background}
              onChange={(event) => setForm({ ...form, background: event.target.value })}
              placeholder="#1a1d23 or linear-gradient(...)"
            />
            <p className="mt-1 text-xs text-ink-faint">
              Any CSS background value works: color, gradient, image URL or a combination.
            </p>
          </Field>
          <button className="btn-primary" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save appearance"}
          </button>
        </form>

        <section className="card overflow-hidden">
          <div className="border-b border-surface-border px-4 py-3">
            <h2 className="text-sm font-semibold">Preview</h2>
            <p className="text-xs text-ink-faint">Approximation of the public sign-in page.</p>
          </div>
          <div
            className="flex min-h-[360px] flex-col items-center justify-center p-6 text-center"
            style={{ background: form.background || "#1a1d23" }}
          >
            <div className="mb-5 grid h-12 w-12 place-items-center rounded-xl bg-white/10 text-sm font-bold text-white">
              IA
            </div>
            <div className="text-lg font-semibold text-white">{form.title || "IT-Adhesive"}</div>
            <div className="mt-1 max-w-xs text-xs text-white/65">
              {form.tagline || "Documentation · Passwords · Assets — one source of truth."}
            </div>
            <div className="mt-6 w-full max-w-xs rounded-lg bg-white p-4 text-left shadow-xl">
              <div className="text-sm font-semibold text-gray-900">Sign in</div>
              <div className="mt-3 h-8 rounded border border-gray-200 bg-gray-50" />
              <div className="mt-2 h-8 rounded border border-gray-200 bg-gray-50" />
              <div className="mt-3 h-8 rounded bg-blue-600" />
            </div>
          </div>
        </section>
      </div>

      {isLoading && <div className="text-sm text-ink-muted">Loading branding…</div>}
    </div>
  );
}

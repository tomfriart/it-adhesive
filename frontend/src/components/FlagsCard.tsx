import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, DocumentFlag } from "../lib/api";
import { useToast } from "../lib/toast";
import { useIsMobile } from "../lib/useIsMobile";
import { Check, Flag, RotateCcw } from "lucide-react";

const KINDS = [
  { value: "follow_up", label: "Follow up" },
  { value: "review", label: "Needs review" },
  { value: "outdated", label: "Outdated" },
  { value: "custom", label: "Custom" },
];

const KIND_BADGE: Record<string, string> = {
  follow_up: "badge-neutral",
  review: "badge-warning",
  outdated: "badge-danger",
  custom: "badge-neutral",
};

function isOverdue(due: string | null): boolean {
  if (!due) return false;
  const today = new Date().toISOString().slice(0, 10);
  return due < today;
}

/**
 * Review-workflow flags for a document: follow-ups, review requests and
 * staleness notes, with assignee/due-date and a one-click resolve.
 */
export function FlagsCard({ documentId, highlightFlagId }: { documentId: number; highlightFlagId?: number | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const isMobile = useIsMobile();
  const [showResolved, setShowResolved] = useState(false);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState("follow_up");
  const [note, setNote] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [dueDate, setDueDate] = useState("");
  // Flag id currently flashed after a notification deep-link.
  const [flash, setFlash] = useState<number | null>(null);

  const flagsQ = useQuery({
    queryKey: ["doc-flags", documentId],
    queryFn: () => api<DocumentFlag[]>(`/api/documents/${documentId}/flags/`),
  });
  const usersQ = useQuery({
    queryKey: ["users-for-flags"],
    queryFn: () => api<{ id: number; email: string }[]>(`/api/auth/users/`),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api<DocumentFlag>(`/api/documents/${documentId}/flags/`, {
        method: "POST",
        json: {
          kind,
          note: note.trim(),
          assigned_to: assignedTo ? Number(assignedTo) : null,
          due_date: dueDate || null,
        },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["doc-flags", documentId] });
      setAdding(false);
      setNote("");
      setAssignedTo("");
      setDueDate("");
      setKind("follow_up");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to add flag", "error"),
  });

  const resolveMutation = useMutation({
    mutationFn: (flagId: number) =>
      api(`/api/document-flags/${flagId}/`, { method: "PATCH", json: { resolved: true } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["doc-flags", documentId] }),
    onError: (e: any) => toast.push(e.detail || "Failed to resolve flag", "error"),
  });

  const reopenMutation = useMutation({
    mutationFn: (flagId: number) =>
      api(`/api/document-flags/${flagId}/`, { method: "PATCH", json: { resolved: false } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["doc-flags", documentId] }),
    onError: (e: any) => toast.push(e.detail || "Failed to reopen flag", "error"),
  });

  const flags = flagsQ.data || [];
  const openCount = flags.filter((f) => !f.resolved).length;
  const shown = showResolved ? flags : flags.filter((f) => !f.resolved);

  // Deep-link from a notification (?flag=<id>): reveal, scroll to and flash it.
  useEffect(() => {
    if (!highlightFlagId || !flagsQ.data) return;
    const flagged = flagsQ.data.find((f) => f.id === highlightFlagId);
    if (!flagged) return;
    if (flagged.resolved) setShowResolved(true);
    const t = setTimeout(() => {
      setFlash(highlightFlagId);
      document.getElementById(`flag-${highlightFlagId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    const clear = setTimeout(() => setFlash(null), 4000);
    return () => { clearTimeout(t); clearTimeout(clear); };
  }, [highlightFlagId, flagsQ.data]);

  return (
    <div className="card p-4">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <span className="text-ink-faint"><Flag className="h-4 w-4" /></span> Flags
          {openCount > 0 && <span className="badge-warning">{openCount}</span>}
        </h2>
        <div className="flex items-center gap-2">
          {flags.length > 0 && (
            <button
              type="button"
              className="text-xs text-ink-faint hover:text-ink"
              onClick={() => setShowResolved((v) => !v)}
            >
              {showResolved ? "Hide resolved" : "Show resolved"}
            </button>
          )}
          {!isMobile && (
            <button
              type="button"
              className="btn-secondary px-1.5 py-0.5 text-xs"
              onClick={() => setAdding((v) => !v)}
            >
              {adding ? "Cancel" : "+ Flag"}
            </button>
          )}
        </div>
      </div>

      {!isMobile && adding && (
        <div className="mt-2 space-y-2 rounded border border-surface-border bg-surface-muted p-2">
          <label className="block text-xs font-medium">
            Kind
            <select className="input mt-1 py-1 text-xs" value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium">
            Note
            <input
              className="input mt-1 py-1 text-xs"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What needs attention?"
              maxLength={255}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs font-medium">
              Assignee
              <select className="input mt-1 py-1 text-xs" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
                <option value="">Unassigned</option>
                {(usersQ.data || []).map((u) => (
                  <option key={u.id} value={u.id}>{u.email}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium">
              Due date
              <input type="date" className="input mt-1 py-1 text-xs" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </label>
          </div>
          <button
            type="button"
            className="btn-primary w-full py-1 text-xs"
            disabled={createMutation.isPending || !note.trim()}
            onClick={() => createMutation.mutate()}
          >
            {createMutation.isPending ? "Adding…" : "Add flag"}
          </button>
        </div>
      )}

      <ul className="mt-1 space-y-1.5">
        {shown.map((f) => (
          <li
            key={f.id}
            id={`flag-${f.id}`}
            className={`rounded border px-2 py-1.5 transition-shadow ${
              flash === f.id ? "border-primary-500 ring-2 ring-primary-500" : "border-surface-border"
            } ${f.resolved ? "opacity-55" : ""}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className={`${KIND_BADGE[f.kind] || "badge-neutral"} text-[11px]`}>{f.kind_display}</span>
                {f.note && <p className="mt-0.5 break-words text-xs text-ink">{f.note}</p>}
                <p className="mt-0.5 text-[11px] text-ink-faint">
                  {f.assigned_to_name && <span title="Assignee">→ {f.assigned_to_name} · </span>}
                  {f.due_date && (
                    <span className={isOverdue(f.due_date) && !f.resolved ? "font-semibold text-danger-fg" : ""}>
                      due {f.due_date}
                    </span>
                  )}
                </p>
              </div>
              {!isMobile && (
                <button
                  type="button"
                  className="shrink-0 text-xs text-ink-muted hover:text-ink"
                  title={f.resolved ? "Reopen flag" : "Resolve flag"}
                  disabled={resolveMutation.isPending || reopenMutation.isPending}
                  onClick={() => (f.resolved ? reopenMutation.mutate(f.id) : resolveMutation.mutate(f.id))}
                >
                  {f.resolved ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                </button>
              )}
            </div>
          </li>
        ))}
        {shown.length === 0 && !adding && (
          <li className="py-2 text-center text-xs text-ink-faint">
            {flags.length === 0 ? "No flags yet." : "All flags resolved."}
          </li>
        )}
      </ul>
    </div>
  );
}

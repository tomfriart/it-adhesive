import { FormEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  api,
  AssignableUser,
  Checklist,
  ChecklistTask,
  useRecordView,
} from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useToast } from "../../lib/toast";
import { useIsMobile } from "../../lib/useIsMobile";
import {
  ArchivedBadge,
  ConfirmDialog,
  Drawer,
  Field,
  PageHeader,
  useItemArchive,
} from "../../components/ui";
import {
  Archive,
  CheckCircle2,
  Circle,
  Copy,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";

interface ChecklistForm {
  name: string;
  description: string;
  owner: string;
  due_date: string;
}

interface TaskForm {
  name: string;
  description: string;
  assigned_to: string;
  due_date: string;
}

const emptyTask = (): TaskForm => ({
  name: "",
  description: "",
  assigned_to: "",
  due_date: "",
});

function hasCap(user: { capabilities: string[] } | null | undefined, cap: string) {
  return !!user && (user.capabilities.includes("*") || user.capabilities.includes(cap));
}

function fmtDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

export function ChecklistDetailPage() {
  const { orgId, id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const canEdit = hasCap(user, "checklist.edit");
  const isMobile = useIsMobile();

  const [searchParams, setSearchParams] = useSearchParams();
  const deepTaskId = Number(searchParams.get("task")) || null;
  const openedTaskRef = useRef<number | null>(null);

  const [ordered, setOrdered] = useState<ChecklistTask[]>([]);
  const [dragId, setDragId] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ChecklistForm>({
    name: "",
    description: "",
    owner: "",
    due_date: "",
  });
  const [taskEditing, setTaskEditing] = useState<ChecklistTask | "new" | null>(null);
  const [taskForm, setTaskForm] = useState<TaskForm>(emptyTask());
  const [taskDeleting, setTaskDeleting] = useState<ChecklistTask | null>(null);
  const [checklistDeleting, setChecklistDeleting] = useState(false);

  const { data: checklist, isLoading } = useQuery({
    queryKey: ["checklist", orgId, id],
    queryFn: () => api<Checklist>(`/api/checklists/${id}/?organization=${orgId}`),
  });

  const { data: assignable } = useQuery({
    queryKey: ["checklist-assignable-users", orgId],
    queryFn: () =>
      api<AssignableUser[]>(`/api/checklists/assignable-users/?organization=${orgId}`),
    enabled: canEdit,
  });

  useRecordView({
    organization: Number(orgId),
    content_type: "checklists.checklist",
    object_id: Number(id),
    label: checklist?.name || "",
    path: `/organizations/${orgId}/checklists/${id}`,
  });

  useEffect(() => {
    if (!checklist) return;
    setOrdered([...checklist.tasks].sort((a, b) => a.position - b.position || a.id - b.id));
  }, [checklist]);

  const closeTask = () => {
    setTaskEditing(null);
    openedTaskRef.current = null;
    if (searchParams.has("task")) {
      const next = new URLSearchParams(searchParams);
      next.delete("task");
      setSearchParams(next, { replace: true });
    }
  };

  useEffect(() => {
    if (!checklist || !deepTaskId || openedTaskRef.current === deepTaskId) return;
    const task = checklist.tasks.find((item) => item.id === deepTaskId);
    if (task) {
      openedTaskRef.current = deepTaskId;
      openTask(task);
    }
  }, [checklist, deepTaskId]);

  const archive = useItemArchive({
    endpoint: "/api/checklists",
    id: Number(id),
    archived: !!checklist?.archived,
    label: checklist?.name || "",
    queryKey: ["checklist", orgId, id],
    listQueryKey: ["checklists", orgId],
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["checklist", orgId, id] });
    qc.invalidateQueries({ queryKey: ["checklists", orgId] });
    qc.invalidateQueries({ queryKey: ["my-tasks", orgId] });
    qc.invalidateQueries({ queryKey: ["sidebar", Number(orgId)] });
  };

  const saveChecklist = useMutation({
    mutationFn: () =>
      api(`/api/checklists/${id}/`, {
        method: "PATCH",
        json: {
          name: form.name,
          description: form.description,
          owner: form.owner ? Number(form.owner) : null,
          due_date: form.due_date || null,
        },
      }),
    onSuccess: () => {
      invalidate();
      setEditing(false);
      toast.push("Checklist saved", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to save checklist", "error"),
  });

  const duplicate = useMutation({
    mutationFn: () => api<Checklist>(`/api/checklists/${id}/duplicate/`, { method: "POST", json: {} }),
    onSuccess: (created) => {
      invalidate();
      toast.push("Checklist duplicated", "success");
      navigate(`/organizations/${orgId}/checklists/${created.id}`);
    },
    onError: (e: any) => toast.push(e.detail || "Failed to duplicate checklist", "error"),
  });

  const removeChecklist = useMutation({
    mutationFn: () => api(`/api/checklists/${id}/`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      toast.push("Checklist deleted", "success");
      navigate(`/organizations/${orgId}/checklists`);
    },
    onError: (e: any) => toast.push(e.detail || "Failed to delete checklist", "error"),
  });

  const toggleTask = useMutation({
    mutationFn: (task: ChecklistTask) =>
      api<ChecklistTask>(`/api/checklist-tasks/${task.id}/`, {
        method: "PATCH",
        json: { completed: !task.completed },
      }),
    onSuccess: () => invalidate(),
    onError: (e: any) => toast.push(e.detail || "Failed to update task", "error"),
  });

  const reorder = useMutation({
    mutationFn: (order: number[]) =>
      api(`/api/checklists/${id}/tasks/reorder/`, { method: "POST", json: { order } }),
    onSuccess: () => invalidate(),
    onError: (e: any) => {
      toast.push(e.detail || "Failed to reorder tasks", "error");
      invalidate();
    },
  });

  const saveTask = useMutation({
    mutationFn: () => {
      const payload = {
        name: taskForm.name,
        description: taskForm.description,
        assigned_to: taskForm.assigned_to ? Number(taskForm.assigned_to) : null,
        due_date: taskForm.due_date || null,
      };
      if (taskEditing && taskEditing !== "new") {
        return api(`/api/checklist-tasks/${taskEditing.id}/`, {
          method: "PATCH",
          json: payload,
        });
      }
      return api(`/api/checklists/${id}/tasks/`, { method: "POST", json: payload });
    },
    onSuccess: () => {
      invalidate();
      toast.push(taskEditing === "new" ? "Task added" : "Task saved", "success");
      closeTask();
    },
    onError: (e: any) => toast.push(e.detail || "Failed to save task", "error"),
  });

  const deleteTask = useMutation({
    mutationFn: (task: ChecklistTask) =>
      api(`/api/checklist-tasks/${task.id}/`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      toast.push("Task deleted", "success");
      setTaskDeleting(null);
    },
    onError: (e: any) => toast.push(e.detail || "Failed to delete task", "error"),
  });

  const openEdit = () => {
    if (!checklist) return;
    setForm({
      name: checklist.name,
      description: checklist.description,
      owner: checklist.owner ? String(checklist.owner) : "",
      due_date: checklist.due_date || "",
    });
    setEditing(true);
  };

  function openTask(task: ChecklistTask | "new") {
    if (task === "new") {
      setTaskForm(emptyTask());
    } else {
      setTaskForm({
        name: task.name,
        description: task.description,
        assigned_to: task.assigned_to ? String(task.assigned_to) : "",
        due_date: task.due_date || "",
      });
    }
    setTaskEditing(task);
  }

  const moveTask = (sourceId: number, targetId: number) => {
    if (sourceId === targetId) return;
    const next = [...ordered];
    const from = next.findIndex((task) => task.id === sourceId);
    const to = next.findIndex((task) => task.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setOrdered(next);
    reorder.mutate(next.map((task) => task.id));
  };

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!checklist) return <div className="text-ink-muted">Checklist not found.</div>;

  const readOnly = !canEdit || checklist.archived || isMobile;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Checklists", to: `/organizations/${orgId}/checklists` },
          { label: checklist.name },
        ]}
        title={
          <span className="flex items-center gap-2">
            {checklist.name}
            {checklist.archived && <ArchivedBadge />}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Owner: {checklist.owner_name || "Unassigned"}</span>
            <span>Due: {fmtDate(checklist.due_date)}</span>
            <span>
              {checklist.completed_tasks} of {checklist.total_tasks} tasks complete
            </span>
            {checklist.template_name && <span>From template: {checklist.template_name}</span>}
          </span>
        }
        actions={
          canEdit ? (
            <div className="flex items-center gap-2">
              <button className="btn-secondary text-xs" onClick={() => duplicate.mutate()}>
                <Copy className="h-3.5 w-3.5" /> Duplicate
              </button>
              {archive.button}
              <button className="btn-secondary text-xs" onClick={openEdit}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </button>
              <button
                className="btn-secondary text-xs text-danger-fg"
                onClick={() => setChecklistDeleting(true)}
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </button>
            </div>
          ) : undefined
        }
      />

      {checklist.archived && (
        <div className="flex items-center gap-2 rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-sm text-warning-fg">
          <Archive className="h-4 w-4 shrink-0" />
          This checklist is archived. Restore it to add or complete tasks.
        </div>
      )}

      <div className="card p-4">
        <div className="mb-2 flex items-center justify-between gap-3">
          <div className="flex-1">
            <div className="h-2 overflow-hidden rounded-full bg-surface-muted">
              <div
                className={`h-full rounded-full transition-all ${
                  checklist.is_complete ? "bg-success-fg" : "bg-primary-600"
                }`}
                style={{ width: `${checklist.progress_percent}%` }}
              />
            </div>
          </div>
          <span className="shrink-0 text-xs tabular-nums text-ink-muted">
            {checklist.progress_percent}%
          </span>
          {checklist.is_complete && (
            <span className="badge-success shrink-0">
              {checklist.completed_at
                ? `Complete ${new Date(checklist.completed_at).toLocaleDateString()}`
                : "Complete"}
            </span>
          )}
        </div>
        {checklist.description && <p className="text-sm text-ink-muted">{checklist.description}</p>}
        {!checklist.description && !checklist.tasks.length && (
          <p className="text-sm text-ink-faint">No description.</p>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Tasks</h2>
          {!readOnly && (
            <button className="btn-primary text-xs" onClick={() => openTask("new")}>
              <Plus className="h-3.5 w-3.5" /> Add task
            </button>
          )}
        </div>

        <div className="card divide-y divide-surface-border">
          {ordered.map((task) => (
            <div
              key={task.id}
              draggable={!readOnly && !reorder.isPending}
              onDragStart={(e) => {
                setDragId(task.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (!readOnly) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId) moveTask(dragId, task.id);
                setDragId(null);
              }}
              onDragEnd={() => setDragId(null)}
              className={`flex items-start gap-3 p-3 ${
                dragId === task.id ? "opacity-50" : ""
              } ${deepTaskId === task.id ? "bg-surface-hover" : ""}`}
            >
              {!readOnly && (
                <GripVertical className="mt-1 h-4 w-4 shrink-0 cursor-grab text-ink-faint" />
              )}
              <button
                className={`mt-0.5 shrink-0 ${
                  readOnly ? "cursor-default" : "hover:text-primary-600"
                } ${task.completed ? "text-success-fg" : "text-ink-muted"}`}
                onClick={() => {
                  if (!readOnly) toggleTask.mutate(task);
                }}
                title={readOnly ? undefined : task.completed ? "Mark incomplete" : "Mark complete"}
                aria-label={task.completed ? "Mark incomplete" : "Mark complete"}
              >
                {task.completed ? <CheckCircle2 className="h-5 w-5" /> : <Circle className="h-5 w-5" />}
              </button>
              <div className="min-w-0 flex-1">
                <button
                  className={`block text-left text-sm font-medium ${
                    task.completed ? "text-ink-faint line-through" : "text-ink"
                  } ${readOnly ? "" : "hover:text-primary-600"}`}
                  onClick={() => openTask(task)}
                >
                  {task.name}
                </button>
                {task.description && (
                  <div className="mt-0.5 whitespace-pre-line text-xs text-ink-muted">
                    {task.description}
                  </div>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-faint">
                  <span>
                    Assigned: {task.assigned_to_name || checklist.owner_name || "Unassigned"}
                  </span>
                  <span className={task.is_overdue ? "font-medium text-danger-fg" : undefined}>
                    Due: {fmtDate(task.effective_due_date)}
                    {!task.due_date && task.effective_due_date ? " (checklist)" : ""}
                  </span>
                  {task.completed_at && <span>Completed {new Date(task.completed_at).toLocaleString()}</span>}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {!readOnly && (
                  <button
                    className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                    title="Edit task"
                    onClick={() => openTask(task)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
                {!readOnly && (
                  <button
                    className="rounded p-1 text-danger-fg hover:bg-surface-hover"
                    title="Delete task"
                    onClick={() => setTaskDeleting(task)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
          {ordered.length === 0 && (
            <div className="py-10 text-center text-sm text-ink-faint">
              No tasks yet.
              {!readOnly && (
                <div className="mt-3">
                  <button className="btn-primary text-xs" onClick={() => openTask("new")}>
                    <Plus className="h-3.5 w-3.5" /> Add task
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <Drawer open={editing} onClose={() => setEditing(false)} title={`Edit "${checklist.name}"`}>
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveChecklist.mutate();
          }}
        >
          <Field label="Name">
            <input
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              autoFocus
            />
          </Field>
          <Field label="Description">
            <textarea
              className="input min-h-[100px]"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Owner">
              <select
                className="input"
                value={form.owner}
                onChange={(e) => setForm({ ...form, owner: e.target.value })}
              >
                <option value="">Unassigned</option>
                {(assignable || []).map((userOption) => (
                  <option key={userOption.id} value={userOption.id}>
                    {userOption.display_name || userOption.email}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Due date">
              <input
                type="date"
                className="input"
                value={form.due_date}
                onChange={(e) => setForm({ ...form, due_date: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button className="btn-primary" disabled={saveChecklist.isPending}>
              {saveChecklist.isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </Drawer>

      <Drawer
        open={!!taskEditing}
        onClose={closeTask}
        title={
          taskEditing === "new"
            ? "Add task"
            : taskEditing
              ? `Edit "${taskEditing.name}"`
              : "Task"
        }
      >
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveTask.mutate();
          }}
        >
          <Field label="Task">
            <input
              className="input"
              value={taskForm.name}
              onChange={(e) => setTaskForm({ ...taskForm, name: e.target.value })}
              required
              autoFocus
            />
          </Field>
          <Field label="Description">
            <textarea
              className="input min-h-[90px]"
              value={taskForm.description}
              onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Assigned to">
              <select
                className="input"
                value={taskForm.assigned_to}
                onChange={(e) => setTaskForm({ ...taskForm, assigned_to: e.target.value })}
              >
                <option value="">
                  {checklist.owner_name ? `Checklist owner (${checklist.owner_name})` : "Unassigned"}
                </option>
                {(assignable || []).map((userOption) => (
                  <option key={userOption.id} value={userOption.id}>
                    {userOption.display_name || userOption.email}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Due date">
              <input
                type="date"
                className="input"
                value={taskForm.due_date}
                onChange={(e) => setTaskForm({ ...taskForm, due_date: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-xs text-ink-faint">
            Leave the due date blank to inherit the checklist due date.
          </p>
          <div className="flex items-center justify-between gap-2 pt-2">
            <div>
              {taskEditing && taskEditing !== "new" && !readOnly && (
                <button
                  type="button"
                  className="text-xs text-danger-fg hover:underline"
                  onClick={() => setTaskDeleting(taskEditing)}
                >
                  Delete task
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" onClick={closeTask}>
                Cancel
              </button>
              {!readOnly && (
                <button className="btn-primary" disabled={saveTask.isPending}>
                  {saveTask.isPending ? "Saving…" : "Save"}
                </button>
              )}
            </div>
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={!!taskDeleting}
        title={`Delete "${taskDeleting?.name}"?`}
        message="This task will be permanently removed from the checklist."
        confirmLabel="Delete"
        danger
        pending={deleteTask.isPending}
        onCancel={() => setTaskDeleting(null)}
        onConfirm={() => taskDeleting && deleteTask.mutate(taskDeleting)}
      />

      <ConfirmDialog
        open={checklistDeleting}
        title={`Delete "${checklist.name}"?`}
        message="The checklist and all of its tasks will be permanently removed."
        confirmLabel="Delete"
        danger
        pending={removeChecklist.isPending}
        onCancel={() => setChecklistDeleting(false)}
        onConfirm={() => removeChecklist.mutate()}
      />

      {archive.dialog}
    </div>
  );
}

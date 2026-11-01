import { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  api,
  asList,
  AssignableUser,
  Checklist,
  ChecklistTask,
  ChecklistTemplate,
} from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useToast } from "../../lib/toast";
import { useIsMobile } from "../../lib/useIsMobile";
import { ArchivedBadge, ConfirmDialog, Drawer, Field, PageHeader } from "../../components/ui";
import { ListFilterBar, useListFilter } from "../../components/ListFilter";
import {
  CheckCircle2,
  Circle,
  ClipboardList,
  Copy,
  LayoutTemplate,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";

type Tab = "lists" | "tasks" | "templates";

interface TemplateForm {
  name: string;
  description: string;
  tasks: { name: string; description: string }[];
}

const emptyTemplate = (): TemplateForm => ({
  name: "",
  description: "",
  tasks: [{ name: "", description: "" }],
});

function hasCap(user: { capabilities: string[] } | null | undefined, cap: string) {
  return !!user && (user.capabilities.includes("*") || user.capabilities.includes(cap));
}

function fmtDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

export function ChecklistsPage() {
  const { orgId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const canEdit = hasCap(user, "checklist.edit");
  const isMobile = useIsMobile();
  const canManageTemplates = hasCap(user, "checklist.manage_templates");

  const [params, setParams] = useSearchParams();
  const requestedTab = params.get("tab");
  const tab: Tab =
    requestedTab === "tasks" || (requestedTab === "templates" && canManageTemplates)
      ? requestedTab
      : "lists";
  const setTab = (next: Tab) => {
    const p = new URLSearchParams(params);
    p.set("tab", next);
    setParams(p, { replace: true });
  };

  const { search, setSearch, includeArchived, setIncludeArchived } = useListFilter();
  const [showCompleted, setShowCompleted] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    name: "",
    description: "",
    owner: "",
    due_date: "",
    template: "",
  });
  const [templateEditing, setTemplateEditing] = useState<ChecklistTemplate | "new" | null>(null);
  const [templateForm, setTemplateForm] = useState<TemplateForm>(emptyTemplate());
  const [templateDeleting, setTemplateDeleting] = useState<ChecklistTemplate | null>(null);

  const { data: checklists, isLoading } = useQuery({
    queryKey: ["checklists", orgId, search, includeArchived],
    queryFn: () =>
      api<Checklist[]>(
        `/api/checklists/?organization=${orgId}&search=${encodeURIComponent(search)}${
          includeArchived ? "&include_archived=true" : ""
        }`
      ),
  });

  const { data: myTasks } = useQuery({
    queryKey: ["my-tasks", orgId, showCompleted],
    queryFn: () =>
      api<ChecklistTask[]>(
        `/api/checklists/my-tasks/?organization=${orgId}&completed=${
          showCompleted ? "all" : "false"
        }`
      ),
    enabled: tab === "tasks",
  });

  const { data: templates } = useQuery({
    queryKey: ["checklist-templates", orgId],
    queryFn: () => api<ChecklistTemplate[]>(`/api/checklist-templates/?organization=${orgId}`),
    enabled: canManageTemplates,
  });

  const { data: assignable } = useQuery({
    queryKey: ["checklist-assignable-users", orgId],
    queryFn: () =>
      api<AssignableUser[]>(`/api/checklists/assignable-users/?organization=${orgId}`),
    enabled: canEdit && (creating || !!templateEditing),
  });

  const invalidateChecklists = () => {
    qc.invalidateQueries({ queryKey: ["checklists", orgId] });
    qc.invalidateQueries({ queryKey: ["my-tasks", orgId] });
    qc.invalidateQueries({ queryKey: ["sidebar", Number(orgId)] });
  };

  const openCreate = () => {
    setForm({ name: "", description: "", owner: "", due_date: "", template: "" });
    setCreating(true);
  };

  const createChecklist = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name,
        description: form.description,
        owner: form.owner ? Number(form.owner) : null,
        due_date: form.due_date || null,
      };
      if (form.template) {
        return api<Checklist>(`/api/checklist-templates/${form.template}/instantiate/`, {
          method: "POST",
          json: { ...payload, organization: Number(orgId) },
        });
      }
      return api<Checklist>("/api/checklists/", {
        method: "POST",
        json: { ...payload, organization: Number(orgId) },
      });
    },
    onSuccess: (created) => {
      invalidateChecklists();
      setCreating(false);
      toast.push("Checklist created", "success");
      navigate(`/organizations/${orgId}/checklists/${created.id}`);
    },
    onError: (e: any) => toast.push(e.detail || "Failed to create checklist", "error"),
  });

  const toggleTask = useMutation({
    mutationFn: (task: ChecklistTask) =>
      api<ChecklistTask>(`/api/checklist-tasks/${task.id}/`, {
        method: "PATCH",
        json: { completed: !task.completed },
      }),
    onSuccess: () => {
      invalidateChecklists();
      qc.invalidateQueries({ queryKey: ["checklist", orgId] });
    },
    onError: (e: any) => toast.push(e.detail || "Failed to update task", "error"),
  });

  const saveTemplate = useMutation({
    mutationFn: () => {
      const payload = {
        organization: Number(orgId),
        name: templateForm.name,
        description: templateForm.description,
        tasks: templateForm.tasks
          .map((task, index) => ({ ...task, position: index }))
          .filter((task) => task.name.trim()),
      };
      if (templateEditing && templateEditing !== "new") {
        return api(`/api/checklist-templates/${templateEditing.id}/`, {
          method: "PATCH",
          json: payload,
        });
      }
      return api("/api/checklist-templates/", { method: "POST", json: payload });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["checklist-templates", orgId] });
      toast.push(templateEditing === "new" ? "Template created" : "Template saved", "success");
      setTemplateEditing(null);
    },
    onError: (e: any) => toast.push(e.detail || "Failed to save template", "error"),
  });

  const useTemplate = useMutation({
    mutationFn: (template: ChecklistTemplate) =>
      api<Checklist>(`/api/checklist-templates/${template.id}/instantiate/`, {
        method: "POST",
        json: { organization: Number(orgId), name: template.name },
      }),
    onSuccess: (created) => {
      invalidateChecklists();
      toast.push("Checklist created from template", "success");
      navigate(`/organizations/${orgId}/checklists/${created.id}`);
    },
    onError: (e: any) => toast.push(e.detail || "Failed to use template", "error"),
  });

  const duplicateTemplate = useMutation({
    mutationFn: (template: ChecklistTemplate) =>
      api(`/api/checklist-templates/${template.id}/duplicate/`, {
        method: "POST",
        json: {},
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["checklist-templates", orgId] });
      toast.push("Template duplicated", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to duplicate template", "error"),
  });

  const deleteTemplate = useMutation({
    mutationFn: (template: ChecklistTemplate) =>
      api(`/api/checklist-templates/${template.id}/`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["checklist-templates", orgId] });
      toast.push("Template deleted", "success");
      setTemplateDeleting(null);
    },
    onError: (e: any) => toast.push(e.detail || "Failed to delete template", "error"),
  });

  const openTemplate = (template: ChecklistTemplate | "new") => {
    if (template === "new") {
      setTemplateForm(emptyTemplate());
    } else {
      setTemplateForm({
        name: template.name,
        description: template.description,
        tasks: template.tasks.length
          ? template.tasks.map((task) => ({ name: task.name, description: task.description }))
          : [{ name: "", description: "" }],
      });
    }
    setTemplateEditing(template);
  };

  const rows = asList(checklists);
  const openTasks = rows.filter((checklist) => !checklist.is_complete).length;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Checklists" },
        ]}
        title="Checklists"
        description="Recurring processes and tasks for this organization."
        actions={
          canEdit ? (
            <button className="btn-primary" onClick={openCreate}>
              <Plus className="h-4 w-4" /> New checklist
            </button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center gap-1 rounded-md border border-surface-border p-0.5">
        {(
          [
            ["lists", "Checklists", rows.length, ClipboardList],
            ["tasks", "My tasks", undefined, CheckCircle2],
            ...(canManageTemplates && !isMobile
              ? [["templates", "Templates", templates?.length, LayoutTemplate] as const]
              : []),
          ] as const
        ).map(([value, label, count, Icon]) => (
          <button
            key={value}
            onClick={() => setTab(value as Tab)}
            className={`flex items-center gap-1.5 rounded px-3 py-1.5 text-xs ${
              tab === value
                ? "bg-surface-hover font-medium text-primary-600"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
            {count != null && <span className="text-ink-faint">{count}</span>}
          </button>
        ))}
        {openTasks > 0 && (
          <span className="ml-auto pr-2 text-xs text-ink-faint">{openTasks} open</span>
        )}
      </div>

      {tab === "lists" && (
        <>
          <ListFilterBar
            search={search}
            onSearch={setSearch}
            includeArchived={includeArchived}
            onIncludeArchived={setIncludeArchived}
            shown={rows.length}
            total={rows.length}
            placeholder="Search checklists…"
          />

          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Checklist</th>
                  <th>Owner</th>
                  <th>Due</th>
                  <th className="w-56">Progress</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((checklist) => (
                  <tr key={checklist.id} className={checklist.archived ? "row-archived" : undefined}>
                    <td>
                      <Link
                        to={`/organizations/${orgId}/checklists/${checklist.id}`}
                        className="font-medium text-primary-600 hover:underline"
                      >
                        {checklist.name}
                      </Link>
                      {checklist.archived && (
                        <span className="ml-2">
                          <ArchivedBadge />
                        </span>
                      )}
                      {checklist.description && (
                        <div className="line-clamp-1 text-xs text-ink-faint">
                          {checklist.description}
                        </div>
                      )}
                    </td>
                    <td className="text-ink-muted">{checklist.owner_name || "Unassigned"}</td>
                    <td className="text-ink-muted">
                      <span className={checklist.is_overdue ? "text-danger-fg" : undefined}>
                        {fmtDate(checklist.due_date)}
                      </span>
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className={`h-full rounded-full ${
                              checklist.is_complete ? "bg-success-fg" : "bg-primary-600"
                            }`}
                            style={{ width: `${checklist.progress_percent}%` }}
                          />
                        </div>
                        <span className="shrink-0 text-xs tabular-nums text-ink-faint">
                          {checklist.completed_tasks}/{checklist.total_tasks}
                        </span>
                      </div>
                    </td>
                    <td>
                      {checklist.is_complete ? (
                        <span className="badge-success">Complete</span>
                      ) : (
                        <span className="badge-neutral">In progress</span>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && !isLoading && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-ink-faint">
                      {search || includeArchived ? (
                        "No checklists match your filter."
                      ) : (
                        <div className="space-y-3">
                          <p>No checklists yet.</p>
                          {canEdit && (
                            <button className="btn-primary text-xs hidden md:inline-flex" onClick={openCreate}>
                              New checklist
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "tasks" && (
        <>
          <div className="flex items-center justify-between">
            <p className="text-sm text-ink-muted">Tasks assigned to you in this organization.</p>
            <label className="flex items-center gap-1.5 text-xs text-ink-muted">
              <input
                type="checkbox"
                checked={showCompleted}
                onChange={(e) => setShowCompleted(e.target.checked)}
              />
              Show completed
            </label>
          </div>
          <div className="card divide-y divide-surface-border">
            {asList(myTasks).map((task) => (
              <div key={task.id} className="flex items-start gap-3 p-3">
                <button
                  className="mt-0.5 shrink-0 text-ink-muted hover:text-primary-600"
                  onClick={() => toggleTask.mutate(task)}
                  title={task.completed ? "Mark incomplete" : "Mark complete"}
                >
                  {task.completed ? (
                    <CheckCircle2 className="h-5 w-5 text-success-fg" />
                  ) : (
                    <Circle className="h-5 w-5" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <Link
                    to={`/organizations/${orgId}/checklists/${task.checklist}?task=${task.id}`}
                    className={`text-sm font-medium hover:underline ${
                      task.completed ? "text-ink-faint line-through" : "text-ink"
                    }`}
                  >
                    {task.name}
                  </Link>
                  <div className="text-xs text-ink-muted">
                    <Link
                      to={`/organizations/${orgId}/checklists/${task.checklist}`}
                      className="text-primary-600 hover:underline"
                    >
                      {task.checklist_name}
                    </Link>
                    {task.description && <span> · {task.description}</span>}
                  </div>
                </div>
                <span
                  className={`shrink-0 text-xs ${
                    task.is_overdue ? "font-medium text-danger-fg" : "text-ink-faint"
                  }`}
                >
                  {fmtDate(task.effective_due_date)}
                </span>
              </div>
            ))}
            {asList(myTasks).length === 0 && (
              <div className="py-10 text-center text-sm text-ink-faint">
                {showCompleted ? "No tasks assigned to you." : "You have no open tasks."}
              </div>
            )}
          </div>
        </>
      )}

      {tab === "templates" && canManageTemplates && (
        <>
          <div className="flex items-center justify-between">
            <p className="text-sm text-ink-muted">
              Reusable task lists for this organization. Using a template creates a checklist.
            </p>
            <button className="btn-primary text-xs" onClick={() => openTemplate("new")}>
              <Plus className="h-3.5 w-3.5" /> New template
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {asList(templates).map((template) => (
              <div key={template.id} className="card flex flex-col p-4">
                <div className="flex items-center gap-2">
                  <LayoutTemplate className="h-4 w-4 shrink-0 text-ink-muted" />
                  <span className="min-w-0 flex-1 truncate font-medium">{template.name}</span>
                  <span className="badge-neutral">{template.task_count} tasks</span>
                </div>
                <p className="mt-1 line-clamp-2 flex-1 text-xs text-ink-muted">
                  {template.description || "No description."}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    className="btn-secondary py-1 text-xs"
                    onClick={() => useTemplate.mutate(template)}
                    disabled={useTemplate.isPending}
                  >
                    Use template
                  </button>
                  <button
                    className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                    title="Edit template"
                    onClick={() => openTemplate(template)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                    title="Duplicate template"
                    onClick={() => duplicateTemplate.mutate(template)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    className="rounded p-1 text-danger-fg hover:bg-surface-hover"
                    title="Delete template"
                    onClick={() => setTemplateDeleting(template)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {asList(templates).length === 0 && (
              <div className="col-span-full py-10 text-center text-ink-faint">
                No checklist templates yet.
                <div className="mt-3">
                  <button className="btn-primary text-xs" onClick={() => openTemplate("new")}>
                    <Plus className="h-3.5 w-3.5" /> New template
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <Drawer open={creating} onClose={() => setCreating(false)} title="New checklist">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createChecklist.mutate();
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
              className="input min-h-[80px]"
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
          {canManageTemplates && (
          <Field label="Start from template (optional)">
            <select
              className="input"
              value={form.template}
              onChange={(e) => {
                const template = asList(templates).find(
                  (t) => String(t.id) === e.target.value
                );
                setForm({
                  ...form,
                  template: e.target.value,
                  name: form.name || template?.name || "",
                  description: form.description || template?.description || "",
                });
              }}
            >
              <option value="">Blank checklist</option>
              {asList(templates).map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name} ({template.task_count})
                </option>
              ))}
            </select>
          </Field>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={() => setCreating(false)}>
              Cancel
            </button>
            <button className="btn-primary" disabled={createChecklist.isPending}>
              {createChecklist.isPending ? "Creating…" : "Create"}
            </button>
          </div>
        </form>
      </Drawer>

      <Drawer
        open={!!templateEditing}
        onClose={() => setTemplateEditing(null)}
        title={
          templateEditing === "new"
            ? "New checklist template"
            : templateEditing
              ? `Edit "${templateEditing.name}"`
              : "Template"
        }
        wide
      >
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveTemplate.mutate();
          }}
        >
          <Field label="Name">
            <input
              className="input"
              value={templateForm.name}
              onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })}
              required
            />
          </Field>
          <Field label="Description">
            <input
              className="input"
              value={templateForm.description}
              onChange={(e) =>
                setTemplateForm({ ...templateForm, description: e.target.value })
              }
            />
          </Field>
          <div className="flex items-center justify-between">
            <label className="label mb-0">Tasks</label>
            <button
              type="button"
              className="btn-secondary py-1 text-xs"
              onClick={() =>
                setTemplateForm({
                  ...templateForm,
                  tasks: [...templateForm.tasks, { name: "", description: "" }],
                })
              }
            >
              <Plus className="h-3 w-3" /> Add task
            </button>
          </div>
          <div className="space-y-2">
            {templateForm.tasks.map((task, index) => (
              <div key={index} className="space-y-2 rounded-md border border-surface-border p-2">
                <div className="flex items-center gap-2">
                  <span className="w-5 shrink-0 text-center text-xs text-ink-faint">
                    {index + 1}
                  </span>
                  <input
                    className="input"
                    placeholder="Task name"
                    value={task.name}
                    onChange={(e) => {
                      const tasks = [...templateForm.tasks];
                      tasks[index] = { ...task, name: e.target.value };
                      setTemplateForm({ ...templateForm, tasks });
                    }}
                  />
                  <button
                    type="button"
                    className="shrink-0 text-xs text-danger-fg hover:underline"
                    onClick={() =>
                      setTemplateForm({
                        ...templateForm,
                        tasks: templateForm.tasks.filter((_, i) => i !== index),
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
                <input
                  className="input text-xs"
                  placeholder="Description (optional)"
                  value={task.description}
                  onChange={(e) => {
                    const tasks = [...templateForm.tasks];
                    tasks[index] = { ...task, description: e.target.value };
                    setTemplateForm({ ...templateForm, tasks });
                  }}
                />
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={() => setTemplateEditing(null)}>
              Cancel
            </button>
            <button className="btn-primary" disabled={saveTemplate.isPending}>
              {saveTemplate.isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={!!templateDeleting}
        title={`Delete "${templateDeleting?.name}"?`}
        message="This template will be permanently removed. Checklists already created from it are unaffected."
        confirmLabel="Delete"
        danger
        pending={deleteTemplate.isPending}
        onCancel={() => setTemplateDeleting(null)}
        onConfirm={() => templateDeleting && deleteTemplate.mutate(templateDeleting)}
      />
    </div>
  );
}

import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bell,
  Building2,
  CalendarDays,
  Check,
  ChevronRight,
  Circle,
  ClipboardList,
  Clock,
  FileText,
  Flag as FlagIcon,
} from "lucide-react";
import { api, ChecklistTask, DashboardData, DashboardFlag } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useIsMobile } from "../../lib/useIsMobile";
import { useToast } from "../../lib/toast";
import { PageHeader } from "../../components/ui";
import {
  Empty,
  fmtDate,
  HealthDot,
  OrgOption,
  OrgSelect,
  Panel,
  parseDateOnly,
  SkeletonRows,
  timeAgo,
  todayDate,
} from "./shared";

const TASK_GROUPS = ["Overdue", "Today", "Next 7 days", "Later", "No due date"] as const;
type TaskGroup = (typeof TASK_GROUPS)[number];
type InboxFilter = "all" | "tasks" | "flags" | "alerts";

function taskGroup(task: ChecklistTask): TaskGroup {
  if (!task.effective_due_date) return "No due date";
  const diff = Math.round(
    (parseDateOnly(task.effective_due_date).getTime() - todayDate().getTime()) / 86400000
  );
  if (diff < 0) return "Overdue";
  if (diff === 0) return "Today";
  if (diff <= 7) return "Next 7 days";
  return "Later";
}

function DueDatePill({ value, overdue }: { value: string | null; overdue?: boolean }) {
  if (!value) return <span className="shrink-0 text-xs text-ink-faint">No due date</span>;
  const days = Math.round((parseDateOnly(value).getTime() - todayDate().getTime()) / 86400000);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 text-xs ${
        overdue || days < 0 ? "font-medium text-danger-fg" : days === 0 ? "text-warning-fg" : "text-ink-faint"
      }`}
    >
      <CalendarDays className="h-3.5 w-3.5" />
      {overdue || days < 0 ? `${Math.abs(days)}d late` : fmtDate(value)}
    </span>
  );
}

function FocusCard({
  icon,
  value,
  label,
  hint,
  tone,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  value: number;
  label: string;
  hint: string;
  tone: "danger" | "warning" | "info" | "neutral";
  active: boolean;
  onClick: () => void;
}) {
  const tones = {
    danger: "bg-danger-bg text-danger-fg",
    warning: "bg-warning-bg text-warning-fg",
    info: "bg-primary-50 text-primary-600",
    neutral: "bg-surface-muted text-ink-muted",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      className={`card flex min-w-0 items-start gap-3 p-4 text-left transition hover:-translate-y-px hover:border-ink-faint ${
        active ? "border-primary-500 ring-1 ring-primary-500/30" : ""
      }`}
    >
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-md ${tones[tone]}`}>{icon}</span>
      <span className="min-w-0">
        <span className="block text-xl font-semibold leading-none tabular-nums">{value}</span>
        <span className="mt-1 block text-xs font-medium text-ink-muted">{label}</span>
        <span className="mt-0.5 block truncate text-[11px] text-ink-faint">{hint}</span>
      </span>
    </button>
  );
}

function TaskRow({
  task,
  canComplete,
  onComplete,
  pending,
}: {
  task: ChecklistTask;
  canComplete: boolean;
  onComplete: () => void;
  pending: boolean;
}) {
  return (
    <div className="flex items-start gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover">
      {canComplete ? (
        <button
          type="button"
          className="mt-0.5 shrink-0 text-ink-muted hover:text-success-fg"
          onClick={onComplete}
          disabled={pending}
          title="Mark task complete"
          aria-label={`Complete ${task.name}`}
        >
          <Circle className="h-5 w-5" />
        </button>
      ) : (
        <Circle className="mt-0.5 h-5 w-5 shrink-0 text-ink-faint" />
      )}
      <div className="min-w-0 flex-1">
        <Link
          to={`/organizations/${task.organization}/checklists/${task.checklist}?task=${task.id}`}
          className="text-sm font-medium hover:text-primary-600 hover:underline"
        >
          {task.name}
        </Link>
        <div className="truncate text-xs text-ink-muted">
          <Link
            to={`/organizations/${task.organization}/checklists/${task.checklist}`}
            className="text-primary-600 hover:underline"
          >
            {task.checklist_name}
          </Link>
          <span> · {task.organization_name}</span>
        </div>
      </div>
      <DueDatePill value={task.effective_due_date} overdue={task.is_overdue} />
    </div>
  );
}

function FlagRow({
  flag,
  canResolve,
  onResolve,
  pending,
}: {
  flag: DashboardFlag;
  canResolve: boolean;
  onResolve: () => void;
  pending: boolean;
}) {
  return (
    <div className="flex items-start gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover">
      <FlagIcon className="mt-0.5 h-4 w-4 shrink-0 text-warning-fg" />
      <div className="min-w-0 flex-1">
        <Link to={flag.path} className="text-sm font-medium hover:text-primary-600 hover:underline">
          {flag.document_title}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <span className="badge-warning">{flag.kind_display}</span>
          <span>{flag.organization_name}</span>
          {flag.due_date && <span className="text-ink-faint">Due {fmtDate(flag.due_date)}</span>}
        </div>
        {flag.note && <div className="mt-1 line-clamp-2 text-xs text-ink-muted">{flag.note}</div>}
      </div>
      {canResolve && (
        <button
          type="button"
          className="mt-0.5 shrink-0 rounded p-1 text-ink-faint hover:bg-success-bg hover:text-success-fg"
          onClick={onResolve}
          disabled={pending}
          title="Resolve flag"
          aria-label={`Resolve flag on ${flag.document_title}`}
        >
          <Check className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function NotificationRow({
  notification,
  onRead,
  canMarkRead,
}: {
  notification: DashboardData["notifications"][number];
  onRead: () => void;
  canMarkRead: boolean;
}) {
  const body = (
    <>
      <div className="text-sm font-medium">{notification.title}</div>
      {notification.body && <div className="line-clamp-2 text-xs text-ink-muted">{notification.body}</div>}
      <div className="mt-0.5 text-[11px] text-ink-faint">{timeAgo(notification.created_at)}</div>
    </>
  );
  return (
    <div className="flex items-start gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover">
      <Bell className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" />
      <div className="min-w-0 flex-1">
        {notification.link ? (
          <Link to={notification.link} className="block hover:text-primary-600" onClick={onRead}>
            {body}
          </Link>
        ) : (
          body
        )}
      </div>
      {canMarkRead && (
        <button
          type="button"
          className="mt-0.5 shrink-0 rounded p-1 text-ink-faint hover:bg-surface-muted hover:text-ink"
          onClick={onRead}
          title="Mark read"
          aria-label="Mark notification read"
        >
          <Check className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function WorkView({
  scope,
  onScopeChange,
  organizations,
}: {
  scope: number | null;
  onScopeChange: (value: number | null) => void;
  organizations: OrgOption[];
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const capabilities = user?.capabilities ?? [];
  const isMobile = useIsMobile();
  const canCompleteTasks = capabilities.includes("*") || capabilities.includes("checklist.edit");
  const canResolveFlags = capabilities.includes("*") || capabilities.includes("doc.edit");
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [taskWindow, setTaskWindow] = useState<"all" | "overdue" | "week">("all");
  const [focusKey, setFocusKey] = useState("");
  const [showPulse, setShowPulse] = useState(() => localStorage.getItem("dashboard:pulse") !== "0");
  const [showOrgs, setShowOrgs] = useState(() => localStorage.getItem("dashboard:orgs") !== "0");
  const inboxRef = useRef<HTMLDivElement>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["dashboard", scope],
    queryFn: () => api<DashboardData>(`/api/dashboard/${scope ? `?organization=${scope}` : ""}`),
    refetchInterval: 60_000,
  });

  const completeTask = useMutation({
    mutationFn: (task: ChecklistTask) =>
      api(`/api/checklist-tasks/${task.id}/`, { method: "PATCH", json: { completed: true } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["my-tasks"] });
      qc.invalidateQueries({ queryKey: ["checklists"] });
      toast.push("Task completed", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to complete task", "error"),
  });

  const resolveFlag = useMutation({
    mutationFn: (flag: DashboardFlag) =>
      api(`/api/document-flags/${flag.id}/`, { method: "PATCH", json: { resolved: true } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["flags"] });
      toast.push("Flag resolved", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to resolve flag", "error"),
  });

  const markRead = useMutation({
    mutationFn: (id?: number) =>
      api("/api/notifications/mark_read/", {
        method: "POST",
        json: id ? { ids: [id] } : {},
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (e: any) => toast.push(e.detail || "Failed to update notifications", "error"),
  });

  const groupedTasks = useMemo(() => {
    const groups: Record<TaskGroup, ChecklistTask[]> = {
      Overdue: [],
      Today: [],
      "Next 7 days": [],
      Later: [],
      "No due date": [],
    };
    for (const task of data?.tasks ?? []) groups[taskGroup(task)].push(task);
    return TASK_GROUPS.map((label) => ({ label, tasks: groups[label] })).filter((group) => group.tasks.length > 0);
  }, [data?.tasks]);

  const visibleTaskGroups = useMemo(
    () =>
      groupedTasks.filter((group) => {
        if (taskWindow === "all") return true;
        if (taskWindow === "overdue") return group.label === "Overdue";
        return group.label === "Today" || group.label === "Next 7 days";
      }),
    [groupedTasks, taskWindow]
  );

  const attention = data?.attention;
  const focusItems = [
    {
      key: "overdue",
      value: attention?.overdue_tasks ?? 0,
      label: "Overdue tasks",
      hint: "Click to filter your inbox",
      tone: "danger" as const,
      filter: "tasks" as InboxFilter,
      window: "overdue" as const,
      icon: <AlertTriangle className="h-5 w-5" />,
    },
    {
      key: "week",
      value: attention?.tasks_due_this_week ?? 0,
      label: "Due this week",
      hint: "Across your organizations",
      tone: "warning" as const,
      filter: "tasks" as InboxFilter,
      window: "week" as const,
      icon: <CalendarDays className="h-5 w-5" />,
    },
    {
      key: "flags",
      value: attention?.assigned_flags ?? 0,
      label: "Flagged for you",
      hint: "Document review items",
      tone: "info" as const,
      filter: "flags" as InboxFilter,
      window: "all" as const,
      icon: <FlagIcon className="h-5 w-5" />,
    },
    {
      key: "alerts",
      value: attention?.unread_notifications ?? 0,
      label: "Unread notifications",
      hint: "Expiry and assignment alerts",
      tone: "neutral" as const,
      filter: "alerts" as InboxFilter,
      window: "all" as const,
      icon: <Bell className="h-5 w-5" />,
    },
  ];

  const selectFilter = (next: InboxFilter, window: "all" | "overdue" | "week" = "all", key = "") => {
    setFilter(next);
    setTaskWindow(window);
    setFocusKey(key);
    inboxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const toggleSetting = (key: "pulse" | "orgs", value: boolean) => {
    localStorage.setItem(`dashboard:${key}`, value ? "1" : "0");
    if (key === "pulse") setShowPulse(value);
    else setShowOrgs(value);
  };

  const firstOrg = scope ?? organizations[0]?.id;
  const createBase = firstOrg ? `/organizations/${firstOrg}` : "/organizations";
  const showTasks = filter === "all" || filter === "tasks";
  const showFlags = filter === "all" || filter === "flags";
  const showAlerts = filter === "all" || filter === "alerts";
  const totalInbox =
    (data?.tasks.length ?? 0) + (data?.flags.length ?? 0) + (data?.notifications.length ?? 0);
  const allClear = !isLoading && totalInbox === 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="My work"
        description={`Welcome back, ${user?.display_name || user?.email}. Here is what needs your attention.`}
        mobileActions={<OrgSelect organizations={organizations} value={scope} onChange={onScopeChange} includeAll />}
        actions={
          <>
            <OrgSelect organizations={organizations} value={scope} onChange={onScopeChange} includeAll />
            <div className="relative">
              <details className="group relative">
                <summary className="btn-primary list-none cursor-pointer select-none">
                  + New
                </summary>
                <div className="card absolute right-0 z-20 mt-1 w-48 p-1.5 shadow-popover">
                  <Link className="block rounded px-2.5 py-2 text-xs hover:bg-surface-hover" to={`${createBase}/documents`}>
                    Document
                  </Link>
                  <Link className="block rounded px-2.5 py-2 text-xs hover:bg-surface-hover" to={`${createBase}/configurations`}>
                    Configuration
                  </Link>
                  <Link className="block rounded px-2.5 py-2 text-xs hover:bg-surface-hover" to={`${createBase}/passwords`}>
                    Password
                  </Link>
                  <Link className="block rounded px-2.5 py-2 text-xs hover:bg-surface-hover" to={`${createBase}/checklists`}>
                    Checklist
                  </Link>
                </div>
              </details>
            </div>
            <details className="relative">
              <summary className="btn-secondary list-none cursor-pointer select-none">Customize</summary>
              <div className="card absolute right-0 z-20 mt-1 w-56 space-y-2 p-3 shadow-popover">
                <div className="text-xs font-semibold">Dashboard sections</div>
                <label className="flex items-center gap-2 text-xs text-ink-muted">
                  <input type="checkbox" checked={showPulse} onChange={(e) => toggleSetting("pulse", e.target.checked)} />
                  Show pulse
                </label>
                <label className="flex items-center gap-2 text-xs text-ink-muted">
                  <input type="checkbox" checked={showOrgs} onChange={(e) => toggleSetting("orgs", e.target.checked)} />
                  Show organization cards
                </label>
              </div>
            </details>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {focusItems.map((item) => (
          <FocusCard
            key={item.key}
            icon={item.icon}
            value={item.value}
            label={item.label}
            hint={item.hint}
            tone={item.tone}
            active={focusKey === item.key}
            onClick={() => selectFilter(item.filter, item.window, item.key)}
          />
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div ref={inboxRef}>
          <Panel
            title="Inbox"
            icon={<ClipboardList className="h-4 w-4" />}
            action={
              <span className="text-xs text-ink-faint">
                {allClear ? "All caught up" : `${totalInbox} open item${totalInbox === 1 ? "" : "s"}`}
              </span>
            }
          >
            <div className="flex gap-1 border-b border-surface-border bg-surface-muted/40 px-3 py-2">
              {[
                ["all", "For me"],
                ["tasks", "Tasks"],
                ["flags", "Flags"],
                ["alerts", "Alerts"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    filter === key ? "bg-surface text-ink shadow-sm" : "text-ink-muted hover:text-ink"
                  }`}
                  onClick={() => {
                    setFilter(key as InboxFilter);
                    setTaskWindow("all");
                    setFocusKey("");
                  }}
                >
                  {label}
                  {key === "flags" && attention?.assigned_flags ? ` ${attention.assigned_flags}` : ""}
                  {key === "alerts" && attention?.unread_notifications ? ` ${attention.unread_notifications}` : ""}
                </button>
              ))}
            </div>

            {taskWindow !== "all" && filter === "tasks" && (
              <div className="flex items-center justify-between border-b border-surface-border bg-primary-50/50 px-4 py-2 text-xs text-ink-muted">
                <span>Showing {taskWindow === "overdue" ? "overdue" : "this week's"} tasks</span>
                <button
                  type="button"
                  className="text-primary-600 hover:underline"
                  onClick={() => selectFilter("tasks")}
                >
                  Clear filter
                </button>
              </div>
            )}

            {isLoading ? (
              <SkeletonRows rows={5} />
            ) : allClear ? (
              <Empty>
                <div className="space-y-2">
                  <p>You are all caught up.</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Link className="btn-secondary text-xs" to="/organizations">
                      Browse organizations
                    </Link>
                    <Link className="btn-secondary text-xs" to="/search">
                      Search documentation
                    </Link>
                  </div>
                </div>
              </Empty>
            ) : (
              <>
                {showTasks &&
                  (visibleTaskGroups.length === 0 ? (
                    filter === "tasks" ? (
                      <Empty>
                        {taskWindow === "overdue"
                          ? "No overdue tasks. Nice work."
                          : taskWindow === "week"
                            ? "Nothing due in the next 7 days."
                            : "No open tasks are assigned to you."}
                      </Empty>
                    ) : null
                  ) : (
                    visibleTaskGroups.map((group) => (
                      <div key={group.label}>
                        <div className="border-b border-surface-border bg-surface-muted/50 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
                          {group.label}
                        </div>
                        {group.tasks.map((task) => (
                          <TaskRow
                            key={task.id}
                            task={task}
                            canComplete={canCompleteTasks && !isMobile}
                            pending={completeTask.isPending}
                            onComplete={() => completeTask.mutate(task)}
                          />
                        ))}
                      </div>
                    ))
                  ))}

                {showFlags && filter === "flags" && (data?.flags.length ?? 0) === 0 && (
                  <Empty>No flags are assigned to you.</Empty>
                )}
                {showAlerts && filter === "alerts" && (data?.notifications.length ?? 0) === 0 && (
                  <Empty>No unread notifications.</Empty>
                )}

                {showFlags && (data?.flags.length ?? 0) > 0 && (
                  <>
                    <div className="border-b border-surface-border bg-surface-muted/50 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
                      Flags
                    </div>
                    {data!.flags.map((flag) => (
                      <FlagRow
                        key={flag.id}
                        flag={flag}
                        canResolve={canResolveFlags && !isMobile}
                        pending={resolveFlag.isPending}
                        onResolve={() => resolveFlag.mutate(flag)}
                      />
                    ))}
                  </>
                )}

                {showAlerts && (data?.notifications.length ?? 0) > 0 && (
                  <>
                    <div className="flex items-center justify-between border-b border-surface-border bg-surface-muted/50 px-4 py-1.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Notifications</span>
                      {!isMobile && (attention?.unread_notifications ?? 0) > 0 && (
                        <button
                          type="button"
                          className="text-[11px] text-primary-600 hover:underline"
                          onClick={() => markRead.mutate(undefined)}
                          disabled={markRead.isPending}
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    {data!.notifications.map((notification) => (
                      <NotificationRow
                        key={notification.id}
                        notification={notification}
                        onRead={() => markRead.mutate(notification.id)}
                        canMarkRead={!isMobile}
                      />
                    ))}
                  </>
                )}
              </>
            )}
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title="Continue" icon={<Clock className="h-4 w-4" />}>
            {isLoading ? (
              <SkeletonRows rows={3} />
            ) : (data?.drafts.length ?? 0) === 0 && (data?.recently_viewed.length ?? 0) === 0 ? (
              <Empty>Open a document or configuration and it will appear here.</Empty>
            ) : (
              <div>
                {(data?.drafts ?? []).map((draft) => (
                  <Link
                    key={`draft-${draft.id}`}
                    to={draft.path}
                    className="flex items-center gap-3 border-b border-l-2 border-surface-border border-l-warning-fg px-4 py-3 hover:bg-surface-hover"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-ink-faint" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{draft.title}</div>
                      <div className="truncate text-xs text-ink-muted">
                        Draft · {draft.organization_name} · {timeAgo(draft.draft_updated_at)}
                      </div>
                    </div>
                    <span className="text-xs text-primary-600">Resume</span>
                  </Link>
                ))}
                {(data?.recently_viewed ?? []).map((view) => (
                  <Link
                    key={`recent-${view.id}`}
                    to={view.path}
                    className="flex items-center gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover"
                  >
                    <Clock className="h-4 w-4 shrink-0 text-ink-faint" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{view.label}</div>
                      <div className="truncate text-xs text-ink-muted">{view.organization_name}</div>
                    </div>
                    <span className="shrink-0 text-xs text-ink-faint">{timeAgo(view.viewed_at)}</span>
                  </Link>
                ))}
              </div>
            )}
          </Panel>

          {showOrgs && (
            <Panel title="Your organizations" icon={<Building2 className="h-4 w-4" />}>
              {isLoading ? (
                <SkeletonRows rows={3} />
              ) : (data?.organizations.length ?? 0) === 0 ? (
                <Empty>No organizations are assigned to you.</Empty>
              ) : (
                <div className="grid gap-2 p-3 sm:grid-cols-2">
                  {data!.organizations.map((org) => (
                    <Link
                      key={org.id}
                      to={org.path}
                      className="rounded-md border border-surface-border px-3 py-2 hover:bg-surface-hover"
                    >
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 shrink-0 text-ink-faint" />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{org.name}</span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" />
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-faint">
                        <HealthDot health={org.health} />
                        {org.health === "warning" ? `${org.expiring_count} expiring` : `${org.config_count} configs · ${org.document_count} docs`}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </Panel>
          )}
        </div>
      </div>

      {showPulse && (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <div className="card p-4">
            <div className="text-xs text-ink-muted">Expiring in 30 days</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {data?.pulse.expiring_30 ?? 0} <span className="text-xs font-normal text-ink-faint">items</span>
            </div>
            <div className="mt-2 space-y-1 text-[11px] text-ink-muted">
              {(data?.pulse.expiring_items ?? []).length === 0 ? (
                <span className="text-ink-faint">No upcoming expiries.</span>
              ) : (
                data!.pulse.expiring_items.map((item) => (
                  <Link key={`${item.kind}-${item.id}`} to={item.path} className="flex justify-between gap-2 hover:text-primary-600">
                    <span className="truncate">{item.label}</span>
                    <span className="shrink-0 font-medium text-ink-faint">{item.days}d</span>
                  </Link>
                ))
              )}
            </div>
          </div>
          <div className="card p-4">
            <div className="text-xs text-ink-muted">Documentation</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">{data?.pulse.documentation_percent ?? 0}%</div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted">
              <div className="h-full rounded-full bg-primary-600" style={{ width: `${data?.pulse.documentation_percent ?? 0}%` }} />
            </div>
            <div className="mt-2 text-[11px] text-ink-faint">
              {data?.pulse.documentation_gaps ?? 0} completion gap{(data?.pulse.documentation_gaps ?? 0) === 1 ? "" : "s"}
            </div>
          </div>
          <div className="card p-4">
            <div className="text-xs text-ink-muted">Vault health</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {data?.pulse.vault_score ?? 100} <span className="text-xs font-normal text-ink-faint">/ 100</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted">
              <div className="h-full rounded-full bg-success-fg" style={{ width: `${data?.pulse.vault_score ?? 100}%` }} />
            </div>
            <div className="mt-2 text-[11px] text-ink-faint">
              {data?.pulse.vault_overdue ?? 0} overdue rotation{(data?.pulse.vault_overdue ?? 0) === 1 ? "" : "s"}
            </div>
          </div>
          <div className="card p-4">
            <div className="text-xs text-ink-muted">Since yesterday</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {(data?.pulse.documents_since ?? 0) + (data?.pulse.configurations_since ?? 0)}
              <span className="text-xs font-normal text-ink-faint"> updates</span>
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-ink-faint">
              <span>Documents</span>
              <span className="font-medium text-ink-muted">+{data?.pulse.documents_since ?? 0}</span>
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-ink-faint">
              <span>Configurations</span>
              <span className="font-medium text-ink-muted">+{data?.pulse.configurations_since ?? 0}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

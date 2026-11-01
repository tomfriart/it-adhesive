import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { api, DashboardOverviewData } from "../../lib/api";
import { PageHeader } from "../../components/ui";
import {
  actionPhrase,
  Empty,
  HealthDot,
  Panel,
  SkeletonRows,
  timeAgo,
} from "./shared";

function severityClass(severity: string) {
  if (severity === "danger") return "bg-danger-fg";
  if (severity === "warning") return "bg-warning-fg";
  return "bg-primary-600";
}

export function OverviewView() {
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["dashboard-overview"],
    queryFn: () => api<DashboardOverviewData>("/api/dashboard/overview/"),
  });

  const totals = data?.totals;
  const kpis = [
    {
      label: "Documentation completion",
      value: `${totals?.completion_percent ?? 0}%`,
      hint: `${totals?.organizations ?? 0} organizations`,
      icon: <CheckCircle2 className="h-4 w-4" />,
      tone: "text-primary-600",
    },
    {
      label: "Open work",
      value: totals?.open_tasks ?? 0,
      hint: `${totals?.overdue_tasks ?? 0} overdue · ${totals?.open_flags ?? 0} flags`,
      icon: <CalendarDays className="h-4 w-4" />,
      tone: "text-warning-fg",
    },
    {
      label: "Expiring in 30 days",
      value: totals?.expiring_30 ?? 0,
      hint: "Domains and SSL certificates",
      icon: <AlertTriangle className="h-4 w-4" />,
      tone: "text-danger-fg",
    },
    {
      label: "Vault health",
      value: `${totals?.vault_score ?? 100}`,
      hint: `${totals?.vault_overdue ?? 0} overdue rotations`,
      icon: <ShieldCheck className="h-4 w-4" />,
      tone: "text-success-fg",
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Organization overview"
        description="Documentation and operational health across your organizations."
        actions={
          <button
            type="button"
            className="btn-secondary flex items-center gap-1.5 text-xs"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            {isFetching ? "Refreshing…" : "Refresh"}
          </button>
        }
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="card p-4">
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <span className={kpi.tone}>{kpi.icon}</span>
              {kpi.label}
            </div>
            <div className="mt-2 text-2xl font-semibold tabular-nums">{isLoading ? "—" : kpi.value}</div>
            <div className="mt-0.5 text-[11px] text-ink-faint">{kpi.hint}</div>
          </div>
        ))}
      </div>

      <Panel
        title="Customers"
        icon={<TrendingUp className="h-4 w-4" />}
        action={
          <Link className="text-xs text-primary-600 hover:underline" to="/organizations">
            Open organizations
          </Link>
        }
      >
        {isLoading ? (
          <SkeletonRows rows={4} />
        ) : (data?.organizations.length ?? 0) === 0 ? (
          <Empty>No organizations are assigned to you.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Documentation</th>
                  <th className="hidden md:table-cell">Configs</th>
                  <th className="hidden md:table-cell">Open tasks</th>
                  <th>Expiring</th>
                  <th className="hidden sm:table-cell">Last activity</th>
                </tr>
              </thead>
              <tbody>
                {data!.organizations.map((org) => (
                  <tr key={org.id}>
                    <td>
                      <Link className="flex items-center gap-2 font-medium hover:text-primary-600" to={org.path}>
                        <span className="grid h-6 w-6 place-items-center rounded bg-surface-muted text-[10px] font-semibold text-ink-muted">
                          {org.name.slice(0, 2).toUpperCase()}
                        </span>
                        <span className="truncate">{org.name}</span>
                        {org.health !== "ok" && <HealthDot health={org.health} />}
                      </Link>
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className={`h-full rounded-full ${org.completion_percent < 70 ? "bg-warning-fg" : "bg-primary-600"}`}
                            style={{ width: `${org.completion_percent}%` }}
                          />
                        </div>
                        <span className="text-xs tabular-nums text-ink-muted">{org.completion_percent}%</span>
                      </div>
                    </td>
                    <td className="hidden md:table-cell text-ink-muted tabular-nums">{org.config_count}</td>
                    <td className="hidden md:table-cell">
                      <span className={org.overdue_tasks > 0 ? "font-medium text-danger-fg" : "text-ink-muted"}>
                        {org.open_tasks}
                      </span>
                    </td>
                    <td>
                      {org.expiring_30 > 0 ? (
                        <span className="badge-warning">{org.expiring_30}</span>
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )}
                    </td>
                    <td className="hidden sm:table-cell text-ink-faint">{timeAgo(org.last_activity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Needs attention"
          icon={<AlertTriangle className="h-4 w-4" />}
          action={<span className="text-xs text-ink-faint">{data?.attention.length ?? 0} items</span>}
        >
          {isLoading ? (
            <SkeletonRows rows={4} />
          ) : (data?.attention.length ?? 0) === 0 ? (
            <Empty>Everything looks healthy right now.</Empty>
          ) : (
            data!.attention.map((item, index) => (
              <Link
                key={`${item.badge}-${index}`}
                to={item.path}
                className="flex items-start gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover"
              >
                <span className={`mt-1 h-8 w-0.5 shrink-0 rounded-full ${severityClass(item.severity)}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{item.title}</div>
                  <div className="mt-0.5 text-xs text-ink-muted">{item.detail}</div>
                </div>
                <span
                  className={`shrink-0 text-[11px] font-medium ${
                    item.severity === "danger"
                      ? "text-danger-fg"
                      : item.severity === "warning"
                        ? "text-warning-fg"
                        : "text-ink-faint"
                  }`}
                >
                  {item.badge}
                </span>
                <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-faint" />
              </Link>
            ))
          )}
        </Panel>

        <Panel
          title="Team activity"
          icon={<Activity className="h-4 w-4" />}
          action={
            <Link className="text-xs text-primary-600 hover:underline" to="/settings/activity">
              Audit log
            </Link>
          }
        >
          {isLoading ? (
            <SkeletonRows rows={4} />
          ) : (data?.activity.length ?? 0) === 0 ? (
            <Empty>No recent activity.</Empty>
          ) : (
            data!.activity.map((entry) => (
              <div key={entry.id} className="flex items-start gap-3 border-b border-surface-border px-4 py-3 last:border-0">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary-600" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm">
                    <span className="font-medium">{entry.user_email || "System"}</span>{" "}
                    <span className="text-ink-muted">{actionPhrase(entry.action)}</span>
                  </div>
                  <div className="truncate text-xs text-ink-muted">
                    {entry.path ? (
                      <Link to={entry.path} className="text-primary-600 hover:underline">
                        {entry.object_label || entry.object_type}
                      </Link>
                    ) : (
                      entry.object_label || entry.object_type
                    )}
                    {entry.organization_name && <span> · {entry.organization_name}</span>}
                  </div>
                </div>
                <span className="shrink-0 text-xs text-ink-faint">{timeAgo(entry.created_at)}</span>
              </div>
            ))
          )}
        </Panel>
      </div>
    </div>
  );
}

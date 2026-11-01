import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  CheckCircle2,
  Database,
  HardDrive,
  RefreshCw,
  Server,
  Users,
} from "lucide-react";
import { api, PlatformSystemData } from "../../lib/api";
import { PageHeader } from "../../components/ui";
import { formatBytes, timeAgo } from "../../lib/format";

function healthTone(status: string) {
  if (status === "ok") return "bg-success-bg text-success-fg";
  if (status === "degraded") return "bg-warning-bg text-warning-fg";
  return "bg-danger-bg text-danger-fg";
}

export function SystemPage() {
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["platform-system"],
    queryFn: () => api<PlatformSystemData>("/api/settings/system/"),
  });

  const health = data?.health;
  const uptime = health?.uptime_seconds ?? 0;
  const buildDate =
    data?.build_date && !Number.isNaN(Date.parse(data.build_date))
      ? new Date(data.build_date).toLocaleDateString()
      : "—";
  const uptimeLabel =
    uptime > 86400
      ? `${Math.floor(uptime / 86400)}d ${Math.floor((uptime % 86400) / 3600)}h`
      : uptime > 3600
        ? `${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m`
        : `${Math.floor(uptime / 60)}m`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="System health"
        description="Runtime, queue, storage and backup status for this instance."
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

      <section className="card flex flex-wrap items-center gap-3 p-4">
        <span className={`grid h-9 w-9 place-items-center rounded-md ${healthTone(health?.status || "error")}`}>
          <CheckCircle2 className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">
            {health?.status === "ok" ? "All systems operational" : health?.status === "degraded" ? "Degraded — worker issue" : "System error"}
          </div>
          <div className="text-xs text-ink-muted">
            Version {data?.version ?? "—"} · commit {data?.commit ?? "—"} · built {buildDate} · uptime {uptimeLabel}
          </div>
        </div>
        <div className="flex gap-2">
          {Object.entries(health?.checks ?? {}).map(([name, check]) => (
            <span key={name} className={`badge-${check.status === "ok" ? "success" : check.status === "stale" ? "warning" : "archived"}`}>
              {name}
            </span>
          ))}
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Users", value: data?.counts.users ?? 0, icon: <Users className="h-4 w-4" /> },
          { label: "Organizations", value: data?.counts.organizations ?? 0, icon: <Database className="h-4 w-4" /> },
          { label: "Documents", value: data?.counts.documents ?? 0, icon: <Server className="h-4 w-4" /> },
          { label: "Configurations", value: data?.counts.configurations ?? 0, icon: <Activity className="h-4 w-4" /> },
        ].map((stat) => (
          <div key={stat.label} className="card p-4">
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <span className="text-ink-faint">{stat.icon}</span>
              {stat.label}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{isLoading ? "—" : stat.value}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="card">
          <div className="flex items-center gap-2 border-b border-surface-border px-4 py-3">
            <Server className="h-4 w-4 text-ink-faint" />
            <h2 className="text-sm font-semibold">Runtime checks</h2>
          </div>
          {Object.entries(health?.checks ?? {}).map(([name, check]) => (
            <div key={name} className="flex items-center justify-between gap-3 border-b border-surface-border px-4 py-2.5 last:border-0">
              <div>
                <div className="text-xs font-medium capitalize">{name}</div>
                <div className="text-[11px] text-ink-faint">
                  {check.detail || (check.age_seconds != null ? `${check.age_seconds}s since heartbeat` : "operational")}
                </div>
              </div>
              <span className={`badge-${check.status === "ok" ? "success" : check.status === "stale" ? "warning" : "archived"}`}>
                {check.status}
              </span>
            </div>
          ))}
        </section>

        <section className="card">
          <div className="flex items-center gap-2 border-b border-surface-border px-4 py-3">
            <HardDrive className="h-4 w-4 text-ink-faint" />
            <h2 className="text-sm font-semibold">Storage & queue</h2>
          </div>
          <div className="grid grid-cols-2 gap-4 p-4">
            <div>
              <div className="text-xs text-ink-muted">Blobs</div>
              <div className="text-lg font-semibold">{data?.storage.blobs ?? 0}</div>
              <div className="text-[11px] text-ink-faint">{formatBytes(data?.storage.blob_bytes ?? 0)}</div>
            </div>
            <div>
              <div className="text-xs text-ink-muted">Attachments</div>
              <div className="text-lg font-semibold">{data?.counts.attachments ?? 0}</div>
              <div className="text-[11px] text-ink-faint">stored in Postgres</div>
            </div>
            <div>
              <div className="text-xs text-ink-muted">Queued tasks</div>
              <div className="text-lg font-semibold">{data?.queue.pending ?? "—"}</div>
              <div className="text-[11px] text-ink-faint">django-q</div>
            </div>
            <div>
              <div className="text-xs text-ink-muted">Scheduled jobs</div>
              <div className="text-lg font-semibold">{data?.queue.scheduled ?? "—"}</div>
              <div className="text-[11px] text-ink-faint">recurring</div>
            </div>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="flex items-center justify-between border-b border-surface-border px-4 py-3">
          <h2 className="text-sm font-semibold">Latest organization export</h2>
          <Link className="text-xs text-primary-600 hover:underline" to="/organizations">Organizations →</Link>
        </div>
        {data?.last_backup ? (
          <div className="flex flex-wrap items-center gap-3 px-4 py-4">
            <span className="grid h-9 w-9 place-items-center rounded-md bg-surface-muted text-ink-muted">
              <HardDrive className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{data.last_backup.organization_name}</div>
              <div className="text-xs text-ink-muted">
                {data.last_backup.status} · {formatBytes(data.last_backup.size)} · {timeAgo(data.last_backup.created_at)}
              </div>
            </div>
            <Link className="btn-secondary text-xs" to={`/organizations/${data.last_backup.organization}/governance`}>
              Open governance
            </Link>
          </div>
        ) : (
          <div className="px-4 py-8 text-center text-sm text-ink-faint">No organization exports yet.</div>
        )}
        <div className="border-t border-surface-border px-4 py-3 text-[11px] text-ink-faint">
          Organization exports and completion profiles live under organization governance; platform database backups are handled outside the app.
        </div>
      </section>
    </div>
  );
}

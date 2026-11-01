import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, ReportsOverview } from "../../lib/api";
import { ExpiryBadge, PageHeader } from "../../components/ui";

const COUNT_LABELS: [keyof ReportsOverview["counts"], string, string][] = [
  ["configurations", "Configurations", "configurations"],
  ["contacts", "Contacts", "contacts"],
  ["documents", "Documents", "documents"],
  ["domains", "Domains", "domains"],
  ["ssl", "SSL certificates", "ssl"],
  ["locations", "Locations", "locations"],
  ["passwords", "Passwords", "passwords"],
  ["flexible_assets", "Flexible assets", "assets"],
];

export function ReportsPage() {
  const { orgId } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ["reports", orgId],
    queryFn: () => api<ReportsOverview>(`/api/reports/?organization=${orgId}`),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Reports" },
        ]}
        title="Reports"
        description="Read-only summary of this organization's assets, health and compliance."
      />

      {isLoading || !data ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : (
        <>
          <section>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">Inventory</h2>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {COUNT_LABELS.map(([key, label, module]) => (
                <Link
                  key={key}
                  to={`/organizations/${orgId}/${module}`}
                  className="card p-4 transition-colors hover:bg-surface-hover"
                >
                  <div className="text-2xl font-semibold">{data.counts[key]}</div>
                  <div className="text-xs text-ink-muted">{label}</div>
                </Link>
              ))}
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card p-4">
              <h2 className="mb-3 text-sm font-semibold">Assets by type</h2>
              {data.assets_by_type.length === 0 ? (
                <p className="text-sm text-ink-faint">No flexible assets yet.</p>
              ) : (
                <table className="table">
                  <tbody>
                    {data.assets_by_type.map((r) => (
                      <tr key={r.type}>
                        <td>{r.type}</td>
                        <td className="text-right tabular-nums">{r.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="card p-4">
              <h2 className="mb-3 text-sm font-semibold">Password health</h2>
              <div className="flex items-center gap-4">
                <div className="text-3xl font-semibold">{data.password_health.score}<span className="text-sm text-ink-muted">/100</span></div>
                <div className="grid flex-1 grid-cols-2 gap-2 text-sm">
                  <span className="text-ink-muted">Total</span><span className="text-right tabular-nums">{data.password_health.total}</span>
                  <span className="text-ink-muted">Overdue rotation</span><span className="text-right tabular-nums">{data.password_health.overdue}</span>
                  <span className="text-ink-muted">Reused secrets</span><span className="text-right tabular-nums">{data.password_health.reused_groups}</span>
                  <span className="text-ink-muted">Stale (no policy)</span><span className="text-right tabular-nums">{data.password_health.stale}</span>
                </div>
              </div>
              <Link to={`/organizations/${orgId}/passwords`} className="mt-3 inline-block text-xs text-primary-600 hover:underline">
                Review passwords →
              </Link>
            </section>
          </div>

          <section className="card p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Completion</h2>
              <span className="text-xs text-ink-muted">{data.completion.percent}%</span>
            </div>
            <div className="mb-3 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
              <div className="h-full bg-primary-500" style={{ width: `${data.completion.percent}%` }} />
            </div>
            <div className="flex flex-wrap gap-2">
              {data.completion.modules.map((m) => (
                <span key={m.module} className={m.complete ? "badge-success" : m.required ? "badge-warning" : "badge-neutral"}>
                  {m.module}: {m.count}{m.required ? `/${m.minimum}` : ""}
                </span>
              ))}
            </div>
          </section>

          <section className="card p-4">
            <h2 className="mb-3 text-sm font-semibold">Upcoming expirations (90 days)</h2>
            {data.expiring.length === 0 ? (
              <p className="text-sm text-ink-faint">Nothing expiring in the next 90 days.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Item</th><th>Type</th><th>Expires</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {data.expiring.map((e) => (
                      <tr key={`${e.kind}-${e.id}`}>
                        <td>
                          <Link
                            className="hover:underline"
                            to={`/organizations/${orgId}/${e.kind === "ssl" ? "ssl" : "domains"}/${e.id}`}
                          >
                            {e.label}
                          </Link>
                        </td>
                        <td className="text-ink-muted">{e.kind}</td>
                        <td>{e.expires}</td>
                        <td><ExpiryBadge status={e.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

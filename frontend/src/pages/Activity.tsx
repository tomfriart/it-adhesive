import { ActivityEntry } from "../lib/api";
import { usePagedList } from "../lib/usePagedList";
import { LoadMore, PageHeader } from "../components/ui";

export function ActivityPage() {
  const { items: activity, total, hasMore, loadMore, isLoading, isFetchingMore } = usePagedList<ActivityEntry>({
    queryKey: ["activity"],
    url: "/api/activity/",
    params: {},
    pageSize: 200,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit log"
        description="Immutable, hash-chained activity trail."
      />
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>User</th>
              <th>Action</th>
              <th>Object</th>
              <th>IP</th>
              <th>Hash</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-ink-faint">Loading…</td>
              </tr>
            )}
            {activity.map((a) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap text-ink-muted">{new Date(a.created_at).toLocaleString()}</td>
                <td>{a.user_email || "system"}</td>
                <td className="font-mono text-xs">{a.action}</td>
                <td className="text-ink-muted">
                  {a.object_type}
                  {a.object_label && ` · ${a.object_label}`}
                </td>
                <td className="font-mono text-xs text-ink-muted">{a.ip || "—"}</td>
                <td className="font-mono text-[10px] text-ink-faint">{a.entry_hash.slice(0, 12)}…</td>
              </tr>
            ))}
            {!isLoading && activity.length === 0 && (
              <tr><td colSpan={6} className="py-8 text-center text-ink-faint">No audit entries yet.</td></tr>
            )}
          </tbody>
        </table>
        <LoadMore
          shown={activity.length}
          total={total}
          hasMore={hasMore}
          onLoadMore={loadMore}
          busy={isFetchingMore}
        />
      </div>
    </div>
  );
}

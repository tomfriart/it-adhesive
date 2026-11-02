import { useEffect, useState } from "react";
import { ArrowUpDown, ChevronDown, ChevronUp, Search } from "lucide-react";
import { ActivityEntry } from "../lib/api";
import { usePagedList } from "../lib/usePagedList";
import { LoadMore, PageHeader } from "../components/ui";

type SortKey = "created_at" | "action" | "actor";

const RANGES = [
  { value: "1", label: "Last 24 hours" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "0", label: "All time" },
];

function timeAgo(value: string): string {
  const stamp = new Date(value).getTime();
  if (!Number.isFinite(stamp)) return "—";
  const minutes = Math.floor(Math.max(0, Date.now() - stamp) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: new Date(value).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

function actionTone(action: string): string {
  if (action.includes("failed")) return "audit-badge-danger";
  if (action.startsWith("vault.") || action.startsWith("password.")) return "audit-badge-violet";
  if (action.startsWith("auth.login")) return "audit-badge-info";
  if (action.startsWith("user.") || action.includes("role_change")) return "audit-badge-warning";
  return "audit-badge-neutral";
}

function actorOf(entry: ActivityEntry): string {
  if (entry.user_email) return entry.user_email;
  return entry.action.includes("login_failed") ? "unknown" : "system";
}

function targetOf(entry: ActivityEntry): string {
  const label = entry.object_label?.trim();
  if (label) return label;
  if (entry.object_type) return entry.object_type.replace(/_/g, " ");
  return "—";
}

export function ActivityPage() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [days, setDays] = useState("7");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "created_at", dir: -1 });
  const [actionOptions, setActionOptions] = useState<string[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { items: activity, total, hasMore, loadMore, isLoading, isFetchingMore } = usePagedList<ActivityEntry>({
    queryKey: ["activity", search, action, days, sort.key, sort.dir],
    url: "/api/activity/",
    params: {
      search,
      action,
      days,
      ordering: `${sort.dir === 1 ? "" : "-"}${sort.key}`,
    },
    pageSize: 200,
  });

  // Keep a stable action list while a filter is active; the filtered response
  // only contains the selected action, which would otherwise collapse the menu.
  useEffect(() => {
    if (action || activity.length === 0) return;
    setActionOptions((previous) => {
      const merged = new Set([...previous, ...activity.map((entry) => entry.action)]);
      return [...merged].sort();
    });
  }, [action, activity]);

  const options = action && !actionOptions.includes(action) ? [action, ...actionOptions] : actionOptions;

  const toggleSort = (key: SortKey) =>
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === 1 ? -1 : 1 }
        : { key, dir: key === "created_at" ? -1 : 1 }
    );

  const sortIcon = (key: SortKey) => {
    if (sort.key !== key) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sort.dir === 1 ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />;
  };

  const sortable = (label: string, key: SortKey) => (
    <th
      className="cursor-pointer select-none whitespace-nowrap"
      aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
      onClick={() => toggleSort(key)}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sortIcon(key)}
      </span>
    </th>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit log"
        description="Immutable, hash-chained activity trail."
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[16rem] max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input
            className="input pl-9"
            placeholder="Filter by actor, action or target…"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            aria-label="Filter audit entries"
          />
        </div>
        <select
          className="input w-auto min-w-[11rem]"
          value={action}
          onChange={(event) => setAction(event.target.value)}
          aria-label="Filter by action"
        >
          <option value="">All actions</option>
          {options.map((value) => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-xs text-ink-faint">{total} {total === 1 ? "entry" : "entries"}</span>
          <select
            className="input w-auto"
            value={days}
            onChange={(event) => setDays(event.target.value)}
            aria-label="Time range"
          >
            {RANGES.map((range) => (
              <option key={range.value} value={range.value}>{range.label}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="card table-wrap">
        <table className="table audit-table">
          <thead>
            <tr>
              {sortable("Time", "created_at")}
              {sortable("Action", "action")}
              {sortable("Actor", "actor")}
              <th>Target</th>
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
            {activity.map((entry) => (
              <tr key={entry.id}>
                <td className="whitespace-nowrap text-ink-muted" title={new Date(entry.created_at).toLocaleString()}>
                  {timeAgo(entry.created_at)}
                </td>
                <td>
                  <span className={`audit-badge ${actionTone(entry.action)}`}>{entry.action}</span>
                </td>
                <td className="whitespace-nowrap">{actorOf(entry)}</td>
                <td className="max-w-[26rem] truncate text-ink-muted" title={targetOf(entry)}>
                  {targetOf(entry)}
                </td>
                <td className="whitespace-nowrap font-mono text-xs text-ink-muted">{entry.ip || "—"}</td>
                <td className="whitespace-nowrap font-mono text-[11px] text-ink-faint">
                  <span title={entry.entry_hash}>#{entry.entry_hash.slice(0, 6)}…</span>
                </td>
              </tr>
            ))}
            {!isLoading && activity.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-ink-faint">
                  {search || action || days !== "0" ? "No audit entries match these filters." : "No audit entries yet."}
                </td>
              </tr>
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

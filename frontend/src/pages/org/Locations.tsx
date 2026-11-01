import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Location } from "../../lib/api";
import { usePagedList } from "../../lib/usePagedList";
import { ArchivedBadge, LoadMore, PageHeader } from "../../components/ui";
import { ImpexButtons } from "../../components/ImpexButtons";
import { ListFilterBar, useListFilter } from "../../components/ListFilter";
import { LocationFormDrawer } from "../../components/ItemForms";

export function LocationsPage() {
  const { orgId } = useParams();
  const [creating, setCreating] = useState(false);
  const { search, setSearch, includeArchived, setIncludeArchived } = useListFilter();

  const { items: rows, total, hasMore, loadMore, isFetchingMore } = usePagedList<Location>({
    queryKey: ["locations", orgId, includeArchived, search],
    url: "/api/locations/",
    params: { organization: orgId, search, include_archived: includeArchived },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Locations" },
        ]}
        title="Locations"
        description="Sites and offices for this organization."
        actions={
          <>
            <ImpexButtons module="locations" organization={Number(orgId)} />
            <button className="btn-primary" onClick={() => setCreating(true)}>New location</button>
          </>
        }
      />
      <ListFilterBar
        search={search}
        onSearch={setSearch}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        shown={rows.length}
        total={total}
        placeholder="Search location…"
      />

      <div className="space-y-2 md:hidden">
        {rows.map((l) => (
          <Link key={l.id} to={`/organizations/${orgId}/locations/${l.id}`} className={`card block p-3 ${l.archived ? "opacity-60" : ""}`}>
            <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate text-sm font-medium">{l.name}</div><div className="truncate text-xs text-ink-muted">{[l.city, l.country].filter(Boolean).join(" · ") || "No address"}</div></div>{l.is_primary && <span className="badge-neutral">Primary</span>}</div>
            <div className="mt-2 truncate text-[11px] text-ink-faint">{l.address1 || "No street address"}</div>
          </Link>
        ))}
        {rows.length === 0 && <div className="card px-4 py-10 text-center text-sm text-ink-faint">{search || includeArchived ? "No locations match your filter." : "No locations yet."}</div>}
        <div className="card"><LoadMore shown={rows.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} /></div>
      </div>

      <div className="card table-wrap hidden md:block">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>City</th><th>Address</th><th>Country</th></tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id} className={l.archived ? "row-archived" : undefined}>
                <td>
                  <Link to={`/organizations/${orgId}/locations/${l.id}`} className="font-medium text-primary-600 hover:underline">
                    {l.name}
                  </Link>
                  {l.is_primary && <span className="badge-neutral ml-2">primary</span>}
                  {l.archived && <span className="ml-2"><ArchivedBadge /></span>}
                </td>
                <td className="text-ink-muted">{l.city || "—"}</td>
                <td className="text-ink-muted">{l.address1 || "—"}</td>
                <td className="text-ink-muted">{l.country || "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={4} className="py-10 text-center text-ink-faint">
                {search || includeArchived ? (
                  "No locations match your filter."
                ) : (
                  <div className="space-y-3">
                    <p>No locations yet.</p>
                    <button className="btn-primary text-xs hidden md:inline-flex" onClick={() => setCreating(true)}>New location</button>
                  </div>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
        <LoadMore shown={rows.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} />
      </div>

      <LocationFormDrawer
        open={creating}
        editing={null}
        organization={Number(orgId)}
        onClose={() => setCreating(false)}
      />
    </div>
  );
}

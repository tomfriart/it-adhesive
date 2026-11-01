import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Domain } from "../../lib/api";
import { usePagedList } from "../../lib/usePagedList";
import { ImpexButtons } from "../../components/ImpexButtons";
import { ArchivedBadge, ExpiryBadge, LoadMore, PageHeader } from "../../components/ui";
import { ListFilterBar, useListFilter } from "../../components/ListFilter";
import { DomainFormDrawer } from "../../components/ItemForms";
import { Check } from "lucide-react";

export function DomainsPage() {
  const { orgId } = useParams();
  const [creating, setCreating] = useState(false);
  const { search, setSearch, includeArchived, setIncludeArchived } = useListFilter();

  const { items: domains, total, hasMore, loadMore, isFetchingMore } = usePagedList<Domain>({
    queryKey: ["domains", orgId, includeArchived, search],
    url: "/api/domains/",
    params: { organization: orgId, search, include_archived: includeArchived },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Domains" },
        ]}
        title="Domains"
        description="Registrar and expiry tracking."
        actions={
          <>
            <ImpexButtons module="domains" organization={Number(orgId)} />
            <button className="btn-primary" onClick={() => setCreating(true)}>Track domain</button>
          </>
        }
      />
      <ListFilterBar
        search={search}
        onSearch={setSearch}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        shown={domains.length}
        total={total}
        placeholder="Search domain or registrar…"
      />
      <div className="space-y-2 md:hidden">
        {domains.map((d) => (
          <Link key={d.id} to={`/organizations/${orgId}/domains/${d.id}`} className={`card block p-3 ${d.archived ? "opacity-60" : ""}`}>
            <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-mono text-sm font-medium">{d.domain}</div><div className="truncate text-xs text-ink-muted">{d.registrar || "No registrar"}</div></div><ExpiryBadge status={d.expiry_status} /></div>
            <div className="mt-2 text-[11px] text-ink-faint">Expires {d.expiration_date || "—"}</div>
          </Link>
        ))}
        {domains.length === 0 && <div className="card px-4 py-10 text-center text-sm text-ink-faint">{search || includeArchived ? "No domains match your filter." : "No domains tracked."}</div>}
        <div className="card"><LoadMore shown={domains.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} /></div>
      </div>

      <div className="card table-wrap hidden md:block">
        <table className="table">
          <thead>
            <tr><th>Domain</th><th>Registrar</th><th>Expires</th><th>Status</th><th>Auto-renew</th><th>Lock</th></tr>
          </thead>
          <tbody>
            {domains.map((d) => (
              <tr key={d.id} className={d.archived ? "row-archived" : undefined}>
                <td>
                  <Link to={`/organizations/${orgId}/domains/${d.id}`} className="font-medium font-mono text-primary-600 hover:underline">
                    {d.domain}
                  </Link>
                  {d.archived && <span className="ml-2"><ArchivedBadge /></span>}
                </td>
                <td className="text-ink-muted">{d.registrar || "—"}</td>
                <td className="text-ink-muted">{d.expiration_date || "—"}</td>
                <td><ExpiryBadge status={d.expiry_status} /></td>
                <td>{d.auto_renew ? <Check className="h-4 w-4 text-success-fg" /> : "—"}</td>
                <td>{d.lock_enabled ? <Check className="h-4 w-4 text-success-fg" /> : "—"}</td>
              </tr>
            ))}
            {domains.length === 0 && (
              <tr><td colSpan={6} className="py-10 text-center text-ink-faint">
                {search || includeArchived ? (
                  "No domains match your filter."
                ) : (
                  <div className="space-y-3">
                    <p>No domains tracked.</p>
                    <button className="btn-primary text-xs hidden md:inline-flex" onClick={() => setCreating(true)}>Track domain</button>
                  </div>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
        <LoadMore shown={domains.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} />
      </div>

      <DomainFormDrawer
        open={creating}
        editing={null}
        organization={Number(orgId)}
        onClose={() => setCreating(false)}
      />
    </div>
  );
}

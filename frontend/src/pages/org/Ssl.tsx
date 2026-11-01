import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { SslCertificate } from "../../lib/api";
import { usePagedList } from "../../lib/usePagedList";
import { ImpexButtons } from "../../components/ImpexButtons";
import { ArchivedBadge, ExpiryBadge, LoadMore, PageHeader } from "../../components/ui";
import { ListFilterBar, useListFilter } from "../../components/ListFilter";
import { SslFormDrawer } from "../../components/ItemForms";

export function SslPage() {
  const { orgId } = useParams();
  const [creating, setCreating] = useState(false);
  const { search, setSearch, includeArchived, setIncludeArchived } = useListFilter();

  const { items: certs, total, hasMore, loadMore, isFetchingMore } = usePagedList<SslCertificate>({
    queryKey: ["ssl", orgId, includeArchived, search],
    url: "/api/ssl-certificates/",
    params: { organization: orgId, search, include_archived: includeArchived },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "SSL Certificates" },
        ]}
        title="SSL Certificates"
        description="Certificate expiry tracking."
        actions={
          <>
            <ImpexButtons module="ssl-certificates" organization={Number(orgId)} />
            <button className="btn-primary" onClick={() => setCreating(true)}>Track certificate</button>
          </>
        }
      />
      <ListFilterBar
        search={search}
        onSearch={setSearch}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        shown={certs.length}
        total={total}
        placeholder="Search common name or issuer…"
      />
      <div className="space-y-2 md:hidden">
        {certs.map((c) => (
          <Link key={c.id} to={`/organizations/${orgId}/ssl/${c.id}`} className={`card block p-3 ${c.archived ? "opacity-60" : ""}`}>
            <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-mono text-sm font-medium">{c.common_name}</div><div className="truncate text-xs text-ink-muted">{c.issuer || "Unknown issuer"}</div></div><ExpiryBadge status={c.expiry_status} /></div>
            <div className="mt-2 text-[11px] text-ink-faint">Expires {c.expiration_date || "—"}</div>
          </Link>
        ))}
        {certs.length === 0 && <div className="card px-4 py-10 text-center text-sm text-ink-faint">{search || includeArchived ? "No certificates match your filter." : "No certificates tracked."}</div>}
        <div className="card"><LoadMore shown={certs.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} /></div>
      </div>

      <div className="card table-wrap hidden md:block">
        <table className="table">
          <thead>
            <tr><th>Common name</th><th>Issuer</th><th>Expires</th><th>Status</th></tr>
          </thead>
          <tbody>
            {certs.map((c) => (
              <tr key={c.id} className={c.archived ? "row-archived" : undefined}>
                <td>
                  <Link to={`/organizations/${orgId}/ssl/${c.id}`} className="font-medium font-mono text-primary-600 hover:underline">
                    {c.common_name}
                  </Link>
                  {c.archived && <span className="ml-2"><ArchivedBadge /></span>}
                </td>
                <td className="text-ink-muted">{c.issuer || "—"}</td>
                <td className="text-ink-muted">{c.expiration_date || "—"}</td>
                <td><ExpiryBadge status={c.expiry_status} /></td>
              </tr>
            ))}
            {certs.length === 0 && (
              <tr><td colSpan={4} className="py-10 text-center text-ink-faint">
                {search || includeArchived ? (
                  "No certificates match your filter."
                ) : (
                  <div className="space-y-3">
                    <p>No certificates tracked.</p>
                    <button className="btn-primary text-xs hidden md:inline-flex" onClick={() => setCreating(true)}>Track certificate</button>
                  </div>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
        <LoadMore shown={certs.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} />
      </div>

      <SslFormDrawer
        open={creating}
        editing={null}
        organization={Number(orgId)}
        onClose={() => setCreating(false)}
      />
    </div>
  );
}

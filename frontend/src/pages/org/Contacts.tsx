import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Contact } from "../../lib/api";
import { usePagedList } from "../../lib/usePagedList";
import { ImpexButtons } from "../../components/ImpexButtons";
import { ArchivedBadge, LoadMore, PageHeader } from "../../components/ui";
import { ListFilterBar, useListFilter } from "../../components/ListFilter";
import { ContactFormDrawer } from "../../components/ItemForms";

export function ContactsPage() {
  const { orgId } = useParams();
  const [creating, setCreating] = useState(false);
  const [importantOnly, setImportantOnly] = useState(false);
  const { search, setSearch, includeArchived, setIncludeArchived } = useListFilter();

  const { items: list, total, hasMore, loadMore, isFetchingMore } = usePagedList<Contact>({
    queryKey: ["contacts", orgId, search, includeArchived, importantOnly],
    url: "/api/contacts/",
    params: {
      organization: orgId,
      search,
      include_archived: includeArchived,
      important: importantOnly,
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Contacts" },
        ]}
        title="Contacts"
        description="People at this organization."
        actions={
          <>
            <ImpexButtons module="contacts" organization={Number(orgId)} />
            <button className="btn-primary" onClick={() => setCreating(true)}>New contact</button>
          </>
        }
      />
      <ListFilterBar
        search={search}
        onSearch={setSearch}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        shown={list.length}
        total={total}
        placeholder="Search name or email…"
      >
        <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-ink-muted">
          <input type="checkbox" checked={importantOnly} onChange={(e) => setImportantOnly(e.target.checked)} />
          Important only
        </label>
      </ListFilterBar>
      <div className="space-y-2 md:hidden">
        {list.map((c) => (
          <Link key={c.id} to={`/organizations/${orgId}/contacts/${c.id}`} className={`card block p-3 ${c.archived ? "opacity-60" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><div className="truncate text-sm font-medium">{c.full_name}</div><div className="truncate text-xs text-ink-muted">{c.title || "Contact"}</div></div>
              {c.is_important && <span className="badge-warning">Primary</span>}
            </div>
            <div className="mt-2 truncate text-[11px] text-ink-faint">{c.email || c.phone || c.mobile || "No contact details"}</div>
          </Link>
        ))}
        {list.length === 0 && <div className="card px-4 py-10 text-center text-sm text-ink-faint">{search || includeArchived || importantOnly ? "No contacts match your filter." : "No contacts yet."}</div>}
        <div className="card"><LoadMore shown={list.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} /></div>
      </div>

      <div className="card table-wrap hidden md:block">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>Title</th><th>Email</th><th>Phone</th></tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} className={c.archived ? "row-archived" : undefined}>
                <td>
                  <Link to={`/organizations/${orgId}/contacts/${c.id}`} className="font-medium text-primary-600 hover:underline">
                    {c.full_name}
                  </Link>
                  {c.is_important && <span className="badge-warning ml-2">important</span>}
                  {c.archived && <span className="ml-2"><ArchivedBadge /></span>}
                </td>
                <td className="text-ink-muted">{c.title || "—"}</td>
                <td>{c.email ? <a className="text-primary-600 hover:underline" href={`mailto:${c.email}`} onClick={(e) => e.stopPropagation()}>{c.email}</a> : "—"}</td>
                <td className="font-mono text-xs text-ink-muted">{c.phone || c.mobile || "—"}</td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr><td colSpan={4} className="py-10 text-center text-ink-faint">
                {search || includeArchived || importantOnly ? (
                  "No contacts match your filter."
                ) : (
                  <div className="space-y-3">
                    <p>No contacts yet.</p>
                    <button className="btn-primary text-xs hidden md:inline-flex" onClick={() => setCreating(true)}>New contact</button>
                  </div>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
        <LoadMore shown={list.length} total={total} hasMore={hasMore} onLoadMore={loadMore} busy={isFetchingMore} />
      </div>

      <ContactFormDrawer
        open={creating}
        editing={null}
        organization={Number(orgId)}
        onClose={() => setCreating(false)}
      />
    </div>
  );
}

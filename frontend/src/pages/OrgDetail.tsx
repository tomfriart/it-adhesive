import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, OrgHome, Organization } from "../lib/api";
import { useToast } from "../lib/toast";
import { FavoriteStar } from "../components/OrgBits";
import { PageHeader } from "../components/ui";
import { RevisionsPanel } from "../components/Revisions";
import { ClipboardList, Eye, FileText, Globe, KeyRound, Lock, MapPin, Monitor, NotebookPen, Package, Puzzle, ScrollText, TrendingUp, User } from "lucide-react";

const MODULES = [
  { key: "configurations", label: "Configurations", icon: Monitor },
  { key: "contacts", label: "Contacts", icon: User },
  { key: "documents", label: "Documents", icon: FileText },
  { key: "assets", label: "Flexible assets", icon: Package },
  { key: "asset-types", label: "Asset types", icon: Puzzle },
  { key: "domains", label: "Domains", icon: Globe },
  { key: "ssl", label: "SSL", icon: Lock },
  { key: "templates", label: "Templates", icon: ScrollText },
  { key: "passwords", label: "Passwords", icon: KeyRound },
  { key: "locations", label: "Locations", icon: MapPin },
  { key: "reports", label: "Reports", icon: TrendingUp },
  { key: "checklists", label: "Checklists", icon: ClipboardList },
];

export function OrgDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();

  const { data: org, isLoading } = useQuery({
    queryKey: ["org", id],
    queryFn: () => api<Organization>(`/api/organizations/${id}/`),
  });
  const { data: home } = useQuery({
    queryKey: ["org-home", id],
    queryFn: () => api<OrgHome>(`/api/organizations/${id}/home/`),
  });
  const [quickNotes, setQuickNotes] = useState<string | null>(null);

  useEffect(() => {
    if (home) setQuickNotes(home.quick_notes || "");
  }, [home]);

  const saveQuickNotes = useMutation({
    mutationFn: (v: string) => api(`/api/organizations/${id}/home/`, { method: "PATCH", json: { quick_notes: v } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org-home", id] });
      toast.push("Quick notes saved", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to save", "error"),
  });

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!org) return <div className="text-ink-muted">Organization not found.</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: "Organization", to: `/organizations` }, { label: org.name }]}
        title={
          <span className="flex items-center gap-2">
            <FavoriteStar org={org} />
            {org.name}
          </span>
        }
        description={<><span className="font-mono text-xs">{org.slug}</span> · {org.status}</>}

      />

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {MODULES.map((m) => (
          <Link
            key={m.key}
            to={`/organizations/${org.id}/${m.key}`}
            className="card flex items-center gap-3 p-3 transition-colors hover:bg-surface-hover"
          >
            <m.icon className="h-5 w-5 shrink-0 text-primary-600" />
            <span className="text-sm font-medium">{m.label}</span>
          </Link>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card p-4">
          <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><NotebookPen className="h-4 w-4" /> Quick Notes</h2>
          <textarea
            className="input min-h-[120px]"
            placeholder="Notes for this organization (visible to all users on this page)…"
            value={quickNotes ?? ""}
            onChange={(e) => setQuickNotes(e.target.value)}
            onBlur={(e) => {
              if ((home?.quick_notes || "") !== e.target.value) saveQuickNotes.mutate(e.target.value);
            }}
          />
        </div>
        <div className="card p-4">
          <h2 className="mb-2 text-sm font-semibold">Details</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-muted">Parent</dt>
              <dd>{org.parent_name ?? "—"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Contract start</dt>
              <dd>{org.contract_start ?? "—"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Contract end</dt>
              <dd>{org.contract_end ?? "—"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Notes</dt>
              <dd className="max-w-[60%] text-right">{org.notes || "—"}</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <HomePanel title="Recently Viewed By You">
          {(home?.recently_viewed || []).length === 0 ? (
            <EmptyRow />
          ) : (
            home!.recently_viewed.map((v) => (
              <Link key={v.id} to={v.path} className="flex items-center gap-2 text-sm text-primary-600 hover:underline">
                <Eye className="h-4 w-4 shrink-0" />
                <span className="truncate">{v.label}</span>
              </Link>
            ))
          )}
        </HomePanel>

        <HomePanel title="Important Contacts">
          {(home?.important_contacts || []).length === 0 ? (
            <EmptyRow />
          ) : (
            home!.important_contacts.map((c) => (
              <Link key={c.id} to={`/organizations/${org.id}/contacts/${c.id}`} className="flex items-center gap-2 text-sm">
                <User className="h-4 w-4 shrink-0 text-ink-muted" />
                <span className="min-w-0 flex-1 truncate">
                  <span className="text-primary-600 hover:underline">{c.name}</span>
                  {c.title && <span className="ml-2 text-xs text-ink-faint">{c.title}</span>}
                </span>
                <span className="shrink-0 text-xs text-ink-muted">{c.phone || c.email}</span>
              </Link>
            ))
          )}
        </HomePanel>

        <HomePanel title="Recently Updated">
          {(home?.recently_updated || []).length === 0 ? (
            <EmptyRow />
          ) : (
            home!.recently_updated.map((u, i) => {
              const to = u.kind === "document"
                ? `/organizations/${org.id}/documents/${u.id}`
                : u.kind === "configuration"
                  ? `/organizations/${org.id}/configurations/${u.id}`
                  : `/organizations/${org.id}/passwords/${u.id}`;
              return (
                <Link key={`${u.kind}-${u.id}-${i}`} to={to} className="flex items-center gap-2 text-sm">
                  {u.kind === "document" ? <FileText className="h-4 w-4 shrink-0 text-ink-muted" /> : u.kind === "configuration" ? <Monitor className="h-4 w-4 shrink-0 text-ink-muted" /> : <KeyRound className="h-4 w-4 shrink-0 text-ink-muted" />}
                  <span className="min-w-0 flex-1 truncate text-primary-600 hover:underline">{u.label}</span>
                  <span className="shrink-0 text-xs text-ink-faint">{new Date(u.updated_at).toLocaleDateString()}</span>
                </Link>
              );
            })
          )}
        </HomePanel>

        <HomePanel title="Popular Passwords">
          {(home?.popular_passwords || []).length === 0 ? (
            <EmptyRow />
          ) : (
            home!.popular_passwords.map((p) => (
              <Link key={p.id} to={`/organizations/${org.id}/passwords/${p.id}`} className="flex items-center gap-2 text-sm">
                <KeyRound className="h-4 w-4 shrink-0 text-ink-muted" />
                <span className="min-w-0 flex-1 truncate text-primary-600 hover:underline">{p.title}</span>
                {p.username && <span className="shrink-0 text-xs text-ink-faint">{p.username}</span>}
              </Link>
            ))
          )}
        </HomePanel>

        <HomePanel title="Upcoming Expirations">
          {(home?.upcoming_expirations || []).length === 0 ? (
            <EmptyRow />
          ) : (
            home!.upcoming_expirations.map((x, i) => {
              const to = x.kind === "domain"
                ? `/organizations/${org.id}/domains/${x.id}`
                : `/organizations/${org.id}/ssl/${x.id}`;
              return (
                <Link key={`${x.kind}-${x.id}-${i}`} to={to} className="flex items-center gap-2 text-sm">
                  {x.kind === "domain" ? <Globe className="h-4 w-4 shrink-0 text-ink-muted" /> : <Lock className="h-4 w-4 shrink-0 text-ink-muted" />}
                  <span className="min-w-0 flex-1 truncate text-primary-600 hover:underline">{x.label}</span>
                  <span className="shrink-0 text-xs text-ink-muted">{x.expires}</span>
                </Link>
              );
            })
          )}
        </HomePanel>

        <HomePanel title="Locations">
          {(home?.locations || []).length === 0 ? (
            <EmptyRow />
          ) : (
            home!.locations.map((l) => (
              <Link key={l.id} to={`/organizations/${org.id}/locations/${l.id}`} className="flex items-center gap-2 text-sm">
                <MapPin className="h-4 w-4 shrink-0 text-ink-muted" />
                <span className="min-w-0 flex-1 truncate text-primary-600 hover:underline">{l.name}</span>
                {l.city && <span className="shrink-0 text-xs text-ink-faint">{l.city}</span>}
              </Link>
            ))
          )}
        </HomePanel>
      </div>

      <div className="max-w-3xl card p-4">
        <RevisionsPanel
          contentType="core.organization"
          objectId={Number(id)}
          onRestored={() => qc.invalidateQueries({ queryKey: ["org", id] })}
        />
      </div>

    </div>
  );
}

function HomePanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card p-4">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

function EmptyRow() {
  return <div className="text-sm text-ink-faint">Nothing to show.</div>;
}

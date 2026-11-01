import { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, asList, Organization } from "../lib/api";
import { useToast } from "../lib/toast";
import { useAuth } from "../lib/auth";
import { FavoriteStar } from "../components/OrgBits";
import { ArchivedBadge, PageHeader } from "../components/ui";
import { OrgLogo } from "../components/Shell";
import { ArrowRight, Star } from "lucide-react";

export function OrganizationsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = user?.capabilities.includes("*") || user?.capabilities.includes("admin.settings");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [creating, setCreating] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["orgs", includeArchived],
    queryFn: () =>
      api<Organization[]>(`/api/organizations/${includeArchived ? "?include_archived=true" : ""}`),
  });
  const orgs = asList(data);
  const favorites = orgs.filter((o) => o.favorited);

  const create = useMutation({
    mutationFn: () => api<Organization>("/api/organizations/", { method: "POST", json: { name, slug } }),
    onSuccess: (org) => {
      qc.invalidateQueries({ queryKey: ["orgs"] });
      toast.push(`Organization “${org.name}” created`, "success");
      setName("");
      setSlug("");
      setCreating(false);
    },
    onError: (err: any) => toast.push(err.detail || "Failed to create", "error"),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  const autoSlug = (v: string) =>
    v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Organizations"
        description="Clients and internal departments you document."
        actions={
          <div className="flex items-center gap-3">
            {isAdmin && (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-muted select-none">
                <input
                  type="checkbox"
                  checked={includeArchived}
                  onChange={(e) => setIncludeArchived(e.target.checked)}
                />
                Include archived
              </label>
            )}
            <button className="btn-primary" onClick={() => setCreating((c) => !c)}>
              {creating ? "Cancel" : "New organization"}
            </button>
          </div>
        }
      />

      {creating && (
        <form onSubmit={onSubmit} className="card flex flex-wrap items-end gap-3 p-4">
          <div className="min-w-52">
            <label className="label">Name</label>
            <input
              className="input"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!slug || slug === autoSlug(name)) setSlug(autoSlug(e.target.value));
              }}
              required
              autoFocus
            />
          </div>
          <div className="min-w-48">
            <label className="label">Slug</label>
            <input className="input font-mono text-xs" value={slug} onChange={(e) => setSlug(e.target.value)} required />
          </div>
          <button className="btn-primary" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create"}
          </button>
        </form>
      )}

      {favorites.length > 0 && (
        <div>
          <h2 className="mb-2 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint"><Star className="h-3.5 w-3.5 fill-current" /> Favorites</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {favorites.map((org) => (
              <OrgCard key={`fav-${org.id}`} org={org} />
            ))}
          </div>
        </div>
      )}

      <div>
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">All Organizations</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {isLoading && <div className="col-span-full py-8 text-center text-ink-faint">Loading…</div>}
          {orgs.map((org) => (
            <OrgCard key={org.id} org={org} />
          ))}
          {!isLoading && orgs.length === 0 && (
            <div className="col-span-full py-10 text-center text-ink-faint">
              No organizations yet — create your first client.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function OrgCard({ org }: { org: Organization }) {
  const archived = org.status === "archived";
  return (
    <div
      className={`org-tile relative overflow-hidden rounded-2xl border border-surface-border p-4 ${
        archived ? "opacity-60" : ""
      }`}
    >
      {/* Full-card hit target; the favorite control sits above it. */}
      <Link
        to={`/organizations/${org.id}`}
        className="absolute inset-0 z-0 rounded-2xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
        aria-label={`Open ${org.name}`}
      />
      <div className="pointer-events-none relative z-10 flex items-start gap-3 pr-8">
        <OrgLogo orgId={org.id} name={org.name} hasLogo={org.has_logo} size={11} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="block truncate text-[15px] font-semibold tracking-tight text-ink">{org.name}</span>
            {archived && <ArchivedBadge />}
          </div>
          <div className="mt-0.5 truncate text-[11.5px] text-ink-muted">{org.slug}</div>
        </div>
      </div>
      <div className="pointer-events-none relative z-10 mt-4 flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-faint">
          Open workspace
        </span>
        <span className="org-tile-arrow flex h-7 w-7 items-center justify-center rounded-full">
          <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="absolute right-3 top-3 z-20">
        <FavoriteStar org={org} />
      </div>
    </div>
  );
}

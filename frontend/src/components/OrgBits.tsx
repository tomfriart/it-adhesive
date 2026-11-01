import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import { FileText, Globe, KeyRound, Lock, MapPin, Monitor, Package, Star, User } from "lucide-react";
import { api, asList, Organization, RelatedItem, VaultItem } from "../lib/api";
import { useToast } from "../lib/toast";
import { OrgLogo } from "./Shell";

export function FavoriteStar({ org }: { org: { id: number; name: string; has_logo?: boolean; favorited?: boolean } }) {
  const qc = useQueryClient();
  const toast = useToast();

  const toggle = useMutation({
    mutationFn: () => api<{ favorited: boolean }>("/api/favorites/", { method: "POST", json: { organization: org.id } }),
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ["favorites"] });
      qc.invalidateQueries({ queryKey: ["orgs"] });
      qc.invalidateQueries({ queryKey: ["org", String(org.id)] });
      toast.push(d.favorited ? "Added to favorites" : "Removed from favorites", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed", "error"),
  });

  return (
    <button
      className={`flex items-center justify-center rounded p-1 transition-colors ${
        org.favorited ? "text-amber-500" : "text-ink-faint hover:text-amber-500"
      }`}
      title={org.favorited ? "Remove from favorites" : "Add to favorites"}
      aria-pressed={!!org.favorited}
      onClick={() => toggle.mutate()}
      disabled={toggle.isPending}
    >
      <Star className={`h-4 w-4 ${org.favorited ? "fill-current" : ""}`} />
    </button>
  );
}

export function OrgLogoUpload({ org }: { org: Organization }) {
  const qc = useQueryClient();
  const toast = useToast();

  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return fetch(`/api/organizations/${org.id}/logo/`, {
        method: "PUT",
        credentials: "include",
        headers: { "X-CSRFToken": getCsrf() },
        body: fd,
      }).then(async (r) => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          const msg = body.detail || (typeof body.file === "string" ? body.file : body.file?.[0]) || "Upload failed";
          throw new Error(msg);
        }
        return r.json();
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org", String(org.id)] });
      qc.invalidateQueries({ queryKey: ["orgs"] });
      qc.invalidateQueries({ queryKey: ["favorites"] });
      toast.push("Logo updated", "success");
    },
    onError: (e: Error) => toast.push(e.message || "Upload failed", "error"),
  });

  const remove = useMutation({
    mutationFn: () => fetch(`/api/organizations/${org.id}/logo/`, { method: "DELETE", credentials: "include", headers: { "X-CSRFToken": getCsrf() } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org", String(org.id)] });
      qc.invalidateQueries({ queryKey: ["orgs"] });
      qc.invalidateQueries({ queryKey: ["favorites"] });
      toast.push("Logo removed", "success");
    },
    onError: () => toast.push("Remove failed", "error"),
  });

  return (
    <div className="flex items-center gap-3">
      <OrgLogo orgId={org.id} name={org.name} hasLogo={org.has_logo} size={12} />
      <div className="space-y-1">
        <label className="btn-secondary inline-block cursor-pointer py-1 text-xs">
          {upload.isPending ? "Uploading…" : "Upload logo"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }}
          />
        </label>
        {org.has_logo && (
          <button className="block text-xs text-danger-fg hover:underline" onClick={() => remove.mutate()}>
            Remove
          </button>
        )}
        <p className="text-[11px] text-ink-faint">PNG/JPEG/WebP/SVG, max 2 MB.</p>
      </div>
    </div>
  );
}

function getCsrf(): string {
  return document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "";
}

/** Linked items panel: everything linked to an object, grouped by category. */
const LINK_CATEGORIES: {
  type: string;
  label: string;
  icon: LucideIcon;
  path: (id: number, org: number) => string;
}[] = [
  { type: "vaultitem", label: "Passwords", icon: KeyRound, path: (id, org) => `/organizations/${org}/passwords/${id}` },
  { type: "document", label: "Documents", icon: FileText, path: (id, org) => `/organizations/${org}/documents/${id}` },
  { type: "configuration", label: "Configurations", icon: Monitor, path: (id, org) => `/organizations/${org}/configurations/${id}` },
  { type: "contact", label: "Contacts", icon: User, path: (id, org) => `/organizations/${org}/contacts/${id}` },
  { type: "domain", label: "Domains", icon: Globe, path: (id, org) => `/organizations/${org}/domains/${id}` },
  { type: "sslcertificate", label: "SSL certificates", icon: Lock, path: (id, org) => `/organizations/${org}/ssl/${id}` },
  { type: "location", label: "Locations", icon: MapPin, path: (id, org) => `/organizations/${org}/locations/${id}` },
  { type: "flexibleasset", label: "Assets", icon: Package, path: (id, org) => `/organizations/${org}/assets/${id}` },
];

export function LinkedItems({ contentType, objectId, organization }: {
  contentType: string;
  objectId: number;
  organization: number;
}) {
  const { data: rels } = useQuery({
    queryKey: ["related-items", contentType, objectId],
    queryFn: () => api<RelatedItem[]>(`/api/related-items/?content_type=${contentType}&object_id=${objectId}`),
  });

  // Direct password links (vault FK on documents/configurations) merge into the Passwords category.
  const vaultFilter =
    contentType === "assets.document" ? `document=${objectId}`
    : contentType === "assets.configuration" ? `configuration=${objectId}`
    : null;
  const { data: vaultRaw } = useQuery({
    queryKey: ["vault-linked", vaultFilter],
    queryFn: () => api<VaultItem[]>(`/api/vault/items/?organization=${organization}&${vaultFilter}`),
    enabled: !!vaultFilter,
  });

  const items = useMemo(() => {
    const out: { key: string; type: string; id: number; label: string; sub?: string }[] = [];
    const seen = new Set<string>();
    const selfModel = contentType.includes(".") ? contentType.split(".")[1] : contentType;
    for (const r of rels || []) {
      const fromIsSelf = r.from_type === selfModel && r.from_object_id === objectId;
      const o = fromIsSelf
        ? { type: r.to_type, id: r.to_object_id, label: r.to_label }
        : { type: r.from_type, id: r.from_object_id, label: r.from_label };
      const key = `${o.type}:${o.id}`;
      if (o.id === objectId && o.type === selfModel) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, type: o.type, id: o.id, label: o.label || "(deleted)" });
    }
    const vaultList = asList(vaultRaw);
    for (const v of vaultList) {
      const key = `vaultitem:${v.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, type: "vaultitem", id: v.id, label: v.title, sub: v.username });
    }
    return out;
  }, [rels, vaultRaw, contentType, objectId]);

  const groups = LINK_CATEGORIES
    .map((c) => ({ ...c, rows: items.filter((i) => i.type === c.type) }))
    .filter((g) => g.rows.length > 0);

  // Nothing linked → no panel at all (matches "show whenever anything is linked").
  if (items.length === 0) return null;

  return (
    <div className="card p-4">
      <h2 className="mb-2 text-sm font-semibold">Linked items</h2>
      <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.type}>
              <div className="mb-1 text-xs font-medium text-ink-muted">{g.label}</div>
              <ul className="divide-y divide-surface-border">
                {g.rows.map((i) => (
                  <li key={i.key} className="flex items-center justify-between px-1 py-2 text-sm">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <g.icon className="h-4 w-4 shrink-0 text-ink-muted" />
                      <Link className="truncate text-primary-600 hover:underline" to={g.path(i.id, organization)}>
                        {i.label}
                      </Link>
                    </span>
                    {i.sub && <span className="ml-2 shrink-0 text-xs text-ink-faint">{i.sub}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </div>
    </div>
  );
}

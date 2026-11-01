import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api, Contact, Domain, FlexibleAsset, FlexibleAssetType, Location, SslCertificate, useRecordView } from "../../lib/api";
import { ArchivedBadge, ExpiryBadge, PageHeader, useItemArchive } from "../../components/ui";
import { ItemFields, ItemLayout, NoteCard } from "../../components/ItemLayout";
import { AssetFormDrawer, ContactFormDrawer, DomainFormDrawer, LocationFormDrawer, SslFormDrawer } from "../../components/ItemForms";
import { LinkedItems } from "../../components/OrgBits";
import { RestoreRevisionConfirm, RevisionPreview, VersionHistoryCard, VersionPreviewActions, useRevisionHistory } from "../../components/Revisions";
import { Check } from "lucide-react";

export function ContactDetailPage() {
  const { orgId, id } = useParams();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const { data: item, isLoading } = useQuery({
    queryKey: ["contact", id],
    queryFn: () => api<Contact>(`/api/contacts/${id}/`),
  });

  useRecordView({
    organization: item?.organization,
    content_type: "assets.contact",
    object_id: item?.id,
    label: item?.full_name || "",
    path: `/organizations/${orgId}/contacts/${id}`,
  });

  const hist = useRevisionHistory({
    contentType: "assets.contact",
    objectId: item?.id ?? null,
    organization: item?.organization ?? 0,
    onRestored: () => qc.invalidateQueries({ queryKey: ["contact", id] }),
  });
  const arch = useItemArchive({
    endpoint: "/api/contacts",
    id: item?.id ?? null,
    archived: !!item?.archived,
    label: item?.full_name || "",
    queryKey: ["contact", id],
    listQueryKey: ["contacts", orgId],
  });

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!item) return <div className="text-ink-muted">Contact not found.</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Contacts", to: `/organizations/${orgId}/contacts` },
          { label: item.full_name },
        ]}
        title={
          <span className="flex items-center gap-3">
            {item.full_name}
            {hist.previewRev && <span className="badge-warning">Preview</span>}
            {item.archived && <ArchivedBadge />}
          </span>
        }
        description={item.title}
        actions={
          hist.previewRev ? (
            <VersionPreviewActions onRestore={() => hist.setRestoreConfirm(hist.previewRev)} onClose={hist.closePreview} />
          ) : (
            <>
              <button className="btn-primary text-xs" onClick={() => setEditing(true)}>Edit</button>
              {arch.button}
            </>
          )
        }
      />
      <ItemLayout
        rail={
          <>
            <LinkedItems contentType="assets.contact" objectId={item.id} organization={item.organization} />
            <VersionHistoryCard
              current={hist.current}
              revisions={hist.past}
              previewingId={hist.previewRev?.id ?? null}
              onPreview={hist.setPreviewRev}
              onShowCurrent={hist.closePreview}
            />
          </>
        }
      >
        {hist.previewRev ? (
          <RevisionPreview rev={hist.previewRev} />
        ) : (
          <div className="space-y-4">
            <ItemFields
              fields={[
                ["First name", item.first_name],
                ["Last name", item.last_name],
                ["Title", item.title],
                ["Email", item.email],
                ["Email 2", item.email_2],
                ["Phone", item.phone],
                ["Mobile", item.mobile],
                ["Location", item.location_name],
              ]}
            />
            <NoteCard notes={item.notes} />
          </div>
        )}
      </ItemLayout>
      <ContactFormDrawer
        open={editing}
        editing={item}
        organization={item.organization}
        onClose={() => setEditing(false)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ["contact", id] });
          qc.invalidateQueries({ queryKey: ["revisions", "assets.contact"] });
        }}
        hideArchive
      />
      {arch.dialog}
      <RestoreRevisionConfirm
        rev={hist.restoreConfirm}
        pending={hist.restore.isPending}
        onCancel={() => hist.setRestoreConfirm(null)}
        onConfirm={() => hist.restoreConfirm && hist.restore.mutate(hist.restoreConfirm.id)}
      />
    </div>
  );
}

export function DomainDetailPage() {
  const { orgId, id } = useParams();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const { data: item, isLoading } = useQuery({
    queryKey: ["domain", id],
    queryFn: () => api<Domain>(`/api/domains/${id}/`),
  });

  useRecordView({
    organization: item?.organization,
    content_type: "assets.domain",
    object_id: item?.id,
    label: item?.domain || "",
    path: `/organizations/${orgId}/domains/${id}`,
  });

  const hist = useRevisionHistory({
    contentType: "assets.domain",
    objectId: item?.id ?? null,
    organization: item?.organization ?? 0,
    onRestored: () => qc.invalidateQueries({ queryKey: ["domain", id] }),
  });
  const arch = useItemArchive({
    endpoint: "/api/domains",
    id: item?.id ?? null,
    archived: !!item?.archived,
    label: item?.domain || "",
    queryKey: ["domain", id],
    listQueryKey: ["domains", orgId],
  });

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!item) return <div className="text-ink-muted">Domain not found.</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Domains", to: `/organizations/${orgId}/domains` },
          { label: item.domain },
        ]}
        title={
          <span className="flex items-center gap-3 font-mono">
            {item.domain}
            {hist.previewRev && <span className="badge-warning">Preview</span>}
            {item.archived && <ArchivedBadge />}
          </span>
        }
        description={<ExpiryBadge status={item.expiry_status} />}
        actions={
          hist.previewRev ? (
            <VersionPreviewActions onRestore={() => hist.setRestoreConfirm(hist.previewRev)} onClose={hist.closePreview} />
          ) : (
            <>
              <button className="btn-primary text-xs" onClick={() => setEditing(true)}>Edit</button>
              {arch.button}
            </>
          )
        }
      />
      <ItemLayout
        rail={
          <>
            <LinkedItems contentType="assets.domain" objectId={item.id} organization={item.organization} />
            <VersionHistoryCard
              current={hist.current}
              revisions={hist.past}
              previewingId={hist.previewRev?.id ?? null}
              onPreview={hist.setPreviewRev}
              onShowCurrent={hist.closePreview}
            />
          </>
        }
      >
        {hist.previewRev ? (
          <RevisionPreview rev={hist.previewRev} />
        ) : (
          <div className="space-y-4">
            <ItemFields
              fields={[
                ["Registrar", item.registrar],
                ["Nameservers", item.register_nameserver],
                ["Expires", item.expiration_date],
                ["Auto-renew", item.auto_renew ? <Check className="h-4 w-4 text-success-fg" /> : "—"],
                ["Registrar lock", item.lock_enabled ? <Check className="h-4 w-4 text-success-fg" /> : "—"],
              ]}
            />
            <NoteCard notes={item.notes} />
          </div>
        )}
      </ItemLayout>
      <DomainFormDrawer
        open={editing}
        editing={item}
        organization={item.organization}
        onClose={() => setEditing(false)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ["domain", id] });
          qc.invalidateQueries({ queryKey: ["revisions", "assets.domain"] });
        }}
        hideArchive
      />
      {arch.dialog}
      <RestoreRevisionConfirm
        rev={hist.restoreConfirm}
        pending={hist.restore.isPending}
        onCancel={() => hist.setRestoreConfirm(null)}
        onConfirm={() => hist.restoreConfirm && hist.restore.mutate(hist.restoreConfirm.id)}
      />
    </div>
  );
}

export function SslDetailPage() {
  const { orgId, id } = useParams();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const { data: item, isLoading } = useQuery({
    queryKey: ["ssl", id],
    queryFn: () => api<SslCertificate>(`/api/ssl-certificates/${id}/`),
  });

  useRecordView({
    organization: item?.organization,
    content_type: "assets.sslcertificate",
    object_id: item?.id,
    label: item?.common_name || "",
    path: `/organizations/${orgId}/ssl/${id}`,
  });

  const hist = useRevisionHistory({
    contentType: "assets.sslcertificate",
    objectId: item?.id ?? null,
    organization: item?.organization ?? 0,
    onRestored: () => qc.invalidateQueries({ queryKey: ["ssl", id] }),
  });
  const arch = useItemArchive({
    endpoint: "/api/ssl-certificates",
    id: item?.id ?? null,
    archived: !!item?.archived,
    label: item?.common_name || "",
    queryKey: ["ssl", id],
    listQueryKey: ["ssl", orgId],
  });

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!item) return <div className="text-ink-muted">Certificate not found.</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "SSL Certificates", to: `/organizations/${orgId}/ssl` },
          { label: item.common_name },
        ]}
        title={
          <span className="flex items-center gap-3">
            {item.common_name}
            {hist.previewRev && <span className="badge-warning">Preview</span>}
            {item.archived && <ArchivedBadge />}
          </span>
        }
        description={<ExpiryBadge status={item.expiry_status} />}
        actions={
          hist.previewRev ? (
            <VersionPreviewActions onRestore={() => hist.setRestoreConfirm(hist.previewRev)} onClose={hist.closePreview} />
          ) : (
            <>
              <button className="btn-primary text-xs" onClick={() => setEditing(true)}>Edit</button>
              {arch.button}
            </>
          )
        }
      />
      <ItemLayout
        rail={
          <>
            <LinkedItems contentType="assets.sslcertificate" objectId={item.id} organization={item.organization} />
            <VersionHistoryCard
              current={hist.current}
              revisions={hist.past}
              previewingId={hist.previewRev?.id ?? null}
              onPreview={hist.setPreviewRev}
              onShowCurrent={hist.closePreview}
            />
          </>
        }
      >
        {hist.previewRev ? (
          <RevisionPreview rev={hist.previewRev} />
        ) : (
          <div className="space-y-4">
            <ItemFields
              fields={[
                ["Issuer", item.issuer],
                ["SANs", item.subject_alternative_names],
                ["Key size", item.key_size],
                ["Signature algorithm", item.signature_algorithm],
                ["Expires", item.expiration_date],
                ["Installed", item.installation_date],
              ]}
            />
            <NoteCard notes={item.notes} />
          </div>
        )}
      </ItemLayout>
      <SslFormDrawer
        open={editing}
        editing={item}
        organization={item.organization}
        onClose={() => setEditing(false)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ["ssl", id] });
          qc.invalidateQueries({ queryKey: ["revisions", "assets.sslcertificate"] });
        }}
        hideArchive
      />
      {arch.dialog}
      <RestoreRevisionConfirm
        rev={hist.restoreConfirm}
        pending={hist.restore.isPending}
        onCancel={() => hist.setRestoreConfirm(null)}
        onConfirm={() => hist.restoreConfirm && hist.restore.mutate(hist.restoreConfirm.id)}
      />
    </div>
  );
}

export function LocationDetailPage() {
  const { orgId, id } = useParams();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const { data: item, isLoading } = useQuery({
    queryKey: ["location", id],
    queryFn: () => api<Location>(`/api/locations/${id}/`),
  });

  useRecordView({
    organization: item?.organization,
    content_type: "core.location",
    object_id: item?.id,
    label: item?.name || "",
    path: `/organizations/${orgId}/locations/${id}`,
  });

  const hist = useRevisionHistory({
    contentType: "core.location",
    objectId: item?.id ?? null,
    organization: item?.organization ?? 0,
    onRestored: () => qc.invalidateQueries({ queryKey: ["location", id] }),
  });
  const arch = useItemArchive({
    endpoint: "/api/locations",
    id: item?.id ?? null,
    archived: !!item?.archived,
    label: item?.name || "",
    queryKey: ["location", id],
    listQueryKey: ["locations", orgId],
  });

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!item) return <div className="text-ink-muted">Location not found.</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Locations", to: `/organizations/${orgId}/locations` },
          { label: item.name },
        ]}
        title={
          <span className="flex items-center gap-3">
            {item.name}
            {hist.previewRev && <span className="badge-warning">Preview</span>}
            {item.archived && <ArchivedBadge />}
          </span>
        }
        description={item.city || item.address1}
        actions={
          hist.previewRev ? (
            <VersionPreviewActions onRestore={() => hist.setRestoreConfirm(hist.previewRev)} onClose={hist.closePreview} />
          ) : (
            <>
              <button className="btn-primary text-xs" onClick={() => setEditing(true)}>Edit</button>
              {arch.button}
            </>
          )
        }
      />
      <ItemLayout
        rail={
          <>
            <LinkedItems contentType="core.location" objectId={item.id} organization={item.organization} />
            <VersionHistoryCard
              current={hist.current}
              revisions={hist.past}
              previewingId={hist.previewRev?.id ?? null}
              onPreview={hist.setPreviewRev}
              onShowCurrent={hist.closePreview}
            />
          </>
        }
      >
        {hist.previewRev ? (
          <RevisionPreview rev={hist.previewRev} />
        ) : (
          <div className="space-y-4">
            <ItemFields
              fields={[
                ["Address", item.address1],
                ["Address 2", item.address2],
                ["City", item.city],
                ["State/Region", item.state],
                ["Postal code", item.postal_code],
                ["Country", item.country],
                ["Primary site", item.is_primary ? <Check className="h-4 w-4 text-success-fg" /> : "—"],
              ]}
            />
            <NoteCard notes={item.notes} />
          </div>
        )}
      </ItemLayout>
      <LocationFormDrawer
        open={editing}
        editing={item}
        organization={item.organization}
        onClose={() => setEditing(false)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ["location", id] });
          qc.invalidateQueries({ queryKey: ["revisions", "core.location"] });
        }}
        hideArchive
      />
      {arch.dialog}
      <RestoreRevisionConfirm
        rev={hist.restoreConfirm}
        pending={hist.restore.isPending}
        onCancel={() => hist.setRestoreConfirm(null)}
        onConfirm={() => hist.restoreConfirm && hist.restore.mutate(hist.restoreConfirm.id)}
      />
    </div>
  );
}

export function AssetDetailPage() {
  const { orgId, id } = useParams();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const { data: item, isLoading } = useQuery({
    queryKey: ["asset", id],
    queryFn: () => api<FlexibleAsset>(`/api/assets/${id}/`),
  });

  useRecordView({
    organization: item?.organization,
    content_type: "assets.flexibleasset",
    object_id: item?.id,
    label: item?.name || "",
    path: `/organizations/${orgId}/assets/${id}`,
  });

  const { data: types } = useQuery({
    queryKey: ["asset-types", orgId],
    queryFn: () => api<FlexibleAssetType[]>(`/api/asset-types/?organization=${orgId}`),
  });

  const hist = useRevisionHistory({
    contentType: "assets.flexibleasset",
    objectId: item?.id ?? null,
    organization: item?.organization ?? 0,
    onRestored: () => qc.invalidateQueries({ queryKey: ["asset", id] }),
  });
  const arch = useItemArchive({
    endpoint: "/api/assets",
    id: item?.id ?? null,
    archived: !!item?.archived,
    label: item?.name || "",
    queryKey: ["asset", id],
    listQueryKey: ["assets", orgId],
  });

  if (isLoading) return <div className="text-ink-muted">Loading…</div>;
  if (!item) return <div className="text-ink-muted">Asset not found.</div>;

  const valueFields: [string, React.ReactNode][] = Object.entries(item.values || {}).map(([k, v]) => [
    k,
    v == null || v === "" ? "" : String(v),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: "Organization", to: `/organizations/${orgId}` },
          { label: "Flexible Assets", to: `/organizations/${orgId}/assets` },
          { label: item.name },
        ]}
        title={
          <span className="flex items-center gap-3">
            {item.name}
            {hist.previewRev && <span className="badge-warning">Preview</span>}
            {item.archived && <ArchivedBadge />}
          </span>
        }
        description={item.asset_type_name}
        actions={
          hist.previewRev ? (
            <VersionPreviewActions onRestore={() => hist.setRestoreConfirm(hist.previewRev)} onClose={hist.closePreview} />
          ) : (
            <>
              <button className="btn-primary text-xs" onClick={() => setEditing(true)}>Edit</button>
              {arch.button}
            </>
          )
        }
      />
      <ItemLayout
        rail={
          <>
            <LinkedItems contentType="assets.flexibleasset" objectId={item.id} organization={item.organization} />
            <VersionHistoryCard
              current={hist.current}
              revisions={hist.past}
              previewingId={hist.previewRev?.id ?? null}
              onPreview={hist.setPreviewRev}
              onShowCurrent={hist.closePreview}
            />
          </>
        }
      >
        {hist.previewRev ? (
          <RevisionPreview rev={hist.previewRev} />
        ) : (
          <div className="space-y-4">
            <ItemFields
              fields={[["Type", item.asset_type_name], ["Location", item.location_name], ...valueFields]}
            />
            <NoteCard notes={item.notes} />
          </div>
        )}
      </ItemLayout>
      <AssetFormDrawer
        open={editing}
        editing={item}
        organization={item.organization}
        types={types || []}
        onClose={() => setEditing(false)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ["asset", id] });
          qc.invalidateQueries({ queryKey: ["revisions", "assets.flexibleasset"] });
        }}
        hideArchive
      />
      {arch.dialog}
      <RestoreRevisionConfirm
        rev={hist.restoreConfirm}
        pending={hist.restore.isPending}
        onCancel={() => hist.setRestoreConfirm(null)}
        onConfirm={() => hist.restoreConfirm && hist.restore.mutate(hist.restoreConfirm.id)}
      />
    </div>
  );
}

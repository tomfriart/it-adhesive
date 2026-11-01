import { FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, asList, Configuration, ConfigurationType, Contact, Domain, FlexibleAsset, FlexibleAssetField, FlexibleAssetType, Location, OsFamilyDef, OsVersion, SslCertificate, TypedField } from "../lib/api";
import { useToast } from "../lib/toast";
import { Drawer, Field, FormActions, useArchive, useConfirm } from "./ui";

/** Shared create/edit drawer behaviour: form state, save, archive toggle. */
function useItemForm<T extends { id: number; archived?: boolean }>({
  endpoint,
  queryKey,
  organization,
  editing,
  onClose,
  onSaved,
  buildJson,
}: {
  endpoint: string;
  queryKey: unknown[];
  organization: number;
  editing: T | null;
  onClose: () => void;
  onSaved?: () => void;
  buildJson: () => Record<string, unknown>;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { archive, unarchive } = useArchive(endpoint, queryKey);

  const save = useMutation({
    mutationFn: () => {
      const json = buildJson();
      return editing
        ? api<T>(`${endpoint}/${editing.id}/`, { method: "PATCH", json })
        : api<T>(`${endpoint}/`, { method: "POST", json: { organization, ...json } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey });
      qc.invalidateQueries({ queryKey: ["sidebar"] });
      toast.push(editing ? "Saved" : "Created", "success");
      onClose();
      onSaved?.();
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  const toggleArchive = () => {
    if (!editing) return;
    if (editing.archived) {
      unarchive.mutate(editing.id);
    } else {
      archive.mutate(editing.id);
    }
    onClose();
  };

  return { save, toggleArchive };
}

function FormShell({
  open,
  onClose,
  title,
  onSubmit,
  savePending,
  archived,
  onToggleArchive,
  hideArchive,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  onSubmit: () => void;
  savePending: boolean;
  archived?: boolean;
  onToggleArchive?: () => void;
  hideArchive?: boolean;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const { confirm, dialog } = useConfirm();
  return (
    <Drawer open={open} onClose={onClose} title={title} wide={wide}>
      <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>
        {children}
        <FormActions
          saving={savePending}
          archived={hideArchive ? undefined : archived}
          onToggleArchive={
            hideArchive || !onToggleArchive
              ? undefined
              : async () => {
                  if (await confirm({ title: "Archive item", message: "Archive this item? It will be hidden from lists until you show the archive.", confirmLabel: "Archive", danger: true })) {
                    onToggleArchive();
                  }
                }
          }
        />
      </form>
      {dialog}
    </Drawer>
  );
}

export function ContactFormDrawer({
  open, editing, organization, onClose, onSaved, hideArchive,
}: {
  open: boolean;
  editing: Contact | null;
  organization: number;
  onClose: () => void;
  onSaved?: () => void;
  hideArchive?: boolean;
}) {
  const [form, setForm] = useState(() => initial(editing, {
    first_name: "", last_name: "", title: "", email: "", email_2: "", phone: "", mobile: "", notes: "", is_important: false,
  }));
  const { save, toggleArchive } = useItemForm<Contact>({
    endpoint: "/api/contacts", queryKey: ["contacts", String(organization)], organization,
    editing, onClose, onSaved, buildJson: () => form,
  });
  return (
    <FormShell
      open={open} onClose={onClose} title={editing ? `Edit ${editing.full_name}` : "New contact"}
      onSubmit={() => save.mutate()} savePending={save.isPending}
      archived={editing?.archived} onToggleArchive={editing ? toggleArchive : undefined} hideArchive={hideArchive}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name *"><input className="input" value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} required autoFocus /></Field>
        <Field label="Last name"><input className="input" value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} /></Field>
      </div>
      <Field label="Title"><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Email"><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Email 2"><input className="input" type="email" value={form.email_2} onChange={(e) => setForm({ ...form, email_2: e.target.value })} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Phone"><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        <Field label="Mobile"><input className="input" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={!!form.is_important}
          onChange={(e) => setForm({ ...form, is_important: e.target.checked })}
        />
        Important contact
        <span className="text-xs text-ink-faint">— shown on the organization home page</span>
      </label>
      <Field label="Notes"><textarea className="input" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
    </FormShell>
  );
}

export function DomainFormDrawer({
  open, editing, organization, onClose, onSaved, hideArchive,
}: {
  open: boolean;
  editing: Domain | null;
  organization: number;
  onClose: () => void;
  onSaved?: () => void;
  hideArchive?: boolean;
}) {
  const [form, setForm] = useState(() => initial(editing, {
    domain: "", registrar: "", register_nameserver: "", expiration_date: "", auto_renew: false, lock_enabled: false, notes: "",
  }));
  const { save, toggleArchive } = useItemForm<Domain>({
    endpoint: "/api/domains", queryKey: ["domains", String(organization)], organization,
    editing, onClose, onSaved,
    buildJson: () => ({ ...form, expiration_date: form.expiration_date || null }),
  });
  return (
    <FormShell
      open={open} onClose={onClose} title={editing ? `Edit ${editing.domain}` : "Track domain"}
      onSubmit={() => save.mutate()} savePending={save.isPending}
      archived={editing?.archived} onToggleArchive={editing ? toggleArchive : undefined} hideArchive={hideArchive}
    >
      <Field label="Domain *"><input className="input font-mono text-xs" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} required autoFocus /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Registrar"><input className="input" value={form.registrar} onChange={(e) => setForm({ ...form, registrar: e.target.value })} /></Field>
        <Field label="Expiration date"><input className="input" type="date" value={form.expiration_date} onChange={(e) => setForm({ ...form, expiration_date: e.target.value })} /></Field>
      </div>
      <Field label="Nameservers"><input className="input text-xs" value={form.register_nameserver} onChange={(e) => setForm({ ...form, register_nameserver: e.target.value })} /></Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.auto_renew} onChange={(e) => setForm({ ...form, auto_renew: e.target.checked })} /> Auto-renew
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.lock_enabled} onChange={(e) => setForm({ ...form, lock_enabled: e.target.checked })} /> Registrar lock
      </label>
      <Field label="Notes"><textarea className="input" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
    </FormShell>
  );
}

export function SslFormDrawer({
  open, editing, organization, onClose, onSaved, hideArchive,
}: {
  open: boolean;
  editing: SslCertificate | null;
  organization: number;
  onClose: () => void;
  onSaved?: () => void;
  hideArchive?: boolean;
}) {
  const [form, setForm] = useState(() => initial(editing, {
    common_name: "", issuer: "", subject_alternative_names: "", key_size: "", signature_algorithm: "",
    expiration_date: "", installation_date: "", notes: "",
  }));
  const { save, toggleArchive } = useItemForm<SslCertificate>({
    endpoint: "/api/ssl-certificates", queryKey: ["ssl", String(organization)], organization,
    editing, onClose, onSaved,
    buildJson: () => ({ ...form, expiration_date: form.expiration_date || null, installation_date: form.installation_date || null }),
  });
  return (
    <FormShell
      open={open} onClose={onClose} title={editing ? `Edit ${editing.common_name}` : "Track certificate"}
      onSubmit={() => save.mutate()} savePending={save.isPending}
      archived={editing?.archived} onToggleArchive={editing ? toggleArchive : undefined} hideArchive={hideArchive}
    >
      <Field label="Common name *"><input className="input font-mono text-xs" value={form.common_name} onChange={(e) => setForm({ ...form, common_name: e.target.value })} required autoFocus /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Issuer"><input className="input" value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} /></Field>
        <Field label="Key size"><input className="input" value={form.key_size} onChange={(e) => setForm({ ...form, key_size: e.target.value })} /></Field>
      </div>
      <Field label="SANs (comma-separated)"><input className="input text-xs" value={form.subject_alternative_names} onChange={(e) => setForm({ ...form, subject_alternative_names: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Expiration date"><input className="input" type="date" value={form.expiration_date} onChange={(e) => setForm({ ...form, expiration_date: e.target.value })} /></Field>
        <Field label="Installation date"><input className="input" type="date" value={form.installation_date} onChange={(e) => setForm({ ...form, installation_date: e.target.value })} /></Field>
      </div>
      <Field label="Signature algorithm"><input className="input" value={form.signature_algorithm} onChange={(e) => setForm({ ...form, signature_algorithm: e.target.value })} /></Field>
      <Field label="Notes"><textarea className="input" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
    </FormShell>
  );
}

export function LocationFormDrawer({
  open, editing, organization, onClose, onSaved, hideArchive,
}: {
  open: boolean;
  editing: Location | null;
  organization: number;
  onClose: () => void;
  onSaved?: () => void;
  hideArchive?: boolean;
}) {
  const [form, setForm] = useState(() => initial(editing, {
    name: "", address1: "", address2: "", city: "", state: "", postal_code: "", country: "", notes: "",
  }));
  const { save, toggleArchive } = useItemForm<Location>({
    endpoint: "/api/locations", queryKey: ["locations", String(organization)], organization,
    editing, onClose, onSaved, buildJson: () => form,
  });
  return (
    <FormShell
      open={open} onClose={onClose} title={editing ? `Edit ${editing.name}` : "New location"}
      onSubmit={() => save.mutate()} savePending={save.isPending}
      archived={editing?.archived}
      onToggleArchive={editing ? toggleArchive : undefined}
      hideArchive={hideArchive}
    >
      <Field label="Name *"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus /></Field>
      <Field label="Address"><input className="input" value={form.address1} onChange={(e) => setForm({ ...form, address1: e.target.value })} /></Field>
      <Field label="Address 2"><input className="input" value={form.address2} onChange={(e) => setForm({ ...form, address2: e.target.value })} /></Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="City"><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
        <Field label="State/Region"><input className="input" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} /></Field>
        <Field label="Postal code"><input className="input" value={form.postal_code} onChange={(e) => setForm({ ...form, postal_code: e.target.value })} /></Field>
      </div>
      <Field label="Country"><input className="input" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} /></Field>
      <Field label="Notes"><textarea className="input" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
    </FormShell>
  );
}

export function ConfigurationFormDrawer({
  open, editing, organization, onClose, onSaved, hideArchive,
}: {
  open: boolean;
  editing: Configuration | null;
  organization: number;
  onClose: () => void;
  onSaved?: () => void;
  hideArchive?: boolean;
}) {
  const [form, setForm] = useState(() => initial(editing, {
    hostname: "", display_name: "", operating_system: "",
    os_family: "", os_version: "", os_notes: "",
    serial_number: "", asset_tag: "", model: "", manufacturer: "",
    position: "", installed_by: "", installed_at: "", purchased_by: "",
    purchase_date: "", warranty_expires: "",
    location: "", notes: "", configuration_type: "", status: "active", contact: "",
  }));
  const [addVersionOpen, setAddVersionOpen] = useState(false);
  const [newVersion, setNewVersion] = useState("");
  const qc = useQueryClient();
  const toast = useToast();
  const { data: types } = useQuery({
    queryKey: ["config-types", String(organization)],
    queryFn: () => api<ConfigurationType[]>(`/api/configuration-types/?organization=${organization}`),
    enabled: open,
  });
  const { data: locations } = useQuery({
    queryKey: ["locations-select", String(organization)],
    queryFn: () => api<Location[]>(`/api/locations/?organization=${organization}`),
    enabled: open,
  });
  const { data: contacts } = useQuery({
    queryKey: ["contacts-select", String(organization)],
    queryFn: () => api<Contact[]>(`/api/contacts/?organization=${organization}`),
    enabled: open,
  });
  const { data: families } = useQuery({
    queryKey: ["os-families"],
    queryFn: () => api<OsFamilyDef[]>("/api/os-families/"),
    enabled: open,
    staleTime: Infinity,
  });
  const { data: versions } = useQuery({
    queryKey: ["os-versions", String(organization), form.os_family],
    queryFn: () => api<OsVersion[]>(`/api/os-versions/?organization=${organization}&family=${form.os_family}`),
    enabled: open && !!form.os_family,
  });

  const groupedFamilies = useMemo(() => {
    const groups = new Map<string, OsFamilyDef[]>();
    for (const family of asList(families)) {
      if (!groups.has(family.group)) groups.set(family.group, []);
      groups.get(family.group)!.push(family);
    }
    return [...groups.entries()];
  }, [families]);

  const versionOptions = useMemo(() => {
    const list = asList(versions).map((v) => v.version);
    if (form.os_version && !list.includes(form.os_version)) list.push(form.os_version);
    return list;
  }, [versions, form.os_version]);

  const addVersion = useMutation({
    mutationFn: () =>
      api<OsVersion>("/api/os-versions/", {
        method: "POST",
        json: { organization, family: form.os_family, version: newVersion.trim() },
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["os-versions", String(organization), form.os_family] });
      setForm({ ...form, os_version: created.version });
      setNewVersion("");
      setAddVersionOpen(false);
      toast.push("Version added", "success");
    },
    onError: (e: any) => {
      const detail = e?.version?.[0] || e?.detail || "Failed to add version";
      toast.push(detail, "error");
    },
  });

  const { save, toggleArchive } = useItemForm<Configuration>({
    endpoint: "/api/configurations", queryKey: ["configs", String(organization)], organization,
    editing, onClose, onSaved,
    buildJson: () => ({
      ...form,
      operating_system: form.os_family ? "" : form.operating_system,
      installed_at: form.installed_at || null,
      configuration_type: form.configuration_type ? Number(form.configuration_type) : null,
      location: form.location ? Number(form.location) : null,
      contact: form.contact ? Number(form.contact) : null,
      purchase_date: form.purchase_date || null,
      warranty_expires: form.warranty_expires || null,
    }),
  });
  return (
    <FormShell
      open={open} onClose={onClose} title={editing ? `Edit ${editing.hostname}` : "New configuration"}
      onSubmit={() => save.mutate()} savePending={save.isPending} wide
      archived={editing?.archived} onToggleArchive={editing ? toggleArchive : undefined} hideArchive={hideArchive}
    >
      <Field label="Hostname *">
        <input className="input" value={form.hostname} onChange={(e) => setForm({ ...form, hostname: e.target.value })} required autoFocus />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Display name">
          <input className="input" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
        </Field>
        <Field label="Type">
          <select className="input" value={form.configuration_type} onChange={(e) => setForm({ ...form, configuration_type: e.target.value })}>
            <option value="">—</option>
            {(types || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status">
          <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="in_repair">In Repair</option>
            <option value="retired">Retired</option>
          </select>
        </Field>
        <Field label="Contact">
          <select className="input" value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })}>
            <option value="">— none —</option>
            {asList(contacts).map((c) => (
              <option key={c.id} value={c.id}>{c.full_name}</option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Operating system">
          <select
            className="input"
            value={form.os_family}
            onChange={(e) => {
              const family = e.target.value;
              setForm({ ...form, os_family: family, os_version: "", operating_system: family ? "" : form.operating_system });
              setAddVersionOpen(false);
              setNewVersion("");
            }}
          >
            <option value="">Other / not listed</option>
            {groupedFamilies.map(([group, items]) => (
              <optgroup key={group} label={group}>
                {items.map((f) => <option key={f.slug} value={f.slug}>{f.label}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>
        {form.os_family ? (
          <Field label="Version">
            <div className="flex gap-2">
              <select className="input" value={form.os_version} onChange={(e) => setForm({ ...form, os_version: e.target.value })}>
                <option value="">— none —</option>
                {versionOptions.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
              <button type="button" className="btn-secondary whitespace-nowrap text-xs" onClick={() => setAddVersionOpen((o) => !o)}>
                + Add
              </button>
            </div>
            {addVersionOpen && (
              <div className="mt-2 flex gap-2">
                <input
                  className="input"
                  placeholder="New version"
                  value={newVersion}
                  onChange={(e) => setNewVersion(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (newVersion.trim()) addVersion.mutate(); } }}
                />
                <button type="button" className="btn-primary text-xs" disabled={!newVersion.trim() || addVersion.isPending} onClick={() => addVersion.mutate()}>
                  Add
                </button>
                <button type="button" className="btn-secondary text-xs" onClick={() => { setAddVersionOpen(false); setNewVersion(""); }}>
                  Cancel
                </button>
              </div>
            )}
          </Field>
        ) : (
          <Field label="OS name">
            <input
              className="input"
              value={form.operating_system}
              onChange={(e) => setForm({ ...form, operating_system: e.target.value })}
              placeholder="e.g. Custom Linux"
            />
          </Field>
        )}
      </div>
      {!form.os_family && (
        <Field label="Version">
          <input className="input" value={form.os_version} onChange={(e) => setForm({ ...form, os_version: e.target.value })} placeholder="Optional" />
        </Field>
      )}
      <Field label="OS notes">
        <textarea className="input" rows={2} value={form.os_notes} onChange={(e) => setForm({ ...form, os_notes: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Serial number">
          <input className="input font-mono text-xs" value={form.serial_number} onChange={(e) => setForm({ ...form, serial_number: e.target.value })} />
        </Field>
        <Field label="Asset tag">
          <input className="input" value={form.asset_tag} onChange={(e) => setForm({ ...form, asset_tag: e.target.value })} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Model">
          <input className="input" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
        </Field>
        <Field label="Manufacturer">
          <input className="input" value={form.manufacturer} onChange={(e) => setForm({ ...form, manufacturer: e.target.value })} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Purchased">
          <input className="input" type="date" value={form.purchase_date} onChange={(e) => setForm({ ...form, purchase_date: e.target.value })} />
        </Field>
        <Field label="Expires">
          <input className="input" type="date" value={form.warranty_expires} onChange={(e) => setForm({ ...form, warranty_expires: e.target.value })} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Installed">
          <input className="input" type="date" value={form.installed_at} onChange={(e) => setForm({ ...form, installed_at: e.target.value })} />
        </Field>
        <Field label="Position">
          <input className="input" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} placeholder="e.g. Rack 2, U14" />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Purchased by">
          <input className="input" value={form.purchased_by} onChange={(e) => setForm({ ...form, purchased_by: e.target.value })} />
        </Field>
        <Field label="Installed by">
          <input className="input" value={form.installed_by} onChange={(e) => setForm({ ...form, installed_by: e.target.value })} />
        </Field>
      </div>
      <Field label="Location">
        <select className="input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })}>
          <option value="">— none —</option>
          {asList(locations).map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </select>
      </Field>
      <Field label="Notes">
        <textarea className="input" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </Field>
    </FormShell>
  );
}

export function AssetFormDrawer({
  open, editing, organization, types, onClose, onSaved, hideArchive,
}: {
  open: boolean;
  editing: FlexibleAsset | null;
  organization: number;
  types: FlexibleAssetType[];
  onClose: () => void;
  onSaved?: () => void;
  hideArchive?: boolean;
}) {
  const [form, setForm] = useState(() => ({
    asset_type: (editing?.asset_type ?? types[0]?.id ?? "") as number | "",
    name: editing?.name ?? "",
    values: Object.fromEntries(Object.entries(editing?.values ?? {}).map(([k, v]) => [k, v == null ? "" : String(v)])),
  }));
  const activeType = types.find((t) => t.id === Number(form.asset_type));

  const renderInput = (f: TypedField | FlexibleAssetField) => {
    const v = form.values[f.key] ?? "";
    const options = Array.isArray(f.options) ? f.options : (f as FlexibleAssetField).options_list ?? [];
    const common = { className: "input", value: v as string, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((s) => ({ ...s, values: { ...s.values, [f.key]: e.target.value } })) };
    if (f.field_type === "long_text") return <textarea {...common} rows={3} />;
    if (f.field_type === "boolean") {
      return (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v === "true"} onChange={(e) => setForm((s) => ({ ...s, values: { ...s.values, [f.key]: e.target.checked ? "true" : "false" } }))} /> Yes
        </label>
      );
    }
    if (f.field_type === "select") {
      return (
        <select {...common}>
          <option value="">—</option>
          {options.map((o: string) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    }
    const type = f.field_type === "date" ? "date" : f.field_type === "number" ? "number" : f.field_type === "email" ? "email" : f.field_type === "url" ? "url" : "text";
    return <input {...common} type={type} />;
  };

  const { save, toggleArchive } = useItemForm<FlexibleAsset>({
    endpoint: "/api/assets", queryKey: ["assets", String(organization)], organization,
    editing, onClose, onSaved,
    buildJson: () => ({ name: form.name, values: form.values, asset_type: Number(form.asset_type) }),
  });

  return (
    <FormShell
      open={open} onClose={onClose} title={editing ? `Edit ${editing.name}` : "New asset"}
      onSubmit={() => save.mutate()} savePending={save.isPending} wide
      archived={editing?.archived} onToggleArchive={editing ? toggleArchive : undefined} hideArchive={hideArchive}
    >
      {!editing && (
        <Field label="Type *">
          <select
            className="input"
            value={form.asset_type}
            onChange={(e) => setForm({ asset_type: Number(e.target.value), name: form.name, values: {} })}
            required
          >
            <option value="" disabled>Select a type…</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
      )}
      <Field label="Name *"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus /></Field>
      {activeType?.fields.map((f) => (
        <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
          {renderInput(f)}
          {f.help_text && <p className="mt-0.5 text-[11px] text-ink-faint">{f.help_text}</p>}
        </Field>
      ))}
    </FormShell>
  );
}

/** Prefill form state from an existing item (string-coerced for inputs). */
function initial<T extends object>(editing: T | null, empty: Record<string, any>): any {
  if (!editing) return { ...empty };
  const out: Record<string, any> = { ...empty };
  for (const k of Object.keys(empty)) {
    const v = (editing as any)[k];
    if (v == null) continue;
    out[k] = typeof empty[k] === "boolean" ? Boolean(v) : String(v);
  }
  return out;
}

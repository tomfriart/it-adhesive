import { FormEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { api, SidebarSection } from "../lib/api";
import { useToast } from "../lib/toast";
import { ICON_CHOICES, IconGlyph, SidebarIcon, resolveIcon } from "../lib/icons";
import { MODULE_REFS } from "../lib/modules";
import { PageHeader } from "../components/ui";
import { Drawer, Field, useConfirm } from "../components/ui";

export function SidebarAdminPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [newSection, setNewSection] = useState(false);
  const [sectionName, setSectionName] = useState("");
  const [addingTo, setAddingTo] = useState<number | null>(null);
  const [itemLabel, setItemLabel] = useState("");
  const [itemRef, setItemRef] = useState("");
  const [itemIcon, setItemIcon] = useState("");

  const { data: sections } = useQuery({
    queryKey: ["sidebar-admin"],
    queryFn: () => api<SidebarSection[]>("/api/sidebar-sections/"),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["sidebar-admin"] });
    qc.invalidateQueries({ queryKey: ["sidebar"] });
  };

  const err = (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error");

  const createSection = useMutation({
    mutationFn: () => api("/api/sidebar-sections/", { method: "POST", json: { name: sectionName, order: (sections || []).length } }),
    onSuccess: () => { invalidate(); setNewSection(false); setSectionName(""); toast.push("Section created", "success"); },
    onError: err,
  });

  const deleteSection = useMutation({
    mutationFn: (id: number) => api(`/api/sidebar-sections/${id}/`, { method: "DELETE" }),
    onSuccess: () => { invalidate(); toast.push("Section deleted", "success"); },
    onError: err,
  });

  const patchSection = useMutation({
    mutationFn: ({ id, ...rest }: { id: number; [k: string]: unknown }) => api(`/api/sidebar-sections/${id}/`, { method: "PATCH", json: rest }),
    onSuccess: invalidate,
    onError: err,
  });

  const patchItem = useMutation({
    mutationFn: ({ id, ...rest }: { id: number; [k: string]: unknown }) => api(`/api/sidebar-items/${id}/`, { method: "PATCH", json: rest }),
    onSuccess: invalidate,
    onError: err,
  });

  const deleteItem = useMutation({
    mutationFn: (id: number) => api(`/api/sidebar-items/${id}/`, { method: "DELETE" }),
    onSuccess: () => { invalidate(); toast.push("Item removed", "success"); },
    onError: err,
  });

  const createItem = useMutation({
    mutationFn: () =>
      api("/api/sidebar-items/", {
        method: "POST",
        json: {
          section: addingTo,
          label: itemLabel,
          item_type: "module",
          ref: itemRef || itemLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          icon: itemIcon,
          order: 99,
        },
      }),
    onSuccess: () => { invalidate(); setAddingTo(null); setItemLabel(""); setItemRef(""); setItemIcon(""); toast.push("Item added", "success"); },
    onError: err,
  });

  const moveItem = (items: { id: number; order: number }[], index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= items.length) return;
    patchItem.mutate({ id: items[index].id, order: items[target].order });
    patchItem.mutate({ id: items[target].id, order: items[index].order });
  };

  const moveSection = (list: SidebarSection[], index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= list.length) return;
    patchSection.mutate({ id: list[index].id, order: list[target].order });
    patchSection.mutate({ id: list[target].id, order: list[index].order });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title="Sidebar customization"
        description="Rename, reorder, hide, add, or remove sidebar sections and items."
        actions={<button className="btn-primary" onClick={() => setNewSection(true)}>New section</button>}
      />

      {(sections || []).map((s, si) => (
        <div key={s.id} className="card">
          <div className="flex items-center gap-3 border-b border-surface-border px-4 py-2.5">
            <div className="flex flex-col items-center">
              <button className="flex h-4 w-4 items-center justify-center text-ink-faint hover:text-ink disabled:opacity-30" onClick={() => moveSection(sections || [], si, -1)} disabled={si === 0} aria-label="Move section up"><ChevronUp className="h-3 w-3" /></button>
              <button className="flex h-4 w-4 items-center justify-center text-ink-faint hover:text-ink disabled:opacity-30" onClick={() => moveSection(sections || [], si, 1)} disabled={si === (sections || []).length - 1} aria-label="Move section down"><ChevronDown className="h-3 w-3" /></button>
            </div>
            <input
              className="input min-w-0 flex-1 py-0.5 text-sm font-semibold"
              defaultValue={s.name}
              onBlur={(e) => e.target.value !== s.name && patchSection.mutate({ id: s.id, name: e.target.value })}
            />
            <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-ink-muted">
              <input
                type="checkbox"
                checked={s.visible}
                onChange={(e) => patchSection.mutate({ id: s.id, visible: e.target.checked })}
              />
              visible
            </label>
            <button className="shrink-0 whitespace-nowrap text-xs text-primary-600 hover:underline" onClick={() => setAddingTo(s.id)}>+ item</button>
            <button
              className="shrink-0 whitespace-nowrap text-xs text-danger-fg hover:underline"
              onClick={async () => {
                if (await confirm({ title: "Delete section", message: `Delete section "${s.name}" and all its items?`, confirmLabel: "Delete", danger: true })) deleteSection.mutate(s.id);
              }}
            >
              delete
            </button>
          </div>
          <ul className="divide-y divide-surface-border">
            {s.items.map((it, i) => (
              <li key={it.id} className="flex items-center gap-3 px-4 py-2">
                <div className="flex flex-col items-center">
                  <button className="flex h-4 w-4 items-center justify-center text-ink-faint hover:text-ink" onClick={() => moveItem(s.items, i, -1)} aria-label="Move up"><ChevronUp className="h-3 w-3" /></button>
                  <button className="flex h-4 w-4 items-center justify-center text-ink-faint hover:text-ink" onClick={() => moveItem(s.items, i, 1)} aria-label="Move down"><ChevronDown className="h-3 w-3" /></button>
                </div>
                <input
                  className="input min-w-0 flex-1 py-0.5 text-sm"
                  defaultValue={it.label}
                  onBlur={(e) => e.target.value !== it.label && patchItem.mutate({ id: it.id, label: e.target.value })}
                />
                <IconPicker
                  moduleRef={it.ref}
                  icon={it.icon}
                  onPick={(ic) => patchItem.mutate({ id: it.id, icon: ic })}
                />
                <div className="shrink-0">
                  <input
                    className={`input w-40 py-0.5 text-xs ${MODULE_REFS.includes(it.ref as any) ? "text-ink-muted" : "text-warning-fg"}`}
                    defaultValue={it.ref}
                    list="module-refs"
                    title={MODULE_REFS.includes(it.ref as any) ? "Route reference" : `Unknown module — valid refs: ${MODULE_REFS.join(", ")}`}
                    onBlur={(e) => e.target.value !== it.ref && patchItem.mutate({ id: it.id, ref: e.target.value })}
                  />
                  {!MODULE_REFS.includes(it.ref as any) && (
                    <div className="mt-0.5 text-[10px] text-warning-fg">unknown module</div>
                  )}
                </div>
                <label className="flex items-center gap-1 text-xs text-ink-muted">
                  <input
                    type="checkbox"
                    checked={it.visible}
                    onChange={(e) => patchItem.mutate({ id: it.id, visible: e.target.checked })}
                  />
                  visible
                </label>
                <button
                  className="shrink-0 text-danger-fg hover:opacity-70"
                  onClick={async () => {
                    if (await confirm({ title: "Remove item", message: `Remove "${it.label}" from the sidebar?`, confirmLabel: "Remove", danger: true })) deleteItem.mutate(it.id);
                  }}
                  aria-label="Remove item"
                  title="Remove"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
            {s.items.length === 0 && <li className="px-4 py-3 text-xs text-ink-faint">No items.</li>}
          </ul>
        </div>
      ))}

      <Drawer open={newSection} onClose={() => setNewSection(false)} title="New section">
        <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); createSection.mutate(); }}>
          <Field label="Section name *"><input className="input" value={sectionName} onChange={(e) => setSectionName(e.target.value)} required autoFocus /></Field>
          <button className="btn-primary" disabled={createSection.isPending}>Create</button>
        </form>
      </Drawer>

      <Drawer open={addingTo !== null} onClose={() => setAddingTo(null)} title="New sidebar item">
        <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); createItem.mutate(); }}>
          <Field label="Label *"><input className="input" value={itemLabel} onChange={(e) => setItemLabel(e.target.value)} required autoFocus /></Field>
          <Field label="Route ref (e.g. configurations, documents)"><input className="input font-mono text-xs" list="module-refs" value={itemRef} onChange={(e) => setItemRef(e.target.value)} placeholder="auto from label" /></Field>
          <Field label="Icon">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded border border-surface-border">
                <IconGlyph value={itemIcon} className="h-4 w-4" />
              </span>
              <span className="text-xs text-ink-muted">{itemIcon || "auto (module default)"}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {ICON_CHOICES.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  title={ic}
                  className={`flex h-7 w-7 items-center justify-center rounded hover:bg-surface-hover ${itemIcon === ic ? "bg-surface-hover ring-1 ring-primary-500" : ""}`}
                  onClick={() => setItemIcon(ic)}
                >
                  <IconGlyph value={ic} className="h-4 w-4" />
                </button>
              ))}
              <button
                type="button"
                className="rounded px-1.5 py-0.5 text-xs text-ink-muted hover:bg-surface-hover"
                title="Use the module default icon"
                onClick={() => setItemIcon("")}
              >
                auto
              </button>
            </div>
          </Field>
          <button className="btn-primary" disabled={createItem.isPending}>Add</button>
        </form>
      </Drawer>

      <datalist id="module-refs">
        {MODULE_REFS.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      {dialog}
    </div>
  );
}

/** Icon button that opens a compact popover palette — keeps list rows one line. */
function IconPicker({
  moduleRef,
  icon,
  onPick,
}: {
  moduleRef: string;
  icon: string;
  onPick: (icon: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const active = resolveIcon(moduleRef, icon);

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        title="Change icon"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-surface-border hover:bg-surface-hover"
        onClick={() => setOpen((o) => !o)}
      >
        <SidebarIcon ref_={moduleRef} value={icon} className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-40 w-52 rounded-lg border border-surface-border bg-surface p-2 shadow-popover">
          <div className="grid grid-cols-8 gap-1">
            {ICON_CHOICES.map((ic) => (
              <button
                key={ic}
                type="button"
                className={`flex h-7 w-7 items-center justify-center rounded hover:bg-surface-hover ${active === ic ? "bg-surface-hover ring-1 ring-primary-500" : ""}`}
                title={ic}
                onClick={() => { onPick(ic); setOpen(false); }}
              >
                <IconGlyph value={ic} className="h-4 w-4" />
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="truncate text-xs text-ink-faint">{active}</span>
            <button
              type="button"
              className="shrink-0 text-xs text-ink-muted hover:underline"
              title="Reset to the default icon"
              onClick={() => { onPick(""); setOpen(false); }}
            >
              Reset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

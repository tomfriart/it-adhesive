import { ReactNode } from "react";

/**
 * The one item layout used by every category (password-style):
 * main content on the left, action rail on the right.
 */
export function ItemLayout({ children, rail }: { children: ReactNode; rail?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-6 lg:flex-row">
      <div className="min-w-0 flex-1">{children}</div>
      {rail != null && <aside className="w-full shrink-0 space-y-4 lg:w-80">{rail}</aside>}
    </div>
  );
}

/** A consistent "Fields" card for read-only item details. */
export function ItemFields({ fields }: { fields: [string, ReactNode][] }) {
  return (
    <div className="card p-4">
      <h2 className="mb-3 text-sm font-semibold">Fields</h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {fields.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-ink-faint">{k}</dt>
            <dd>{v || "—"}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Notes card under the fields. */
export function NoteCard({ notes }: { notes?: string }) {
  if (!notes) return null;
  return (
    <div className="card p-4">
      <h2 className="mb-2 text-sm font-semibold">Notes</h2>
      <p className="text-sm text-ink-muted whitespace-pre-wrap">{notes}</p>
    </div>
  );
}

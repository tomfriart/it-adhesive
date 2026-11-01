import { ReactNode, useState } from "react";

/**
 * Default list-filter state for category pages: search text + include-archived.
 * Categories call this hook and pass the pieces to <ListFilterBar/>.
 */
export function useListFilter() {
  const [search, setSearch] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  return { search, setSearch, includeArchived, setIncludeArchived };
}

/** Query string fragment for the include-archived filter. */
export function archivedParam(includeArchived: boolean): string {
  return includeArchived ? "&include_archived=true" : "";
}

/**
 * The standard toolbar used by every category list: search box on the left,
 * "Include archived" checkbox + "N of M" count on the right.
 */
export function ListFilterBar({
  search,
  onSearch,
  includeArchived,
  onIncludeArchived,
  shown,
  total,
  placeholder = "Filter columns or search keywords…",
  children,
}: {
  search: string;
  onSearch: (v: string) => void;
  includeArchived: boolean;
  onIncludeArchived: (v: boolean) => void;
  shown?: number;
  total?: number;
  placeholder?: string;
  /** Optional extra controls (e.g. a type dropdown) rendered left of the count. */
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <input
        className="input max-w-md flex-1"
        placeholder={placeholder}
        value={search}
        onChange={(e) => onSearch(e.target.value)}
      />
      {children}
      <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-ink-muted">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(e) => onIncludeArchived(e.target.checked)}
        />
        Include archived
      </label>
      {shown != null && total != null && (
        <span className="shrink-0 text-sm text-ink-muted">
          {shown === total ? `${total}` : `${shown} of ${total}`}
        </span>
      )}
    </div>
  );
}

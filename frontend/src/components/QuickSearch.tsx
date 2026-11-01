import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Search, X } from "lucide-react";
import { api, SearchHit } from "../lib/api";
import { hitPath } from "../lib/searchRoutes";
import { ASSET_SHORTCUTS, SEARCH_MODULE_OPTIONS } from "../lib/shortcuts";

const PAGE_SIZE = 8;

export function QuickSearch({
  open,
  onOpenChange,
  orgId,
  orgName,
  initialModule,
  initialOrgScoped,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: number | null;
  orgName?: string;
  initialModule: string;
  initialOrgScoped: boolean;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [module, setModule] = useState(initialModule || "");
  const [orgScoped, setOrgScoped] = useState(
    !!initialOrgScoped && orgId != null && initialModule !== "organizations",
  );
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  const scopedOrg = orgScoped && orgId != null && module !== "organizations" ? orgId : null;

  const { data, isFetching } = useQuery({
    queryKey: ["quick-search", debounced, module, scopedOrg],
    queryFn: () => {
      const params = new URLSearchParams({ q: debounced, limit: String(PAGE_SIZE) });
      if (module) params.set("module", module);
      if (scopedOrg != null) params.set("organization", String(scopedOrg));
      return api<{ results: SearchHit[] }>(`/api/search/?${params.toString()}`);
    },
    enabled: open && debounced.length >= 2,
  });

  const results = data?.results || [];

  useEffect(() => setActive(0), [debounced, module, scopedOrg]);

  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const cycleModule = (direction: 1 | -1) => {
    const options = [{ value: "" }, ...SEARCH_MODULE_OPTIONS];
    const index = options.findIndex((option) => option.value === module);
    const next = options[(index + direction + options.length) % options.length].value;
    setModule(next);
    if (next === "organizations") setOrgScoped(false);
  };

  const openHit = (hit: SearchHit, newTab: boolean) => {
    const path = hitPath(hit);
    onOpenChange(false);
    if (newTab) window.open(path, "_blank", "noopener,noreferrer");
    else navigate(path);
  };

  const viewAll = () => {
    const params = new URLSearchParams({ q: query.trim() });
    if (module) params.set("module", module);
    onOpenChange(false);
    navigate(`/search?${params.toString()}`);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40" />
        <Dialog.Content
          className="fixed left-1/2 top-[10vh] z-[95] w-[min(700px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-lg border border-surface-border bg-surface shadow-xl outline-none"
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">Search</Dialog.Title>

          <div className="flex items-center gap-2 border-b border-surface-border px-3">
            <Search className="h-4 w-4 shrink-0 text-ink-faint" />
            <input
              autoFocus
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-ink-faint"
              placeholder="Search configurations, contacts, documents, passwords…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((i) => Math.min(i + 1, Math.max(results.length - 1, 0)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const hit = results[active];
                  if (hit) openHit(hit, e.metaKey || e.ctrlKey);
                } else if (e.altKey && e.code === "KeyT") {
                  e.preventDefault();
                  cycleModule(e.shiftKey ? -1 : 1);
                } else if (e.altKey && e.code === "KeyG") {
                  e.preventDefault();
                  if (orgId != null && module !== "organizations") setOrgScoped((v) => !v);
                }
              }}
            />
            <button
              className="rounded p-1 text-ink-faint hover:bg-surface-hover hover:text-ink"
              onClick={() => onOpenChange(false)}
              aria-label="Close search"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-b border-surface-border bg-surface-muted/40 px-3 py-2 text-xs">
            <label className="sr-only" htmlFor="quick-search-module">Search type</label>
            <select
              id="quick-search-module"
              className="input h-7 w-auto py-0 text-xs"
              value={module}
              onChange={(e) => {
                setModule(e.target.value);
                if (e.target.value === "organizations") setOrgScoped(false);
              }}
            >
              <option value="">All types</option>
              {SEARCH_MODULE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}{option.key ? ` (${option.key.toUpperCase()})` : ""}
                </option>
              ))}
            </select>

            {orgId != null && (
              <button
                type="button"
                disabled={module === "organizations"}
                className={`rounded border px-2 py-1 text-xs ${
                  orgScoped && module !== "organizations"
                    ? "border-primary-300 bg-primary-50 text-primary-700"
                    : "border-surface-border text-ink-muted hover:bg-surface-hover"
                } disabled:cursor-not-allowed disabled:opacity-50`}
                onClick={() => setOrgScoped((v) => !v)}
                title="Alt/Option+G"
              >
                {orgScoped && module !== "organizations" ? (orgName || "This organization") : "All organizations"}
              </button>
            )}

            <span className="ml-auto hidden text-[11px] text-ink-faint sm:inline">
              Alt/Option+T type · Alt/Option+G scope
            </span>
          </div>

          <div ref={listRef} className="max-h-[55vh] overflow-y-auto">
            {query.trim().length < 2 ? (
              <div className="px-4 py-8 text-center text-sm text-ink-faint">
                Type at least 2 characters to search.
                <div className="mt-2 text-xs">
                  Shortcuts: {ASSET_SHORTCUTS.map((option) => option.key.toUpperCase()).join(" · ")}
                </div>
              </div>
            ) : isFetching && results.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-ink-faint">Searching…</div>
            ) : results.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-ink-faint">No results for “{query.trim()}”.</div>
            ) : (
              results.map((hit, index) => (
                <button
                  key={`${hit.module}-${hit.id}`}
                  type="button"
                  data-index={index}
                  className={`flex w-full items-center gap-3 px-3 py-2 text-left ${
                    index === active ? "bg-surface-hover" : "hover:bg-surface-hover"
                  }`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => openHit(hit, false)}
                >
                  <span className="badge-neutral shrink-0">{hit.type}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{hit.title}</span>
                    {hit.subtitle && hit.subtitle !== hit.title && (
                      <span className="block truncate text-xs text-ink-faint">{hit.subtitle}</span>
                    )}
                  </span>
                  {hit.organization_name && (
                    <span className="max-w-[35%] shrink-0 truncate text-xs text-ink-faint">{hit.organization_name}</span>
                  )}
                </button>
              ))
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-surface-border px-3 py-2 text-[11px] text-ink-faint">
            <span className="truncate">↑↓ navigate · Enter open · Ctrl/⌘+Enter new tab · Esc close</span>
            {query.trim().length >= 2 && (
              <button type="button" className="shrink-0 text-primary-600 hover:underline" onClick={viewAll}>
                View all results →
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

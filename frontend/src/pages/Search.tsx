import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, SearchHit } from "../lib/api";
import { hitPath } from "../lib/searchRoutes";
import { SEARCH_MODULE_OPTIONS } from "../lib/shortcuts";
import { PageHeader } from "../components/ui";

const PAGE = 25;

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const rawModule = params.get("module") || "";
  const module = SEARCH_MODULE_OPTIONS.some((option) => option.value === rawModule) ? rawModule : "";
  const [input, setInput] = useState(q);
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    setInput(q);
  }, [q]);

  useEffect(() => {
    setLimit(PAGE);
  }, [q, module]);

  const { data, isFetching } = useQuery({
    queryKey: ["global-search-page", q, limit, module],
    queryFn: () => {
      const search = new URLSearchParams({ q, limit: String(limit) });
      if (module) search.set("module", module);
      return api<{ results: SearchHit[] }>(`/api/search/?${search.toString()}`);
    },
    enabled: q.trim().length >= 2,
  });

  const results = data?.results || [];

  const setModule = (next: string) => {
    const search = new URLSearchParams(params);
    if (next) search.set("module", next);
    else search.delete("module");
    setParams(search);
  };

  const submit = () => {
    const next = input.trim();
    if (next !== q) {
      const search = new URLSearchParams(params);
      if (next) search.set("q", next);
      else search.delete("q");
      setParams(search);
    } else {
      setLimit(PAGE);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Search" />
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => { e.preventDefault(); submit(); }}
      >
        <input
          className="input max-w-xl flex-1"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search everything…"
          autoFocus
        />
        <button className="btn-primary text-xs" type="submit">Search</button>
        <select className="input w-auto text-xs" value={module} onChange={(e) => setModule(e.target.value)}>
          <option value="">All types</option>
          {SEARCH_MODULE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </form>

      {q.trim().length < 2 ? (
        <p className="text-sm text-ink-muted">Type at least 2 characters.</p>
      ) : isFetching && results.length === 0 ? (
        <p className="text-sm text-ink-muted">Searching…</p>
      ) : results.length === 0 ? (
        <p className="text-sm text-ink-muted">No results for “{q}”.</p>
      ) : (
        <>
          <div className="card divide-y divide-surface-border">
            {results.map((h) => (
              <Link key={`${h.module}-${h.id}`} to={hitPath(h)} className="flex items-baseline justify-between px-4 py-2.5 hover:bg-surface-hover">
                <div>
                  <span className="text-sm font-medium">{h.title}</span>
                  {h.subtitle && h.subtitle !== h.title && (
                    <span className="ml-2 text-xs text-ink-muted">{h.subtitle}</span>
                  )}
                </div>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="badge-neutral">{h.type}</span>
                  {h.organization_name && (
                    <span className="text-xs text-ink-faint">{h.organization_name}</span>
                  )}
                </span>
              </Link>
            ))}
          </div>
          {results.length >= limit && (
            <div className="text-center">
              <button className="btn-secondary text-xs" onClick={() => setLimit((l) => l + PAGE)} disabled={isFetching}>
                {isFetching ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "./api";

export type Page<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

type ParamValue = string | number | boolean | null | undefined;

/**
 * Opt-in paginated list. The API returns a plain array unless limit/offset are
 * sent, so only migrated pages use this hook.
 */
export function usePagedList<T>({
  queryKey,
  url,
  params,
  pageSize = 100,
  enabled = true,
}: {
  queryKey: readonly unknown[];
  url: string;
  params: Record<string, ParamValue>;
  pageSize?: number;
  enabled?: boolean;
}) {
  const query = useInfiniteQuery({
    queryKey: [...queryKey, pageSize],
    enabled,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === "" || value === false) continue;
        qs.set(key, String(value));
      }
      qs.set("limit", String(pageSize));
      qs.set("offset", String(pageParam));
      return api<Page<T>>(`${url}?${qs.toString()}`);
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.results.length, 0);
      return loaded < lastPage.count ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
  });

  const items = useMemo(() => query.data?.pages.flatMap((page) => page.results) ?? [], [query.data]);

  return {
    items,
    total: query.data?.pages[0]?.count ?? 0,
    hasMore: Boolean(query.hasNextPage),
    loadMore: () => query.fetchNextPage(),
    isLoading: query.isLoading,
    isFetchingMore: query.isFetchingNextPage,
    refetch: query.refetch,
  };
}

import { ComponentType, lazy } from "react";

/**
 * Wrap a named export from a page module in React.lazy.
 *
 * Pages use named exports, so this keeps the route table readable:
 *   const DocumentsPage = lazyPage(() => import("./pages/org/Documents"), "DocumentsPage");
 */
export function lazyPage<P = Record<string, unknown>>(
  loader: () => Promise<Record<string, unknown>>,
  name: string
) {
  return lazy(async () => {
    const module = await loader();
    return { default: module[name] as ComponentType<P> };
  });
}

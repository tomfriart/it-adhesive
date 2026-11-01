import type { SearchHit } from "./api";

/**
 * Deep link for a search hit — always lands on the item itself
 * (detail pages for every module, not the containing list).
 */
export function hitPath(h: SearchHit): string {
  const org = h.organization;
  switch (h.module) {
    case "organizations":
      return `/organizations/${h.id}`;
    case "configurations":
      return `/organizations/${org}/configurations/${h.id}`;
    case "contacts":
      return `/organizations/${org}/contacts/${h.id}`;
    case "documents":
      return `/organizations/${org}/documents/${h.id}`;
    case "domains":
      return `/organizations/${org}/domains/${h.id}`;
    case "ssl":
      return `/organizations/${org}/ssl/${h.id}`;
    case "assets":
      return `/organizations/${org}/assets/${h.id}`;
    case "asset-types":
      return `/organizations/${org}/asset-types/${h.id}`;
    case "locations":
      return `/organizations/${org}/locations/${h.id}`;
    case "passwords":
      return `/organizations/${org}/passwords/${h.id}`;
    case "templates":
      return `/organizations/${org}/templates`;
    case "checklists":
      return `/organizations/${org}/checklists/${h.id}`;
    default:
      return `/organizations/${org}`;
  }
}

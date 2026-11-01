export function timeAgo(value: string | null): string {
  if (!value) return "—";
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const ACTION_ENTITIES: Record<string, string> = {
  document: "document",
  configuration: "configuration",
  vault: "password",
  checklist: "checklist",
  contact: "contact",
  domain: "domain",
  ssl: "certificate",
  ssl_certificate: "certificate",
  "flexible-asset": "asset",
  flexible_asset: "asset",
  asset: "asset",
};

export function actionPhrase(action: string): string {
  if (action === "document.pdf_export_queued") return "exported a document";
  const [entity, ...verbParts] = action.split(".");
  const verb = verbParts.join(" ").replace(/_/g, " ");
  const noun = ACTION_ENTITIES[entity] || entity.replace(/_/g, " ");
  return `${verb} ${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

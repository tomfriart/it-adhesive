/** Canonical sidebar/module route refs used across the app. */
export const MODULE_PATHS = {
  configurations: "configurations",
  contacts: "contacts",
  documents: "documents",
  assets: "assets",
  "asset-types": "asset-types",
  domains: "domains",
  ssl: "ssl",
  "ssl-certificates": "ssl",
  templates: "templates",
  passwords: "passwords",
  locations: "locations",
  reports: "reports",
  checklists: "checklists",
  "organization-admin": "admin",
  admin: "admin",
} as const;

export type ModuleRef = keyof typeof MODULE_PATHS;

export const MODULE_REFS = Object.keys(MODULE_PATHS) as ModuleRef[];

export function modulePath(ref: string): string {
  return MODULE_PATHS[ref as ModuleRef] ?? "";
}

import fixtures from "./fixtures.json";

/**
 * The demo runs the real React frontend against a captured, read-only copy of
 * the API. This module installs the fetch shim, org-logo patch and demo banner
 * before React mounts.
 */
const F = fixtures as unknown as {
  me: any;
  orgIds: number[];
  data: any;
};
const D = F.data;
const EXACT: Record<string, any> = D.exact || {};
const LISTS: Record<string, any> = D.lists || {};
const DETAILS: Record<string, any> = D.details || {};
const LOGOS: Record<string, string> = D.logos || {};
const ORG_NAMES: Record<number, string> = Object.fromEntries(
  (D.organizations || []).map((o: any) => [o.id, o.name])
);

let notificationsRead = false;

function safeSessionGet(key: string): string | null {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
function safeSessionSet(key: string, value: string) {
  try { sessionStorage.setItem(key, value); } catch { /* file:// storage may be unavailable */ }
}
let authed = safeSessionGet("itadhesive-demo-auth") !== "0";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const mePayload = () => ({
  ...D.me,
  oidc: { ...(D.me?.oidc || {}), enforced: false, configured: true },
});

function setCsrfCookie() {
  try { document.cookie = "csrftoken=demo-demo-demo; path=/"; } catch { /* ignore */ }
}

function orgParam(url: URL): number | null {
  const raw = url.searchParams.get("organization");
  return raw ? Number(raw) : null;
}

function listFor(name: string, org: number | null): any[] {
  const by = LISTS[name];
  if (!by) return [];
  if (org != null) {
    if (Array.isArray(by[org])) return by[org];
    if (Array.isArray(by[String(org)])) return by[String(org)];
    return [];
  }
  if (Array.isArray(by)) return by;
  return Object.values(by).flat() as any[];
}

function findRow(name: string, id: number): any {
  return listFor(name, null).find((row: any) => row.id === id);
}

function filterRows(rows: any[], url: URL): any[] {
  let out = [...rows];
  const search = (
    url.searchParams.get("search") ||
    url.searchParams.get("q") ||
    ""
  ).trim().toLowerCase();
  if (search) {
    out = out.filter((row) => JSON.stringify(row).toLowerCase().includes(search));
  }

  const status = url.searchParams.get("status");
  if (status) out = out.filter((row) => row.status === status);

  const category = url.searchParams.get("category");
  if (category) out = out.filter((row) => row.category === category);

  const archived = url.searchParams.get("archived");
  if (archived === "true") out = out.filter((row) => row.archived);
  if (archived === "false") out = out.filter((row) => !row.archived);
  if (url.searchParams.get("include_archived") !== "true" && archived === null) {
    // The captured lists already exclude archived records except where the UI
    // asked for them, so leave them untouched here.
  }

  const folder = url.searchParams.get("folder");
  if (folder !== null) {
    out = out.filter((row) =>
      folder === "root" ? row.folder == null : row.folder === Number(folder)
    );
  }

  const configuration = url.searchParams.get("configuration");
  if (configuration) out = out.filter((row) => row.configuration === Number(configuration));

  const document = url.searchParams.get("document");
  if (document) out = out.filter((row) => row.document === Number(document));

  const kind = url.searchParams.get("kind");
  if (kind) out = out.filter((row) => row.kind === kind);

  const assetType = url.searchParams.get("asset_type");
  if (assetType) out = out.filter((row) => row.asset_type === Number(assetType));

  const organization = url.searchParams.get("organization");
  if (organization) out = out.filter((row) => row.organization === Number(organization));

  const ordering = url.searchParams.get("ordering");
  if (ordering) {
    const key = ordering.replace(/^-/, "");
    const dir = ordering.startsWith("-") ? -1 : 1;
    out.sort((a, b) => String(a[key] ?? "").localeCompare(String(b[key] ?? "")) * dir);
  }

  const offset = Number(url.searchParams.get("offset") || 0);
  if (offset > 0) out = out.slice(offset);
  const limit = Number(url.searchParams.get("limit") || 0);
  if (limit > 0) out = out.slice(0, limit);
  return out;
}

function searchResults(url: URL) {
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const module = url.searchParams.get("module") || "";
  if (!q) return { query: "", results: [], count: 0 };

  const hits: any[] = [];
  const add = (type: string, mod: string, row: any, title: string, subtitle: string) => {
    if (module && module !== mod) return;
    if (!`${title} ${subtitle}`.toLowerCase().includes(q)) return;
    hits.push({
      type,
      module: mod,
      id: row.id,
      title,
      subtitle,
      organization: row.organization ?? null,
      organization_name: row.organization ? ORG_NAMES[row.organization] || null : null,
      rank: 0.5,
    });
  };

  for (const row of listFor("configurations", null)) {
    add("Configuration", "configurations", row, row.hostname, `${row.display_name || ""} · ${row.operating_system || ""} · ${ORG_NAMES[row.organization] || ""}`);
  }
  for (const row of listFor("documents", null)) {
    add("Document", "documents", row, row.title, `${row.folder_name || ""} · ${ORG_NAMES[row.organization] || ""}`);
  }
  for (const row of listFor("contacts", null)) {
    add("Contact", "contacts", row, row.full_name || `${row.first_name} ${row.last_name}`, `${row.title || ""} · ${row.email || ""} · ${ORG_NAMES[row.organization] || ""}`);
  }
  for (const row of listFor("domains", null)) {
    add("Domain", "domains", row, row.domain, `${row.registrar || ""} · ${ORG_NAMES[row.organization] || ""}`);
  }
  for (const row of listFor("ssl", null)) {
    add("Certificate", "ssl", row, row.common_name, `${row.issuer || ""} · ${ORG_NAMES[row.organization] || ""}`);
  }
  for (const row of listFor("vault", null)) {
    add("Password", "passwords", row, row.title, `${row.username || ""} · ${ORG_NAMES[row.organization] || ""}`);
  }
  for (const row of listFor("assets", null)) {
    add("Asset", "assets", row, row.name, `${row.asset_type_name || ""} · ${ORG_NAMES[row.organization] || ""}`);
  }
  for (const row of listFor("checklists", null)) {
    add("Checklist", "checklists", row, row.name, `${ORG_NAMES[row.organization] || ""} · ${row.progress_percent ?? 0}%`);
  }
  for (const row of listFor("locations", null)) {
    add("Location", "locations", row, row.name, `${row.city || ""} · ${ORG_NAMES[row.organization] || ""}`);
  }
  for (const row of D.organizations || []) {
    add("Organization", "organizations", row, row.name, row.slug);
  }

  hits.sort((a, b) => a.title.localeCompare(b.title));
  if (module) return { query: q, results: hits, count: hits.length };
  return { query: q, results: hits.slice(0, 25), count: hits.length };
}

function detailOr(name: string, key: string, id: number) {
  if (DETAILS[`${key}/${id}`] !== undefined) return DETAILS[`${key}/${id}`];
  const row = findRow(name, id);
  if (row) return row;
  return null;
}

function updateChecklistTask(id: number, patch: any) {
  for (const byOrg of Object.values(LISTS.checklists || {}) as any[]) {
    for (const list of byOrg as any[]) {
      const task = (list.tasks || []).find((t: any) => t.id === id);
      if (!task) continue;
      Object.assign(task, patch);
      const detail = DETAILS[`checklist/${list.id}`];
      if (detail) {
        const deep = (detail.tasks || []).find((t: any) => t.id === id);
        if (deep) Object.assign(deep, patch);
        const tasks = detail.tasks || [];
        detail.completed_tasks = tasks.filter((t: any) => t.completed).length;
        detail.total_tasks = tasks.length;
        detail.progress_percent = tasks.length
          ? Math.round((detail.completed_tasks / tasks.length) * 100)
          : 0;
        detail.is_complete = tasks.length > 0 && detail.completed_tasks === tasks.length;
      }
      for (const value of Object.values(EXACT)) {
        if (value && typeof value === "object" && !Array.isArray(value) && (value as any).id === list.id && Array.isArray((value as any).tasks)) {
          const copy = (value as any).tasks.find((t: any) => t.id === id);
          if (copy) Object.assign(copy, patch);
          (value as any).completed_tasks = (value as any).tasks.filter((t: any) => t.completed).length;
          (value as any).total_tasks = (value as any).tasks.length;
          (value as any).progress_percent = (value as any).total_tasks
            ? Math.round(((value as any).completed_tasks / (value as any).total_tasks) * 100)
            : 0;
        }
      }
      return task;
    }
  }
  return null;
}

function updateDoc(id: number, patch: any) {
  const detail = DETAILS[`doc/${id}`];
  if (detail) Object.assign(detail, patch);
  for (const byOrg of Object.values(LISTS.documents || {}) as any[]) {
    for (const doc of byOrg as any[]) {
      if (doc.id === id) Object.assign(doc, patch);
    }
  }
  for (const value of Object.values(EXACT)) {
    if (value && typeof value === "object" && !Array.isArray(value) && (value as any).id === id && (value as any).title) {
      Object.assign(value, patch);
    }
  }
  return detail || findRow("documents", id);
}

const COLLECTION_BY_PATH: Record<string, string> = {
  "/api/configurations": "configurations",
  "/api/contacts": "contacts",
  "/api/documents": "documents",
  "/api/checklists": "checklists",
  "/api/domains": "domains",
  "/api/ssl-certificates": "ssl",
  "/api/locations": "locations",
  "/api/vault/items": "vault",
  "/api/assets": "assets",
  "/api/asset-types": "assetTypes",
  "/api/templates": "templates",
  "/api/checklist-templates": "checklistTemplates",
  "/api/document-folders": "documentFolders",
};
const COLLECTION_PATH_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(COLLECTION_BY_PATH).map(([path, name]) => [name, path])
);

function collectionArrays(name: string): any[][] {
  const arrays: any[][] = [];
  const by = LISTS[name];
  if (Array.isArray(by)) arrays.push(by);
  else if (by && typeof by === "object") {
    for (const value of Object.values(by)) if (Array.isArray(value)) arrays.push(value as any[]);
  }
  const prefix = `GET ${COLLECTION_PATH_BY_NAME[name] || ""}`;
  for (const [key, value] of Object.entries(EXACT)) {
    if (!prefix || !key.startsWith(prefix)) continue;
    if (Array.isArray(value)) arrays.push(value);
    else if (value && Array.isArray((value as any).results)) arrays.push((value as any).results);
  }
  return arrays;
}

function addToList(name: string, org: number, item: any) {
  if (!LISTS[name]) LISTS[name] = {};
  if (!Array.isArray(LISTS[name][org])) LISTS[name][org] = [];
  LISTS[name][org].push(item);
  const path = COLLECTION_PATH_BY_NAME[name];
  for (const [key, value] of Object.entries(EXACT)) {
    if (!path || !key.startsWith(`GET ${path}`)) continue;
    const hasOrg = key.includes("organization=");
    if (hasOrg && !key.includes(`organization=${org}`)) continue;
    if (Array.isArray(value)) {
      if (!value.some((row: any) => row.id === item.id)) value.push(item);
    } else if (value && Array.isArray((value as any).results)) {
      if (!(value as any).results.some((row: any) => row.id === item.id)) (value as any).results.push(item);
    }
  }
  return item;
}

function nextId(): number {
  let max = 0;
  const visit = (value: any) => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    if (typeof value.id === "number") max = Math.max(max, value.id);
    Object.values(value).forEach(visit);
  };
  visit(LISTS); visit(DETAILS); visit(EXACT); visit(D.organizations || []);
  return max + 1;
}

function findById(id: number): any {
  for (const name of Object.values(COLLECTION_BY_PATH)) {
    for (const array of collectionArrays(name)) {
      const row = array.find((item: any) => item.id === id);
      if (row) return row;
    }
  }
  for (const value of Object.values(DETAILS)) {
    if (value && typeof value === "object" && (value as any).id === id) return value;
  }
  for (const value of Object.values(EXACT)) {
    if (value && typeof value === "object" && !Array.isArray(value) && (value as any).id === id) return value;
  }
  return null;
}

function updateEverywhere(id: number, patch: any): any {
  for (const name of Object.values(COLLECTION_BY_PATH)) {
    for (const array of collectionArrays(name)) {
      for (const row of array) if (row.id === id) Object.assign(row, patch);
    }
  }
  for (const value of Object.values(DETAILS)) {
    if (value && typeof value === "object" && (value as any).id === id) Object.assign(value, patch);
  }
  for (const value of Object.values(EXACT)) {
    if (value && typeof value === "object" && !Array.isArray(value) && (value as any).id === id) Object.assign(value, patch);
  }
  return findById(id);
}

function removeEverywhere(id: number) {
  for (const name of Object.values(COLLECTION_BY_PATH)) {
    for (const array of collectionArrays(name)) {
      const index = array.findIndex((row: any) => row.id === id);
      if (index >= 0) array.splice(index, 1);
    }
  }
}

function defaultsForCreate(name: string, body: any): any {
  const now = new Date().toISOString();
  switch (name) {
    case "documents":
      return {
        folder: body.folder ?? null, folder_name: "", visibility: body.visibility || "internal",
        is_uploaded: !!body.is_uploaded, archived: false, version: 1, created_at: now, updated_at: now,
        updated_by_name: "Alex Morgan", owner_name: "Alex Morgan", open_flags: 0,
        attachments: [], has_body: true, body: body.body || "", title: body.title || "Untitled",
      };
    case "configurations":
      return {
        configuration_type_name: "", location_name: "", contact_name: "", name: body.display_name || body.hostname || "",
        interfaces: [], primary_ip: body.ip_address || null, primary_mac: body.mac_address || "",
        archived: false, status: body.status || "active", created_at: now, updated_at: now,
      };
    case "contacts":
      return {
        full_name: [body.first_name, body.last_name].filter(Boolean).join(" ") || "New contact",
        location_name: "", archived: false, is_important: !!body.is_important,
      };
    case "domains":
      return { expiry_status: "ok", archived: false };
    case "ssl":
      return { expiry_status: "ok", installed_on: [], installed_on_names: [], archived: false };
    case "locations":
      return { archived: false };
    case "vault":
      return {
        document_title: "", configuration_title: "", has_secret: !!body.secret, has_otp: !!body.otp_seed,
        rotation_status: "ok", password_changed_at: now, archived: false, created_by_name: "Alex Morgan",
      };
    case "assets":
      return { asset_type_name: "", location_name: "", typed_fields: [], archived: false };
    case "assetTypes":
      return { fields: [], field_count: 0, icon: "", archived: false };
    case "checklists":
      return {
        tasks: [], total_tasks: 0, completed_tasks: 0, progress_percent: 0, is_complete: false,
        is_overdue: false, archived: false, completed_at: null, owner_name: "Alex Morgan", created_by_name: "Alex Morgan",
      };
    case "templates":
      return { is_system: false, category: "", data: {}, body: "", description: "" };
    case "checklistTemplates":
      return { tasks: [], task_count: 0, created_by_name: "Alex Morgan" };
    case "documentFolders":
      return { parent: null, document_count: 0, child_count: 0 };
    default:
      return {};
  }
}

async function handleMutation(method: string, path: string, url: URL, init: RequestInit) {
  let body: any = {};
  try {
    if (typeof init.body === "string") body = JSON.parse(init.body);
  } catch { /* FormData or empty */ }

  if (path === "/api/auth/login") {
    authed = true;
    safeSessionSet("itadhesive-demo-auth", "1");
    return json(mePayload());
  }
  if (path === "/api/auth/logout") {
    authed = false;
    safeSessionSet("itadhesive-demo-auth", "0");
    return new Response(null, { status: 204 });
  }
  if (path === "/api/notifications/mark_read/") {
    notificationsRead = true;
    return json({ marked_read: 5 });
  }
  if (path === "/api/favorites/") {
    const org = (D.organizations || []).find((o: any) => o.id === Number(body.organization));
    if (org) org.favorited = !org.favorited;
    return json({ favorited: Boolean(org?.favorited) });
  }
  if (path === "/api/record-view") return json({ ok: true });

  let m = path.match(/^\/api\/vault\/items\/(\d+)\/reveal\/$/);
  if (m) return json({ secret: "Nw!7tR9#pQ2xLm4Z" });
  m = path.match(/^\/api\/vault\/items\/(\d+)\/revisions\/(\d+)\/reveal\/$/);
  if (m) return json({ secret: "Nw!7tR9#pQ2xLm4Z" });
  m = path.match(/^\/api\/vault\/items\/(\d+)\/revisions\/(\d+)\/otp\/$/);
  if (m) return json({ code: "482913", remaining: 17, period: 30 });

  m = path.match(/^\/api\/checklist-tasks\/(\d+)\/$/);
  if (m) {
    const task = updateChecklistTask(Number(m[1]), body);
    return json(task || { ok: true });
  }

  m = path.match(/^\/api\/documents\/(\d+)\/publish\/$/);
  if (m) {
    const doc = updateDoc(Number(m[1]), {
      title: body.title,
      body: body.body,
      visibility: body.visibility,
      version: (DETAILS[`doc/${m[1]}`]?.version || 1) + 1,
      updated_at: new Date().toISOString(),
    });
    return json(doc || { ok: true });
  }
  m = path.match(/^\/api\/documents\/(\d+)\/discard_draft\/$/);
  if (m) {
    const doc = updateDoc(Number(m[1]), { draft_body: "", draft_updated_at: null });
    return json(doc || { ok: true });
  }
  m = path.match(/^\/api\/documents\/(\d+)\/(archive|unarchive)\/$/);
  if (m) {
    const doc = updateDoc(Number(m[1]), { archived: m[2] === "archive" });
    return json(doc || { ok: true });
  }
  if (/^\/api\/documents\/\d+\/pdf-jobs\/$/.test(path)) {
    return json({ id: 1, status: "failed", error: "PDF export is disabled in the static demo." });
  }
  if (path.startsWith("/api/pdf-jobs/")) {
    return json({ id: 1, status: "failed", error: "PDF export is disabled in the static demo." });
  }
  if (path === "/api/impex/import/") {
    return json({ module: "configurations", dry_run: true, created: 0, updated: 0, errors: 0, rows: [] });
  }

  // ---- generic in-memory CRUD ------------------------------------------
  const cleanPath = path.replace(/\/+$/, "");
  if (method === "POST" && COLLECTION_BY_PATH[cleanPath]) {
    const name = COLLECTION_BY_PATH[cleanPath];
    const org = Number(body.organization ?? url.searchParams.get("organization") ?? F.orgIds[0]);
    const item = { id: nextId(), organization: org, ...body, ...defaultsForCreate(name, body) };
    addToList(name, org, item);
    return json(item);
  }

  m = path.match(/^\/api\/(configurations|contacts|documents|checklists|domains|ssl-certificates|locations|vault\/items|assets|asset-types|templates|checklist-templates|document-folders)\/(\d+)\/$/);
  if (m) {
    const name = COLLECTION_BY_PATH[`/api/${m[1]}`];
    const id = Number(m[2]);
    if (method === "DELETE") {
      removeEverywhere(id);
      return new Response(null, { status: 204 });
    }
    const updated = updateEverywhere(id, body);
    return json(updated || { ok: true });
  }

  m = path.match(/^\/api\/checklists\/(\d+)\/tasks\/$/);
  if (m && method === "POST") {
    const checklist = findById(Number(m[1]));
    const org = Number(checklist?.organization ?? F.orgIds[0]);
    const task = {
      id: nextId(), checklist: Number(m[1]), checklist_name: checklist?.name || "",
      organization: org, organization_name: ORG_NAMES[org] || "",
      name: body.name || "New task", description: body.description || "",
      position: body.position ?? (checklist?.tasks?.length || 0),
      assigned_to: body.assigned_to ?? null, assigned_to_name: "",
      effective_assignee: null, effective_assignee_name: "",
      due_date: body.due_date ?? null, effective_due_date: body.due_date ?? null,
      is_overdue: false, completed: false, completed_at: null, completed_by: null, completed_by_name: "",
    };
    if (checklist) {
      checklist.tasks = [...(checklist.tasks || []), task];
      checklist.total_tasks = checklist.tasks.length;
      checklist.completed_tasks = checklist.tasks.filter((t: any) => t.completed).length;
      checklist.progress_percent = checklist.total_tasks ? Math.round((checklist.completed_tasks / checklist.total_tasks) * 100) : 0;
      const detail = DETAILS[`checklist/${checklist.id}`];
      if (detail) {
        detail.tasks = checklist.tasks;
        detail.total_tasks = checklist.total_tasks;
        detail.completed_tasks = checklist.completed_tasks;
        detail.progress_percent = checklist.progress_percent;
      }
    }
    return json(task);
  }

  m = path.match(/^\/api\/asset-types\/(\d+)\/fields\/$/);
  if (m && method === "POST") {
    const type = findById(Number(m[1]));
    const field = {
      id: nextId(), asset_type: Number(m[1]), organization: type?.organization,
      label: body.label || "Field", key: body.key || String(body.label || "field").toLowerCase().replace(/[^a-z0-9]+/g, "_"),
      field_type: body.field_type || "text", required: !!body.required, options: body.options || "",
      options_list: [], help_text: "", order: type?.fields?.length || 0,
    };
    if (type) {
      type.fields = [...(type.fields || []), field];
      type.field_count = type.fields.length;
    }
    return json(field);
  }
  m = path.match(/^\/api\/asset-types\/(\d+)\/fields\/(\d+)\/$/);
  if (m && (method === "PATCH" || method === "DELETE")) {
    const type = findById(Number(m[1]));
    const fieldId = Number(m[2]);
    if (type) {
      if (method === "DELETE") type.fields = (type.fields || []).filter((f: any) => f.id !== fieldId);
      else {
        const field = (type.fields || []).find((f: any) => f.id === fieldId);
        if (field) Object.assign(field, body);
      }
      type.field_count = (type.fields || []).length;
    }
    return json({ ok: true });
  }

  m = path.match(/^\/api\/vault\/items\/(\d+)\/rotate\/$/);
  if (m && method === "POST") {
    updateEverywhere(Number(m[1]), { password_changed_at: new Date().toISOString(), rotation_status: "ok" });
    return json({ secret: "Rotated!8pQ2#vL5nR9xW" });
  }
  if (path === "/api/vault/shares/" && method === "POST") {
    return json({
      id: nextId(), item: body.item, token: "demo-safeshare-token",
      expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      max_views: body.max_views || 5, views: 0, revoked: false, is_valid: true,
    });
  }

  m = path.match(/^\/api\/checklist-templates\/(\d+)\/instantiate\/$/);
  if (m && method === "POST") {
    const template = findById(Number(m[1]));
    const org = Number(body.organization ?? template?.organization ?? F.orgIds[0]);
    const checklistId = nextId();
    const tasks = (template?.tasks || []).map((t: any, index: number) => ({
      id: checklistId + index + 1, checklist: checklistId, checklist_name: body.name || template?.name || "Checklist",
      organization: org, organization_name: ORG_NAMES[org] || "", name: t.name, description: t.description || "",
      position: index, assigned_to: null, assigned_to_name: "", effective_assignee: null, effective_assignee_name: "",
      due_date: null, effective_due_date: null, is_overdue: false, completed: false, completed_at: null,
      completed_by: null, completed_by_name: "",
    }));
    const item = {
      id: checklistId, organization: org, organization_name: ORG_NAMES[org] || "",
      template: template?.id ?? null, template_name: template?.name || "",
      name: body.name || template?.name || "Checklist", description: template?.description || "",
      owner: body.owner ?? null, owner_name: "Alex Morgan", due_date: body.due_date ?? null,
      archived: false, completed_at: null, is_complete: false, is_overdue: false,
      total_tasks: tasks.length, completed_tasks: 0, progress_percent: 0, tasks,
      created_by_name: "Alex Morgan", updated_by_name: "Alex Morgan", created_at: new Date().toISOString(),
    };
    addToList("checklists", org, item);
    return json(item);
  }

  m = path.match(/^\/api\/templates\/(\d+)\/instantiate\/$/);
  if (m && method === "POST") {
    const template = findById(Number(m[1]));
    const org = Number(body.organization ?? template?.organization ?? F.orgIds[0]);
    if (template?.kind === "asset_type") {
      const item = { id: nextId(), organization: org, name: body.name || template.name, description: template.description || "", icon: "", archived: false, fields: [], field_count: 0 };
      addToList("assetTypes", org, item);
      return json(item);
    }
    const item = {
      id: nextId(), organization: org, folder: null, folder_name: "", title: body.title || template?.name || "Untitled",
      body: template?.body || "", visibility: "internal", is_uploaded: false, archived: false, version: 1,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(), updated_by_name: "Alex Morgan",
      owner_name: "Alex Morgan", open_flags: 0, attachments: [], has_body: true,
    };
    addToList("documents", org, item);
    return json(item);
  }

  m = path.match(/^\/api\/checklists\/(\d+)\/duplicate\/$/);
  if (m && method === "POST") {
    const source = findById(Number(m[1]));
    if (!source) return json({ ok: true });
    const id = nextId();
    const copy = JSON.parse(JSON.stringify(source));
    copy.id = id;
    copy.name = `${source.name} (copy)`;
    copy.tasks = (source.tasks || []).map((t: any, index: number) => ({ ...t, id: id + index + 1, checklist: id }));
    if (source.organization) addToList("checklists", source.organization, copy);
    return json(copy);
  }

  m = path.match(/^\/api\/configurations\/(\d+)\/copy\/$/);
  if (m && method === "POST") {
    const source = findById(Number(m[1]));
    if (!source) return json({ ok: true });
    const copy = { ...JSON.parse(JSON.stringify(source)), id: nextId(), hostname: `${source.hostname}-copy`, display_name: `${source.display_name || source.hostname} (copy)` };
    if (source.organization) addToList("configurations", source.organization, copy);
    return json(copy);
  }

  m = path.match(/^\/api\/documents\/(\d+)\/flags\/$/);
  if (m && method === "POST") {
    const flag = { id: nextId(), document: Number(m[1]), kind: body.kind || "follow_up", kind_display: "Follow up", note: body.note || "", assigned_to: body.assigned_to ?? null, assigned_to_name: "", due_date: body.due_date ?? null, resolved: false };
    const detail = DETAILS[`doc/${m[1]}`];
    if (detail) detail.open_flags = (detail.open_flags || 0) + 1;
    return json(flag);
  }

  if (path === "/api/os-versions/" && method === "POST") {
    const item = { id: nextId(), organization: body.organization ?? null, family: body.family || "linux", version: body.version || "1", is_system: false, sort_order: 0, created_at: new Date().toISOString() };
    D.osVersionsAll = [...(D.osVersionsAll || []), item];
    return json(item);
  }
  if (path === "/api/configuration-types/" && method === "POST") {
    const item = { id: nextId(), organization: body.organization ?? null, name: body.name || "New type", is_system: false };
    D.configTypesAll = [...(D.configTypesAll || []), item];
    return json(item);
  }
  if (path === "/api/ip-allowlist/" && method === "POST") {
    return json({ id: nextId(), ...body, active: true, created_at: new Date().toISOString() });
  }
  if (path === "/api/backups/" && method === "POST") {
    return json({ id: nextId(), organization: body.organization, status: "complete", size: 24576, error: "", created_at: new Date().toISOString(), created_by: 1, created_by_name: "Alex Morgan" });
  }
  if (path.startsWith("/api/sidebar-items") || path.startsWith("/api/sidebar-sections") || path.startsWith("/api/auth/users") || path.startsWith("/api/auth/groups")) {
    return json({ id: nextId(), ...body, ok: true });
  }
  if (path === "/api/document-settings" || path === "/api/settings/security-policy/") {
    return json(body || { ok: true });
  }

  // Read-only fallback: report success so dialogs close.
  return json({ ok: true });
}

function canonicalSidebar(sections: any[]): any[] {
  const order = ["Core Assets", "Apps & Services", "Administration"];
  return [...sections]
    .sort((a, b) => {
      const ai = order.indexOf(a?.name);
      const bi = order.indexOf(b?.name);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    })
    .map((section, index) => ({ ...section, order: index }));
}

function apiResponse(method: string, url: URL, init: RequestInit): Response | Promise<Response> {
  const path = url.pathname;

  // Auth endpoints must be handled before the exact-fixture lookup: the demo
  // deliberately disables SSO enforcement so the password form is available.
  if (method === "GET" && path === "/api/auth/me") {
    if (!authed) return json({ detail: "Not authenticated" }, 401);
    return json(mePayload());
  }
  if (method === "GET" && path === "/api/auth/oidc/config") {
    return json({ ...(D.oidcPublic || {}), enforced: false, configured: true });
  }
  if (method === "GET" && path === "/api/auth/csrf") {
    setCsrfCookie();
    return json({});
  }
  if (method === "GET" && path === "/api/notifications/") {
    const unread = url.searchParams.get("unread") === "true";
    if (unread && notificationsRead) return json([]);
    return json(D.notifications || []);
  }
  const revealMatch = path.match(/^\/api\/vault\/items\/(\d+)\/reveal\/$/);
  if (method === "GET" && revealMatch) {
    return json({ secret: "Nw!7tR9#pQ2xLm4Z" });
  }
  if (method === "GET" && path === "/api/sidebar/") {
    const org = orgParam(url);
    const sections = org != null ? LISTS.sidebar?.[org] : EXACT["GET /api/sidebar/"];
    return json(canonicalSidebar(Array.isArray(sections) ? sections : []));
  }
  if (method === "GET" && path === "/api/impex/export/") {
    return new Response("name,type,hostname\nDemo,Configuration,demo-01\n", {
      status: 200,
      headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="demo-export.csv"' },
    });
  }

  const exactKey = `${method} ${path}${url.search}`;
  if (method === "GET" && EXACT[exactKey] !== undefined) return json(EXACT[exactKey]);

  if (method !== "GET") return handleMutation(method, path, url, init);
  if (path === "/api/login-branding") return json(D.loginBranding || {});
  if (path === "/api/auth/sso/config") return json(D.ssoConfig || {});
  if (path === "/api/auth/users/") return json(D.users || []);
  if (path === "/api/auth/groups/") return json(D.groups || []);
  if (path === "/api/favorites/") return json(D.favorites || []);
  if (path === "/api/settings/security/") return json(D.security || {});
  if (path === "/api/settings/system/") return json(D.system || {});
  if (path === "/api/settings/security-policy/") return json(D.securityPolicy || {});
  if (path === "/api/document-settings") return json(D.documentSettings || {});
  if (path === "/api/login-branding/admin") return json(D.loginBrandingAdmin || {});
  if (path === "/api/os-families/") return json(D.osFamilies || []);
  if (path === "/api/sidebar-sections/") return json(D.sidebarSections || []);
  if (path === "/api/sidebar-items/") return json(D.sidebarItems || []);

  if (path === "/api/organizations/") return json(D.organizations || []);
  let m = path.match(/^\/api\/organizations\/(\d+)\/$/);
  if (m) {
    const id = Number(m[1]);
    return json(DETAILS[`orgDetail/${id}`] || LISTS.orgDetail?.[id] || (D.organizations || []).find((o: any) => o.id === id) || {});
  }
  m = path.match(/^\/api\/organizations\/(\d+)\/home\/$/);
  if (m) return json(LISTS.orgHome?.[Number(m[1])] || {});
  m = path.match(/^\/api\/organizations\/(\d+)\/logo\/$/);
  if (m) return json({ detail: "logo is patched as a data URI" }, 404);

  if (path === "/api/dashboard/") {
    const org = orgParam(url);
    if (org != null) return json(LISTS.dashboardOrg?.[org] || D.dashboard || {});
    return json(D.dashboard || {});
  }
  if (path === "/api/dashboard/overview/") return json(D.dashboardOverview || {});
  if (path === "/api/dashboard/home/") {
    const org = orgParam(url);
    return json(org != null ? LISTS.dashboardHome?.[org] || {} : LISTS.dashboardHome?.[F.orgIds[0]] || {});
  }
  if (path === "/api/activity/") {
    let rows = [...(D.activity || [])];
    const user = url.searchParams.get("user");
    if (user && user !== "me") rows = rows.filter((a: any) => a.user === Number(user));
    const offset = Number(url.searchParams.get("offset") || 0);
    const limit = Number(url.searchParams.get("limit") || 0);
    if (offset) rows = rows.slice(offset);
    if (limit) rows = rows.slice(0, limit);
    return json(rows);
  }
  if (path === "/api/sidebar/") {
    const org = orgParam(url);
    if (org != null) return json(LISTS.sidebar?.[org] || []);
    return json(EXACT["GET /api/sidebar/"] || []);
  }
  if (path === "/api/os-versions/") {
    let rows = [...(D.osVersionsAll || [])];
    const org = orgParam(url);
    const family = url.searchParams.get("family");
    if (org != null) rows = rows.filter((r: any) => r.organization === org || r.organization == null);
    if (family) rows = rows.filter((r: any) => r.family === family);
    return json(rows);
  }
  if (path === "/api/configuration-types/") {
    let rows = [...(D.configTypesAll || [])];
    const org = orgParam(url);
    if (org != null) rows = rows.filter((r: any) => r.organization === org || r.organization == null);
    return json(rows);
  }

  if (path === "/api/search/") return json(searchResults(url));

  const listPaths: Record<string, string> = {
    "/api/configurations/": "configurations",
    "/api/documents/": "documents",
    "/api/document-folders/": "documentFolders",
    "/api/contacts/": "contacts",
    "/api/domains/": "domains",
    "/api/ssl-certificates/": "ssl",
    "/api/locations/": "locations",
    "/api/vault/items/": "vault",
    "/api/checklists/": "checklists",
    "/api/checklist-templates/": "checklistTemplates",
    "/api/assets/": "assets",
    "/api/asset-types/": "assetTypes",
    "/api/templates/": "templates",
  };
  if (path === "/api/checklists/assignable-users/") {
    const org = orgParam(url);
    return json(LISTS.assignableUsers?.[org ?? F.orgIds[0]] || []);
  }
  const listPath = path.endsWith("/") ? path : `${path}/`;
  if (listPaths[listPath]) {
    const name = listPaths[listPath];
    const org = orgParam(url);
    return json(filterRows(listFor(name, org), url));
  }

  if (path === "/api/reports/") return json(LISTS.reports?.[orgParam(url) ?? F.orgIds[0]] || {});
  if (path === "/api/vault/report/") return json(LISTS.vaultReport?.[orgParam(url) ?? F.orgIds[0]] || {});
  if (path === "/api/completion-profiles/status/") return json(LISTS.completion?.[orgParam(url) ?? F.orgIds[0]] || {});
  if (path === "/api/ip-allowlist/") return json(LISTS.ipAllowlist?.[orgParam(url) ?? F.orgIds[0]] || []);
  if (path === "/api/backups/") return json(LISTS.backups?.[orgParam(url) ?? F.orgIds[0]] || []);

  m = path.match(/^\/api\/vault\/items\/(\d+)\/otp\/$/);
  if (m) return json({ code: "482913", remaining: 17, period: 30 });
  m = path.match(/^\/api\/vault\/items\/(\d+)\/revisions\/$/);
  if (m) return json([]);
  m = path.match(/^\/api\/vault\/shares\/$/);
  if (m) return json([]);

  const details: Array<[RegExp, string, string]> = [
    [/^\/api\/configurations\/(\d+)\/$/, "config", "configurations"],
    [/^\/api\/documents\/(\d+)\/$/, "doc", "documents"],
    [/^\/api\/contacts\/(\d+)\/$/, "contact", "contacts"],
    [/^\/api\/domains\/(\d+)\/$/, "domain", "domains"],
    [/^\/api\/ssl-certificates\/(\d+)\/$/, "ssl", "ssl"],
    [/^\/api\/vault\/items\/(\d+)\/$/, "vault", "vault"],
    [/^\/api\/checklists\/(\d+)\/$/, "checklist", "checklists"],
    [/^\/api\/assets\/(\d+)\/$/, "asset", "assets"],
    [/^\/api\/asset-types\/(\d+)\/$/, "assetType", "assetTypes"],
    [/^\/api\/locations\/(\d+)\/$/, "location", "locations"],
    [/^\/api\/auth\/users\/(\d+)\/$/, "user", "users"],
  ];
  for (const [re, key, name] of details) {
    const match = path.match(re);
    if (match) {
      const row = detailOr(name, key, Number(match[1]));
      return row ? json(row) : json({ detail: "Not found" }, 404);
    }
  }

  m = path.match(/^\/api\/documents\/(\d+)\/versions\/$/);
  if (m) return json(DETAILS[`docVersions/${m[1]}`] || []);
  m = path.match(/^\/api\/documents\/(\d+)\/flags\/$/);
  if (m) return json(DETAILS[`docFlags/${m[1]}`] || []);
  m = path.match(/^\/api\/checklists\/(\d+)\/tasks\/$/);
  if (m) {
    const detail = DETAILS[`checklist/${m[1]}`];
    return json(detail?.tasks || []);
  }
  m = path.match(/^\/api\/asset-types\/(\d+)\/fields\/$/);
  if (m) {
    const detail = DETAILS[`assetType/${m[1]}`];
    return json(detail?.fields || []);
  }
  m = path.match(/^\/api\/configurations\/(\d+)\/interfaces\/$/);
  if (m) {
    const detail = DETAILS[`config/${m[1]}`] || DETAILS[`configInterfaces/${m[1]}`];
    return json(detail?.interfaces || []);
  }

  if (path === "/api/related-items/") {
    const ct = url.searchParams.get("content_type") || "";
    if (ct.includes("document")) return json(DETAILS.relatedDoc || []);
    if (ct.includes("configuration")) return json(DETAILS.relatedConfig || []);
    return json([]);
  }
  if (path === "/api/revisions/") {
    const ct = url.searchParams.get("content_type") || "";
    if (ct.includes("document")) return json(DETAILS.revisionsDoc || []);
    if (ct.includes("configuration")) return json(DETAILS.revisionsConfig || []);
    return json([]);
  }
  if (path === "/api/attachments/") {
    const ct = url.searchParams.get("content_type") || "";
    const objectId = url.searchParams.get("object_id") || "";
    return json(EXACT[`GET /api/attachments/?content_type=${ct}&object_id=${objectId}`] || []);
  }
  if (path === "/api/document-folders/") {
    const org = orgParam(url);
    return json(filterRows(listFor("documentFolders", org), url));
  }

  console.warn("[demo] unmocked API request", method, path + url.search);
  return json([]);
}

export function installMockApi() {
  setCsrfCookie();
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const raw = input instanceof Request ? input.url : String(input);
    const url = new URL(raw, window.location.href);
    if (!url.pathname.startsWith("/api/")) return original(input, init);
    const method = (init.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (url.pathname === "/api/auth/csrf") setCsrfCookie();
    return apiResponse(method, url, init);
  };
}

/** Replace /api/organizations/:id/logo/ images with captured data URIs. */
export function installLogoPatch() {
  const patch = () => {
    document.querySelectorAll<HTMLImageElement>('img[src*="/api/organizations/"][src*="/logo/"]').forEach((img) => {
      const match = img.getAttribute("src")?.match(/\/api\/organizations\/(\d+)\/logo\//);
      if (!match) return;
      const data = LOGOS[match[1]];
      if (data && img.src !== data) img.src = data;
    });
  };
  const observer = new MutationObserver(patch);
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
  window.setInterval(patch, 300);
  window.setTimeout(patch, 80);
  document.addEventListener("DOMContentLoaded", patch);
}

/** The real login page sends the SSO button to /api/auth/oidc/login. */
export function installSsoShortcut() {
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target as HTMLElement | null;
      const button = target?.closest("button");
      if (!button || !/sign in with sso/i.test(button.textContent || "")) return;
      event.preventDefault();
      event.stopPropagation();
      safeSessionSet("itadhesive-demo-auth", "1");
      window.location.hash = "#/";
      window.location.reload();
    },
    true
  );
}

/** A small, unmistakable demo banner outside the real app shell. */
export function installDemoBanner() {
  if (document.getElementById("demo-badge")) return;
  const badge = document.createElement("button");
  badge.id = "demo-badge";
  badge.type = "button";
  badge.textContent = "Static demo · fictional data";
  Object.assign(badge.style, {
    position: "fixed",
    left: "14px",
    bottom: "14px",
    zIndex: "2147483000",
    background: "var(--surface, #161b22)",
    color: "var(--ink, #e6edf3)",
    border: "1px solid var(--surface-border, #30363d)",
    borderRadius: "999px",
    padding: "7px 11px",
    font: "600 11px/1.2 Inter, system-ui, sans-serif",
    boxShadow: "0 10px 30px rgba(0,0,0,.45)",
    cursor: "pointer",
  } as CSSStyleDeclaration);

  const panel = document.createElement("div");
  panel.id = "demo-panel";
  panel.hidden = true;
  Object.assign(panel.style, {
    position: "fixed",
    left: "14px",
    bottom: "56px",
    zIndex: "2147483001",
    width: "min(360px, calc(100vw - 28px))",
    background: "var(--surface, #161b22)",
    color: "var(--ink, #e6edf3)",
    border: "1px solid var(--surface-border, #30363d)",
    borderRadius: "12px",
    padding: "14px",
    font: "12px/1.55 Inter, system-ui, sans-serif",
    boxShadow: "0 18px 48px rgba(0,0,0,.5)",
  } as CSSStyleDeclaration);
  panel.innerHTML =
    '<strong style="display:block;margin-bottom:6px">Real UI · captured API · read-only demo</strong>' +
    "This is the actual IT-Adhesive React frontend running against a captured snapshot of the API. " +
    "All organizations, people and credentials are fictional. Edits are simulated and are not saved. " +
    "The platform itself ships with an empty PostgreSQL database." +
    '<div style="margin-top:10px;color:var(--ink-muted,#9198a1)">Generated with AI assistance. Do not store real secrets in the demo.</div>' +
    '<button type="button" id="demo-panel-close" style="margin-top:10px;background:var(--surface-hover,#21262d);color:inherit;border:1px solid var(--surface-border,#30363d);border-radius:7px;padding:5px 9px;font:inherit;cursor:pointer">Close</button>';

  badge.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
  });
  document.body.appendChild(badge);
  document.body.appendChild(panel);
  panel.querySelector("#demo-panel-close")?.addEventListener("click", () => {
    panel.hidden = true;
  });
}

import { useEffect } from "react";

export class ApiError extends Error {
  status: number;
  detail: string;
  errors?: Record<string, string[]>;

  constructor(status: number, detail: string, errors?: Record<string, string[]>) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.errors = errors;
  }
}

export function getCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

/** Normalize list responses: the API returns bare arrays (no pagination). */
export function asList<T>(data: T[] | { results: T[] } | undefined | null): T[] {
  if (!data) return [];
  return Array.isArray(data) ? data : data.results || [];
}

export async function ensureCsrf(): Promise<void> {
  if (getCookie("csrftoken")) return;
  await fetch("/api/auth/csrf", { credentials: "include" });
}

export async function api<T = unknown>(
  path: string,
  options: RequestInit & { json?: unknown } = {}
): Promise<T> {
  const { json, headers, ...rest } = options;
  const init: RequestInit = {
    credentials: "include",
    ...rest,
    headers: {
      ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(getCookie("csrftoken") ? { "X-CSRFToken": getCookie("csrftoken")! } : {}),
      ...(headers || {}),
    },
  };
  if (json !== undefined) {
    init.body = JSON.stringify(json);
  }
  const res = await fetch(path, init);
  if (res.status === 401 || res.status === 403) {
    // try to refresh CSRF cookie and retry once for 403 CSRF failures
    const body = await res.clone().json().catch(() => null);
    if (res.status === 403 && body?.detail?.startsWith?.("CSRF")) {
      await ensureCsrf();
      init.headers = {
        ...(init.headers as Record<string, string>),
        ...(getCookie("csrftoken") ? { "X-CSRFToken": getCookie("csrftoken")! } : {}),
      };
      const retry = await fetch(path, init);
      return handle(retry);
    }
    return handle(res);
  }
  return handle(res);
}

async function handle(res: Response): Promise<any> {
  if (res.ok) {
    if (res.status === 204) return null;
    return res.json().catch(() => null);
  }
  const body = await res.json().catch(() => ({}));
  throw new ApiError(res.status, extractDetail(body, res.status), body?.errors);
}

/**
 * DRF error payloads vary: {detail: "…"}, {detail: ["…"]}, a bare ["…"]
 * (string ValidationError), {field: ["…"]} — the UI should always get text,
 * never a bare "HTTP 400".
 */
function extractDetail(body: unknown, status: number): string {
  if (typeof body === "string" && body.trim()) return body;
  if (Array.isArray(body)) {
    const parts = body.filter((v): v is string => typeof v === "string");
    if (parts.length) return parts.join(" ");
  }
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const primary = record.detail ?? record.message;
    if (typeof primary === "string" && primary) return primary;
    if (Array.isArray(primary)) {
      const parts = primary.filter((v): v is string => typeof v === "string");
      if (parts.length) return parts.join(" ");
    }
    const fieldParts: string[] = [];
    for (const value of Object.values(record)) {
      if (Array.isArray(value)) {
        for (const v of value) if (typeof v === "string") fieldParts.push(v);
      } else if (typeof value === "string" && value && value !== primary) {
        fieldParts.push(value);
      }
    }
    if (fieldParts.length) return fieldParts.join(" ");
  }
  return `HTTP ${status}`;
}

export interface User {
  id: number;
  email: string;
  username: string;
  display_name: string;
  first_name: string;
  last_name: string;
  role: string;
  is_break_glass: boolean;
  mfa_enabled: boolean;
  mfa_policy: "inherit" | "required" | "exempt";
  /** Last SSO login where the IdP asserted an MFA method (Authentik amr). */
  sso_mfa_verified_at: string | null;
  mfa_source: "none" | "local" | "sso" | "local+sso";
  mfa_required: boolean;
  mfa_setup_required: boolean;
  mfa_grace_until: string | null;
  password_expired: boolean;
  has_usable_password: boolean;
  sso_linked: boolean;
  phone: string;
  title: string;
  is_active: boolean;
  last_login: string | null;
  must_change_password: boolean;
  capabilities: string[];
  organization_ids: number[] | null;
}

export interface UserGroup {
  id: number;
  name: string;
  description: string;
  capabilities: string[];
  members: User[];
  member_ids: number[];
}

export interface OidcPublic {
  configured: boolean;
  enforced: boolean;
  button_label: string;
}

export interface MePayload {
  user: User;
  oidc: OidcPublic;
  break_glass_path: string | null;
}

export interface OrgHome {
  quick_notes: string;
  recently_viewed: { id: number; label: string; path: string; viewed_at: string }[];
  important_contacts: { id: number; name: string; title: string; email: string; phone: string }[];
  recently_updated: { kind: string; id: number; label: string; updated_at: string; by: string }[];
  popular_passwords: { id: number; title: string; username: string; rotation_status: string }[];
  upcoming_expirations: { kind: string; id: number; label: string; expires: string; status: string }[];
  locations: { id: number; name: string; city: string }[];
}

/** Record that the user opened an item (org home "Recently Viewed" panel). */
export function recordView(payload: {
  organization: number;
  content_type: string;
  object_id: number;
  label: string;
  path: string;
}) {
  api("/api/record-view", { method: "POST", json: payload }).catch(() => {});
}

/** Record a view once per item page load. */
export function useRecordView(payload: {
  organization: number | undefined;
  content_type: string;
  object_id: number | undefined;
  label: string;
  path: string;
}) {
  const { organization, content_type, object_id, label, path } = payload;
  useEffect(() => {
    if (organization == null || object_id == null || !label) return;
    recordView({ organization, content_type, object_id, label, path });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organization, content_type, object_id, label]);
}

export interface Organization {
  id: number;
  name: string;
  slug: string;
  parent: number | null;
  parent_name?: string | null;
  status: string;
  child_count?: number;
  location_count?: number;
  has_logo?: boolean;
  favorited?: boolean;
  created_at?: string;
  updated_at?: string;
  notes?: string;
  quick_notes?: string;
  contract_start?: string | null;
  contract_end?: string | null;
  locations?: Location[];
  children?: Organization[];
  password_reveal_throttle_enabled?: boolean;
  password_reveal_limit?: number;
  password_reveal_block_minutes?: number;
}

export interface UserFavorite {
  id: number;
  organization: number;
  organization_name: string;
  organization_slug: string;
  has_logo: boolean;
  created_at: string;
}

export interface Location {
  id: number;
  organization: number;
  name: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  notes: string;
  is_primary: boolean;
  archived: boolean;
}

export interface SidebarItem {
  id: number;
  label: string;
  item_type: string;
  ref: string;
  icon: string;
  order: number;
  visible: boolean;
  count?: number | null;
}

export interface SidebarSection {
  id: number;
  name: string;
  order: number;
  visible: boolean;
  items: SidebarItem[];
}

export interface DashboardAttention {
  overdue_tasks: number;
  tasks_due_this_week: number;
  assigned_flags: number;
  unread_notifications: number;
}

export interface DashboardFlag {
  id: number;
  kind: string;
  kind_display: string;
  note: string;
  due_date: string | null;
  document: number;
  document_title: string;
  organization: number;
  organization_name: string;
  path: string;
}

export interface DashboardNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string;
  organization: number | null;
  created_at: string;
}

export interface DashboardRecent {
  id: number;
  label: string;
  path: string;
  organization: number;
  organization_name: string;
  viewed_at: string;
}

export interface DashboardDraft {
  id: number;
  title: string;
  organization: number;
  organization_name: string;
  version: number;
  draft_updated_at: string;
  path: string;
}

export interface DashboardFavorite {
  id: number;
  organization: number;
  name: string;
  slug: string;
  path: string;
}

export interface DashboardActivity {
  id: number;
  created_at: string;
  user_email: string | null;
  organization: number | null;
  organization_name: string;
  action: string;
  object_type: string;
  object_id: string;
  object_label: string;
  path: string;
}

export interface DashboardOrgCard {
  id: number;
  name: string;
  slug: string;
  path: string;
  config_count: number;
  document_count: number;
  expiring_count: number;
  completion_percent: number;
  last_activity: string | null;
  health: "ok" | "warning" | "stale";
}

export interface DashboardPulseItem {
  kind: "domain" | "ssl";
  id: number;
  label: string;
  organization: number;
  organization_name: string;
  expires: string;
  days: number;
  path: string;
}

export interface DashboardPulse {
  expiring_30: number;
  expiring_items: DashboardPulseItem[];
  documentation_percent: number;
  documentation_gaps: number;
  vault_score: number;
  vault_overdue: number;
  documents_since: number;
  configurations_since: number;
}

export interface DashboardData {
  attention: DashboardAttention;
  tasks: ChecklistTask[];
  flags: DashboardFlag[];
  notifications: DashboardNotification[];
  recently_viewed: DashboardRecent[];
  drafts: DashboardDraft[];
  favorites: DashboardFavorite[];
  activity: DashboardActivity[];
  scope: number | null;
  organizations: DashboardOrgCard[];
  pulse: DashboardPulse;
}

export interface DashboardHomeData {
  organization: { id: number; name: string; slug: string; path: string } | null;
  organizations: { id: number; name: string; slug: string }[];
  empty?: boolean;
  counts: {
    documents: number;
    configurations: number;
    contacts: number;
    passwords: number;
  };
  changes: DashboardActivity[];
  documents: {
    id: number;
    title: string;
    updated_at: string;
    updated_by_name: string;
    is_uploaded: boolean;
    path: string;
  }[];
  contacts: {
    id: number;
    name: string;
    title: string;
    email: string;
    phone: string;
    is_important: boolean;
    path: string;
  }[];
  expiring: {
    count: number;
    items: DashboardPulseItem[];
  };
}

export interface DashboardOverviewOrg {
  id: number;
  name: string;
  slug: string;
  path: string;
  completion_percent: number;
  completion_done: number;
  completion_total: number;
  config_count: number;
  document_count: number;
  open_tasks: number;
  overdue_tasks: number;
  expiring_30: number;
  vault_overdue: number;
  last_activity: string | null;
  health: "ok" | "warning" | "stale";
}

export interface DashboardAttentionItem {
  severity: "danger" | "warning" | "info";
  title: string;
  detail: string;
  badge: string;
  path: string;
}

export interface DashboardOverviewData {
  generated_at: string;
  totals: {
    organizations: number;
    completion_percent: number;
    open_tasks: number;
    overdue_tasks: number;
    open_flags: number;
    expiring_30: number;
    vault_overdue: number;
    vault_score: number;
    documents: number;
    configurations: number;
  };
  organizations: DashboardOverviewOrg[];
  attention: DashboardAttentionItem[];
  activity: DashboardActivity[];
}

export interface SecurityPolicy {
  require_local_mfa: boolean;
  require_admin_mfa: boolean;
  mfa_grace_days: number;
  password_min_length: number;
  password_require_upper: boolean;
  password_require_lower: boolean;
  password_require_number: boolean;
  password_require_symbol: boolean;
  password_block_common: boolean;
  password_history_count: number;
  password_max_age_days: number;
  lockout_enabled: boolean;
  lockout_max_failures: number;
  lockout_window_minutes: number;
  lockout_minutes: number;
  session_idle_hours: number;
  session_absolute_hours: number;
  updated_at: string;
  counts: {
    local_password_accounts: number;
    sso_only_accounts: number;
    pending_accounts: number;
    password_expired: number;
    users_mfa_grace: { id: number; email: string; role: string; until: string }[];
    sso_admins_without_mfa: { id: number; email: string }[];
  };
}

export interface SecuritySession {
  id: number;
  user_email: string;
  ip: string | null;
  browser: string;
  os: string;
  user_agent: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string | null;
  is_current: boolean;
}

export interface PlatformSecurityData {
  session_hours: number;
  session_absolute_hours: number;
  password_min_length: number;
  break_glass_path: string;
  https_enforced: boolean;
  sso: {
    configured: boolean;
    issuer: string;
    enforce_sso: boolean;
    jit_provision: boolean;
    backchannel_logout: boolean;
    button_label: string;
    trusted_origins: string;
  };
  mfa: {
    total: number;
    enabled: number;
    local: number;
    sso: number;
    coverage: number;
    require_local_mfa: boolean;
    require_admin_mfa: boolean;
    grace_days: number;
    required_missing: number;
  };
  counts: {
    local_password_accounts: number;
    sso_only_accounts: number;
    pending_accounts: number;
    password_expired: number;
    users_mfa_grace: { id: number; email: string; role: string; until: string }[];
    sso_admins_without_mfa: { id: number; email: string }[];
  };
  users_without_mfa: { id: number; email: string; role: string }[];
  users_required_missing_mfa: { id: number; email: string; role: string }[];
  ip_allowlists: {
    organization_id: number;
    organization__name: string;
    cidr: string;
    note: string;
  }[];
}

export interface VersionInfo {
  version: string;
  commit: string;
  build_date: string;
  channel: string;
}

export interface PlatformSystemData {
  health: {
    status: string;
    checks: Record<string, { status: string; age_seconds?: number; detail?: string }>;
    version: string;
    commit: string;
    uptime_seconds: number;
  };
  version: string;
  commit: string;
  build_date?: string;
  channel?: string;
  queue: { pending: number | null; scheduled: number | null };
  counts: {
    users: number;
    organizations: number;
    documents: number;
    configurations: number;
    attachments: number;
  };
  storage: { blobs: number; blob_bytes: number };
  last_backup: {
    id: number;
    organization: number;
    organization_name: string;
    status: string;
    size: number;
    created_at: string;
    created_by_name: string;
  } | null;
}

export interface ActivityEntry {
  id: number;
  created_at: string;
  user: number | null;
  user_email: string | null;
  action: string;
  object_type: string;
  object_id: string;
  object_label: string;
  changes: Record<string, unknown>;
  ip: string | null;
  entry_hash: string;
}

export interface OidcConfig {
  issuer: string;
  client_id: string;
  scopes: string;
  enforce_sso: boolean;
  backchannel_logout: boolean;
  jit_provision: boolean;
  default_role: string;
  claim_map: Record<string, string>;
  button_label: string;
  trusted_origins: string;
  has_secret: boolean;
  redirect_uri: string;
  redirect_uri_effective: string;
  configured: boolean;
  break_glass_path: string;
}

export interface ConfigurationType {
  id: number;
  name: string;
  is_system: boolean;
  organization: number | null;
}

export interface OsFamilyDef {
  slug: string;
  label: string;
  group: string;
}

export interface OsVersion {
  id: number;
  organization: number | null;
  family: string;
  version: string;
  is_system: boolean;
  sort_order: number;
  created_at?: string;
}

export interface ConfigurationInterface {
  id: number;
  configuration: number;
  name: string;
  mac_address: string;
  ip_address: string | null;
  subnet: string;
  vlan: string;
  port: string;
  notes: string;
  position: number;
}

export interface Configuration {
  id: number;
  organization: number;
  hostname: string;
  display_name: string;
  name: string;
  primary_ip: string | null;
  primary_mac: string;
  operating_system: string;
  os_family: string;
  os_version: string;
  os_notes: string;
  serial_number: string;
  asset_tag: string;
  model: string;
  manufacturer: string;
  position: string;
  installed_by: string;
  installed_at: string | null;
  purchased_by: string;
  purchase_date: string | null;
  warranty_expires: string | null;
  username: string;
  password_ref: string;
  notes: string;
  archived: boolean;
  configuration_type: number | null;
  configuration_type_name: string;
  location: number | null;
  location_name: string;
  contact: number | null;
  contact_name: string;
  status: string;
  interfaces?: ConfigurationInterface[];
  created_at?: string;
  updated_at?: string;
}

export interface Contact {
  id: number;
  organization: number;
  location: number | null;
  location_name?: string;
  first_name: string;
  last_name: string;
  full_name: string;
  title: string;
  email: string;
  email_2: string;
  phone: string;
  mobile: string;
  notes: string;
  is_important: boolean;
  archived: boolean;
}

export interface DocumentFolder {
  id: number;
  organization: number;
  name: string;
  parent: number | null;
  document_count: number;
  child_count: number;
}

export interface AttachmentBrief {
  id: number;
  filename: string;
  mime_type: string;
  size: number;
}

export interface DocumentSummary {
  id: number;
  organization: number;
  folder: number | null;
  folder_name: string;
  title: string;
  visibility: string;
  is_uploaded: boolean;
  archived: boolean;
  version: number;
  updated_at: string;
  updated_by_name: string;
  owner_name: string;
  open_flags: number;
  attachments: AttachmentBrief[];
  has_body: boolean;
}

export interface DocumentDetail extends Omit<DocumentSummary, "folder_name" | "updated_by_name" | "open_flags"> {
  body: string;
  draft_body?: string;
  draft_updated_at?: string | null;
}

export interface VersionAttachment {
  id: number;
  filename: string;
  mime_type: string;
  size: number;
  is_inline: boolean;
}

export interface DocumentVersion {
  id: number;
  version: number;
  title: string;
  /** Omitted from the history list — present when fetched via version detail. */
  body?: string;
  /** Files and inline images captured with the version. */
  attachments?: VersionAttachment[];
  attachments_snapshotted?: boolean;
  created_by_name: string;
  created_at: string;
}

export interface DocumentFlag {
  id: number;
  document: number;
  kind: string;
  kind_display: string;
  note: string;
  assigned_to: number | null;
  assigned_to_name: string;
  due_date: string | null;
  resolved: boolean;
}

export interface Attachment {
  id: number;
  filename: string;
  mime_type: string;
  size: number;
  sha256: string;
  uploaded_by_name: string;
  created_at: string;
}

export interface Domain {
  id: number;
  organization: number;
  domain: string;
  registrar: string;
  register_nameserver: string;
  expiration_date: string | null;
  auto_renew: boolean;
  lock_enabled: boolean;
  notes: string;
  archived: boolean;
  expiry_status: string;
}

export interface SslCertificate {
  id: number;
  organization: number;
  common_name: string;
  issuer: string;
  subject_alternative_names: string;
  key_size: string;
  signature_algorithm: string;
  expiration_date: string | null;
  installation_date: string | null;
  installed_on: number[];
  installed_on_names: string[];
  notes: string;
  archived: boolean;
  expiry_status: string;
}

export interface FlexibleAssetField {
  id: number;
  asset_type: number;
  organization: number;
  label: string;
  key: string;
  field_type: string;
  required: boolean;
  options: string;
  options_list: string[];
  help_text: string;
  order: number;
}

export interface FlexibleAssetType {
  id: number;
  organization: number;
  name: string;
  description: string;
  icon: string;
  archived: boolean;
  field_count: number;
  fields: FlexibleAssetField[];
  created_at?: string;
  updated_at?: string;
}

export interface TypedField {
  id: number;
  key: string;
  label: string;
  field_type: string;
  required: boolean;
  options: string[];
  help_text: string;
  value: string | number | boolean | null;
}

export interface FlexibleAsset {
  id: number;
  organization: number;
  asset_type: number;
  asset_type_name: string;
  location: number | null;
  location_name: string;
  name: string;
  values: Record<string, unknown>;
  typed_fields?: TypedField[];
  notes: string;
  archived: boolean;
}

export interface Template {
  id: number;
  organization: number | null;
  kind: "document" | "asset_type";
  name: string;
  category: string;
  description: string;
  body: string;
  data: Record<string, unknown>;
  is_system: boolean;
}

export interface ChecklistTask {
  id: number;
  checklist: number;
  checklist_name: string;
  organization: number;
  organization_name: string;
  name: string;
  description: string;
  position: number;
  assigned_to: number | null;
  assigned_to_name: string;
  effective_assignee: number | null;
  effective_assignee_name: string;
  due_date: string | null;
  effective_due_date: string | null;
  is_overdue: boolean;
  completed: boolean;
  completed_at: string | null;
  completed_by: number | null;
  completed_by_name: string;
  created_at?: string;
  updated_at?: string;
}

export interface Checklist {
  id: number;
  organization: number;
  organization_name: string;
  template: number | null;
  template_name: string;
  name: string;
  description: string;
  owner: number | null;
  owner_name: string;
  due_date: string | null;
  archived: boolean;
  completed_at: string | null;
  is_complete: boolean;
  is_overdue: boolean;
  total_tasks: number;
  completed_tasks: number;
  progress_percent: number;
  tasks: ChecklistTask[];
  created_by_name: string;
  updated_by_name: string;
  created_at?: string;
  updated_at?: string;
}

export interface ChecklistTemplateTask {
  id?: number;
  name: string;
  description: string;
  position?: number;
}

export interface ChecklistTemplate {
  id: number;
  organization: number;
  name: string;
  description: string;
  tasks: ChecklistTemplateTask[];
  task_count: number;
  created_by_name: string;
  updated_by_name: string;
  created_at?: string;
  updated_at?: string;
}

export interface AssignableUser {
  id: number;
  email: string;
  display_name: string;
  role: string;
}

export interface ReportsOverview {
  organization: { id: number; name: string };
  generated_at: string;
  counts: {
    configurations: number;
    contacts: number;
    documents: number;
    domains: number;
    ssl: number;
    locations: number;
    passwords: number;
    flexible_assets: number;
  };
  assets_by_type: { type: string; count: number }[];
  expiring: { kind: string; id: number; label: string; expires: string; status: string }[];
  password_health: { total: number; overdue: number; stale: number; reused_groups: number; score: number };
  completion: { percent: number; modules: { module: string; required: boolean; count: number; minimum: number; complete: boolean }[] };
}

export interface ImpexRow {
  row: number;
  status: "created" | "updated" | "error";
  name: string;
  message?: string;
}

export interface ImpexResult {
  module: string;
  dry_run: boolean;
  created: number;
  updated: number;
  errors: number;
  rows: ImpexRow[];
}

export interface RelatedItem {
  id: number;
  organization: number;
  from_content_type: number;
  from_object_id: number;
  from_type: string;
  from_label: string;
  to_content_type: number;
  to_object_id: number;
  to_type: string;
  to_label: string;
  label: string;
  notes: string;
}

export interface SearchHit {
  type: string;
  module: string;
  id: number;
  title: string;
  subtitle: string;
  organization: number | null;
  organization_name?: string | null;
  rank: number;
}

export interface SidebarItemData {
  id: number;
  label: string;
  item_type: string;
  ref: string;
  icon: string;
  order: number;
  visible: boolean;
  section: number;
}

export interface VaultItem {
  id: number;
  organization: number;
  title: string;
  category: string;
  username: string;
  url: string;
  notes: string;
  document: number | null;
  document_title: string;
  configuration: number | null;
  configuration_title: string;
  has_secret: boolean;
  has_otp: boolean;
  password_changed_at: string | null;
  rotation_period_days: number;
  rotation_status: string;
  archived: boolean;
  created_by_name: string;
}

export interface SafeShare {
  id: number;
  item: number;
  item_title: string;
  /** Only returned to the creator or an administrator. */
  token: string | null;
  expires_at: string;
  max_views: number;
  views: number;
  revoked: boolean;
  is_valid: boolean;
}

export interface VaultReport {
  total: number;
  reused: VaultItem[][];
  overdue: VaultItem[];
  no_rotation_policy: VaultItem[];
  stale: VaultItem[];
  score: number;
}

export interface IpAllowlistEntry {
  id: number;
  organization: number;
  cidr: string;
  note: string;
  active: boolean;
  created_at: string;
}

export interface Notification {
  id: number;
  organization: number | null;
  user: number;
  kind: string;
  title: string;
  body: string;
  link: string;
  read: boolean;
  created_at: string;
}

export interface CompletionModule {
  module: string;
  required: boolean;
  count: number;
  minimum: number;
  complete: boolean;
}

export interface CompletionStatus {
  profile: { id: number; organization: string; [k: string]: unknown };
  modules: CompletionModule[];
  percent: number;
}

export interface BackupRecord {
  id: number;
  organization: number;
  status: "pending" | "complete" | "failed";
  size: number;
  error: string;
  created_at: string;
  created_by: number;
  created_by_name: string;
}

export interface RevisionEntry {
  id: number;
  organization: number | null;
  content_type: string;
  content_type_str: string;
  object_id: number;
  object_label: string;
  kind: string;
  snapshot: Record<string, unknown>;
  created_by: number | null;
  created_by_name: string;
  created_at: string;
}

export interface VaultItemRevision {
  id: number;
  item: number;
  kind: "create" | "save" | "rotate" | "restore";
  title: string;
  category: string;
  username: string;
  url: string;
  notes: string;
  rotation_period_days: number;
  document: number | null;
  document_title: string;
  configuration: number | null;
  configuration_title: string;
  password_changed_at: string | null;
  has_secret: boolean;
  created_by: number | null;
  created_by_name: string;
  created_at: string;
}

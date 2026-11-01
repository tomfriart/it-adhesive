import { FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, Download, UserPlus } from "lucide-react";
import { ActivityEntry, api, asList, MePayload, User, UserGroup } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import { Drawer, Field, PageHeader, useConfirm } from "../components/ui";

const ROLES = ["administrator", "editor", "reader"];
const ROLE_LABEL: Record<string, string> = {
  administrator: "Administrator",
  editor: "Editor",
  reader: "Reader",
};
const CAPABILITIES: [string, string][] = [
  ["org.manage", "Manage organizations"],
  ["org.view", "View organizations"],
  ["doc.edit", "Edit documents"],
  ["asset.edit", "Edit assets"],
  ["vault.view", "View passwords"],
  ["vault.edit", "Edit passwords"],
  ["user.invite", "Manage users"],
  ["admin.settings", "Administer settings"],
  ["reports.view", "View reports"],
];

function userName(user: User): string {
  return (
    user.display_name?.trim() ||
    [user.first_name, user.last_name].filter(Boolean).join(" ").trim() ||
    user.email
  );
}

function timeAgo(value: string | null): string {
  if (!value) return "Never";
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function actionPhrase(action: string): string {
  if (action === "document.pdf_export_queued") return "exported a document";
  const [entity, ...rest] = action.split(".");
  const verb = rest.join(" ").replace(/_/g, " ");
  const nouns: Record<string, string> = {
    document: "document",
    configuration: "configuration",
    vault: "password",
    checklist: "checklist",
    contact: "contact",
    domain: "domain",
    ssl: "certificate",
    ssl_certificate: "certificate",
  };
  const noun = nouns[entity] || entity.replace(/_/g, " ");
  return `${verb} ${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
}

function roleBadge(role: string) {
  if (role === "administrator") return "badge-warning";
  if (role === "editor") return "badge-success";
  return "badge-neutral";
}

function mfaLabel(source: User["mfa_source"]): string {
  if (source === "local+sso") return "Local + SSO";
  if (source === "sso") return "SSO";
  if (source === "local") return "Local";
  return "—";
}

export function UsersPage() {
  const [tab, setTab] = useState<"users" | "groups">("users");
  return (
    <div className="space-y-5">
      <PageHeader
        title="Users & access"
        description="Manage platform users, roles, groups and organization membership."
      />
      <div className="flex gap-1 border-b border-surface-border">
        {(["users", "groups"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={`px-3 py-1.5 text-sm font-medium ${
              tab === value
                ? "border-b-2 border-primary-600 text-primary-600"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            {value === "users" ? "Users" : "Groups"}
          </button>
        ))}
      </div>
      {tab === "users" ? <UsersConsole /> : <GroupsTab />}
    </div>
  );
}

function UsersConsole() {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [mfa, setMfa] = useState("all");
  const [status, setStatus] = useState("all");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invite, setInvite] = useState({
    email: "",
    password: "",
    role: "reader",
    display_name: "",
    first_name: "",
    last_name: "",
  });
  const [editing, setEditing] = useState<User | null>(null);
  const [tempPassword, setTempPassword] = useState<{ email: string; password: string } | null>(null);
  const [editForm, setEditForm] = useState({
    display_name: "",
    first_name: "",
    last_name: "",
    role: "reader",
    phone: "",
    title: "",
    is_active: true,
    password: "",
    mfa_policy: "inherit",
    organization_ids: [] as number[],
  });

  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => api<MePayload>("/api/auth/me") });
  const meId = me?.user?.id;
  const { data: usersRaw, isLoading } = useQuery({
    queryKey: ["users"],
    queryFn: () => api<User[]>("/api/auth/users/"),
  });
  const users = asList(usersRaw);
  const { data: groupsRaw } = useQuery({
    queryKey: ["groups"],
    queryFn: () => api<UserGroup[]>("/api/auth/groups/"),
  });
  const groups = groupsRaw ?? [];
  const { data: orgsRaw } = useQuery({
    queryKey: ["orgs", "picker"],
    queryFn: () => api<{ id: number; name: string }[]>("/api/organizations/"),
  });
  const orgs = asList(orgsRaw);
  const orgMap = useMemo(() => new Map(orgs.map((org) => [org.id, org.name])), [orgs]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter((user) => {
      const matchesSearch =
        !query ||
        user.email.toLowerCase().includes(query) ||
        (user.display_name || "").toLowerCase().includes(query);
      const matchesRole = role === "all" || user.role === role;
      const hasMfa = user.mfa_source !== "none";
      const matchesMfa = mfa === "all" || (mfa === "on" ? hasMfa : !hasMfa);
      const matchesStatus =
        status === "all" || (status === "active" ? user.is_active : !user.is_active);
      return matchesSearch && matchesRole && matchesMfa && matchesStatus;
    });
  }, [users, search, role, mfa, status]);

  const selectedUser =
    users.find((user) => user.id === selectedId) ?? filtered[0] ?? users[0] ?? null;

  const activeUsers = users.filter((user) => user.is_active);
  const mfaEligible = activeUsers.filter((user) => !user.is_break_glass);
  const mfaEnabled = mfaEligible.filter((user) => user.mfa_source !== "none").length;
  const coverage = mfaEligible.length ? Math.round((100 * mfaEnabled) / mfaEligible.length) : 100;

  const { data: activity } = useQuery({
    queryKey: ["user-activity", selectedUser?.id],
    queryFn: () =>
      api<{ count: number; results: ActivityEntry[] }>(
        `/api/activity/?user=${selectedUser!.id}&limit=5`
      ),
    enabled: Boolean(selectedUser),
  });

  const create = useMutation({
    mutationFn: () => api<User>("/api/auth/users/", { method: "POST", json: invite }),
    onSuccess: (user) => {
      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["groups"] });
      toast.push("User invited", "success");
      setInvite({
        email: "",
        password: "",
        role: "reader",
        display_name: "",
        first_name: "",
        last_name: "",
      });
      setInviteOpen(false);
      setSelectedId(user.id);
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  const update = useMutation({
    mutationFn: () => {
      const json: Record<string, unknown> = {
        display_name: editForm.display_name,
        first_name: editForm.first_name,
        last_name: editForm.last_name,
        role: editForm.role,
        phone: editForm.phone,
        title: editForm.title,
        is_active: editForm.is_active,
        mfa_policy: editForm.mfa_policy,
      };
      if (editForm.role !== "administrator") json.organization_ids = editForm.organization_ids;
      if (editForm.password) json.password = editForm.password;
      if (!editing?.has_usable_password || editing.is_break_glass) delete json.mfa_policy;
      return api<User>(`/api/auth/users/${editing!.id}/`, { method: "PATCH", json });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      if (editing?.id === meId) refresh();
      toast.push("User updated", "success");
      setEditing(null);
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  const toggleActive = useMutation({
    mutationFn: ({ id, is_active }: { id: number; is_active: boolean }) =>
      api<User>(`/api/auth/users/${id}/`, { method: "PATCH", json: { is_active } }),
    onSuccess: (user) => {
      qc.invalidateQueries({ queryKey: ["users"] });
      toast.push(user.is_active ? "User activated" : "User deactivated", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to update user", "error"),
  });

  const bulkActive = useMutation({
    mutationFn: (is_active: boolean) =>
      Promise.all(
        Array.from(selected)
          .filter((id) => id !== meId)
          .map((id) => api(`/api/auth/users/${id}/`, { method: "PATCH", json: { is_active } }))
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      setSelected(new Set());
      toast.push("Users updated", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Bulk update failed", "error"),
  });

  const resetPassword = useMutation({
    mutationFn: (user: User) =>
      api<{ detail: string; password: string }>(`/api/auth/users/${user.id}/reset_password/`, {
        method: "POST",
      }),
    onSuccess: (result, user) => {
      setTempPassword({ email: user.email, password: result.password });
      toast.push("Temporary password generated", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to reset password", "error"),
  });

  const resetMfa = useMutation({
    mutationFn: (user: User) =>
      api<{ detail: string }>(`/api/auth/users/${user.id}/reset_mfa/`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      toast.push("MFA reset", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to reset MFA", "error"),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api(`/api/auth/users/${id}/`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["groups"] });
      setSelectedId(null);
      toast.push("User deleted", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to delete user", "error"),
  });

  const openEdit = (user: User) => {
    setEditing(user);
    setEditForm({
      display_name: user.display_name || "",
      first_name: user.first_name || "",
      last_name: user.last_name || "",
      role: user.role,
      phone: user.phone || "",
      title: user.title || "",
      is_active: user.is_active,
      password: "",
      mfa_policy: user.mfa_policy,
      organization_ids: user.organization_ids || [],
    });
  };

  const exportUsers = () => {
    const rows = [
      ["email", "name", "role", "active", "mfa", "organizations", "last_login"],
      ...filtered.map((user) => [
        user.email,
        user.display_name || "",
        user.role,
        String(user.is_active),
        user.mfa_source,
        user.organization_ids === null
          ? "All organizations"
          : user.organization_ids.map((id) => orgMap.get(id) || `#${id}`).join("; "),
        user.last_login || "",
      ]),
    ];
    const csv = rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "it-adhesive-users.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((user) => selected.has(user.id));

  const toggleAll = () => {
    if (allFilteredSelected) {
      const next = new Set(selected);
      filtered.forEach((user) => next.delete(user.id));
      setSelected(next);
    } else {
      setSelected(new Set([...selected, ...filtered.map((user) => user.id)]));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="btn-secondary text-xs" onClick={exportUsers}>
          <Download className="mr-1 inline h-3.5 w-3.5" /> Export
        </button>
        <button type="button" className="btn-primary text-xs" onClick={() => setInviteOpen(true)}>
          <UserPlus className="mr-1 inline h-3.5 w-3.5" /> Invite user
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Total users", value: users.length, hint: `${activeUsers.length} active` },
          { label: "MFA coverage", value: `${coverage}%`, hint: `${mfaEnabled} of ${mfaEligible.length} active users (local or SSO)` },
          { label: "Inactive", value: users.filter((user) => !user.is_active).length, hint: "Accounts disabled" },
          { label: "Groups", value: groups.length, hint: "Shared access + capabilities" },
        ].map((stat) => (
          <div key={stat.label} className="card p-4">
            <div className="text-xs text-ink-muted">{stat.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{isLoading ? "—" : stat.value}</div>
            <div className="text-[11px] text-ink-faint">{stat.hint}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input max-w-xs flex-1"
          placeholder="Search email or name…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select className="input w-auto py-1.5 text-xs" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="all">All roles</option>
          {ROLES.map((value) => <option key={value} value={value}>{ROLE_LABEL[value]}</option>)}
        </select>
        <select className="input w-auto py-1.5 text-xs" value={mfa} onChange={(e) => setMfa(e.target.value)}>
          <option value="all">All MFA</option>
          <option value="on">MFA enabled</option>
          <option value="off">No MFA</option>
        </select>
        <select className="input w-auto py-1.5 text-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-primary-500/40 bg-primary-50/60 px-3 py-2 text-xs text-primary-700">
          <b>{selected.size} selected</b>
          <button type="button" className="font-medium hover:underline" onClick={() => bulkActive.mutate(true)}>
            Activate
          </button>
          <button type="button" className="font-medium hover:underline" onClick={() => bulkActive.mutate(false)}>
            Deactivate
          </button>
          <button type="button" className="hover:underline" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_310px]">
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="w-8">
                  <input type="checkbox" checked={allFilteredSelected} onChange={toggleAll} aria-label="Select all users" />
                </th>
                <th>User</th>
                <th>Role</th>
                <th>Organizations</th>
                <th>MFA</th>
                <th>Last login</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((user) => {
                const orgNames =
                  user.organization_ids === null
                    ? ["All organizations"]
                    : user.organization_ids.map((id) => orgMap.get(id) || `#${id}`);
                const isSelected = selectedUser?.id === user.id;
                return (
                  <tr
                    key={user.id}
                    className={`cursor-pointer ${isSelected ? "bg-surface-hover" : ""} ${
                      user.is_active ? "" : "opacity-60"
                    }`}
                    onClick={() => setSelectedId(user.id)}
                  >
                    <td onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selected.has(user.id)}
                        onChange={(event) => {
                          const next = new Set(selected);
                          if (event.target.checked) next.add(user.id);
                          else next.delete(user.id);
                          setSelected(next);
                        }}
                        aria-label={`Select ${user.email}`}
                      />
                    </td>
                    <td>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">
                            {userName(user)}
                          </span>
                          {user.is_break_glass && <span className="badge-warning shrink-0 whitespace-nowrap">break-glass</span>}
                          {user.id === meId && <span className="badge-primary shrink-0 text-[10px]">you</span>}
                        </div>
                        <div className="truncate text-[11px] text-ink-faint">{user.email}</div>
                      </div>
                    </td>
                    <td><span className={roleBadge(user.role)}>{ROLE_LABEL[user.role] || user.role}</span></td>
                    <td>
                      <div className="flex max-w-[180px] flex-wrap gap-1">
                        {orgNames.slice(0, 2).map((name) => (
                          <span key={name} className="badge-neutral">{name}</span>
                        ))}
                        {orgNames.length > 2 && <span className="text-[10px] text-ink-faint">+{orgNames.length - 2}</span>}
                      </div>
                    </td>
                    <td>
                      {user.is_break_glass ? (
                        <span className="text-xs text-warning-fg">Bypass</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs">
                          {user.mfa_source !== "none" ? (
                            <span className="inline-flex items-center gap-1 text-success-fg">
                              {user.mfa_source.startsWith("local") && <Check className="h-3.5 w-3.5" />}
                              {mfaLabel(user.mfa_source)}
                            </span>
                          ) : (
                            <span className="text-ink-faint">—</span>
                          )}
                          {user.mfa_setup_required && <span className="badge-warning">Required</span>}
                        </span>
                      )}
                    </td>
                    <td className="text-xs text-ink-faint">{timeAgo(user.last_login)}</td>
                    <td>
                      <span className={`text-xs ${user.is_active ? "text-success-fg" : "text-ink-faint"}`}>
                        {user.is_active ? "Active" : "Inactive"}
                      </span>
                      {user.must_change_password && <div className="text-[10px] text-warning-fg">must change password</div>}
                    </td>
                    <td className="text-right"><ChevronRight className="ml-auto h-4 w-4 text-ink-faint" /></td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-sm text-ink-faint">No users match these filters.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <aside className="card h-fit overflow-hidden xl:sticky xl:top-4">
          {!selectedUser ? (
            <div className="p-5 text-sm text-ink-faint">Select a user to inspect their access.</div>
          ) : (
            <>
              <div className="border-b border-surface-border p-4 text-center">
                <div className="text-sm font-semibold">{userName(selectedUser)}</div>
                <div className="text-xs text-ink-faint">{selectedUser.email}</div>
                <div className="mt-2 flex justify-center gap-1">
                  <span className={roleBadge(selectedUser.role)}>{ROLE_LABEL[selectedUser.role] || selectedUser.role}</span>
                  {selectedUser.is_active ? <span className="badge-neutral">Active</span> : <span className="badge-archived">Inactive</span>}
                </div>
              </div>

              <div className="space-y-2 border-b border-surface-border p-4 text-xs">
                <div className="flex justify-between gap-2"><span className="text-ink-muted">Organizations</span><span className="text-right font-medium">{selectedUser.organization_ids === null ? "All" : selectedUser.organization_ids.length}</span></div>
                <div className="flex flex-wrap gap-1">
                  {(selectedUser.organization_ids === null
                    ? ["All organizations"]
                    : selectedUser.organization_ids.map((id) => orgMap.get(id) || `#${id}`)
                  ).map((name) => <span key={name} className="badge-neutral">{name}</span>)}
                </div>
                <div className="flex justify-between gap-2"><span className="text-ink-muted">MFA</span><span className="font-medium">{mfaLabel(selectedUser.mfa_source)}</span></div>
                {selectedUser.has_usable_password && !selectedUser.is_break_glass && (
                  <div className="flex justify-between gap-2"><span className="text-ink-muted">MFA policy</span><span className="font-medium">{selectedUser.mfa_policy}</span></div>
                )}
                {!selectedUser.has_usable_password && (
                  <div className="text-[11px] text-ink-faint">MFA is managed by Authentik.</div>
                )}
                {selectedUser.mfa_setup_required && (
                  <div className="text-[11px] text-warning-fg">Required but not configured</div>
                )}
                {selectedUser.sso_mfa_verified_at && (
                  <div className="flex justify-between gap-2"><span className="text-ink-muted">SSO MFA</span><span className="font-medium">{timeAgo(selectedUser.sso_mfa_verified_at)}</span></div>
                )}
                <div className="flex justify-between gap-2"><span className="text-ink-muted">Last login</span><span className="font-medium">{timeAgo(selectedUser.last_login)}</span></div>
                <div className="flex justify-between gap-2"><span className="text-ink-muted">Title</span><span className="text-right font-medium">{selectedUser.title || "—"}</span></div>
                <div className="flex justify-between gap-2"><span className="text-ink-muted">Phone</span><span className="font-medium">{selectedUser.phone || "—"}</span></div>
              </div>

              <div className="space-y-2 border-b border-surface-border p-4">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Security</div>
                <button type="button" className="btn-primary w-full text-left text-xs" onClick={() => openEdit(selectedUser)}>
                  Edit user
                </button>
                <button type="button" className="btn-warning w-full text-left text-xs" onClick={() => resetPassword.mutate(selectedUser)}>
                  Reset password
                </button>
                {selectedUser.mfa_enabled && (
                  <button type="button" className="btn-secondary w-full text-left text-xs" onClick={() => resetMfa.mutate(selectedUser)}>
                    Reset local MFA
                  </button>
                )}
                {selectedUser.mfa_source.includes("sso") && (
                  <p className="text-[11px] text-ink-faint">
                    SSO MFA is managed by Authentik and cannot be reset here.
                  </p>
                )}
                <button
                  type="button"
                  className={`${selectedUser.is_active ? "btn-danger" : "btn-success"} w-full text-left text-xs`}
                  onClick={() => toggleActive.mutate({ id: selectedUser.id, is_active: !selectedUser.is_active })}
                >
                  {selectedUser.is_active ? "Deactivate" : "Activate"}
                </button>
              </div>

              <div className="border-b border-surface-border p-4">
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Recent activity</div>
                {(activity?.results ?? []).length === 0 ? (
                  <div className="text-xs text-ink-faint">No recent activity.</div>
                ) : (
                  <div className="space-y-2">
                    {activity!.results.map((entry) => (
                      <div key={entry.id} className="text-xs">
                        <div className="text-ink-muted">{actionPhrase(entry.action)}</div>
                        <div className="text-[10px] text-ink-faint">{timeAgo(entry.created_at)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedUser.id !== meId && (
                <div className="p-4">
                  <button
                    type="button"
                    className="text-xs text-danger-fg hover:underline"
                    onClick={async () => {
                      if (await confirm({ title: "Delete user", message: `Delete ${selectedUser.email}? This cannot be undone.`, confirmLabel: "Delete", danger: true })) {
                        remove.mutate(selectedUser.id);
                      }
                    }}
                  >
                    Delete user
                  </button>
                </div>
              )}
            </>
          )}
        </aside>
      </div>

      <Drawer open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite user">
        <form className="space-y-3" onSubmit={(event: FormEvent) => { event.preventDefault(); create.mutate(); }}>
          <Field label="Email">
            <input className="input" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} required autoFocus />
          </Field>
          <Field label="Display name">
            <input
              className="input"
              value={invite.display_name}
              onChange={(e) => setInvite({ ...invite, display_name: e.target.value })}
              placeholder="Shown in the top bar"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="First name">
              <input className="input" value={invite.first_name} onChange={(e) => setInvite({ ...invite, first_name: e.target.value })} />
            </Field>
            <Field label="Last name">
              <input className="input" value={invite.last_name} onChange={(e) => setInvite({ ...invite, last_name: e.target.value })} />
            </Field>
          </div>
          <Field label="Temporary password">
            <input className="input" type="text" value={invite.password} onChange={(e) => setInvite({ ...invite, password: e.target.value })} required placeholder="At least 12 characters" />
          </Field>
          <Field label="Role">
            <select className="input" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>
              {ROLES.map((value) => <option key={value} value={value}>{ROLE_LABEL[value]}</option>)}
            </select>
          </Field>
          <button className="btn-primary" disabled={create.isPending}>{create.isPending ? "Creating…" : "Create user"}</button>
        </form>
      </Drawer>

      <Drawer open={editing != null} onClose={() => setEditing(null)} title={editing ? `Edit ${editing.email}` : ""}>
        {editing && (
          <form className="space-y-3" onSubmit={(event: FormEvent) => { event.preventDefault(); update.mutate(); }}>
            <div className="grid grid-cols-2 gap-3">
              <Field label="First name"><input className="input" value={editForm.first_name} onChange={(e) => setEditForm({ ...editForm, first_name: e.target.value })} /></Field>
              <Field label="Last name"><input className="input" value={editForm.last_name} onChange={(e) => setEditForm({ ...editForm, last_name: e.target.value })} /></Field>
            </div>
            <Field label="Display name"><input className="input" value={editForm.display_name} onChange={(e) => setEditForm({ ...editForm, display_name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Role">
                <select className="input" value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}>
                  {ROLES.map((value) => <option key={value} value={value}>{ROLE_LABEL[value]}</option>)}
                </select>
              </Field>
              <Field label="Status">
                <select className="input" value={editForm.is_active ? "active" : "inactive"} onChange={(e) => setEditForm({ ...editForm, is_active: e.target.value === "active" })}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </Field>
            </div>
            {editing?.has_usable_password && !editing.is_break_glass && (
              <Field label="Local MFA policy">
                <select
                  className="input"
                  value={editForm.mfa_policy}
                  onChange={(e) => setEditForm({ ...editForm, mfa_policy: e.target.value })}
                >
                  <option value="inherit">Inherit platform policy</option>
                  <option value="required">Required</option>
                  <option value="exempt">Exempt</option>
                </select>
                <p className="mt-1 text-xs text-ink-faint">
                  Applies to local password login. SSO-only users are managed by Authentik.
                </p>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Title"><input className="input" value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} /></Field>
              <Field label="Phone"><input className="input" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} /></Field>
            </div>
            <Field label="New password (optional)"><input className="input" type="text" value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} placeholder="Leave blank to keep current" /></Field>
            {editForm.role !== "administrator" && (
              <Field label="Organizations">
                <div className="max-h-48 space-y-1 overflow-y-auto rounded border border-surface-border p-2">
                  {orgs.map((org) => (
                    <label key={org.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={editForm.organization_ids.includes(org.id)}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            organization_ids: e.target.checked
                              ? [...editForm.organization_ids, org.id]
                              : editForm.organization_ids.filter((id) => id !== org.id),
                          })
                        }
                      />
                      {org.name}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-ink-faint">
                  Administrators always have access to all organizations.
                </p>
              </Field>
            )}
            <button className="btn-primary" disabled={update.isPending}>{update.isPending ? "Saving…" : "Save changes"}</button>
          </form>
        )}
      </Drawer>

      <Drawer open={tempPassword != null} onClose={() => setTempPassword(null)} title="Temporary password">
        {tempPassword && (
          <div className="space-y-3">
            <p className="text-sm text-ink-muted">Share this one-time password with <strong>{tempPassword.email}</strong>. They must change it at next login.</p>
            <div className="flex items-center gap-2 rounded bg-code p-3 font-mono text-sm text-code-fg">
              <span className="flex-1 break-all">{tempPassword.password}</span>
              <button type="button" className="btn-secondary text-xs" onClick={() => {
                navigator.clipboard?.writeText(tempPassword.password).then(
                  () => toast.push("Copied", "success"),
                  () => toast.push("Clipboard unavailable", "error")
                );
              }}>Copy</button>
            </div>
            <button className="btn-primary" onClick={() => setTempPassword(null)}>Done</button>
          </div>
        )}
      </Drawer>
      {dialog}
    </div>
  );
}

function GroupsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = useState<UserGroup | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", member_ids: [] as number[], capabilities: [] as string[] });

  const { data: groups } = useQuery({
    queryKey: ["groups"],
    queryFn: () => api<UserGroup[]>("/api/auth/groups/"),
  });
  const { data: users } = useQuery({
    queryKey: ["users"],
    queryFn: () => api<User[]>("/api/auth/users/"),
  });

  const save = useMutation({
    mutationFn: () => {
      const json = { name: form.name, description: form.description, member_ids: form.member_ids, capabilities: form.capabilities };
      return editing
        ? api<UserGroup>(`/api/auth/groups/${editing.id}/`, { method: "PATCH", json })
        : api<UserGroup>("/api/auth/groups/", { method: "POST", json });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["groups"] });
      toast.push(editing ? "Group updated" : "Group created", "success");
      setOpen(false);
    },
    onError: (e: any) => toast.push(e.detail || JSON.stringify(e.errors || "") || "Failed", "error"),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api(`/api/auth/groups/${id}/`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["groups"] });
      toast.push("Group deleted", "success");
    },
    onError: (e: any) => toast.push(e.detail || "Failed to delete", "error"),
  });

  const openCreate = () => {
    setEditing(null);
    setForm({ name: "", description: "", member_ids: [], capabilities: [] });
    setOpen(true);
  };
  const openEdit = (group: UserGroup) => {
    setEditing(group);
    setForm({
      name: group.name,
      description: group.description || "",
      member_ids: group.member_ids || (group.members || []).map((member) => member.id),
      capabilities: group.capabilities || [],
    });
    setOpen(true);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-ink-muted">Groups grant organization access and shared role capabilities.</p>
        <button className="btn-primary" onClick={openCreate}>New group</button>
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>Description</th><th>Members</th><th>Extra capabilities</th><th /></tr>
          </thead>
          <tbody>
            {(groups || []).map((group) => (
              <tr key={group.id}>
                <td className="font-medium">{group.name}</td>
                <td className="text-ink-muted">{group.description || "—"}</td>
                <td className="text-ink-muted">{(group.members || []).length}</td>
                <td className="text-ink-muted">
                  {(group.capabilities || []).length === 0
                    ? "—"
                    : (group.capabilities || []).map((capability) => (
                        <span key={capability} className="badge-neutral mr-1">{capability}</span>
                      ))}
                </td>
                <td className="text-right">
                  <button className="mr-3 text-xs text-primary-600 hover:underline" onClick={() => openEdit(group)}>Edit</button>
                  <button
                    className="text-xs text-danger-fg hover:underline"
                    onClick={async () => {
                      if (await confirm({ title: "Delete group", message: `Delete group "${group.name}"?`, confirmLabel: "Delete", danger: true })) remove.mutate(group.id);
                    }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {(groups || []).length === 0 && (
              <tr><td colSpan={5} className="py-10 text-center text-ink-faint">No groups yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Drawer open={open} onClose={() => setOpen(false)} title={editing ? `Edit ${editing.name}` : "New group"}>
        <form className="space-y-3" onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate(); }}>
          <Field label="Name *">
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
          </Field>
          <Field label="Description">
            <textarea className="input" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Field label="Members">
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-surface-border p-2">
              {(users || []).map((user) => (
                <label key={user.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.member_ids.includes(user.id)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        member_ids: e.target.checked
                          ? [...form.member_ids, user.id]
                          : form.member_ids.filter((id) => id !== user.id),
                      })
                    }
                  />
                  <span>{user.email}</span>
                </label>
              ))}
              {(users || []).length === 0 && <p className="text-xs text-ink-faint">No users available.</p>}
            </div>
          </Field>
          <Field label="Extra capabilities">
            <p className="mb-1 text-xs text-ink-faint">
              Granted to all members on top of their own role.
            </p>
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-surface-border p-2">
              {CAPABILITIES.map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.capabilities.includes(key)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        capabilities: e.target.checked
                          ? [...form.capabilities, key]
                          : form.capabilities.filter((capability) => capability !== key),
                      })
                    }
                  />
                  <span>{label}</span>
                  <code className="text-xs text-ink-faint">{key}</code>
                </label>
              ))}
            </div>
          </Field>
          <button className="btn-primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>
        </form>
      </Drawer>
      {dialog}
    </div>
  );
}

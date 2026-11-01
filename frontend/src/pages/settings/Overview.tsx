import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  Building2,
  FileText,
  KeyRound,
  LayoutDashboard,
  Palette,
  ScrollText,
  Server,
  ShieldCheck,
  Users,
} from "lucide-react";
import { api, ActivityEntry, MePayload, OidcConfig, User, UserGroup, PlatformSecurityData } from "../../lib/api";
import { PageHeader } from "../../components/ui";
import { actionPhrase, timeAgo } from "../../lib/format";

export function SettingsOverviewPage() {
  const { data: usersRaw } = useQuery({ queryKey: ["users"], queryFn: () => api<User[]>("/api/auth/users/") });
  const { data: groupsRaw } = useQuery({ queryKey: ["groups"], queryFn: () => api<UserGroup[]>("/api/auth/groups/") });
  const { data: sso } = useQuery({ queryKey: ["sso-config"], queryFn: () => api<OidcConfig>("/api/auth/sso/config") });
  const { data: security } = useQuery({
    queryKey: ["platform-security"],
    queryFn: () => api<PlatformSecurityData>("/api/settings/security/"),
  });
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => api<MePayload>("/api/auth/me") });
  const { data: orgsRaw } = useQuery({ queryKey: ["orgs"], queryFn: () => api<{ id: number }[]>("/api/organizations/") });
  const { data: activity } = useQuery({
    queryKey: ["settings-overview-activity"],
    queryFn: () => api<{ count: number; results: ActivityEntry[] }>("/api/activity/?limit=8"),
  });

  const users = usersRaw ?? [];
  const groups = groupsRaw ?? [];
  const activeUsers = users.filter((user) => user.is_active).length;
  const coverage = security?.mfa.coverage ?? 0;
  const setup = [
    { label: "SSO configured", done: Boolean(sso?.configured) },
    { label: "SSO enforced", done: Boolean(sso?.enforce_sso) },
    { label: "MFA coverage at 100%", done: coverage >= 100 },
    { label: "Secure transport enabled", done: Boolean(security?.https_enforced) },
  ];
  const setupDone = setup.filter((item) => item.done).length;

  const cards = [
    {
      to: "/settings/users",
      icon: <Users className="h-4 w-4" />,
      title: "Users & access",
      value: `${users.length}`,
      hint: `${activeUsers} active · ${groups.length} group${groups.length === 1 ? "" : "s"}`,
      action: "Manage users",
      state: "Healthy",
    },
    {
      to: "/settings/sso",
      icon: <KeyRound className="h-4 w-4" />,
      title: "Single sign-on",
      value: sso?.configured ? (sso.enforce_sso ? "Enforced" : "Configured") : "Not configured",
      hint: sso?.issuer ? sso.issuer : "Connect an OIDC provider",
      action: "Configure",
      state: sso?.enforce_sso ? "Enforced" : sso?.configured ? "On" : "Off",
    },
    {
      to: "/settings/activity",
      icon: <ScrollText className="h-4 w-4" />,
      title: "Audit & compliance",
      value: (activity?.count ?? 0).toLocaleString(),
      hint: "hash-chained events",
      action: "Open audit",
      state: "Verified",
    },
    {
      to: "/settings/documents",
      icon: <FileText className="h-4 w-4" />,
      title: "Content & documents",
      value: "Upload policy",
      hint: "Limits and allowed file types",
      action: "Edit policy",
      state: "On",
    },
    {
      to: "/settings/branding",
      icon: <Palette className="h-4 w-4" />,
      title: "Branding & login",
      value: "Login page",
      hint: "Title, tagline and background",
      action: "Customize",
      state: "On",
    },
    {
      to: "/settings/sidebar",
      icon: <LayoutDashboard className="h-4 w-4" />,
      title: "Navigation & sidebar",
      value: "Platform layout",
      hint: "Sections, items and ordering",
      action: "Edit sidebar",
      state: "On",
    },
    {
      to: "/settings/system",
      icon: <Server className="h-4 w-4" />,
      title: "System health",
      value: "Runtime",
      hint: "Queue, storage and versions",
      action: "Open status",
      state: "Healthy",
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        description={`Platform configuration for this self-hosted instance${me?.user?.email ? ` · signed in as ${me.user.email}` : ""}.`}
        actions={
          <Link className="btn-secondary text-xs" to="/settings/activity">
            Audit log
          </Link>
        }
      />

      <section className="card grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div>
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <ShieldCheck className="h-4 w-4 text-success-fg" />
            Platform setup
          </div>
          <div className="mt-1 text-lg font-semibold">{setupDone} of {setup.length} safeguards active</div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-muted">
            <div className="h-full rounded-full bg-success-fg" style={{ width: `${(100 * setupDone) / setup.length}%` }} />
          </div>

        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {setup.map((item) => (
            <div key={item.label} className="flex items-start gap-2 text-xs">
              <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full ${
                item.done ? "bg-success-bg text-success-fg" : "bg-warning-bg text-warning-fg"
              }`}>
                {item.done ? "✓" : "!"}
              </span>
              <span className={item.done ? "text-ink-muted" : "text-ink"}>{item.label}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Users", value: users.length, hint: `${activeUsers} active` },
          { label: "Groups", value: groups.length, hint: "Shared access" },
          { label: "Organizations", value: orgsRaw?.length ?? 0, hint: "Active workspaces" },
          { label: "MFA coverage", value: `${coverage}%`, hint: `${security?.mfa.enabled ?? 0} of ${security?.mfa.total ?? 0} (local or SSO)` },
        ].map((stat) => (
          <div key={stat.label} className="card p-4">
            <div className="text-xs text-ink-muted">{stat.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{stat.value}</div>
            <div className="text-[11px] text-ink-faint">{stat.hint}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {cards.map((card) => (
          <Link key={card.to} to={card.to} className="card flex flex-col gap-3 p-4 hover:border-ink-faint">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-md bg-primary-50 text-primary-600">{card.icon}</span>
              <span className="text-sm font-semibold">{card.title}</span>
              <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                card.state === "Review" ? "bg-warning-bg text-warning-fg" : "bg-success-bg text-success-fg"
              }`}>{card.state}</span>
            </div>
            <div>
              <div className="text-lg font-semibold">{card.value}</div>
              <div className="text-[11px] text-ink-faint">{card.hint}</div>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-surface-border pt-2 text-[11px]">
              <span className="text-ink-faint">Platform settings</span>
              <span className="flex items-center gap-1 font-medium text-primary-600">{card.action} <ArrowRight className="h-3 w-3" /></span>
            </div>
          </Link>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-surface-border px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Activity className="h-4 w-4 text-ink-faint" /> Recent admin activity</h2>
            <Link className="text-xs text-primary-600 hover:underline" to="/settings/activity">View all →</Link>
          </div>
          {(activity?.results ?? []).length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-ink-faint">No recent activity.</div>
          ) : (
            activity!.results.map((entry) => (
              <div key={entry.id} className="flex items-start gap-3 border-b border-surface-border px-4 py-3 last:border-0">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary-600" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm"><span className="font-medium">{entry.user_email || "System"}</span> <span className="text-ink-muted">{actionPhrase(entry.action)}</span></div>
                  <div className="truncate text-xs text-ink-muted">{entry.object_label || entry.object_type}</div>
                </div>
                <span className="shrink-0 text-xs text-ink-faint">{timeAgo(entry.created_at)}</span>
              </div>
            ))
          )}
        </section>

        <section className="card">
          <div className="border-b border-surface-border px-4 py-3">
            <h2 className="text-sm font-semibold">Organizations</h2>
          </div>
          <div className="p-4">
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 place-items-center rounded-md bg-surface-muted text-ink-muted"><Building2 className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">Organization settings are separate</div>
                <div className="text-xs text-ink-muted">Details, logo, password policy, OS versions, completion profiles and exports live inside each organization.</div>
              </div>
            </div>
            <Link className="btn-secondary mt-4 inline-flex text-xs" to="/organizations">
              Manage organizations
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}

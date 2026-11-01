import { NavLink } from "react-router-dom";
import {
  Building2,
  FileText,
  KeyRound,
  LayoutDashboard,
  Palette,
  PanelLeft,
  ScrollText,
  Server,
  ShieldCheck,
  Users,
} from "lucide-react";

const GROUPS: { label: string; items: { to: string; label: string; icon: React.ReactNode; end?: boolean }[] }[] = [
  {
    label: "Platform",
    items: [
      { to: "/settings", label: "Overview", icon: <LayoutDashboard className="h-4 w-4" />, end: true },
      { to: "/settings/users", label: "Users & access", icon: <Users className="h-4 w-4" /> },
      { to: "/settings/sso", label: "Single sign-on", icon: <KeyRound className="h-4 w-4" /> },
      { to: "/settings/security", label: "Security & MFA", icon: <ShieldCheck className="h-4 w-4" /> },
    ],
  },
  {
    label: "Compliance",
    items: [{ to: "/settings/activity", label: "Audit log", icon: <ScrollText className="h-4 w-4" /> }],
  },
  {
    label: "Workspace",
    items: [
      { to: "/settings/documents", label: "Content & documents", icon: <FileText className="h-4 w-4" /> },
      { to: "/settings/sidebar", label: "Navigation & sidebar", icon: <PanelLeft className="h-4 w-4" /> },
      { to: "/settings/branding", label: "Branding & login", icon: <Palette className="h-4 w-4" /> },
    ],
  },
  {
    label: "System",
    items: [{ to: "/settings/system", label: "System health", icon: <Server className="h-4 w-4" /> }],
  },
];

export function SettingsSidebar() {
  return (
    <div className="flex h-full flex-col gap-2">
      <nav className="flex-1 space-y-3 overflow-y-auto px-1 pb-3 pt-1">
        {GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-faint">{group.label}</div>
            {group.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center gap-2 rounded-md px-3 py-1.5 text-sm ${
                    isActive
                      ? "bg-surface-hover font-medium text-primary-600"
                      : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                  }`
                }
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </NavLink>
            ))}
          </div>
        ))}

        <div>
          <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Organizations</div>
          <NavLink
            to="/organizations"
            className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-ink-muted hover:bg-surface-hover hover:text-ink"
          >
            <Building2 className="h-4 w-4 shrink-0" />
            <span className="truncate">Manage organizations</span>
          </NavLink>
          <p className="mx-3 mt-1 text-[10px] leading-snug text-ink-faint">
            Organization-level settings live inside each organization.
          </p>
        </div>
      </nav>
    </div>
  );
}

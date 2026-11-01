import { ReactNode, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, Notification, Organization, SidebarSection } from "../lib/api";
import { SidebarIcon } from "../lib/icons";
import { Bell, Building2, ChevronDown, Home, Info, Keyboard, LayoutDashboard, LogOut, Menu, Search, ShieldCheck, X } from "lucide-react";
import { AboutDialog } from "./AboutDialog";
import { ThemeControls } from "./ThemeMenu";
import { UploadProgress } from "../lib/upload";
import { ASSET_SHORTCUTS } from "../lib/shortcuts";
import { modulePath } from "../lib/modules";
import { QuickSearch } from "./QuickSearch";
import { ShortcutHelp } from "./ShortcutHelp";
import { SettingsSidebar } from "./SettingsSidebar";
import { useIsMobile } from "../lib/useIsMobile";

export function Shell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const adminMenuRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const displayName =
    user?.display_name?.trim() ||
    [user?.first_name, user?.last_name].filter(Boolean).join(" ").trim() ||
    user?.email ||
    "";

  useEffect(() => {
    if (!userMenuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [userMenuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (adminMenuRef.current && !adminMenuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [menuOpen]);

  const orgMatch = location.pathname.match(/^\/organizations\/(\d+)/);
  const orgId = orgMatch ? Number(orgMatch[1]) : null;
  const isSettings = location.pathname === "/settings" || location.pathname.startsWith("/settings/");
  const settingsEditBlocked =
    isSettings &&
    isMobile &&
    !["/settings", "/settings/activity", "/settings/system"].includes(location.pathname);
  const orgAdminBlocked =
    isMobile &&
    /^\/organizations\/\d+\/(admin|governance|templates|asset-types)/.test(location.pathname);
  const [quickSearch, setQuickSearch] = useState({ open: false, module: "", orgScoped: false });
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (isTypingTarget(target)) return;
      if (document.querySelector('[role="dialog"]')) return;

      const slash = e.code === "Slash";
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQuickSearch({ open: true, module: "", orgScoped: false });
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && slash) {
        e.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "?" || (slash && e.shiftKey)) {
        e.preventDefault();
        setHelpOpen(true);
      } else if (e.key === "/" || (slash && !e.shiftKey)) {
        e.preventDefault();
        setQuickSearch({ open: true, module: "", orgScoped: false });
      } else if (e.key.toLowerCase() === "q") {
        e.preventDefault();
        setQuickSearch({ open: true, module: "", orgScoped: orgId != null });
      } else {
        const asset = ASSET_SHORTCUTS.find((option) => option.key === e.key.toLowerCase());
        if (asset) {
          e.preventDefault();
          setQuickSearch({ open: true, module: asset.value, orgScoped: orgId != null });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [orgId]);

  const { data: sections } = useQuery({
    queryKey: ["sidebar", orgId],
    queryFn: () => api<SidebarSection[]>(`/api/sidebar/${orgId ? `?organization=${orgId}` : ""}`),
  });

  const { data: org } = useQuery({
    queryKey: ["org", String(orgId)],
    queryFn: () => api<Organization>(`/api/organizations/${orgId}/`),
    enabled: orgId != null,
  });

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  const onLogout = async () => {
    await logout();
    navigate("/login");
  };

  const canAdmin = user?.capabilities.includes("*") || user?.capabilities.includes("admin.settings");

  const mobileTabCls = (isActive: boolean) =>
    `flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] ${
      isActive ? "text-primary-600" : "text-ink-muted"
    }`;

  const navCls = (isActive: boolean) =>
    `flex h-full items-center px-4 text-base ${
      isActive ? "bg-surface-hover font-medium text-primary-600" : "text-ink-muted hover:bg-surface-hover hover:text-ink"
    }`;
  const navActionCls =
    "flex h-full items-center px-4 text-base text-ink-muted hover:bg-surface-hover hover:text-ink";

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-surface-border bg-surface bg-[url('/nav-bg-dots-transparent.svg')] bg-[length:100%_100%] bg-no-repeat px-4">
        <button
          type="button"
          className="-ml-1 rounded p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink md:hidden"
          onClick={() => setMobileNavOpen((open) => !open)}
          aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={mobileNavOpen}
        >
          {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
        <Link to="/" className="flex items-center">
          <img src="/logo-horizontal-for-light-bg.svg" alt="IT-Adhesive" className="logo-light h-[3.25rem] w-auto" />
          <img src="/logo-horizontal-for-dark-bg.svg" alt="IT-Adhesive" className="logo-dark h-[3.25rem] w-auto" />
        </Link>
        <nav className="ml-4 hidden h-full items-stretch md:flex">
          <NavLink to="/" end className={({ isActive }) => navCls(isActive)}>
            Dashboard
          </NavLink>
          <NavLink to="/organizations" className={({ isActive }) => navCls(isActive)}>
            Organizations
          </NavLink>
        </nav>
        <div className="relative ml-4 hidden max-w-md flex-1 md:block">
          <SearchTrigger onOpen={() => setQuickSearch({ open: true, module: "", orgScoped: false })} />
        </div>
        <div className="ml-auto flex h-full items-stretch">
          <button
            className={navActionCls}
            onClick={() => setHelpOpen(true)}
            title="Keyboard shortcuts (? or Alt/Option+/)"
            aria-label="Keyboard shortcuts"
          >
            <Keyboard className="h-5 w-5" />
          </button>
          <NotificationsBell />
          {canAdmin && (
            <div className="relative hidden h-full md:block" ref={adminMenuRef}>
              <button
                className={`flex h-full items-center gap-1 px-4 text-base text-ink-muted hover:bg-surface-hover hover:text-ink ${
                  menuOpen ? "bg-surface-hover text-ink" : ""
                }`}
                onClick={() => setMenuOpen((o) => !o)}
                aria-expanded={menuOpen}
              >
                Admin
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              {menuOpen && (
                <div className="absolute right-0 z-40 mt-1 w-44 rounded-md border border-surface-border bg-surface py-1 shadow-popover">
                  <Link className="block px-3 py-1.5 text-sm hover:bg-surface-muted" to="/settings" onClick={() => setMenuOpen(false)}>
                    Settings home
                  </Link>
                  <Link className="block px-3 py-1.5 text-sm hover:bg-surface-muted" to="/settings/users" onClick={() => setMenuOpen(false)}>
                    Users & access
                  </Link>
                  <Link className="block px-3 py-1.5 text-sm hover:bg-surface-muted" to="/settings/activity" onClick={() => setMenuOpen(false)}>
                    Audit log
                  </Link>
                  <Link className="block px-3 py-1.5 text-sm hover:bg-surface-muted" to="/settings/branding" onClick={() => setMenuOpen(false)}>
                    Branding & login
                  </Link>
                  <Link className="block px-3 py-1.5 text-sm hover:bg-surface-muted" to="/settings/system" onClick={() => setMenuOpen(false)}>
                    System health
                  </Link>
                </div>
              )}
            </div>
          )}
          <div className="relative -mr-4 h-full" ref={userMenuRef}>
            <button
              type="button"
              onClick={() => setUserMenuOpen((open) => !open)}
              className="flex h-full items-center gap-1.5 px-4 text-base text-ink-muted hover:bg-surface-hover hover:text-ink"
              aria-expanded={userMenuOpen}
              aria-label="Account menu"
            >
              <span className="max-w-[130px] text-left leading-tight">
                <span className="block truncate text-sm font-medium text-ink">
                  {displayName}
                </span>
                <span className="hidden text-[11px] text-ink-faint sm:block">{user?.role}</span>
              </span>
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            {userMenuOpen && (
              <div className="absolute right-0 z-50 mt-1 w-64 rounded-lg border border-surface-border bg-surface p-3 shadow-popover">
                <div className="mb-3 border-b border-surface-border pb-2">
                  <div className="truncate text-sm font-semibold">
                    {displayName}
                  </div>
                  <div className="truncate text-xs text-ink-faint">
                    {user?.email} · {user?.role}
                  </div>
                </div>
                <Link
                  to="/account/security"
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-muted"
                  onClick={() => setUserMenuOpen(false)}
                >
                  <ShieldCheck className="h-4 w-4 text-ink-muted" />
                  Account security
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setUserMenuOpen(false);
                    setAboutOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-muted"
                >
                  <Info className="h-4 w-4 text-ink-muted" />
                  About IT-Adhesive
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onLogout();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-muted"
                >
                  <LogOut className="h-4 w-4 text-ink-muted" />
                  Sign out
                </button>
                <div className="mt-3 border-t border-surface-border pt-3">
                  <ThemeControls />
                </div>
              </div>
            )}
          </div>
        </div>
      </header>
      {/* Mobile: search row below header (hidden on md+ where it lives inline) */}
      <div className="border-b border-surface-border bg-surface px-4 py-2 md:hidden">
        <SearchTrigger onOpen={() => setQuickSearch({ open: true, module: "", orgScoped: false })} />
      </div>
      {mobileNavOpen && (
        <div
          className="fixed bottom-0 left-0 right-0 top-14 z-40 bg-black/40 md:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden
        />
      )}
      <div className="flex min-h-0 flex-1">
        <aside
          className={`w-64 shrink-0 overflow-y-auto border-r border-surface-border bg-surface py-3 md:w-56 ${
            mobileNavOpen ? "fixed bottom-0 left-0 top-14 z-50 block shadow-xl" : "hidden"
          } md:static md:block`}
          onClick={() => setMobileNavOpen(false)}
        >
        {isSettings && canAdmin ? (
          <SettingsSidebar />
        ) : orgId != null ? (
              <>
                <div className="mb-2">
                  <Link
                    to={`/organizations/${orgId}`}
                    className="flex w-full items-center gap-2 px-4 py-2 hover:bg-surface-hover"
                    aria-label={`Open ${org?.name || "organization"}`}
                  >
                    <OrgLogo orgId={orgId} name={org?.name || ""} hasLogo={org?.has_logo} size={8} />
                    <span className="truncate text-sm font-semibold">{org?.name || "…"}</span>
                  </Link>
                </div>
                <div className="my-2 border-t border-surface-border" />
                {(sections || []).map((section) => {
                  const visible = section.items.filter((i) => i.visible);
                  if (!visible.length) return null;
                  return (
                    <div key={section.id} className="mb-4">
                      <div className="px-4 pb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
                        {section.name}
                      </div>
                      {visible.map((item) => {
                        const suffix = modulePath(item.ref);
                        return (
                          <NavLink
                            key={item.id}
                            to={`/organizations/${orgId}${suffix ? `/${suffix}` : ""}`}
                            end={suffix === ""}
                            className={({ isActive }) =>
                              `flex items-center gap-2 px-4 py-1.5 text-sm ${
                                isActive ? "bg-surface-hover text-primary-600 font-medium" : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                              }`
                            }
                          >
                            <span className="flex w-4 justify-center">
                              <SidebarIcon ref_={item.ref} value={item.icon} className="h-4 w-4" />
                            </span>
                            <span className="flex-1 truncate">{item.label}</span>
                            {item.count != null && (
                              <span className="text-xs tabular-nums text-ink-faint">{item.count}</span>
                            )}
                          </NavLink>
                        );
                      })}
                    </div>
                  );
                })}
              </>
            ) : (
              <div className="mb-4">
                <div className="px-4 pb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Global</div>
                <NavLink to="/" end className={({ isActive }) =>
                  `flex items-center gap-2 px-4 py-1.5 text-sm ${isActive ? "bg-surface-hover text-primary-600 font-medium" : "text-ink-muted hover:bg-surface-hover hover:text-ink"}`
                }>
                  <LayoutDashboard className="h-4 w-4" /> Dashboard
                </NavLink>
                <NavLink to="/organizations" className={({ isActive }) =>
                  `flex items-center gap-2 px-4 py-1.5 text-sm ${isActive ? "bg-surface-hover text-primary-600 font-medium" : "text-ink-muted hover:bg-surface-hover hover:text-ink"}`
                }>
                  <Building2 className="h-4 w-4" /> Organizations
                </NavLink>
              </div>
            )}
          </aside>
        <main className="min-w-0 flex-1 overflow-y-auto p-4 pb-20 md:p-6">
          {isSettings && !canAdmin ? (
            <div className="card mx-auto mt-10 max-w-lg p-6 text-center">
              <div className="text-sm font-semibold">Administrator access required</div>
              <p className="mt-1 text-sm text-ink-muted">
                Platform settings are available to administrators only.
              </p>
            </div>
          ) : settingsEditBlocked ? (
            <div className="card mx-auto mt-10 max-w-lg p-6 text-center">
              <div className="text-sm font-semibold">Platform settings are desktop-only</div>
              <p className="mt-1 text-sm text-ink-muted">
                Mobile is consultation-only. Open settings on a desktop to make changes.
              </p>
            </div>
          ) : orgAdminBlocked ? (
            <div className="card mx-auto mt-10 max-w-lg p-6 text-center">
              <div className="text-sm font-semibold">Organization administration is desktop-only</div>
              <p className="mt-1 text-sm text-ink-muted">
                Mobile is consultation-only. Open organization settings on a desktop to make changes.
              </p>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-stretch border-t border-surface-border bg-surface md:hidden">
        <NavLink to="/" end className={({ isActive }) => mobileTabCls(isActive)}>
          <Home className="h-4 w-4" /> Home
        </NavLink>
        <NavLink to="/search" className={({ isActive }) => mobileTabCls(isActive)}>
          <Search className="h-4 w-4" /> Search
        </NavLink>
        <NavLink
          to={orgId ? `/organizations/${orgId}/configurations` : "/organizations"}
          className={({ isActive }) => mobileTabCls(isActive)}
        >
          <Building2 className="h-4 w-4" /> Items
        </NavLink>
        <button type="button" className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] text-ink-muted" onClick={() => setMobileNavOpen(true)}>
          <Menu className="h-4 w-4" /> More
        </button>
      </nav>

      {quickSearch.open && (
        <QuickSearch
          open
          onOpenChange={(open) => setQuickSearch((current) => ({ ...current, open }))}
          orgId={orgId}
          orgName={org?.name}
          initialModule={quickSearch.module}
          initialOrgScoped={quickSearch.orgScoped}
        />
      )}
      <ShortcutHelp open={helpOpen} onOpenChange={setHelpOpen} />
      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <UploadProgress />
    </div>
  );
}

function NotificationsBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const { data } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<Notification[]>("/api/notifications/?user=me&unread=true"),
    refetchInterval: 60000,
  });
  const markRead = useMutation({
    // undefined → mark everything read; a list → just those ids.
    mutationFn: (ids?: number[]) =>
      api<{ marked_read: number }>("/api/notifications/mark_read/", {
        method: "POST",
        json: ids && ids.length ? { ids } : {},
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const count = data?.length ?? 0;

  return (
    <div className="relative h-full" ref={boxRef}>
      <button
        className={`relative flex h-full items-center px-4 text-ink-muted hover:bg-surface-hover hover:text-ink ${
          open ? "bg-surface-hover text-ink" : ""
        }`}
        title={count > 0 ? `Notifications (${count} unread)` : "Notifications"}
        aria-label={count > 0 ? `Notifications (${count} unread)` : "Notifications"}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="relative inline-flex">
          <Bell className="h-5 w-5" />
          {count > 0 && (
            <span className="absolute -right-2 -top-2 grid h-4 min-w-4 place-items-center rounded-full bg-danger-fg px-1 text-[10px] font-semibold text-white ring-2 ring-surface">
              {count > 9 ? "9+" : count}
            </span>
          )}
        </span>
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-80 rounded-md border border-surface-border bg-surface shadow-popover">
          <div className="flex items-center justify-between border-b border-surface-border px-3 py-2 text-xs font-semibold text-ink-muted">
            <span>Notifications</span>
            {count > 0 && (
              <button className="text-primary-600 hover:underline" onClick={() => markRead.mutate()}>
                Dismiss all
              </button>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto">
            {count === 0 ? (
              <div className="px-3 py-4 text-sm text-ink-faint">No unread notifications.</div>
            ) : (
              data!.map((n) => (
                <div
                  key={n.id}
                  className="flex items-start gap-1 border-b border-surface-border pr-1 last:border-0 hover:bg-surface-hover"
                >
                  <button
                    type="button"
                    className="block min-w-0 flex-1 px-3 py-2 text-left"
                    onClick={() => {
                      setOpen(false);
                      if (n.link) {
                        // In-app links (e.g. a document) navigate client-side;
                        // anything external falls back to a full load.
                        if (/^https?:\/\//i.test(n.link)) window.location.assign(n.link);
                        else navigate(n.link);
                      }
                    }}
                  >
                    <div className="text-sm font-medium">{n.title}</div>
                    {n.body && <div className="text-xs text-ink-muted">{n.body}</div>}
                    <div className="mt-0.5 text-[11px] text-ink-faint">
                      {new Date(n.created_at).toLocaleString()}
                    </div>
                  </button>
                  <button
                    type="button"
                    className="mt-2 shrink-0 rounded p-1 text-ink-faint hover:bg-surface-muted hover:text-ink"
                    title="Dismiss notification"
                    aria-label={`Dismiss ${n.title}`}
                    onClick={() => markRead.mutate([n.id])}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function OrgLogo({ orgId, name, hasLogo, size = 8 }: { orgId: number; name: string; hasLogo?: boolean; size?: number }) {
  const [broken, setBroken] = useState(false);
  const px = `${size * 0.25}rem`;
  if (hasLogo && !broken) {
    return (
      <img
        src={`/api/organizations/${orgId}/logo/`}
        alt=""
        onError={() => setBroken(true)}
        className="shrink-0 rounded object-cover"
        style={{ width: px, height: px }}
      />
    );
  }
  return (
    <span
      className="grid shrink-0 place-items-center rounded bg-primary-600 font-semibold text-white"
      style={{ width: px, height: px, fontSize: `calc(${px} * 0.45)` }}
    >
      {(name || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}

function SearchTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      className="input flex w-full items-center gap-2 py-1 text-left text-ink-faint hover:border-primary-300"
      onClick={onOpen}
      aria-label="Search (Ctrl/⌘ K)"
    >
      <Search className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">Search assets, documents…</span>
      <span className="pointer-events-none flex shrink-0 items-center rounded border border-surface-border bg-surface-muted px-1 py-0.5 text-[10px] text-ink-faint">
        Ctrl/⌘K
      </span>
    </button>
  );
}

function isTypingTarget(target: HTMLElement | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  return !!target.closest?.(
    "input, textarea, select, [contenteditable='true'], [data-editor-root], .tiptap, [role='textbox']",
  );
}

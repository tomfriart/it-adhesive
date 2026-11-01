import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { OrgOption } from "./dashboard/shared";
import { WorkView } from "./dashboard/WorkView";
import { HomeView } from "./dashboard/HomeView";
import { OverviewView } from "./dashboard/OverviewView";

type DashboardTab = "work" | "home" | "overview";

export function DashboardPage() {
  const { user } = useAuth();
  const capabilities = user?.capabilities ?? [];
  const canWork =
    capabilities.includes("*") ||
    ["doc.edit", "asset.edit", "checklist.edit", "vault.edit"].some((cap) => capabilities.includes(cap));
  const canOverview = capabilities.includes("*") || capabilities.includes("reports.view");

  const [view, setView] = useState<DashboardTab>(canWork ? "work" : "home");
  const [workScope, setWorkScope] = useState<number | null>(null);
  const [homeOrg, setHomeOrg] = useState<number | null>(null);

  const { data: orgList } = useQuery({
    queryKey: ["dashboard-organizations"],
    queryFn: () => api<OrgOption[]>("/api/organizations/"),
  });
  const organizations = useMemo(() => orgList ?? [], [orgList]);

  useEffect(() => {
    if (homeOrg === null && organizations.length > 0) setHomeOrg(organizations[0].id);
  }, [homeOrg, organizations]);

  const tabs: { id: DashboardTab; label: string }[] = [];
  if (canWork) tabs.push({ id: "work", label: "My work" });
  tabs.push({ id: "home", label: canWork ? "Client portal" : "Home" });
  if (canOverview) tabs.push({ id: "overview", label: "Overview" });

  return (
    <div className="space-y-5">
      {tabs.length > 1 && (
        <div
          className="flex gap-1 overflow-x-auto border-b border-surface-border pb-2"
          role="tablist"
          aria-label="Dashboard views"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={view === tab.id}
              className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                view === tab.id
                  ? "bg-surface-hover text-primary-600"
                  : "text-ink-muted hover:bg-surface-hover hover:text-ink"
              }`}
              onClick={() => setView(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {view === "work" && canWork && (
        <WorkView scope={workScope} onScopeChange={setWorkScope} organizations={organizations} />
      )}
      {view === "home" && (
        <HomeView
          organizationId={homeOrg}
          onOrganizationChange={setHomeOrg}
          organizations={organizations}
        />
      )}
      {view === "overview" && canOverview && <OverviewView />}
    </div>
  );
}

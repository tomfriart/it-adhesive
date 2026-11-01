import { Suspense } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { Shell } from "./components/Shell";
import { AuthBackground } from "./components/AuthBackground";
import { lazyPage } from "./lib/lazyPage";

const LoginPage = lazyPage(() => import("./pages/Login"), "LoginPage");
const MfaPage = lazyPage(() => import("./pages/Mfa"), "MfaPage");
const MfaSetupPage = lazyPage(() => import("./pages/MfaSetup"), "MfaSetupPage");
const AccountSecurityPage = lazyPage(() => import("./pages/AccountSecurity"), "AccountSecurityPage");
const DashboardPage = lazyPage(() => import("./pages/Dashboard"), "DashboardPage");
const OrganizationsPage = lazyPage(() => import("./pages/Organizations"), "OrganizationsPage");
const OrgDetailPage = lazyPage(() => import("./pages/OrgDetail"), "OrgDetailPage");
const OrganizationAdminPage = lazyPage(() => import("./pages/OrganizationAdmin"), "OrganizationAdminPage");
const SsoSettingsPage = lazyPage(() => import("./pages/SsoSettings"), "SsoSettingsPage");
const UsersPage = lazyPage(() => import("./pages/Users"), "UsersPage");
const ActivityPage = lazyPage(() => import("./pages/Activity"), "ActivityPage");
const ConfigurationsPage = lazyPage(() => import("./pages/org/Configurations"), "ConfigurationsPage");
const ConfigurationDetailPage = lazyPage(
  () => import("./pages/org/ConfigurationDetail"),
  "ConfigurationDetailPage"
);
const ContactsPage = lazyPage(() => import("./pages/org/Contacts"), "ContactsPage");
const DocumentsPage = lazyPage(() => import("./pages/org/Documents"), "DocumentsPage");
const DocumentEditorPage = lazyPage(() => import("./pages/org/DocumentEditor"), "DocumentEditorPage");
const DomainsPage = lazyPage(() => import("./pages/org/Domains"), "DomainsPage");
const SslPage = lazyPage(() => import("./pages/org/Ssl"), "SslPage");
const AssetsPage = lazyPage(() => import("./pages/org/FlexibleAssets"), "AssetsPage");
const AssetTypesPage = lazyPage(() => import("./pages/org/FlexibleAssets"), "AssetTypesPage");
const AssetTypeDetailPage = lazyPage(() => import("./pages/org/FlexibleAssets"), "AssetTypeDetailPage");
const TemplatesPage = lazyPage(() => import("./pages/org/Templates"), "TemplatesPage");
const ReportsPage = lazyPage(() => import("./pages/org/Reports"), "ReportsPage");
const ChecklistsPage = lazyPage(() => import("./pages/org/Checklists"), "ChecklistsPage");
const ChecklistDetailPage = lazyPage(() => import("./pages/org/ChecklistDetail"), "ChecklistDetailPage");
const SearchPage = lazyPage(() => import("./pages/Search"), "SearchPage");
const SidebarAdminPage = lazyPage(() => import("./pages/SidebarAdmin"), "SidebarAdminPage");
const GovernancePage = lazyPage(() => import("./pages/Governance"), "GovernancePage");
const SettingsOverviewPage = lazyPage(() => import("./pages/settings/Overview"), "SettingsOverviewPage");
const SecuritySettingsPage = lazyPage(() => import("./pages/settings/Security"), "SecuritySettingsPage");
const BrandingPage = lazyPage(() => import("./pages/settings/Branding"), "BrandingPage");
const SystemPage = lazyPage(() => import("./pages/settings/System"), "SystemPage");

function OrgGovernanceRoute() {
  const { orgId } = useParams();
  return <GovernancePage organizationId={Number(orgId)} />;
}
const DocumentSettingsPage = lazyPage(() => import("./pages/DocumentSettings"), "DocumentSettingsPage");
const PasswordsPage = lazyPage(() => import("./pages/org/Passwords"), "PasswordsPage");
const PasswordDetailPage = lazyPage(() => import("./pages/org/PasswordDetail"), "PasswordDetailPage");
const LocationsPage = lazyPage(() => import("./pages/org/Locations"), "LocationsPage");
const AssetDetailPage = lazyPage(() => import("./pages/org/ItemDetails"), "AssetDetailPage");
const ContactDetailPage = lazyPage(() => import("./pages/org/ItemDetails"), "ContactDetailPage");
const DomainDetailPage = lazyPage(() => import("./pages/org/ItemDetails"), "DomainDetailPage");
const LocationDetailPage = lazyPage(() => import("./pages/org/ItemDetails"), "LocationDetailPage");
const SslDetailPage = lazyPage(() => import("./pages/org/ItemDetails"), "SslDetailPage");
const SharePage = lazyPage(() => import("./pages/Share"), "SharePage");

function PageFallback() {
  return <div className="flex h-full items-center justify-center text-ink-muted">Loading…</div>;
}

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageFallback />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.must_change_password && location.pathname !== "/account/security") {
    return <Navigate to="/account/security" replace />;
  }
  if (
    user.mfa_setup_required &&
    location.pathname !== "/mfa/setup" &&
    location.pathname !== "/account/security"
  ) {
    return <Navigate to="/mfa/setup" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/login" element={<LoginPage breakGlass={false} />} />
        <Route path="/login/local" element={<LoginPage breakGlass />} />
        <Route path="/mfa" element={<MfaPage />} />
        <Route path="/mfa/setup" element={<MfaSetupPage />} />
        <Route
          path="/oidc/callback"
          element={
            <AuthBackground>
              <div className="text-sm text-ink-muted">Completing sign-in…</div>
            </AuthBackground>
          }
        />
        <Route path="/share/:token" element={<SharePage />} />
        <Route
          path="*"
          element={
            <Protected>
              <Shell>
                <Routes>
                  <Route path="/" element={<DashboardPage />} />
                  <Route path="/account/security" element={<AccountSecurityPage />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/organizations" element={<OrganizationsPage />} />
                  <Route path="/organizations/:id" element={<OrgDetailPage />} />
                  <Route path="/organizations/:orgId/admin" element={<OrganizationAdminPage />} />
                  <Route path="/organizations/:orgId/configurations" element={<ConfigurationsPage />} />
                  <Route path="/organizations/:orgId/configurations/:id" element={<ConfigurationDetailPage />} />
                  <Route path="/organizations/:orgId/contacts" element={<ContactsPage />} />
                  <Route path="/organizations/:orgId/contacts/:id" element={<ContactDetailPage />} />
                  <Route path="/organizations/:orgId/documents" element={<DocumentsPage />} />
                  <Route path="/organizations/:orgId/documents/:id" element={<DocumentEditorPage />} />
                  <Route path="/organizations/:orgId/domains" element={<DomainsPage />} />
                  <Route path="/organizations/:orgId/domains/:id" element={<DomainDetailPage />} />
                  <Route path="/organizations/:orgId/ssl" element={<SslPage />} />
                  <Route path="/organizations/:orgId/ssl/:id" element={<SslDetailPage />} />
                  <Route path="/organizations/:orgId/assets" element={<AssetsPage />} />
                  <Route path="/organizations/:orgId/assets/:id" element={<AssetDetailPage />} />
                  <Route path="/organizations/:orgId/asset-types" element={<AssetTypesPage />} />
                  <Route path="/organizations/:orgId/asset-types/:id" element={<AssetTypeDetailPage />} />
                  <Route path="/organizations/:orgId/templates" element={<TemplatesPage />} />
                  <Route path="/organizations/:orgId/reports" element={<ReportsPage />} />
                  <Route path="/organizations/:orgId/checklists" element={<ChecklistsPage />} />
                  <Route path="/organizations/:orgId/checklists/:id" element={<ChecklistDetailPage />} />
                  <Route path="/organizations/:orgId/passwords" element={<PasswordsPage />} />
                  <Route path="/organizations/:orgId/passwords/:itemId" element={<PasswordDetailPage />} />
                  <Route path="/organizations/:orgId/locations" element={<LocationsPage />} />
                  <Route path="/organizations/:orgId/locations/:id" element={<LocationDetailPage />} />
                  <Route path="/settings" element={<SettingsOverviewPage />} />
                  <Route path="/settings/sso" element={<SsoSettingsPage />} />
                  <Route path="/settings/security" element={<SecuritySettingsPage />} />
                  <Route path="/settings/users" element={<UsersPage />} />
                  <Route path="/settings/branding" element={<BrandingPage />} />
                  <Route path="/settings/system" element={<SystemPage />} />
                  <Route path="/settings/activity" element={<ActivityPage />} />
                  <Route path="/settings/sidebar" element={<SidebarAdminPage />} />
                  <Route path="/settings/documents" element={<DocumentSettingsPage />} />
                  <Route path="/settings/governance" element={<Navigate to="/organizations" replace />} />
                  <Route path="/organizations/:orgId/governance" element={<OrgGovernanceRoute />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Shell>
            </Protected>
          }
        />
      </Routes>
    </Suspense>
  );
}

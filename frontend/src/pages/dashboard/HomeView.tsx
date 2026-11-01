import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  Building2,
  Clock,
  FileText,
  Globe,
  KeyRound,
  Lock,
  Mail,
  Monitor,
  Phone,
  Search,
  User,
} from "lucide-react";
import { api, DashboardHomeData } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { PageHeader } from "../../components/ui";
import {
  actionPhrase,
  Empty,
  OrgOption,
  OrgSelect,
  Panel,
  SkeletonRows,
  timeAgo,
} from "./shared";

function changeIcon(objectType: string) {
  if (objectType === "document") return <FileText className="h-4 w-4" />;
  if (objectType === "configuration" || objectType === "flexible-asset") return <Monitor className="h-4 w-4" />;
  if (objectType === "vault") return <KeyRound className="h-4 w-4" />;
  if (objectType === "ssl" || objectType === "ssl_certificate") return <Lock className="h-4 w-4" />;
  if (objectType === "domain") return <Globe className="h-4 w-4" />;
  return <Clock className="h-4 w-4" />;
}

export function HomeView({
  organizationId,
  onOrganizationChange,
  organizations,
}: {
  organizationId: number | null;
  onOrganizationChange: (value: number | null) => void;
  organizations: OrgOption[];
}) {
  const { user } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard-home", organizationId],
    queryFn: () =>
      api<DashboardHomeData>(
        `/api/dashboard/home/${organizationId ? `?organization=${organizationId}` : ""}`
      ),
  });

  const org = data?.organization;
  const expiring = data?.expiring?.items ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={org ? `Welcome back, ${user?.display_name || user?.email}` : "Home"}
        description={org ? `The latest for ${org.name}.` : "Your organization's documentation at a glance."}
        mobileActions={
          <OrgSelect
            organizations={organizations}
            value={organizationId}
            onChange={onOrganizationChange}
            allLabel="Select organization"
          />
        }
        actions={
          <>
            <OrgSelect
              organizations={organizations}
              value={organizationId}
              onChange={onOrganizationChange}
              allLabel="Select organization"
            />
            {org && (
              <Link className="btn-primary text-xs" to={org.path}>
                Open workspace
              </Link>
            )}
          </>
        }
      />

      {isLoading ? (
        <div className="card p-6">
          <SkeletonRows rows={4} />
        </div>
      ) : !org ? (
        <div className="card p-10 text-center">
          <Building2 className="mx-auto h-8 w-8 text-ink-faint" />
          <h2 className="mt-3 text-sm font-semibold">No organization selected</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Ask an administrator to add you to an organization, or choose one from the selector.
          </p>
          <Link className="btn-secondary mt-4 inline-flex text-xs" to="/organizations">
            Browse organizations
          </Link>
        </div>
      ) : (
        <>
          <section className="card flex flex-col gap-4 border-primary-500/20 bg-gradient-to-r from-primary-50/60 to-transparent p-4 sm:flex-row sm:items-center">
            <div className="flex min-w-0 items-center gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary-600 text-lg font-bold text-white">
                {org.name.slice(0, 2).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold">{org.name}</h2>
                <p className="text-sm text-ink-muted">
                  Your documentation, assets and contacts — kept up to date by your IT team.
                </p>
              </div>
            </div>
            <div className="flex justify-between gap-6 border-t border-surface-border pt-3 sm:ml-auto sm:justify-end sm:border-0 sm:pt-0 sm:pr-2">
              <div>
                <div className="text-lg font-semibold tabular-nums">{data?.counts?.documents ?? 0}</div>
                <div className="text-[11px] text-ink-faint">Documents</div>
              </div>
              <div>
                <div className="text-lg font-semibold tabular-nums">{data?.counts?.configurations ?? 0}</div>
                <div className="text-[11px] text-ink-faint">Configurations</div>
              </div>
              <div>
                <div className="text-lg font-semibold tabular-nums">{data?.expiring?.count ?? 0}</div>
                <div className="text-[11px] text-ink-faint">Expiring</div>
              </div>
            </div>
          </section>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <Panel
              title="What changed"
              icon={<Clock className="h-4 w-4" />}
              action={<span className="hidden text-xs text-ink-faint sm:inline">Recent updates</span>}
            >
              {(data?.changes?.length ?? 0) === 0 ? (
                <Empty>No recent changes in this organization.</Empty>
              ) : (
                <div>
                  {(data?.changes ?? []).map((change) => (
                    <div
                      key={change.id}
                      className="flex items-start gap-3 border-b border-surface-border px-4 py-3 last:border-0"
                    >
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-surface-muted text-ink-muted">
                        {changeIcon(change.object_type)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm">
                          <span className="font-medium">{change.user_email || "System"}</span>{" "}
                          <span className="text-ink-muted">{actionPhrase(change.action)}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-ink-muted">
                          {change.path ? (
                            <Link to={change.path} className="text-primary-600 hover:underline">
                              {change.object_label || change.object_type}
                            </Link>
                          ) : (
                            change.object_label || change.object_type
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-ink-faint">{timeAgo(change.created_at)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <div className="space-y-5">
              <Panel
                title="Recently updated documents"
                icon={<BookOpen className="h-4 w-4" />}
                action={
                  <Link className="text-xs text-primary-600 hover:underline" to={`${org.path}/documents`}>
                    All documents
                  </Link>
                }
              >
                {(data?.documents?.length ?? 0) === 0 ? (
                  <Empty>No documents yet.</Empty>
                ) : (
                  (data?.documents ?? []).map((doc) => (
                    <Link
                      key={doc.id}
                      to={doc.path}
                      className="flex items-center gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover"
                    >
                      <FileText className="h-4 w-4 shrink-0 text-ink-faint" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{doc.title}</div>
                        <div className="truncate text-xs text-ink-muted">
                          Updated {timeAgo(doc.updated_at)}
                          {doc.updated_by_name && ` · ${doc.updated_by_name}`}
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-ink-faint" />
                    </Link>
                  ))
                )}
              </Panel>

              <Panel title="Quick links" icon={<Search className="h-4 w-4" />}>
                <div className="grid gap-2 p-3 sm:grid-cols-3">
                  <Link className="rounded-md border border-surface-border px-3 py-2 hover:bg-surface-hover" to={`${org.path}/documents`}>
                    <div className="text-xs font-medium">Browse documents</div>
                    <div className="text-[11px] text-ink-faint">{data?.counts?.documents ?? 0} available</div>
                  </Link>
                  <Link className="rounded-md border border-surface-border px-3 py-2 hover:bg-surface-hover" to={`${org.path}/passwords`}>
                    <div className="text-xs font-medium">Find a password</div>
                    <div className="text-[11px] text-ink-faint">
                      {data?.counts?.passwords ?? 0} shared item{(data?.counts?.passwords ?? 0) === 1 ? "" : "s"}
                    </div>
                  </Link>
                  <Link className="rounded-md border border-surface-border px-3 py-2 hover:bg-surface-hover" to={`${org.path}/contacts`}>
                    <div className="text-xs font-medium">Contact support</div>
                    <div className="text-[11px] text-ink-faint">
                      {data?.counts?.contacts ?? 0} contact{(data?.counts?.contacts ?? 0) === 1 ? "" : "s"}
                    </div>
                  </Link>
                </div>
              </Panel>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel
              title="Expiring soon"
              icon={<Lock className="h-4 w-4" />}
              action={<span className="text-xs text-ink-faint">Next 90 days</span>}
            >
              {expiring.length === 0 ? (
                <Empty>Nothing is expiring in the next 90 days.</Empty>
              ) : (
                expiring.map((item) => (
                  <Link
                    key={`${item.kind}-${item.id}`}
                    to={item.path}
                    className="flex items-center gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover"
                  >
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-surface-muted text-ink-muted">
                      {item.kind === "ssl" ? <Lock className="h-3.5 w-3.5" /> : <Globe className="h-3.5 w-3.5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{item.label}</div>
                      <div className="truncate text-xs text-ink-muted">
                        {item.kind === "ssl" ? "SSL certificate" : "Domain"} · expires {item.expires}
                      </div>
                    </div>
                    <span className={`shrink-0 text-xs font-medium ${item.days <= 30 ? "text-danger-fg" : "text-warning-fg"}`}>
                      {item.days < 0 ? "Expired" : `${item.days} days`}
                    </span>
                  </Link>
                ))
              )}
            </Panel>

            <Panel
              title="Key contacts"
              icon={<User className="h-4 w-4" />}
              action={
                <Link className="text-xs text-primary-600 hover:underline" to={`${org.path}/contacts`}>
                  All contacts
                </Link>
              }
            >
              {(data?.contacts?.length ?? 0) === 0 ? (
                <Empty>No contacts yet.</Empty>
              ) : (
                (data?.contacts ?? []).map((contact) => (
                  <Link
                    key={contact.id}
                    to={contact.path}
                    className="flex items-center gap-3 border-b border-surface-border px-4 py-3 last:border-0 hover:bg-surface-hover"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-muted text-xs font-semibold text-ink-muted">
                      {contact.name.slice(0, 1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <span className="truncate">{contact.name}</span>
                        {contact.is_important && <span className="badge-warning">Primary</span>}
                      </div>
                      <div className="truncate text-xs text-ink-muted">
                        {contact.title || "Contact"}
                        {contact.email && (
                          <span className="ml-2 inline-flex items-center gap-1">
                            <Mail className="h-3 w-3" /> {contact.email}
                          </span>
                        )}
                        {!contact.email && contact.phone && (
                          <span className="ml-2 inline-flex items-center gap-1">
                            <Phone className="h-3 w-3" /> {contact.phone}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                ))
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

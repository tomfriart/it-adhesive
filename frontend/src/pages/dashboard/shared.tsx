import { ReactNode } from "react";

export type OrgOption = { id: number; name: string };

export function parseDateOnly(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function todayDate(): Date {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

export function fmtDate(value: string | null): string {
  if (!value) return "No due date";
  return parseDateOnly(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export { actionPhrase, timeAgo } from "../../lib/format";

export function healthTone(health: string): string {
  if (health === "warning") return "bg-warning-fg";
  if (health === "stale") return "bg-danger-fg";
  return "bg-success-fg";
}

export function Panel({
  title,
  icon,
  action,
  className,
  children,
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`card overflow-hidden ${className || ""}`}>
      <div className="flex items-center justify-between gap-3 border-b border-surface-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {icon && <span className="text-ink-faint">{icon}</span>}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-ink-faint">{children}</div>;
}

export function SkeletonRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="divide-y divide-surface-border">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-start gap-3 px-4 py-3">
          <span className="mt-0.5 h-4 w-4 animate-pulse rounded-full bg-surface-muted" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-2/3 animate-pulse rounded bg-surface-muted" />
            <div className="h-2.5 w-1/2 animate-pulse rounded bg-surface-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function OrgSelect({
  organizations,
  value,
  onChange,
  includeAll = false,
  allLabel = "All organizations",
  className = "",
}: {
  organizations: OrgOption[];
  value: number | null;
  onChange: (value: number | null) => void;
  includeAll?: boolean;
  allLabel?: string;
  className?: string;
}) {
  return (
    <select
      className={`input w-auto max-w-[15rem] py-1.5 text-xs ${className}`}
      value={value == null ? "" : String(value)}
      onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
    >
      {includeAll && <option value="">{allLabel}</option>}
      {organizations.map((org) => (
        <option key={org.id} value={org.id}>
          {org.name}
        </option>
      ))}
    </select>
  );
}

export function HealthDot({ health }: { health: string }) {
  return <span className={`inline-block h-1.5 w-1.5 rounded-full ${healthTone(health)}`} />;
}

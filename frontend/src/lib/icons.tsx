import type { LucideIcon } from "lucide-react";
import {
  Banknote,
  Building2,
  ChartBar,
  CircleCheck,
  ClipboardList,
  Clock,
  Coins,
  FileText,
  FolderOpen,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Monitor,
  Package,
  Phone,
  Puzzle,
  Rocket,
  ScrollText,
  Settings,
  ShieldCheck,
  Tag,
  Ticket,
  User,
  Wrench,
} from "lucide-react";

/** Sidebar icon vocabulary: stable icon name → monochrome lucide icon. */
export const ICONS: Record<string, LucideIcon> = {
  monitor: Monitor,
  user: User,
  "file-text": FileText,
  globe: Globe,
  lock: Lock,
  "map-pin": MapPin,
  "key-round": KeyRound,
  puzzle: Puzzle,
  package: Package,
  "scroll-text": ScrollText,
  coins: Coins,
  "building-2": Building2,
  settings: Settings,
  wrench: Wrench,
  "clipboard-list": ClipboardList,
  "circle-check": CircleCheck,
  ticket: Ticket,
  phone: Phone,
  mail: Mail,
  banknote: Banknote,
  "chart-bar": ChartBar,
  "shield-check": ShieldCheck,
  "folder-open": FolderOpen,
  tag: Tag,
  clock: Clock,
  rocket: Rocket,
};

/** Default sidebar icons per module ref (icon names). Users can override per item (sidebar admin). */
export const DEFAULT_ICONS: Record<string, string> = {
  configurations: "monitor",
  contacts: "user",
  documents: "file-text",
  domains: "globe",
  "ssl-certificates": "lock",
  locations: "map-pin",
  passwords: "key-round",
  "asset-types": "puzzle",
  assets: "package",
  templates: "scroll-text",
  checklists: "clipboard-list",
  licensing: "coins",
  vendors: "building-2",
  "organization-admin": "settings",
};

export const FALLBACK_ICON = "file-text";

/** Quick-pick icon names offered in the sidebar admin. */
export const ICON_CHOICES = [
  "monitor", "user", "file-text", "globe", "lock", "map-pin", "key-round", "puzzle", "package", "scroll-text", "coins", "building-2",
  "settings", "wrench", "clipboard-list", "circle-check", "ticket", "phone", "mail", "banknote", "chart-bar", "shield-check", "folder-open", "tag", "clock", "rocket",
];

/** Stored value, else the module default, else the fallback icon name. */
export function resolveIcon(ref: string, stored: string): string {
  return stored || DEFAULT_ICONS[ref] || FALLBACK_ICON;
}

/**
 * Render a stored icon value: a known name → monochrome lucide SVG;
 * anything else (legacy emoji / custom values) → rendered as text.
 */
export function IconGlyph({
  value,
  fallback = FALLBACK_ICON,
  className = "h-4 w-4",
}: {
  value: string;
  fallback?: string;
  className?: string;
}) {
  const name = value || fallback;
  const Ic = ICONS[name];
  if (Ic) return <Ic className={className} aria-hidden />;
  return <span className="text-base leading-none">{name}</span>;
}

/** Sidebar item icon: stored value, else the module default, else fallback. */
export function SidebarIcon({
  ref_,
  value,
  className,
}: {
  ref_: string;
  value: string;
  className?: string;
}) {
  return <IconGlyph value={value} fallback={DEFAULT_ICONS[ref_] || FALLBACK_ICON} className={className} />;
}

export type SearchModuleOption = {
  value: string;
  label: string;
  key?: string;
};

export const SEARCH_MODULE_OPTIONS: SearchModuleOption[] = [
  { value: "configurations", label: "Configurations", key: "c" },
  { value: "contacts", label: "Contacts", key: "e" },
  { value: "documents", label: "Documents", key: "d" },
  { value: "domains", label: "Domains", key: "w" },
  { value: "assets", label: "Flexible assets", key: "f" },
  { value: "checklists", label: "Checklists", key: "k" },
  { value: "locations", label: "Locations", key: "l" },
  { value: "organizations", label: "Organizations", key: "o" },
  { value: "passwords", label: "Passwords", key: "p" },
  { value: "ssl", label: "SSL certificates", key: "s" },
];

export const ASSET_SHORTCUTS = SEARCH_MODULE_OPTIONS.filter(
  (option): option is SearchModuleOption & { key: string } => !!option.key,
);

type Shortcut = { keys: string[]; label: string };

export type ShortcutGroup = { title: string; items: Shortcut[] };

const MODIFIER_KEYS = ["Ctrl/⌘", "Alt/Option"];

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "Search",
    items: [
      { keys: ["/"], label: "Search all organizations" },
      { keys: ["Q"], label: "Search this organization (all organizations outside one)" },
      { keys: [MODIFIER_KEYS[0], "K"], label: "Open search" },
      { keys: [MODIFIER_KEYS[1], "T"], label: "Cycle search type" },
      { keys: [MODIFIER_KEYS[1], "G"], label: "Switch this organization / all organizations" },
      { keys: ["↑", "↓"], label: "Move through results" },
      { keys: ["Enter"], label: "Open the selected result" },
      { keys: [MODIFIER_KEYS[0], "Enter"], label: "Open the selected result in a new tab" },
      { keys: ["Esc"], label: "Close search" },
    ],
  },
  {
    title: "Asset types",
    items: ASSET_SHORTCUTS.map((option) => ({
      keys: [option.key.toUpperCase()],
      label: `Search ${option.label.toLowerCase()}`,
    })),
  },
  {
    title: "Help",
    items: [
      { keys: ["?"], label: "Show this shortcut list" },
      { keys: [MODIFIER_KEYS[1], "/"], label: "Show this shortcut list" },
      { keys: ["Esc"], label: "Close this dialog" },
    ],
  },
  {
    title: "Documents",
    items: [
      { keys: [MODIFIER_KEYS[0], "K"], label: "Insert a link (while editing a document)" },
      { keys: [MODIFIER_KEYS[0], "S"], label: "Save and close the document" },
      { keys: ["Esc"], label: "Exit document fullscreen" },
    ],
  },
];

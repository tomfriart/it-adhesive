import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { SHORTCUT_GROUPS } from "../lib/shortcuts";

export function ShortcutHelp({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[95] max-h-[85vh] w-[min(720px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border border-surface-border bg-surface shadow-xl outline-none"
          aria-describedby={undefined}
        >
          <div className="flex items-center justify-between border-b border-surface-border px-4 py-3">
            <div>
              <Dialog.Title className="text-sm font-semibold">Keyboard shortcuts</Dialog.Title>
              <p className="mt-0.5 text-xs text-ink-faint">
                Shortcuts work on every platform. “Ctrl/⌘” means Ctrl on Windows/Linux and ⌘ on macOS; “Alt/Option” means Alt on Windows/Linux and Option on macOS.
              </p>
            </div>
            <button
              className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
              onClick={() => onOpenChange(false)}
              aria-label="Close keyboard shortcuts"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="max-h-[calc(85vh-5rem)] overflow-y-auto p-4">
            <div className="grid gap-5 sm:grid-cols-2">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.title}>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">{group.title}</h3>
                  <dl className="space-y-1.5">
                    {group.items.map((item) => (
                      <div key={`${group.title}-${item.label}-${item.keys.join("+")}`} className="flex items-start justify-between gap-3 text-sm">
                        <dt className="text-ink-muted">{item.label}</dt>
                        <dd className="flex shrink-0 flex-wrap justify-end gap-1">
                          {item.keys.map((key) => (
                            <kbd
                              key={key}
                              className="rounded border border-surface-border bg-surface-muted px-1.5 py-0.5 font-sans text-[11px] text-ink"
                            >
                              {key}
                            </kbd>
                          ))}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

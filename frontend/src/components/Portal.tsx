import { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Renders fixed-position overlays on document.body so they are immune to
 * ancestor layout (e.g. Tailwind `space-y-*` margin-top on inline-mounted
 * fixed dialogs, which offsets them below the navbar).
 */
export function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}

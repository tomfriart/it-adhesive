import { useMemo } from "react";
import { Menu } from "lucide-react";
import { extractHeadings } from "../lib/docHtml";

/**
 * "On this page" outline built from a document's headings.
 * Renders nothing when the document has fewer than two headings.
 */
export function DocOutline({ html }: { html: string }) {
  const items = useMemo(() => extractHeadings(html).filter((h) => h.level <= 3), [html]);
  if (items.length < 2) return null;

  return (
    <nav className="card p-4" aria-label="On this page">
      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
        <span className="text-ink-faint"><Menu className="h-4 w-4" /></span> On this page
      </h2>
      <ul className="space-y-0.5 text-sm">
        {items.map((h) => (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              className={`block truncate rounded px-2 py-1 text-ink-muted hover:bg-surface-hover hover:text-ink ${
                h.level === 2 ? "pl-4" : h.level === 3 ? "pl-7" : ""
              }`}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(h.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              {h.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

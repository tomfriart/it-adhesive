import DOMPurify from "dompurify";

let hooksInstalled = false;

/**
 * Harden the sanitizer output beyond the tag/attribute allowlist:
 * - same-origin and relative iframes are removed (prevents framing /admin/
 *   or an app page inside a document and clickjacking an administrator);
 * - external embeds are sandboxed and don't send a referrer;
 * - positioning CSS is stripped so a style attribute cannot create a
 *   full-screen overlay;
 * - new-tab links get rel=noopener.
 */
function installSanitizerHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (!node || node.nodeType !== 1) return;
    const el = node as Element;

    if (el.tagName === "IFRAME") {
      const src = (el.getAttribute("src") || "").trim();
      let sameOrigin = !src || src.startsWith("/") || src.startsWith("\\") || src.startsWith("data:");
      if (!sameOrigin && typeof window !== "undefined") {
        try {
          sameOrigin = new URL(src, window.location.href).origin === window.location.origin;
        } catch {
          sameOrigin = true;
        }
      }
      if (sameOrigin) {
        el.removeAttribute("src");
      } else {
        el.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups");
        el.setAttribute("referrerpolicy", "no-referrer");
        el.setAttribute("loading", "lazy");
      }
    }

    if (el.tagName === "A" && el.getAttribute("target") === "_blank") {
      el.setAttribute("rel", "noopener noreferrer");
    }

    const style = el.getAttribute("style");
    if (style) {
      const safe = style
        .split(";")
        .filter(
          (decl) =>
            !/^\s*(position|inset|top|right|bottom|left|z-index|transform|translate|perspective|clip-path)\s*:/i.test(
              decl
            )
        )
        .join(";");
      if (safe.trim()) el.setAttribute("style", safe);
      else el.removeAttribute("style");
    }
  });
}

/** Sanitize document HTML for read-only rendering. */
export function sanitizeDocHtml(html: string): string {
  installSanitizerHooks();
  return DOMPurify.sanitize(html || "", {
    ADD_ATTR: ["target", "data-callout", "data-align", "width", "height", "allowfullscreen", "frameborder", "style"],
    ADD_TAGS: ["iframe"],
    FORBID_TAGS: ["form"],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  });
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

export interface HeadingItem {
  id: string;
  text: string;
  level: number;
}

/**
 * Assigns stable, de-duplicated ids to every heading under `root`
 * (preferring an existing id) and returns them in document order.
 * Both the rendered DocView and the outline parser run this same
 * function, so outline links always match rendered anchors.
 */
export function assignHeadingIds(root: ParentNode): HeadingItem[] {
  const seen = new Map<string, number>();
  const out: HeadingItem[] = [];
  root.querySelectorAll("h1, h2, h3, h4, h5").forEach((h) => {
    const base = (h.id || slugify(h.textContent || "")) || "section";
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const id = n === 1 ? base : `${base}-${n}`;
    h.id = id;
    out.push({ id, text: h.textContent || "", level: Number(h.tagName[1]) });
  });
  return out;
}

/** Extract heading items from a document's HTML without touching the live DOM. */
export function extractHeadings(html: string): HeadingItem[] {
  const doc = new DOMParser().parseFromString(sanitizeDocHtml(html), "text/html");
  return assignHeadingIds(doc.body);
}

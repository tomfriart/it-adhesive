import { useEffect, useRef } from "react";
import { common, createLowlight } from "lowlight";
import { assignHeadingIds, sanitizeDocHtml } from "../lib/docHtml";

const lowlight = createLowlight(common);

/** Convert a lowlight/hast root to an HTML string (hljs output is plain spans). */
function hastToHtml(node: any): string {
  if (node.type === "root" || node.type === "element") {
    const inner = (node.children || []).map(hastToHtml).join("");
    if (node.type === "root") return inner;
    const cls = Array.isArray(node.properties?.className)
      ? ` class="${node.properties.className.join(" ")}"`
      : "";
    return `<${node.tagName}${cls}>${inner}</${node.tagName}>`;
  }
  if (node.type === "text") {
    return String(node.value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  return "";
}

/** Copy text to the clipboard, with a textarea fallback for older browsers. */
function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      if (document.execCommand("copy")) resolve();
      else reject(new Error("copy failed"));
    } catch (err) {
      reject(err);
    } finally {
      ta.remove();
    }
  });
}

/** Sanitize and render document HTML read-only (view mode). */
export function DocView({ html, className }: { html: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const clean = sanitizeDocHtml(html);

  // Post-render passes: heading anchors (for TOC/deep links), syntax
  // highlighting for code blocks (highlighter tokens never survive getHTML()),
  // and a "Copy" button pinned to each code block.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    assignHeadingIds(root);
    root.querySelectorAll("pre code").forEach((el) => {
      const langClass = [...el.classList].find((c) => c.startsWith("language-"));
      const lang = langClass ? langClass.slice("language-".length) : null;
      const code = el.textContent || "";
      if (!code.trim()) return;
      // Auto-detection is O(n) work — skip it on very large language-less blocks.
      if ((!lang || lang === "auto") && code.length > 5000) return;
      try {
        const res =
          lang && lang !== "auto" && lowlight.registered(lang)
            ? lowlight.highlight(lang, code)
            : lowlight.highlightAuto(code);
        el.innerHTML = (res as any).value ?? hastToHtml(res);
      } catch {
        /* leave the code block plain */
      }
    });

    // "Copy" button, top-right of every non-empty code block. The button lives
    // in a wrapper outside <pre> so it stays pinned while the code scrolls.
    root.querySelectorAll("pre").forEach((pre) => {
      const codeEl = pre.querySelector("code") || pre;
      if (!codeEl.textContent?.trim()) return;
      if (pre.parentElement?.classList.contains("code-block")) return;
      const wrap = document.createElement("div");
      wrap.className = "code-block";
      pre.parentElement?.insertBefore(wrap, pre);
      wrap.appendChild(pre);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "code-copy";
      btn.textContent = "Copy";
      btn.setAttribute("aria-label", "Copy code");
      btn.addEventListener("click", () => {
        copyText(codeEl.textContent || "")
          .then(() => {
            btn.textContent = "Copied ✓";
            setTimeout(() => { btn.textContent = "Copy"; }, 1600);
          })
          .catch(() => {
            btn.textContent = "Copy failed";
            setTimeout(() => { btn.textContent = "Copy"; }, 1600);
          });
      });
      wrap.appendChild(btn);
    });
  }, [clean]);

  return (
    <div
      ref={ref}
      className={`doc-view ${className || ""}`}
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}

import Image from "@tiptap/extension-image";

/**
 * Image with visual drag-resize handles — a plain DOM node view (not React).
 *
 * When selected, the image shows corner/side handles you can drag to resize,
 * a live size badge, and a delete button. The wrapper is contenteditable=false
 * and draggable so ProseMirror owns selection and drag-move; `ignoreMutation`
 * keeps PM from re-parsing the DOM inside the view.
 */
export const ResizableImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).getAttribute("width") || (el as HTMLElement).style.width || null,
        renderHTML: (attrs) => (attrs.width ? { style: `width: ${attrs.width};` } : {}),
      },
      height: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).getAttribute("height") || (el as HTMLElement).style.height || null,
        renderHTML: (attrs) => (attrs.height ? { style: `height: ${attrs.height};` } : {}),
      },
      align: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).getAttribute("data-align") || null,
        renderHTML: (attrs) => (attrs.align ? { "data-align": attrs.align } : {}),
      },
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let attrs = node.attrs;

      const wrapper = document.createElement("span");
      wrapper.className = "img-node";
      wrapper.setAttribute("contenteditable", "false");
      wrapper.draggable = true;
      if (attrs.align) wrapper.style.textAlign = String(attrs.align);

      const inner = document.createElement("span");
      inner.className = "img-node-inner";
      if (attrs.width) inner.style.width = String(attrs.width);

      const img = document.createElement("img");
      img.src = attrs.src || "";
      img.alt = attrs.alt || "";
      img.draggable = false;
      // Keep the size badge honest once the bitmap actually has dimensions.
      img.addEventListener("load", () => {
        if (wrapper.classList.contains("img-node-selected")) {
          badge.textContent = `${Math.round(inner.getBoundingClientRect().width)}px`;
        }
      });

      const badge = document.createElement("span");
      badge.className = "img-size-badge";
      badge.setAttribute("contenteditable", "false");

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "img-delete";
      remove.title = "Delete image";
      remove.setAttribute("aria-label", "Delete image");
      remove.setAttribute("contenteditable", "false");
      remove.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
      remove.draggable = false;
      remove.addEventListener("mousedown", (e) => e.stopPropagation());
      remove.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (pos !== undefined && pos !== null) {
          editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
        }
      });

      inner.appendChild(img);
      inner.appendChild(badge);
      inner.appendChild(remove);
      wrapper.appendChild(inner);

      // --- visual resize handles: 4 corners (keeps ratio) + 2 sides ---
      type Dir = "nw" | "ne" | "sw" | "se" | "w" | "e";
      const DIRS: { dir: Dir; dx: number; dy: number }[] = [
        { dir: "nw", dx: -1, dy: -1 },
        { dir: "ne", dx: 1, dy: -1 },
        { dir: "sw", dx: -1, dy: 1 },
        { dir: "se", dx: 1, dy: 1 },
        { dir: "w", dx: -1, dy: 0 },
        { dir: "e", dx: 1, dy: 0 },
      ];

      const startResize = (e: MouseEvent, dm: { dx: number; dy: number }) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const rect = inner.getBoundingClientRect();
        const startW = rect.width;
        const startH = rect.height;
        const ratio = startH > 0 ? startW / startH : 1;
        const maxW = Math.max(48, wrapper.parentElement?.getBoundingClientRect().width ?? startW);
        let latest = Math.round(startW);
        badge.textContent = `${latest}px`;

        const move = (ev: MouseEvent) => {
          let w: number;
          if (dm.dx !== 0 && dm.dy !== 0) {
            // Corner: follow the pointer along both axes, keeping the ratio.
            const dw = dm.dx * (ev.clientX - startX);
            const dh = dm.dy * (ev.clientY - startY);
            w = startW + (Math.abs(dw) > Math.abs(dh * ratio) ? dw : dh * ratio);
          } else {
            w = startW + dm.dx * (ev.clientX - startX);
          }
          w = Math.max(48, Math.min(maxW, w));
          latest = Math.round(w);
          inner.style.width = `${latest}px`;
          badge.textContent = `${latest}px`;
        };

        const up = () => {
          window.removeEventListener("mousemove", move);
          window.removeEventListener("mouseup", up);
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (pos !== undefined && pos !== null) {
            // px width + no fixed height keeps the aspect ratio, and renders
            // identically in the read-only view and the PDF export.
            editor.view.dispatch(
              editor.state.tr.setNodeMarkup(pos, undefined, { ...attrs, width: `${latest}px`, height: null }),
            );
          }
        };
        window.addEventListener("mousemove", move);
        window.addEventListener("mouseup", up);
      };

      for (const { dir, dx, dy } of DIRS) {
        const handle = document.createElement("span");
        handle.className = `img-handle img-handle-${dir}`;
        handle.setAttribute("contenteditable", "false");
        handle.draggable = false;
        handle.addEventListener("mousedown", (e) => startResize(e, { dx, dy }));
        inner.appendChild(handle);
      }

      return {
        dom: wrapper,
        update: (n: any) => {
          if (n.type.name !== "image") return false;
          attrs = n.attrs;
          img.src = attrs.src || "";
          img.alt = attrs.alt || "";
          inner.style.width = attrs.width ? String(attrs.width) : "";
          wrapper.style.textAlign = attrs.align ? String(attrs.align) : "";
          return true;
        },
        selectNode: () => {
          wrapper.classList.add("img-node-selected");
          const w = Math.round(inner.getBoundingClientRect().width);
          badge.textContent = `${w}px`;
        },
        deselectNode: () => wrapper.classList.remove("img-node-selected"),
        // Only the handles/badge/delete steal events; clicking the image body
        // must fall through so ProseMirror selects the node.
        stopEvent: (e: Event) =>
          !!(e.target as HTMLElement | null)?.closest?.(".img-handle, .img-delete, .img-size-badge"),
        // PM must never interpret DOM churn inside this view (resize drag etc.)
        ignoreMutation: () => true,
      };
    };
  },
});

import { Node, mergeAttributes } from "@tiptap/core";

/**
 * Media embed (iframe) — a real schema node so embeds round-trip through the
 * editor instead of being inserted as literal text.
 */
export const Media = Node.create({
  name: "media",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      src: { default: "" },
      width: { default: "100%" },
      height: { default: "360" },
    };
  },

  parseHTML() {
    return [{ tag: "iframe[data-media]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "iframe",
      mergeAttributes(HTMLAttributes, {
        "data-media": "",
        class: "media-embed",
        frameborder: "0",
        allowfullscreen: "true",
        loading: "lazy",
      }),
    ];
  },
});

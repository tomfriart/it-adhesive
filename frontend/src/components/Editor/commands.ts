import type { Editor } from "@tiptap/core";

/**
 * Code-block application like BookStack: one code block for the whole
 * selection (lines joined with newlines) instead of one block per paragraph.
 */
export function applyCodeBlockToSelection(editor: Editor) {
  const { state, view } = editor;
  const { from, to, empty } = state.selection;
  const $from = state.selection.$from;
  const $to = state.selection.$to;

  // Cursor only, or the selection sits inside a single code block → toggle.
  const singleCodeBlock =
    $from.parent.type.name === "codeBlock" && $from.parent === $to.parent;
  if (empty || singleCodeBlock) {
    editor.chain().focus().toggleCodeBlock().run();
    return;
  }

  // Selection already a mix of code blocks → merge them into one.
  const text = state.doc.textBetween(from, to, "\n", "\n");
  const schema = state.schema;
  const content = text ? schema.text(text) : undefined;
  const node = schema.nodes.codeBlock.create({ language: null }, content);
  view.dispatch(state.tr.replaceSelectionWith(node).scrollIntoView());
}

/**
 * Set the language on every code block touched by the selection — works even
 * when the selection head has left the block (which `updateAttributes` mishandles).
 * `null` means auto-detect.
 */
export function setCodeBlockLanguage(editor: Editor, language: string | null) {
  const { state, view } = editor;
  const { from, to } = state.selection;
  const tr = state.tr;
  let updated = false;

  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "codeBlock") {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, language });
      updated = true;
    }
    return true;
  });

  if (!updated) {
    const $head = state.selection.$head;
    if ($head.parent.type.name === "codeBlock") {
      tr.setNodeMarkup($head.before($head.depth), undefined, {
        ...$head.parent.attrs,
        language,
      });
      updated = true;
    }
  }

  if (updated) view.dispatch(tr);
}

/**
 * Language of the first code block touched by the selection ("auto" if none),
 * for the toolbar dropdown value. `getAttributes` alone returns {} whenever the
 * selection head sits outside a code block.
 */
export function getCodeBlockLanguage(editor: Editor): string {
  const { state } = editor;
  const { from, to } = state.selection;
  let language: string | null = null;
  let found = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (!found && node.type.name === "codeBlock") {
      language = node.attrs.language || null;
      found = true;
    }
    return true;
  });
  return language || "auto";
}

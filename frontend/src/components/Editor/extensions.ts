import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import { ResizableImage } from "./ResizableImage";
import { Media } from "./media";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";
import { Callout } from "./callout";

const lowlight = createLowlight(common);

/** Link with title (tooltip) support — plain setLink typing lacks it. */
const LinkWithTitle = Link.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      title: { default: null },
    };
  },
});

export function editorExtensions(placeholder: string) {
  return [
    StarterKit.configure({
      codeBlock: false,
      // v3 includes Link and Underline; we register our own configured versions.
      link: false,
      underline: false,
      heading: { levels: [1, 2, 3, 4, 5] },
    }),
    CodeBlockLowlight.configure({ lowlight }),
    Underline,
    Superscript,
    Subscript,
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    TextStyle,
    Color,
    Highlight.configure({ multicolor: true }),
    LinkWithTitle.configure({
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
    }),
    ResizableImage.configure({ inline: false, allowBase64: false }),
    Media,
    Table.configure({ resizable: true }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Callout,
    Placeholder.configure({ placeholder }),
  ];
}

export const CODE_LANGUAGES = [
  "auto", "bash", "css", "diff", "go", "html", "java", "javascript",
  "json", "markdown", "php", "python", "ruby", "shell", "sql", "typescript", "xml", "yaml",
];

export const CALLOUT_TYPES: { type: string; label: string }[] = [
  { type: "info", label: "Info" },
  { type: "success", label: "Success" },
  { type: "warning", label: "Warning" },
  { type: "danger", label: "Danger" },
];

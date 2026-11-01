import { useEffect, useRef, useState } from "react";
import { Editor, EditorContent, useEditor } from "@tiptap/react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { TextSelection } from "prosemirror-state";
import { getCookie } from "../../lib/api";
import { useToast } from "../../lib/toast";
import { Portal } from "../Portal";
import { CODE_LANGUAGES, CALLOUT_TYPES, editorExtensions } from "./extensions";
import { applyCodeBlockToSelection, getCodeBlockLanguage, setCodeBlockLanguage } from "./commands";
import { ChevronDown, Ellipsis, X } from "lucide-react";
import {
  IcAlignCenter, IcAlignJustify, IcAlignLeft, IcAlignRight, IcBold, IcCallout, IcClearFormat,
  IcCode, IcCodeBlock, IcExitFullscreen, IcFullscreen, IcHr, IcImage, IcIndent, IcItalic,
  IcLink, IcListBullet, IcListNumber, IcListTask, IcMedia, IcOutdent, IcQuote, IcRedo,
  IcHighlight, IcSource, IcStrike, IcSub, IcSuper, IcTable, IcText, IcUnderline, IcUndo,
} from "./icons";

export interface RichTextEditorProps {
  content: string;
  onChange: (html: string) => void;
  placeholder?: string;
  uploadContext?: { organization: number; objectId: number };
  /** Fullscreen-mode save controls (the page header is covered in fullscreen). */
  onSave?: () => void;
  onCancel?: () => void;
  savePending?: boolean;
}

/** POST an image as an inline attachment; returns the view URL for <img src>. */
async function uploadInlineImage(
  file: File,
  ctx: { organization: number; objectId: number }
): Promise<string> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("content_type", "assets.document");
  fd.append("object_id", String(ctx.objectId));
  fd.append("organization", String(ctx.organization));
  fd.append("is_inline", "1");
  const res = await fetch("/api/attachments/", {
    method: "POST",
    credentials: "include",
    headers: { "X-CSRFToken": decodeURIComponent(getCookie("csrftoken") || "") },
    body: fd,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Upload failed");
  return `/api/attachments/${data.id}/view/`;
}

/** Move a non-text selection (e.g. a selected image) to the nearest text caret. */
function ensureTextSelection(editor: Editor): boolean {
  const { state } = editor;
  if (state.selection instanceof TextSelection) return true;
  try {
    const near = TextSelection.near(state.doc.resolve(Math.min(state.selection.to, state.doc.content.size)));
    if (!near) return false;
    return editor.chain().focus().setTextSelection(near.from).run();
  } catch {
    return false;
  }
}

export function RichTextEditor({
  content, onChange, placeholder, uploadContext, onSave, onCancel, savePending,
}: RichTextEditorProps) {
  const [fullscreen, setFullscreen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const lastExternal = useRef(content);
  const toast = useToast();
  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  // Latest file-drop/paste handler for the (mount-time) ProseMirror callbacks.
  const filesRef = useRef<(files: File[]) => void>(() => {});

  const editor = useEditor({
    extensions: editorExtensions(placeholder || "Write something…"),
    content,
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
    editorProps: {
      // Paste/drop screenshots straight into the document (upload + insert).
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files || []).filter((f) => f.type.startsWith("image/"));
        if (!files.length) return false;
        event.preventDefault();
        filesRef.current(files);
        return true;
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files || []).filter((f) => f.type.startsWith("image/"));
        if (!files.length) return false;
        event.preventDefault();
        filesRef.current(files);
        return true;
      },
    },
  });
  editorRef.current = editor;

  filesRef.current = (files: File[]) => {
    if (!uploadContext) {
      toast.push("Save the document before uploading images", "info");
      return;
    }
    files.forEach(async (file) => {
      try {
        const src = await uploadInlineImage(file, uploadContext);
        editorRef.current
          ?.chain().focus().setImage({ src, alt: file.name.replace(/\.[^.]+$/, "") } as any)
          // Land the caret in text near the image — a NodeSelection left behind
          // here would let later block inserts (tables) swallow the image.
          .command(({ tr }) => {
            const near = TextSelection.near(tr.doc.resolve(Math.min(tr.selection.to, tr.doc.content.size)));
            if (near) tr.setSelection(near);
            return true;
          })
          .run();
      } catch (e: any) {
        toast.push(`Image upload failed — ${e.message || "unknown error"}`, "error");
      }
    });
  };

  useEffect(() => {
    if (editor && content !== editor.getHTML() && content !== lastExternal.current) {
      lastExternal.current = content;
      editor.commands.setContent(content || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  // Land the caret in the document when an editing session opens.
  useEffect(() => {
    if (!editor) return;
    const t = setTimeout(() => editor.commands.focus("end"), 60);
    return () => clearTimeout(t);
  }, [editor]);

  // Fullscreen: Esc exits (unless a modal is open) and the page behind stays put.
  useEffect(() => {
    if (!fullscreen) return;
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setFullscreen(false);
    };
    window.addEventListener("keydown", h);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", h);
      document.body.style.overflow = "";
    };
  }, [fullscreen]);

  if (!editor) return null;

  const body = (
    <>
      <EditorToolbar
        editor={editor}
        uploadContext={uploadContext}
        onToggleFullscreen={() => setFullscreen((f) => !f)}
        fullscreen={fullscreen}
        onSource={() => setSourceOpen(true)}
        onSave={onSave}
        onCancel={onCancel}
        savePending={savePending}
      />
      <div className={`flex-1 overflow-y-auto px-9 py-5 sm:px-[3.75rem] ${fullscreen ? "mx-auto w-full max-w-3xl" : ""}`}>
        <EditorContent editor={editor} />
      </div>
      {sourceOpen && (
        <SourceView
          editor={editor}
          onClose={() => setSourceOpen(false)}
          onApply={(html) => {
            editor.commands.setContent(html);
            onChange(editor.getHTML());
            setSourceOpen(false);
          }}
        />
      )}
    </>
  );

  if (fullscreen) {
    return (
      <Portal>
        <div ref={rootRef} data-editor-root data-editor-fullscreen className="fixed inset-0 z-[80] flex flex-col bg-surface">{body}</div>
      </Portal>
    );
  }
  return <div ref={rootRef} data-editor-root className="flex min-h-0 flex-col">{body}</div>;
}

/* ---------------------------------------------------------------- toolbar */

const SWATCHES = [
  "#0f172a", "#475569", "#94a3b8", "#e11d48", "#ea580c", "#d97706",
  "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#c026d3", "#ffffff",
];

function EditorToolbar({
  editor,
  uploadContext,
  onToggleFullscreen,
  fullscreen,
  onSource,
  onSave,
  onCancel,
  savePending,
}: {
  editor: Editor;
  uploadContext?: { organization: number; objectId: number };
  onToggleFullscreen: () => void;
  fullscreen: boolean;
  onSource: () => void;
  onSave?: () => void;
  onCancel?: () => void;
  savePending?: boolean;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [imageOpen, setImageOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);

  // ⌘K opens the link dialog — but only while the editor owns focus; otherwise
  // the global search handler in Shell.tsx takes over.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k") return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.("[data-editor-root], .tiptap")) return;
      e.preventDefault();
      setLinkOpen(true);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const fmt = editor.isActive("heading", { level: 1 }) ? "Heading 1"
    : editor.isActive("heading", { level: 2 }) ? "Heading 2"
    : editor.isActive("heading", { level: 3 }) ? "Heading 3"
    : editor.isActive("heading", { level: 4 }) ? "Heading 4"
    : editor.isActive("heading", { level: 5 }) ? "Heading 5"
    : "Paragraph";

  return (
    <div className="editor-toolbar">
      <TBtn title="Undo" onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()}><IcUndo /></TBtn>
      <TBtn title="Redo" onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()}><IcRedo /></TBtn>
      <TSep />

      <Menu label={fmt} className="min-w-[7.5rem]">
        <MenuItem onSelect={() => editor.chain().focus().setParagraph().run()} active={!editor.isActive("heading")}>
          <IcText /> Paragraph
        </MenuItem>
        {[1, 2, 3, 4, 5].map((n) => (
          <MenuItem key={n} onSelect={() => editor.chain().focus().toggleHeading({ level: n as any }).run()} active={editor.isActive("heading", { level: n })}>
            <IcText /> Heading {n}
          </MenuItem>
        ))}
      </Menu>
      <TSep />

      <TBtn title="Bold" active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><IcBold /></TBtn>
      <TBtn title="Italic" active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}><IcItalic /></TBtn>
      <TBtn title="Underline" active={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}><IcUnderline /></TBtn>

      <ColorMenu
        title="Text color"
        trigger={<span className="flex items-center gap-0.5"><span className="font-serif text-sm leading-none">A</span></span>}
        onPick={(c) => (c ? editor.chain().focus().setColor(c).run() : editor.chain().focus().unsetColor().run())}
      />
      <ColorMenu
        title="Highlight color"
        trigger={<span className="flex items-center gap-0.5"><IcHighlight /></span>}
        onPick={(c) => (c ? editor.chain().focus().setHighlight({ color: c }).run() : editor.chain().focus().unsetHighlight().run())}
      />

      <Menu label={<Ellipsis className="h-4 w-4" />} icon title="More text styles">
        <MenuItem onSelect={() => editor.chain().focus().toggleStrike().run()} active={editor.isActive("strike")}><IcStrike /> Strikethrough</MenuItem>
        <MenuItem onSelect={() => editor.chain().focus().toggleSuperscript().run()} active={editor.isActive("superscript")}><IcSuper /> Superscript</MenuItem>
        <MenuItem onSelect={() => editor.chain().focus().toggleSubscript().run()} active={editor.isActive("subscript")}><IcSub /> Subscript</MenuItem>
        <MenuItem onSelect={() => editor.chain().focus().toggleCode().run()} active={editor.isActive("code")}><IcCode /> Inline code</MenuItem>
        <MenuItem onSelect={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}><IcClearFormat /> Clear formatting</MenuItem>
      </Menu>
      <TSep />

      <TBtn title="Align left" active={editor.isActive({ textAlign: "left" })} onClick={() => editor.chain().focus().setTextAlign("left").run()}><IcAlignLeft /></TBtn>
      <TBtn title="Align center" active={editor.isActive({ textAlign: "center" })} onClick={() => editor.chain().focus().setTextAlign("center").run()}><IcAlignCenter /></TBtn>
      <TBtn title="Align right" active={editor.isActive({ textAlign: "right" })} onClick={() => editor.chain().focus().setTextAlign("right").run()}><IcAlignRight /></TBtn>
      <TBtn title="Justify" active={editor.isActive({ textAlign: "justify" })} onClick={() => editor.chain().focus().setTextAlign("justify").run()}><IcAlignJustify /></TBtn>
      <TSep />

      <TBtn title="Bullet list" active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}><IcListBullet /></TBtn>
      <TBtn title="Numbered list" active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}><IcListNumber /></TBtn>
      <Menu label={<Ellipsis className="h-4 w-4" />} icon title="More list styles">
        <MenuItem onSelect={() => editor.chain().focus().toggleTaskList().run()} active={editor.isActive("taskList")}><IcListTask /> Task list</MenuItem>
        <MenuItem onSelect={() => sink(editor)}><IcIndent /> Indent</MenuItem>
        <MenuItem onSelect={() => lift(editor)}><IcOutdent /> Outdent</MenuItem>
      </Menu>
      <TSep />

      <TBtn title="Quote" active={editor.isActive("blockquote")} onClick={() => editor.chain().focus().toggleBlockquote().run()}><IcQuote /></TBtn>
      <Menu label={<Ellipsis className="h-4 w-4" />} icon title="Callouts">
        {CALLOUT_TYPES.map(({ type, label }) => (
          <MenuItem key={type} onSelect={() => editor.chain().focus().toggleCallout(type as any).run()}>
            <span className={`inline-block h-2.5 w-2.5 rounded-full callout-dot-${type}`} /> {label} callout
          </MenuItem>
        ))}
        {editor.isActive("callout") && (
          <MenuItem onSelect={() => editor.chain().focus().unsetCallout().run()}><IcClearFormat /> Remove callout</MenuItem>
        )}
      </Menu>
      <TBtn title="Code block" active={editor.isActive("codeBlock")} onClick={() => applyCodeBlockToSelection(editor)}><IcCodeBlock /></TBtn>
      {editor.isActive("codeBlock") && (
        <select
          className="tbtn max-w-[6.5rem] text-xs"
          title="Code block language"
          aria-label="Code block language"
          value={getCodeBlockLanguage(editor)}
          onMouseDown={(e) => e.stopPropagation()}
          onChange={(e) => setCodeBlockLanguage(editor, e.target.value === "auto" ? null : e.target.value)}
        >
          {CODE_LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      )}
      <TSep />

      <TBtn title="Link" active={editor.isActive("link")} onClick={() => setLinkOpen(true)}><IcLink /></TBtn>
      <TBtn title="Image" onClick={() => setImageOpen(true)}><IcImage /></TBtn>
      <Menu label={<Ellipsis className="h-4 w-4" />} icon title="More insert options">
        <MenuItem onSelect={() => setMediaOpen(true)}><IcMedia /> Media embed</MenuItem>
        <MenuItem onSelect={() => setTableOpen(true)}><IcTable /> Table</MenuItem>
        <MenuItem onSelect={() => editor.chain().focus().setHorizontalRule().run()}><IcHr /> Horizontal rule</MenuItem>
      </Menu>

      {editor.isActive("table") && <TableControls editor={editor} />}
      <div className="flex-1" />
      {fullscreen && onCancel && (
        <button type="button" className="btn-secondary ml-1 text-xs" onClick={onCancel} disabled={savePending}>Cancel</button>
      )}
      {fullscreen && onSave && (
        <button type="button" className="btn-primary ml-1 text-xs" onClick={onSave} disabled={savePending}>
          {savePending ? "Saving…" : "Save"}
        </button>
      )}
      <TBtn title="Edit HTML source" onClick={onSource}><IcSource /></TBtn>
      <TBtn title={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={onToggleFullscreen}>
        {fullscreen ? <IcExitFullscreen /> : <IcFullscreen />}
      </TBtn>

      {linkOpen && <LinkModal editor={editor} onClose={() => setLinkOpen(false)} />}
      {imageOpen && <ImageModal editor={editor} uploadContext={uploadContext} onClose={() => setImageOpen(false)} />}
      {mediaOpen && <MediaModal editor={editor} onClose={() => setMediaOpen(false)} />}
      {tableOpen && <TableModal editor={editor} onClose={() => setTableOpen(false)} />}
    </div>
  );
}

/* ------------------------------------------------------ table controls */

function TableControls({ editor }: { editor: Editor }) {
  return (
    <div className="flex items-center gap-0.5 border-l border-surface-border pl-1" role="group" aria-label="Table controls">
      <TBtn title="Insert row above" onClick={() => editor.chain().focus().addRowBefore().run()}><IcRowAdd dir="up" /></TBtn>
      <TBtn title="Insert row below" onClick={() => editor.chain().focus().addRowAfter().run()}><IcRowAdd dir="down" /></TBtn>
      <TBtn title="Delete row" onClick={() => editor.chain().focus().deleteRow().run()}><IcRowDel /></TBtn>
      <TBtn title="Insert column left" onClick={() => editor.chain().focus().addColumnBefore().run()}><IcColAdd dir="left" /></TBtn>
      <TBtn title="Insert column right" onClick={() => editor.chain().focus().addColumnAfter().run()}><IcColAdd dir="right" /></TBtn>
      <TBtn title="Delete column" onClick={() => editor.chain().focus().deleteColumn().run()}><IcColDel /></TBtn>
      <TBtn title="Toggle header row" onClick={() => editor.chain().focus().toggleHeaderRow().run()}><IcHeaderRow /></TBtn>
      <TBtn title="Delete table" onClick={() => editor.chain().focus().deleteTable().run()}><IcTableDel /></TBtn>
    </div>
  );
}

/* Table control icons — tiny grid glyphs so controls read at a glance. */
function IcGrid({ mark }: { mark?: React.ReactNode }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <path d="M3.5 9.5h17M3.5 14.5h17M9 4.5v15M15 4.5v15" opacity="0.55" />
      {mark}
    </svg>
  );
}
function IcRowAdd({ dir }: { dir: "up" | "down" }) {
  return <IcGrid mark={<path d={dir === "up" ? "M12 0.5v4M10 2.5l2-2 2 2" : "M12 23.5v-4M10 21.5l2 2 2-2"} strokeWidth="2" />} />;
}
function IcRowDel() {
  return <IcGrid mark={<path d="M8 12h8" strokeWidth="2.4" stroke="currentColor" />} />;
}
function IcColAdd({ dir }: { dir: "left" | "right" }) {
  return <IcGrid mark={<path d={dir === "left" ? "M0.5 12h4M2.5 10l-2 2 2 2" : "M23.5 12h-4M21.5 10l2 2-2 2"} strokeWidth="2" />} />;
}
function IcColDel() {
  return <IcGrid mark={<path d="M12 7v10" strokeWidth="2.4" />} />;
}
function IcHeaderRow() {
  return <IcGrid mark={<rect x="3.5" y="4.5" width="17" height="5" rx="1.5" fill="currentColor" opacity="0.35" />} />;
}
function IcTableDel() {
  return <IcGrid mark={<path d="M9.5 9.5l5 5M14.5 9.5l-5 5" strokeWidth="2" />} />;
}

function TBtn({ children, onClick, active, disabled, title, className }: {
  children: React.ReactNode;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  title: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`tbtn ${active ? "tbtn-active" : ""} ${className || ""}`}
    >
      {children}
    </button>
  );
}

function TSep() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-surface-border" />;
}

function Menu({ label, children, icon, title, className }: {
  label: React.ReactNode;
  children: React.ReactNode;
  icon?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className={`tbtn gap-1 ${icon ? "min-w-0 px-1.5" : ""} ${className || ""}`} title={title} aria-label={title || (typeof label === "string" ? label : undefined)}>
        {label}
        {!icon && <ChevronDown className="h-3.5 w-3.5 text-ink-faint" aria-hidden="true" />}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu-pop" sideOffset={4}>
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function MenuItem({ children, onSelect, active }: {
  children: React.ReactNode;
  onSelect: () => void;
  active?: boolean;
}) {
  return (
    <DropdownMenu.Item className={`menu-item ${active ? "menu-item-active" : ""}`} onSelect={onSelect}>
      {children}
    </DropdownMenu.Item>
  );
}

function ColorMenu({ title, trigger, onPick }: {
  title: string;
  trigger: React.ReactNode;
  onPick: (color: string | null) => void;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="tbtn gap-0.5 px-1.5" title={title} aria-label={title}>
        {trigger}
        <ChevronDown className="h-3.5 w-3.5 text-ink-faint" aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu-pop" sideOffset={4}>
          <div className="grid grid-cols-6 gap-1 p-1" role="group" aria-label={title}>
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                className="h-5 w-5 rounded border border-surface-border"
                style={{ background: c }}
                title={c}
                aria-label={`Color ${c}`}
                onClick={() => onPick(c)}
              />
            ))}
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-surface-border" />
          <DropdownMenu.Item className="menu-item" onSelect={() => onPick(null)}>No color</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function sink(editor: Editor) {
  if (editor.isActive("taskList")) editor.chain().focus().sinkListItem("taskItem").run();
  else editor.chain().focus().sinkListItem("listItem").run();
}

function lift(editor: Editor) {
  if (editor.isActive("taskList")) editor.chain().focus().liftListItem("taskItem").run();
  else editor.chain().focus().liftListItem("listItem").run();
}

/* ----------------------------------------------------------------- modals */

function EditorModal({ title, onClose, children, wide }: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <Portal>
      <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/40 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? "max-w-2xl" : "max-w-md"} rounded-lg border border-surface-border bg-surface shadow-xl`}>
          <div className="flex items-center justify-between border-b border-surface-border px-4 py-2.5">
            <h2 className="text-sm font-semibold">{title}</h2>
            <button className="text-ink-faint hover:text-ink" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
          <div className="space-y-3 p-4">{children}</div>
        </div>
      </div>
    </Portal>
  );
}

function LinkModal({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const prev = editor.getAttributes("link");
  const sel = editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, " ");
  const [href, setHref] = useState(prev.href || "");
  const [text, setText] = useState(sel || "");
  const [newTab, setNewTab] = useState(prev.target === "_blank");
  const [title, setTitle] = useState(prev.title || "");
  const [err, setErr] = useState("");

  const urlOk = (u: string) =>
    /^(https?:|mailto:|tel:)/i.test(u) || /^\.{0,2}\//.test(u) || !/^[a-z][a-z0-9+.-]*:/i.test(u);

  return (
    <EditorModal title="Insert link" onClose={onClose}>
      <label className="block text-xs font-medium">URL<input className="input mt-1" value={href} onChange={(e) => { setHref(e.target.value); setErr(""); }} placeholder="https://" autoFocus /></label>
      <label className="block text-xs font-medium">Text<input className="input mt-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="Link text" /></label>
      <label className="block text-xs font-medium">Title<input className="input mt-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Tooltip (optional)" /></label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={newTab} onChange={(e) => setNewTab(e.target.checked)} /> Open in new tab
      </label>
      {err && <p className="text-xs text-danger-fg">{err}</p>}
      <div className="flex justify-between pt-1">
        {editor.isActive("link") ? (
          <button className="btn-secondary text-xs" onClick={() => { editor.chain().focus().unsetLink().run(); onClose(); }}>Remove link</button>
        ) : <span />}
        <div className="flex gap-2">
          <button className="btn-secondary text-xs" onClick={onClose}>Cancel</button>
          <button
            className="btn-primary text-xs"
            onClick={() => {
              const u = href.trim();
              if (!u) return;
              if (!urlOk(u)) {
                setErr("Only http(s), mailto, tel or relative URLs are allowed.");
                return;
              }
              const linkAttrs = { href: u, target: newTab ? "_blank" : null, title: title || null };
              if (text && text !== sel) {
                // Insert as a real text node with the link mark — never
                // interpolate user input into an HTML string.
                editor.chain().focus().insertContent({
                  type: "text",
                  text,
                  marks: [{ type: "link", attrs: linkAttrs }],
                } as any).run();
              } else {
                editor.chain().focus().extendMarkRange("link").setLink(linkAttrs as any).run();
              }
              onClose();
            }}
          >
            Apply
          </button>
        </div>
      </div>
    </EditorModal>
  );
}

function ImageModal({ editor, uploadContext, onClose }: {
  editor: Editor;
  uploadContext?: { organization: number; objectId: number };
  onClose: () => void;
}) {
  const [src, setSrc] = useState("");
  const [alt, setAlt] = useState("");
  const [width, setWidth] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const upload = async (file: File) => {
    if (!uploadContext) return;
    setBusy(true);
    setErr("");
    try {
      setSrc(await uploadInlineImage(file, uploadContext));
    } catch (e: any) {
      setErr(e.message || "Upload failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <EditorModal title="Insert image" onClose={onClose}>
      <label className="block text-xs font-medium">
        Image URL
        <input className="input mt-1" value={src} onChange={(e) => setSrc(e.target.value)} placeholder="/api/attachments/…/view/ or https://…" />
      </label>
      {uploadContext && (
        <label className="block text-xs font-medium">
          Or upload a file
          <input
            type="file"
            accept="image/*"
            className="mt-1 block w-full text-xs"
            disabled={busy}
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
        </label>
      )}
      <label className="block text-xs font-medium">Alt text<input className="input mt-1" value={alt} onChange={(e) => setAlt(e.target.value)} /></label>
      <label className="block text-xs font-medium">Width (optional)<input className="input mt-1" value={width} onChange={(e) => setWidth(e.target.value)} placeholder="e.g. 400 or 50%" /></label>
      {err && <p className="text-xs text-danger-fg">{err}</p>}
      {busy && <p className="text-xs text-ink-muted">Uploading…</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button className="btn-secondary text-xs" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary text-xs"
          disabled={!src || busy}
          onClick={() => {
            editor.chain().focus().setImage({ src, alt, ...(width ? { width } : {}) } as any).run();
            onClose();
          }}
        >
          Insert
        </button>
      </div>
    </EditorModal>
  );
}

function MediaModal({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [src, setSrc] = useState("");
  const [width, setWidth] = useState("640");
  const [height, setHeight] = useState("360");
  return (
    <EditorModal title="Embed media" onClose={onClose}>
      <p className="text-xs text-ink-muted">Paste an embeddable URL (YouTube, Vimeo, asciinema, …). An iframe will be inserted.</p>
      <label className="block text-xs font-medium">Embed URL<input className="input mt-1" value={src} onChange={(e) => setSrc(e.target.value)} placeholder="https://" autoFocus /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-medium">Width<input className="input mt-1" value={width} onChange={(e) => setWidth(e.target.value)} /></label>
        <label className="block text-xs font-medium">Height<input className="input mt-1" value={height} onChange={(e) => setHeight(e.target.value)} /></label>
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button className="btn-secondary text-xs" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary text-xs"
          disabled={!src}
          onClick={() => {
            editor.chain().focus().insertContent({
              type: "media",
              attrs: { src, width, height },
            }).run();
            onClose();
          }}
        >
          Insert
        </button>
      </div>
    </EditorModal>
  );
}

function TableModal({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  return (
    <EditorModal title="Insert table" onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-medium">Rows<input className="input mt-1" type="number" min={1} max={20} value={rows} onChange={(e) => setRows(Number(e.target.value))} /></label>
        <label className="block text-xs font-medium">Columns<input className="input mt-1" type="number" min={1} max={12} value={cols} onChange={(e) => setCols(Number(e.target.value))} /></label>
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button className="btn-secondary text-xs" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary text-xs"
          onClick={() => {
            // insertTable replaces the selected range — with a NodeSelection
            // (selected image) that would delete the image, so move first.
            ensureTextSelection(editor);
            editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run();
            onClose();
          }}
        >
          Insert
        </button>
      </div>
    </EditorModal>
  );
}

function SourceView({ editor, onClose, onApply }: { editor: Editor; onClose: () => void; onApply: (html: string) => void }) {
  const [html, setHtml] = useState(editor.getHTML());
  return (
    <EditorModal title="Edit HTML source" onClose={onClose} wide>
      <textarea className="input min-h-[50vh] font-mono text-xs" value={html} onChange={(e) => setHtml(e.target.value)} />
      <div className="flex justify-end gap-2 pt-1">
        <button className="btn-secondary text-xs" onClick={onClose}>Cancel</button>
        <button className="btn-primary text-xs" onClick={() => onApply(html)}>Apply</button>
      </div>
    </EditorModal>
  );
}

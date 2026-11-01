"""Server-side PDF export for documents (WeasyPrint).

Aims to render *exactly* what the platform shows: the print stylesheet mirrors
the frontend's `.doc-view` typography (theme tokens from `frontend/src/theme.css`,
Inter / JetBrains Mono, dark code box, callouts, task lists, tables) in the
theme (light / gray / dark) the user is currently viewing the app in.

The stored body is sanitized, embedded images are inlined as data URIs, and
code blocks are syntax-highlighted with Pygments using the same token palette
as the app's highlight.js theme.
"""

from __future__ import annotations

import base64
import html as html_lib
import re

import nh3

# ----------------------------------------------------------------- sanitize

_ALLOWED_TAGS = {
    "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6",
    "strong", "b", "em", "i", "u", "s", "del", "ins", "mark", "sub", "sup",
    "code", "pre", "blockquote", "ul", "ol", "li", "dl", "dt", "dd",
    "table", "thead", "tbody", "tr", "th", "td", "caption",
    "a", "img", "figure", "figcaption", "div", "span", "label",
    "input", "iframe",
}

_GLOBAL_ATTRS = {"class", "id", "style", "dir", "lang"}
_ALLOWED_ATTRIBUTES = {
    "*": _GLOBAL_ATTRS,
    "a": {"href", "title", "target"},  # rel is managed by link_rel below
    "img": {"src", "alt", "width", "height", "data-align"},
    "td": {"colspan", "rowspan", "style"},
    "th": {"colspan", "rowspan", "style", "scope"},
    "ol": {"start", "type"},
    "li": {"data-type", "data-checked", "value"},
    "ul": {"data-type"},
    "input": {"type", "checked", "disabled"},
    "div": {"data-callout"},
    "iframe": {"src", "width", "height", "allow", "allowfullscreen", "frameborder", "data-media"},
    "code": {"class"},
}

_URL_SCHEMES = {"http", "https", "mailto", "tel"}

# CSS url() in style attributes could make the renderer fetch arbitrary URLs —
# drop the whole attribute when it appears (widths/colors etc. are unaffected).
_STYLE_URL_RE = re.compile(r"url\s*\(", re.IGNORECASE)


def sanitize_body(body_html: str) -> str:
    """Reduce a stored document body to tags WeasyPrint can safely render."""
    cleaned = nh3.clean(
        body_html or "",
        tags=_ALLOWED_TAGS,
        attributes=_ALLOWED_ATTRIBUTES,
        url_schemes=_URL_SCHEMES,
        link_rel="noopener noreferrer",
        clean_content_tags={"script", "style"},
    )
    if _STYLE_URL_RE.search(cleaned):
        # Strip url() from style attributes rather than dropping the content.
        cleaned = re.sub(r'\s*style="[^"]*url\s*\([^"]*\)[^"]*"', "", cleaned, flags=re.IGNORECASE)
    return cleaned


# ----------------------------------------------------------- inline images

_ATTACH_SRC_RE = re.compile(r'src="/api/attachments/(\d+)/view/"')


def inline_attachments(body_html: str, organization_id: int | None = None) -> str:
    """Replace /api/attachments/<id>/view/ image sources with data URIs.

    Attachments are looked up by raw primary key in the document body, so the
    organization filter is mandatory: without it a document author could embed
    another tenant's inline attachment by guessing its ID.
    """
    ids = {int(m.group(1)) for m in _ATTACH_SRC_RE.finditer(body_html)}
    if not ids:
        return body_html
    from apps.assets.models import Attachment

    urls: dict[int, str] = {}
    if organization_id is None:
        # Fail closed if a caller forgets the organization.
        return _ATTACH_SRC_RE.sub('src=""', body_html)
    qs = Attachment.objects.filter(pk__in=ids, is_inline=True, organization_id=organization_id)
    for att in qs:
        payload = base64.b64encode(bytes(att.payload() or b"")).decode("ascii")
        urls[att.pk] = f"data:{att.mime_type or 'application/octet-stream'};base64,{payload}"

    def repl(match: re.Match) -> str:
        url = urls.get(int(match.group(1)))
        # Unknown/deleted/foreign attachment: drop the src so the renderer skips it.
        return f'src="{url}"' if url else 'src=""'

    return _ATTACH_SRC_RE.sub(repl, body_html)


# WeasyPrint resolves and fetches <img>/<iframe> sources. Embedded attachments
# are already inlined as data: URIs above; every other scheme is removed. This
# also closes protocol-relative (`//host`), whitespace-prefixed, and backslash
# variants that a simple `https?://` check misses.
_MEDIA_TAG_RE = re.compile(r"<(?:img|iframe)\b[^>]*>", re.IGNORECASE)
_SRC_ATTR_RE = re.compile(r'(\bsrc\s*=\s*)(["\'])(.*?)\2', re.IGNORECASE | re.DOTALL)


def strip_external_media_src(body_html: str) -> str:
    """Blank every <img>/<iframe> src that is not a data: URI."""

    def clean_tag(match: re.Match) -> str:
        def clean_attr(attr: re.Match) -> str:
            value = (attr.group(3) or "").strip()
            if value.lower().startswith("data:"):
                return f"{attr.group(1)}{attr.group(2)}{value}{attr.group(2)}"
            return f'{attr.group(1)}""'

        return _SRC_ATTR_RE.sub(clean_attr, match.group(0))

    return _MEDIA_TAG_RE.sub(clean_tag, body_html)


# ------------------------------------------------------- syntax highlighting

_CODE_RE = re.compile(
    r'(<pre><code(?:\s+class="language-([^"]*)")?[^>]*>)(.*?)(</code></pre>)',
    re.DOTALL,
)

_LEXER_ALIASES = {"shell": "bash", "typescript": "javascript", "js": "javascript"}


def _highlight_html(code: str, language: str | None, default_color: str) -> str:
    from pygments import highlight
    from pygments.formatters import HtmlFormatter
    from pygments.lexers import get_lexer_by_name, guess_lexer
    from pygments.util import ClassNotFound

    lexer = None
    if language and language.lower() not in ("", "auto"):
        try:
            lexer = get_lexer_by_name(_LEXER_ALIASES.get(language.lower(), language), stripnl=False)
        except ClassNotFound:
            lexer = None
    if lexer is None:
        if len(code) > 8000:
            return html_lib.escape(code)
        try:
            lexer = guess_lexer(code)
        except ClassNotFound:
            return html_lib.escape(code)
    formatter = HtmlFormatter(nowrap=True, noclasses=True, style=_hljs_style(default_color))
    return highlight(code, lexer, formatter).rstrip("\n")


def _hljs_style(default_color: str):
    """A Pygments style using the app's highlight.js token colors."""
    from pygments.style import Style
    from pygments.token import (
        Comment,
        Error,
        Generic,
        Keyword,
        Name,
        Number,
        Operator,
        Punctuation,
        String,
        Text,
        Token,
    )

    class _Style(Style):
        background_color = None
        styles = {
            Token: default_color,
            Text: default_color,
            Comment: "italic #8b949e",
            Keyword: "#ff7b72",
            Keyword.Constant: "#ff7b72",
            Operator: default_color,
            Punctuation: default_color,
            String: "#a5d6ff",
            Number: "#79c0ff",
            Name: default_color,
            Name.Builtin: "#ffa657",
            Name.Function: "#d2a8ff",
            Name.Class: "#d2a8ff",
            Name.Namespace: "#d2a8ff",
            Name.Decorator: "#ffa657",
            Name.Attribute: "#ffa657",
            Name.Tag: "#d2a8ff",
            Name.Variable: "#ffa657",
            Generic.Inserted: "#a5d6ff",
            Generic.Deleted: "#ff7b72",
            Generic.Heading: "#d2a8ff",
            Generic.Subheading: "#d2a8ff",
            Error: "#ff7b72",
        }

    return _Style


def highlight_code_blocks(body_html: str, default_color: str) -> str:
    """Syntax-highlight `<pre><code>` blocks with inline-styled spans."""

    def repl(match: re.Match) -> str:
        open_tag, language, inner, close_tag = match.groups()
        raw = html_lib.unescape(inner)
        if not raw.strip():
            return match.group(0)
        return f"{open_tag}{_highlight_html(raw, language, default_color)}{close_tag}"

    return _CODE_RE.sub(repl, body_html)


# ------------------------------------------------------------ theme tokens

_THEMES: dict[str, dict[str, str]] = {
    "light": {
        "surface": "#ffffff",
        "muted": "#f8fafc",
        "border": "#e2e8f0",
        "ink": "#0f172a",
        "ink_muted": "#475569",
        "ink_faint": "#94a3b8",
        "code_bg": "#0f172a",
        "code_fg": "#e2e8f0",
        "success": "#166534",
        "warning": "#92400e",
        "danger": "#b91c1c",
    },
    "gray": {
        "surface": "#f4f4f5",
        "muted": "#eaeaec",
        "border": "#d4d4d8",
        "ink": "#18181b",
        "ink_muted": "#52525b",
        "ink_faint": "#a1a1aa",
        "code_bg": "#18181b",
        "code_fg": "#e4e4e7",
        "success": "#065f46",
        "warning": "#a16207",
        "danger": "#991b1b",
    },
    "dark": {
        "surface": "#161b22",
        "muted": "#0d1117",
        "border": "#30363d",
        "ink": "#e6edf3",
        "ink_muted": "#9198a1",
        "ink_faint": "#6e7681",
        "code_bg": "#010409",
        "code_fg": "#c9d1d9",
        "success": "#3fb950",
        "warning": "#d29922",
        "danger": "#f85149",
    },
}

# --accent-500 / --accent-600 per mode & accent (frontend/src/theme.css)
_ACCENT_600 = {
    "light": {"blue": "#2563eb", "gray": "#52525b", "violet": "#7c3aed", "emerald": "#059669", "rose": "#e11d48", "amber": "#d97706"},
    "gray": {"blue": "#1d4ed8", "gray": "#3f3f46", "violet": "#6d28d9", "emerald": "#047857", "rose": "#be123c", "amber": "#b45309"},
    "dark": {"blue": "#3b82f6", "gray": "#71717a", "violet": "#8b5cf6", "emerald": "#10b981", "rose": "#f43f5e", "amber": "#f59e0b"},
}
_ACCENT_500 = {
    "light": {"blue": "#3b82f6", "gray": "#71717a", "violet": "#8b5cf6", "emerald": "#10b981", "rose": "#f43f5e", "amber": "#f59e0b"},
    "gray": {"blue": "#3b82f6", "gray": "#71717a", "violet": "#8b5cf6", "emerald": "#10b981", "rose": "#f43f5e", "amber": "#f59e0b"},
    "dark": {"blue": "#60a5fa", "gray": "#a1a1aa", "violet": "#a78bfa", "emerald": "#34d399", "rose": "#fb7185", "amber": "#fbbf24"},
}

MODES = tuple(_THEMES.keys())
ACCENTS = tuple(_ACCENT_600["light"].keys())


def _build_css(mode: str, accent: str, content_width: int | None = None) -> str:
    t = _THEMES[mode]
    primary = _ACCENT_500[mode][accent]
    link = _ACCENT_600[mode][accent]
    # Match the on-screen column width so tables/images wrap and size exactly
    # as in the app; fall back to A4 when the client didn't report one.
    if content_width:
        cw = max(560, min(int(content_width), 1200))
        margin = 40
        page_rule = f"size: {cw + 2 * margin}px 297mm; margin: {margin}px;"
    else:
        page_rule = "size: A4; margin: 16mm;"
    return f"""
@page {{
  {page_rule}
  background: {t['surface']};
}}
* {{ box-sizing: border-box; }}
html {{ background: {t['surface']}; }}
body {{
  margin: 0;
  background: {t['surface']};
  color: {t['ink']};
  font-family: "Inter", "DejaVu Sans", Arial, sans-serif;
  font-size: 14px;
  line-height: 1.65;
}}
/* Same whitespace semantics as the in-app .doc-view (ProseMirror pre-wrap). */
p, li, h1, h2, h3, h4, h5, td, th {{ white-space: pre-wrap; }}
p:empty::before {{ content: "\\00a0"; }}
h1, h2, h3, h4, h5 {{ font-weight: 700; line-height: 1.3; page-break-after: avoid; }}
h1 {{ margin: 1em 0 0.4em; font-size: 1.5em; }}
h2 {{ margin: 0.9em 0 0.35em; font-size: 1.3em; }}
h3 {{ margin: 0.8em 0 0.3em; font-size: 1.12em; }}
h4, h5 {{ margin: 0.7em 0 0.3em; font-size: 1em; }}
p {{ margin: 0.5em 0; }}
ul:not([data-type="taskList"]) {{ list-style: disc; padding-left: 1.4em; margin: 0.5em 0; }}
ol {{ list-style: decimal; padding-left: 1.4em; margin: 0.5em 0; }}
li {{ margin: 0.15em 0; }}
blockquote {{
  margin: 0.6em 0; border-left: 2px solid {t['border']}; padding-left: 0.85em;
  color: {t['ink_muted']}; font-style: italic;
}}
a {{ color: {link}; text-decoration: underline; }}
hr {{ margin: 1em 0; border: 0; border-top: 1px solid {t['border']}; }}
mark {{ background: #fef08a; color: #1f2937; padding: 0 1px; }}

/* inline code vs code blocks (blocks are a dark box in every theme) */
code {{
  background: {t['muted']}; padding: 1px 5px; border-radius: 4px;
  font-family: "JetBrains Mono", "DejaVu Sans Mono", monospace; font-size: 12px;
}}
pre {{
  margin: 0.6em 0; padding: 12px; border-radius: 6px;
  background: {t['code_bg']}; color: {t['code_fg']};
  font-family: "JetBrains Mono", "DejaVu Sans Mono", monospace; font-size: 12px;
  line-height: 1.5; white-space: pre-wrap; word-break: break-word;
  page-break-inside: avoid;
}}
pre code {{ background: transparent; padding: 0; color: inherit; font-size: 12px; }}

table {{
  border-collapse: collapse; width: 100%; table-layout: fixed;
  margin: 0.75em 0; page-break-inside: avoid;
}}
th, td {{ border: 1px solid {t['border']}; padding: 6px 9px; vertical-align: top; }}
th {{ background: {t['muted']}; font-weight: 600; text-align: left; }}

img {{ max-width: 100%; height: auto; border-radius: 6px; margin: 0.5em 0; }}
img[data-align="center"] {{ display: block; margin-left: auto; margin-right: auto; }}
img[data-align="right"] {{ display: block; margin-left: auto; margin-right: 0; }}

.callout {{
  margin: 0.75em 0; padding: 10px 12px; border-radius: 6px;
  border-left: 3px solid {t['ink_faint']}; background: {t['muted']};
  page-break-inside: avoid;
}}
.callout-content > :first-child {{ margin-top: 0; }}
.callout-content > :last-child {{ margin-bottom: 0; }}
.callout-info {{ border-left-color: {primary}; }}
.callout-success {{ border-left-color: {t['success']}; }}
.callout-warning {{ border-left-color: {t['warning']}; }}
.callout-danger {{ border-left-color: {t['danger']}; }}

/* task lists: native inputs don't render in print, so draw the boxes */
ul[data-type="taskList"] {{ list-style: none; padding-left: 2px; margin: 0.5em 0; }}
ul[data-type="taskList"] li {{ display: block; margin: 0.25em 0; }}
ul[data-type="taskList"] li > label {{ display: none; }}
ul[data-type="taskList"] li::before {{ content: "\\2610"; margin-right: 7px; color: {t['ink_muted']}; }}
ul[data-type="taskList"] li[data-checked="true"]::before {{ content: "\\2611"; }}

.doc-head {{ margin: 0 0 16px; }}
.doc-title {{ display: inline; margin: 0; font-size: 1.75em; font-weight: 700; line-height: 1.25; }}
.doc-version {{
  display: inline-block; margin-left: 8px; padding: 1px 7px; vertical-align: middle;
  border: 1px solid {t['border']}; border-radius: 5px; background: {t['muted']};
  color: {t['ink_muted']}; font-family: "JetBrains Mono", "DejaVu Sans Mono", monospace; font-size: 12px;
}}
"""


_TEMPLATE = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>{title}</title><style>{css}</style></head>
<body>
<div class="doc-head"><h1 class="doc-title">{title}</h1><span class="doc-version">v{version}</span></div>
{body}
</body>
</html>"""


def _build_page_html(doc, mode: str, accent: str, content_width: int | None = None) -> str:
    if mode not in _THEMES:
        mode = "light"
    if accent not in _ACCENT_600["light"]:
        accent = "blue"
    body = sanitize_body(doc.body or "")
    body = highlight_code_blocks(body, _THEMES[mode]["code_fg"])
    body = inline_attachments(body, getattr(doc, "organization_id", None))
    body = strip_external_media_src(body)
    return _TEMPLATE.format(
        css=_build_css(mode, accent, content_width),
        title=html_lib.escape(doc.title or "Untitled"),
        version=doc.version,
        body=body,
    )


def _pdf_url_fetcher(url: str):
    """Allow only already-embedded data: resources during PDF rendering.

    The document body is sanitized and inlined before rendering; anything else
    (http(s), protocol-relative, file, etc.) must never be fetched by the
    server. WeasyPrint calls this for every external resource.
    """
    if url.lower().startswith("data:"):
        from weasyprint.urls import default_url_fetcher

        return default_url_fetcher(url)
    raise ValueError("remote resources are disabled during PDF rendering")


def render_document(doc, mode: str = "light", accent: str = "blue", content_width: int | None = None):
    """Render a document to a WeasyPrint document (paginated, style-resolved)."""
    from weasyprint import HTML

    # base_url is a dummy: relative attachment URLs are inlined above, and a
    # fixed base keeps the renderer from resolving anything against the request.
    # The fetcher is a second line of defense against any URL that survives the
    # sanitizer (including protocol-relative and redirect tricks).
    return HTML(
        string=_build_page_html(doc, mode, accent, content_width),
        base_url="http://localhost/",
        url_fetcher=_pdf_url_fetcher,
    ).render()


def render_document_pdf(doc, mode: str = "light", accent: str = "blue", content_width: int | None = None) -> bytes:
    """Render a document to PDF bytes in the platform's current theme."""
    return render_document(doc, mode=mode, accent=accent, content_width=content_width).write_pdf()


def pdf_filename(title: str) -> str:
    """A filesystem-safe .pdf name for a document title."""
    safe = re.sub(r"[^\w\s.-]+", "", title or "document", flags=re.UNICODE).strip() or "document"
    return f"{safe[:120]}.pdf"

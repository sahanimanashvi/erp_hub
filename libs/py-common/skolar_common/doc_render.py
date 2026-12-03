"""The document template renderer — safe substitution, and nothing else.

Master spec §23–26 and §50. A school must be able to change a certificate's
layout without a developer, and §24 is explicit about the limit: "variables must
come from a controlled schema" and "do not allow arbitrary code execution inside
templates".

So this is not a template engine. It is a substituter with three constructs:

    {{student.name}}                  a value from the resolved context
    {{#if student.house}}...{{/if}}   shown when a value is non-empty
    {{#each invoice.items}}...{{/each}}  repeated per row, with {{this.field}}

There is no expression language, no filter pipeline, no arithmetic and no way to
reach a Python object. A name that is not in the context renders as empty and is
reported to the caller, so a school editing a template is told which variable it
misspelled rather than shipping a certificate with "{{studnet.name}}" printed on
it.

Business calculations stay out (§50): the resolver passes ``invoice.balance`` in
already. A template that could compute a balance would become a second, divergent
implementation of the fee engine, maintained by whoever last edited a certificate.
"""

from __future__ import annotations

import html
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal

# {{ a.b.c }} — a dotted path, nothing else. The pattern is deliberately narrow:
# anything it does not match is left alone rather than being interpreted.
_VAR = re.compile(r"\{\{\s*([a-zA-Z_][\w.]*)\s*\}\}")
# A block's opening tag. Blocks are matched by scanning for the balanced closing
# tag rather than with a regex: a non-greedy pattern closes an outer block on the
# inner block's {{/each}}, which leaves the inner tags in the finished document —
# a certificate with "{{#each this.b}}" printed on it.
_BLOCK_OPEN = re.compile(r"\{\{#(each|if|unless)\s+([a-zA-Z_][\w.]*)\s*\}\}")
_BLOCK_CLOSE = re.compile(r"\{\{/(each|if|unless)\s*\}\}")
# Anything block-shaped left over once rendering is done: an unclosed or stray tag
# a school typed. Stripped from the output and reported, never printed.
_STRAY_BLOCK = re.compile(r"\{\{[#/][^}]*\}\}")

# A page's size in millimetres, for the print stylesheet.
PAGE_SIZES: dict[str, tuple[int, int]] = {
    "A4": (210, 297),
    "A5": (148, 210),
    "Letter": (216, 279),
    "Legal": (216, 356),
}
ORIENTATIONS: tuple[str, ...] = ("portrait", "landscape")

# How deep a template may nest a repeated block. One level is every real document
# — an invoice's lines, a report card's subjects — and a bound stops a pathological
# template from being a denial of service against the renderer.
MAX_EACH_DEPTH = 2
MAX_OUTPUT_CHARS = 2_000_000


@dataclass
class RenderResult:
    html: str
    # Variables the template asked for that the context did not have. Surfaced so
    # a school is told about a misspelling instead of printing it.
    missing: list[str] = field(default_factory=list)
    used: list[str] = field(default_factory=list)
    # Block tags that were unclosed, mismatched or nested too deep. Removed from
    # the output, because a certificate with "{{#each items}}" printed on it is
    # worse than one missing a table.
    stray: list[str] = field(default_factory=list)


def format_value(value) -> str:
    """One value as a document would print it.

    Dates go out as they are read in India (09 Apr 2026), because a certificate is
    read by a person, not parsed by a program. Money keeps two places: a fee
    receipt reading "1200" where the invoice says "1200.00" gets queried.
    """
    if value is None or value is False:
        return ""
    if value is True:
        return "Yes"
    if isinstance(value, datetime):
        return value.strftime("%d %b %Y, %I:%M %p")
    if isinstance(value, date):
        return value.strftime("%d %b %Y")
    if isinstance(value, Decimal):
        return f"{value:,.2f}"
    if isinstance(value, float):
        return f"{Decimal(str(value)):,.2f}"
    return str(value)


def lookup(context: dict, path: str):
    """A dotted path in the context, or None.

    Walks plain dicts and lists only. A key that resolves to something callable is
    treated as absent: a template must not be able to invoke anything, and
    silently rendering ``<bound method …>`` would be worse than nothing.
    """
    node = context
    for part in path.split("."):
        if isinstance(node, dict):
            node = node.get(part)
        elif isinstance(node, list) and part.isdigit():
            index = int(part)
            node = node[index] if 0 <= index < len(node) else None
        else:
            return None
        if callable(node):
            return None
    return node


def _truthy(value) -> bool:
    if isinstance(value, (list, tuple, dict, str)):
        return len(value) > 0
    if isinstance(value, (int, float, Decimal)) and not isinstance(value, bool):
        return value != 0
    return bool(value)


def _close_of(text: str, kind: str, after: int) -> tuple[int, int] | None:
    """Where the block opened at ``after`` closes, accounting for nesting.

    Returns the closing tag's (start, end), or None when a school forgot to close
    it. Counting only the same kind is enough: a mismatched pair
    ({{#if}}…{{/each}}) leaves both tags stray, which is reported rather than
    guessed at.
    """
    depth = 1
    pos = after
    while pos < len(text):
        nxt_open = _BLOCK_OPEN.search(text, pos)
        nxt_close = _BLOCK_CLOSE.search(text, pos)
        if nxt_close is None:
            return None
        if nxt_open is not None and nxt_open.start() < nxt_close.start():
            if nxt_open.group(1) == kind:
                depth += 1
            pos = nxt_open.end()
            continue
        if nxt_close.group(1) == kind:
            depth -= 1
            if depth == 0:
                return nxt_close.start(), nxt_close.end()
        pos = nxt_close.end()
    return None


def render(template: str, context: dict, *, escape: bool = True) -> RenderResult:
    """Fill a template from a context. Never executes anything from the template.

    ``escape`` is on by default and every substituted value is HTML-escaped, so a
    student whose name contains an angle bracket cannot inject markup into a
    certificate — or into the next person's certificate, since templates are
    shared. It is turned off only for the small set of fields a school genuinely
    authors as HTML (a letterhead block), and those come from the template itself,
    not from tenant data.
    """
    missing: list[str] = []
    used: list[str] = []
    stray: list[str] = []

    def resolve(path: str, scope):
        """A path, from the current row when it starts with ``this``.

        ``scope`` is whatever a repeated row is — a dict for a table of lines, a
        plain value for a list of strings — so it is not typed as a dict.
        """
        if path == "this":
            return scope
        if path.startswith("this."):
            return lookup(scope, path[5:]) if isinstance(scope, dict) else None
        return lookup(context, path)

    def substitute(text: str, scope) -> str:
        def one(match: re.Match) -> str:
            path = match.group(1)
            raw = resolve(path, scope)
            if raw is None:
                missing.append(path)
                return ""
            used.append(path)
            out = format_value(raw)
            return html.escape(out, quote=True) if escape else out

        return _VAR.sub(one, text)

    def expand(text: str, scope, depth: int) -> str:
        out: list[str] = []
        pos = 0
        while True:
            opener = _BLOCK_OPEN.search(text, pos)
            if opener is None:
                out.append(substitute(text[pos:], scope))
                break
            out.append(substitute(text[pos:opener.start()], scope))
            kind, path = opener.group(1), opener.group(2)
            found = _close_of(text, kind, opener.end())
            if found is None:
                # Unclosed. Everything from here is stray: rendering the rest as
                # plain text would print the tag on the document.
                stray.append(opener.group(0))
                pos = opener.end()
                continue
            close_start, close_end = found
            body = text[opener.end():close_start]
            raw = resolve(path, scope)
            if kind == "each":
                if depth >= MAX_EACH_DEPTH:
                    stray.append(opener.group(0))
                elif isinstance(raw, list):
                    used.append(path)
                    for row in raw:
                        # A scalar row is passed through as it is, so a list of
                        # strings renders with {{this}}. Wrapping it in a dict
                        # would print the dict.
                        out.append(expand(body, row, depth + 1))
                elif raw is None:
                    missing.append(path)
            elif kind == "if":
                if _truthy(raw):
                    out.append(expand(body, scope, depth))
            else:  # unless
                if not _truthy(raw):
                    out.append(expand(body, scope, depth))
            pos = close_end
        return "".join(out)

    rendered = expand(template or "", {}, 0)
    # A stray closing tag a school typed, or the tail of an unclosed block: taken
    # out rather than printed on a document somebody signs.
    for match in _STRAY_BLOCK.finditer(rendered):
        stray.append(match.group(0))
    rendered = _STRAY_BLOCK.sub("", rendered)[:MAX_OUTPUT_CHARS]
    # Order-preserving dedupe: a school reading "missing: student.name" three
    # times learns nothing from the repetition.
    return RenderResult(
        html=rendered,
        missing=list(dict.fromkeys(missing)),
        used=list(dict.fromkeys(used)),
        stray=list(dict.fromkeys(stray)),
    )


def page_css(
    *,
    page_size: str = "A4",
    orientation: str = "portrait",
    margins: dict | None = None,
) -> str:
    """The @page rule for a template's paper, so printing matches the preview."""
    size = page_size if page_size in PAGE_SIZES else "A4"
    facing = orientation if orientation in ORIENTATIONS else "portrait"
    m = margins or {}
    top = int(m.get("top", 20))
    right = int(m.get("right", 18))
    bottom = int(m.get("bottom", 20))
    left = int(m.get("left", 18))
    return (
        f"@page {{ size: {size} {facing}; "
        f"margin: {top}mm {right}mm {bottom}mm {left}mm; }}"
    )


def document_html(
    *,
    title: str,
    header: str = "",
    body: str = "",
    footer: str = "",
    watermark: str = "",
    styles: str = "",
    page_size: str = "A4",
    orientation: str = "portrait",
    margins: dict | None = None,
) -> str:
    """One printable page from a template's already-rendered parts.

    The header repeats on every printed page and the footer sits at the bottom of
    each, using table-header/footer groups — the one layout technique that a
    browser's print engine and a headless renderer both honour. A fee receipt that
    runs to two pages must carry the school's letterhead on both.
    """
    # The watermark is a word ("DUPLICATE", "COPY"), not markup: escaped like a title.
    mark = (
        f'<div class="watermark" aria-hidden="true">{html.escape(watermark)}</div>'
        if watermark else ""
    )
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<style>
{page_css(page_size=page_size, orientation=orientation, margins=margins)}
:root {{ --brand: #0A55EB; --accent: #F26522; --ink: #1a1a1a; --muted: #5b6472;
         --line: #d8dde5; }}
* {{ box-sizing: border-box; }}
body {{ margin: 0; font-family: Inter, 'Segoe UI', system-ui, sans-serif;
        color: var(--ink); font-size: 12pt; line-height: 1.5;
        background: #fff; }}
.sheet {{ position: relative; }}
.watermark {{ position: fixed; inset: 0; display: flex; align-items: center;
             justify-content: center; font-size: 72pt; color: rgba(10,85,235,.06);
             transform: rotate(-30deg); pointer-events: none; z-index: 0;
             text-transform: uppercase; letter-spacing: .1em; }}
.doc-header, .doc-footer, .doc-body {{ position: relative; z-index: 1; }}
.doc-footer {{ color: var(--muted); font-size: 9pt; border-top: 1px solid var(--line);
              padding-top: 6px; }}
table.doc-table {{ width: 100%; border-collapse: collapse; margin: 10px 0; }}
table.doc-table th, table.doc-table td {{ border: 1px solid var(--line);
              padding: 6px 8px; text-align: left; font-size: 10.5pt; }}
table.doc-table th {{ background: #f3f6fb; font-weight: 600; }}
table.doc-table td.num, table.doc-table th.num {{ text-align: right;
              font-variant-numeric: tabular-nums; }}
.signatures {{ display: flex; justify-content: space-between; gap: 24px;
              margin-top: 48px; }}
.signature {{ text-align: center; font-size: 10pt; color: var(--muted);
             border-top: 1px solid var(--ink); padding-top: 4px; min-width: 160px; }}
@media print {{ .no-print {{ display: none !important; }} }}
{styles}
</style></head>
<body><div class="sheet">{mark}
<table style="width:100%;border-collapse:collapse">
  <thead><tr><td><div class="doc-header">{header}</div></td></tr></thead>
  <tbody><tr><td><div class="doc-body">{body}</div></td></tr></tbody>
  <tfoot><tr><td><div class="doc-footer">{footer}</div></td></tr></tfoot>
</table>
</div></body></html>"""


def combine_documents(pages: list[str]) -> str:
    """Several rendered documents as one printable file, one per sheet.

    A section's report cards are printed in one go, and a browser prints one
    document per print dialog. Every page ``document_html`` produces has the same
    shape — a head carrying the template's styles, then one ``.sheet`` — so the
    combined file keeps the first page's head and stacks the sheets with a page
    break between them. Only pages rendered from one template should be combined:
    the head, and so the paper size and styles, is the first page's.
    """
    if not pages:
        return ""
    if len(pages) == 1:
        return pages[0]
    open_tag = '<body><div class="sheet">'
    close_tag = "</body></html>"
    head = pages[0].split(open_tag, 1)[0]
    sheets = []
    for page in pages:
        if open_tag not in page:
            continue
        inner = page.split(open_tag, 1)[1].rsplit(close_tag, 1)[0]
        sheets.append('<div class="sheet">' + inner)
    breaker = '\n<div style="break-after:page;page-break-after:always"></div>\n'
    return head + "<body>" + breaker.join(sheets) + close_tag


__all__ = [
    "MAX_EACH_DEPTH", "ORIENTATIONS", "PAGE_SIZES", "RenderResult",
    "combine_documents", "document_html", "format_value", "lookup", "page_css",
    "render",
]

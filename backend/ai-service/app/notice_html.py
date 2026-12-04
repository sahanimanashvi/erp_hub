"""A notice's body as the Notices editor writes it: a small, allowlisted HTML.

The principal's Notices page has a real rich-text editor (Bold makes the words
bold instead of wrapping them in ``**`` marks, Principal BUG-359), so a body can
be HTML. It is cleaned here, when it is saved, to the same allowlist the portals
render with (packages/shared-ui/src/notice-html.tsx)::

    p div h3 h4 blockquote ul ol li pre br hr
    strong em u s code sub sup mark  a[href http(s)/mailto]  img[src https]
    text-align on a block

Everything else goes: script, style, iframe and the like with their content;
unknown wrappers (span, font) keep their text; every other attribute is dropped.
A body with none of the allowed tags is plain text and is stored as typed.

``plain_text`` gives the words alone, for the bell (which shows text) and for
clients that cannot draw HTML (``body_text`` on the API's announcements).

A COPY of backend/comm-service/app/notice_html.py: the assistant's
post_announcement writes notices straight into the same table, so it must
clean a body exactly as comm-service does on save. Each service has its own
``app`` package, so the module cannot be imported across; keep the two in step.
"""

from __future__ import annotations

import html
import re
from html.parser import HTMLParser

BLOCKS = {"p", "div", "h3", "h4", "blockquote", "ul", "ol", "li", "pre"}
INLINES = {"strong", "em", "u", "s", "code", "sub", "sup", "mark", "a"}
VOIDS = {"br", "hr", "img"}
DROP = {
    "script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math",
    "head", "title", "textarea", "select", "button", "frame", "frameset", "applet", "audio",
    "video", "canvas", "form",
}
RENAME = {
    "b": "strong", "i": "em", "strike": "s", "del": "s",
    "h1": "h3", "h2": "h3", "h5": "h4", "h6": "h4",
}
HOLDS_BLOCKS = {"div", "blockquote", "li"}
_ALIGN = re.compile(r"text-align\s*:\s*(left|center|right|justify)", re.I)
_ALIGN_ATTR = re.compile(r"(left|center|right|justify)", re.I)
_SAFE_HREF = re.compile(r"(https?://|mailto:)[^\s\"'<>`]*", re.I)
_SAFE_SRC = re.compile(r"https://[^\s\"'<>`]+", re.I)
_IS_HTML = re.compile(
    r"</?(p|div|br|b|strong|i|em|u|s|strike|del|ul|ol|li|h[1-6]|blockquote|a|hr|img|span|code|pre|font|sub|sup|mark)\b[^>]*>",
    re.I,
)


def is_html(body: str | None) -> bool:
    """Whether a body is the editor's HTML (otherwise it is plain text)."""
    return bool(_IS_HTML.search(body or ""))


class _El:
    __slots__ = ("tag", "attrs", "kids")

    def __init__(self, tag: str, attrs: dict[str, str] | None = None) -> None:
        self.tag = tag
        self.attrs = attrs or {}
        self.kids: list[_El | str] = []


class _Tree(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = _El("#root")
        self.stack = [self.root]
        self.skip: str | None = None
        self.skip_depth = 0

    # -- helpers
    @property
    def top(self) -> _El:
        return self.stack[-1]

    def _has(self, tag: str) -> bool:
        return any(e.tag == tag for e in self.stack)

    def _close_to(self, pred) -> None:
        while len(self.stack) > 1 and not pred(self.top):
            self.stack.pop()

    # -- parser callbacks
    def handle_starttag(self, name, attrs):
        self._start(name, {k.lower(): v or "" for k, v in attrs}, self_closing=False)

    def handle_startendtag(self, name, attrs):
        self._start(name, {k.lower(): v or "" for k, v in attrs}, self_closing=True)

    def _start(self, name: str, attrs: dict[str, str], *, self_closing: bool) -> None:
        lower = name.lower()
        if self.skip:
            if lower == self.skip and not self_closing:
                self.skip_depth += 1
            return
        if lower in DROP:
            if not self_closing:
                self.skip, self.skip_depth = lower, 1
            return
        tag = RENAME.get(lower, lower)
        if tag in VOIDS:
            if tag == "img":
                src = (attrs.get("src") or "").strip()
                if _SAFE_SRC.fullmatch(src):
                    alt = (attrs.get("alt") or "")[:200]
                    self.top.kids.append(_El("img", {"src": src, "alt": alt}))
                return
            if tag == "hr":
                self._close_to(lambda e: e.tag == "#root" or e.tag in HOLDS_BLOCKS)
            self.top.kids.append(_El(tag))
            return
        if tag not in BLOCKS and tag not in INLINES:
            return  # span, font, anything unknown: its text stays, the tag goes
        out: dict[str, str] = {}
        if tag == "a":
            href = (attrs.get("href") or "").strip()
            if _SAFE_HREF.fullmatch(href):
                out["href"] = href
            while len(self.stack) > 1 and self._has("a"):
                self.stack.pop()
        if tag in BLOCKS:
            style, align = attrs.get("style") or "", attrs.get("align") or ""
            m = _ALIGN.search(style) or _ALIGN_ATTR.fullmatch(align)
            if m and tag not in ("ul", "ol", "li"):
                out["align"] = m.group(1).lower()
            if tag == "li" and (self._has("ul") or self._has("ol")):
                self._close_to(lambda e: e.tag in ("ul", "ol"))
            else:
                self._close_to(lambda e: e.tag == "#root" or e.tag in HOLDS_BLOCKS)
            if tag == "li" and not (self._has("ul") or self._has("ol")):
                tag = "p"
        el = _El(tag, out)
        self.top.kids.append(el)
        self.stack.append(el)

    def handle_endtag(self, name):
        lower = name.lower()
        if self.skip:
            if lower == self.skip:
                self.skip_depth -= 1
                if self.skip_depth <= 0:
                    self.skip = None
            return
        tag = RENAME.get(lower, lower)
        tags = [e.tag for e in self.stack]
        if tag in tags[1:]:
            at = len(tags) - 1 - tags[::-1].index(tag)
            del self.stack[at:]

    def handle_data(self, data):
        if self.skip:
            return
        parent = self.top
        if parent.tag in ("ul", "ol") and not data.strip():
            return
        if parent.kids and isinstance(parent.kids[-1], str):
            parent.kids[-1] += data
        else:
            parent.kids.append(data)


def _parse(body: str) -> list[_El | str]:
    t = _Tree()
    t.feed(body or "")
    t.close()
    return t.root.kids


def _serialize(nodes: list[_El | str]) -> str:
    out: list[str] = []
    for n in nodes:
        if isinstance(n, str):
            out.append(html.escape(n, quote=False))
        elif n.tag in ("br", "hr"):
            out.append(f"<{n.tag}>")
        elif n.tag == "img":
            src, alt = html.escape(n.attrs["src"]), html.escape(n.attrs.get("alt", ""))
            out.append(f'<img src="{src}" alt="{alt}">')
        else:
            a = ""
            if n.tag == "a" and n.attrs.get("href"):
                href = html.escape(n.attrs["href"])
                a = f' href="{href}" target="_blank" rel="noopener noreferrer"'
            elif n.attrs.get("align"):
                a = f' style="text-align: {n.attrs["align"]}"'
            out.append(f"<{n.tag}{a}>{_serialize(n.kids)}</{n.tag}>")
    return "".join(out)


def sanitize(body: str) -> str:
    """The body with only the allowed tags; plain text is returned as it is."""
    if not is_html(body):
        return body
    return _serialize(_parse(body))


def _text(nodes: list[_El | str], out: list[str]) -> None:
    for n in nodes:
        if isinstance(n, str):
            out.append(n.replace(" ", " "))
            continue
        if n.tag in ("br", "hr"):
            out.append("\n")
            continue
        if n.tag == "img":
            continue
        if n.tag == "li":
            out.append("• ")
        _text(n.kids, out)
        if n.tag in BLOCKS:
            out.append("\n")


def plain_text(body: str | None) -> str:
    """A notice's words, for the bell and for clients that show text only."""
    b = body or ""
    if not is_html(b):
        return b.strip()
    out: list[str] = []
    _text(_parse(b), out)
    s = re.sub(r"[ \t]+\n", "\n", "".join(out))
    return re.sub(r"\n{3,}", "\n\n", s).strip()


def has_content(body: str | None) -> bool:
    """Whether the notice says anything: words, an image or a rule."""
    if plain_text(body):
        return True
    if not is_html(body):
        return False

    def walk(nodes) -> bool:
        return any(isinstance(n, _El) and (n.tag in ("img", "hr") or walk(n.kids)) for n in nodes)

    return walk(_parse(body or ""))

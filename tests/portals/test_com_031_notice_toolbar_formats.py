"""COM-031, as Principal BUG-359 left it: every notice toolbar button formats
the body.

COM-031 gave the Notice Print toolbar handlers, but they wrapped the selection
in marks (**bold**, ++underline++), so the principal saw symbols around the
words instead of bold or underlined words (BUG-359). The body is a rich-text
editor now (NoticeEditor, on the merged Notices page): each button runs the
browser's own formatting command on the selection, and the preview, the boards
and the printed sheet render the HTML through @skolar/ui's NoticeBody.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEBSITE = ERP / "frontend" / "website"
PAGE = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "communication" / "notice-board" / "page.tsx"
EDITOR = WEBSITE / "portals" / "principal" / "components" / "NoticeEditor.tsx"
SHEET = WEBSITE / "portals" / "principal" / "components" / "NoticeSheet.tsx"
NOTICE_HTML = ERP / "packages" / "shared-ui" / "src" / "notice-html.tsx"


def _toolbar() -> dict[str, str]:
    source = EDITOR.read_text(encoding="utf-8")
    block = source.split("const tools:", 1)[1].split("];", 1)[0]
    return dict(re.findall(r'label: "([^"]+)", Icon: \w+,(?: (?:state|block): "\w+",)? run: (.+?) },\s*$', block, re.M))


def test_every_button_has_an_action() -> None:
    toolbar = _toolbar()
    for label in ("Undo", "Redo", "Heading", "Bold", "Italic", "Underline", "Strikethrough", "Bulleted list",
                  "Numbered list", "Quote", "Insert link", "Horizontal rule", "Clear formatting"):
        assert label in toolbar, label
    assert "onClick={t.run}" in EDITOR.read_text(encoding="utf-8")


def test_the_buttons_format_instead_of_writing_marks() -> None:
    toolbar = _toolbar()
    assert toolbar["Bold"] == '() => run(() => exec("bold"))'
    assert toolbar["Underline"] == '() => run(() => exec("underline"))'
    assert toolbar["Italic"] == '() => run(() => exec("italic"))'
    assert toolbar["Bulleted list"] == '() => run(() => exec("insertUnorderedList"))'
    source = EDITOR.read_text(encoding="utf-8")
    assert "contentEditable" in source and "<textarea" not in source
    for mark in ('wrap("**")', 'wrap("++")', 'wrap("_")', 'prefixLines("# ")'):
        assert mark not in source and mark not in PAGE.read_text(encoding="utf-8"), mark


def test_the_notice_renders_as_formatted_html_safely() -> None:
    page = PAGE.read_text(encoding="utf-8")
    assert "<NoticeEditor value={body} onChange={setBody}" in page
    assert "<NoticeBody body={paper.html} />" in SHEET.read_text(encoding="utf-8")
    lib = NOTICE_HTML.read_text(encoding="utf-8")
    assert "dangerouslySetInnerHTML" not in lib
    assert "createElement(" in lib

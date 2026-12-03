"""Principal bug sheet, round 2, BUG-359: "on the notice body the bold and
underline buttons are not working as their icons show; they add +# type marks
at the start and end of the text".

The body is a rich-text editor (NoticeEditor): Bold makes the selection bold,
Underline underlines it, with the browser's own formatting commands. The HTML is
cleaned to an allowlist when pasted, again by comm-service when saved
(tests/test_sheet_r2_359_rich_notice_body.py there), and every place a notice
shows - the dashboard tile, the student, parent and staff boards, the printed
sheet - renders it through @skolar/ui's NoticeBody as React elements, never as
raw HTML. Plain-text notices from before stay as typed.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app"
LIB = (ERP / "packages" / "shared-ui" / "src" / "notice-html.tsx").read_text(encoding="utf-8")
EDITOR = (WEB / "portals" / "principal" / "components" / "NoticeEditor.tsx").read_text(encoding="utf-8")


def test_bold_and_underline_format_the_text() -> None:
    assert '{ label: "Bold", Icon: Bold, state: "bold", run: () => run(() => exec("bold")) },' in EDITOR
    assert '{ label: "Underline", Icon: Underline, state: "underline", run: () => run(() => exec("underline")) },' in EDITOR
    assert "contentEditable" in EDITOR
    # Pasted text is cleaned before it lands.
    assert 'exec("insertHTML", clean);' in EDITOR and "sanitizeNoticeHtml(html)" in EDITOR


def test_the_allowlist_never_renders_raw_html() -> None:
    assert "dangerouslySetInnerHTML" not in LIB
    for dropped in ('"script"', '"style"', '"iframe"'):
        assert dropped in LIB[LIB.index("const DROP"):LIB.index("const RENAME")]
    assert r"const SAFE_HREF = /^(https?:\/\/|mailto:)" in LIB


def test_every_board_renders_the_formatting() -> None:
    pages = {
        "(principal)/app/(app)/dashboard/page.tsx": "<NoticeBody body={n.body} inline",
        "(principal)/app/(app)/dashboard/v2/page.tsx": "<NoticeBody body={n.body} inline",
        "(student)/student/(app)/dashboard/page.tsx": "<NoticeBody body={a.body} inline",
        "(student)/student/(app)/announcements/page.tsx": "<NoticeBody body={a.body} className=",
        "(parent)/parent/(app)/dashboard/page.tsx": "<NoticeBody body={a.body} inline",
        "(parent)/parent/(app)/announcements/page.tsx": "<NoticeBody body={a.body} className=",
        "(staff)/staff/(app)/announcements/page.tsx": "<NoticeBody body={a.body} inline",
    }
    for page, needle in pages.items():
        src = (APP / page).read_text(encoding="utf-8")
        assert needle in src, page
        assert "{a.body}</p>" not in src and "{n.body}</p>" not in src, page


def test_the_app_reads_the_words() -> None:
    model = (ERP.parent / "mobile" / "skolar_app" / "lib" / "core" / "models.dart").read_text(encoding="utf-8")
    assert "body: (j['body_text'] ?? j['body'] ?? '') as String," in model

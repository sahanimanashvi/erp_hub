"""COM-022: a notice body longer than 200 characters publishes - the title sent with it
is a headline cut from the body, not the whole body."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "communication" / "notice-board" / "page.tsx").read_text(encoding="utf-8")
SCHEMA = (ERP / "backend" / "comm-service" / "app" / "schemas.py").read_text(encoding="utf-8")


def test_the_title_is_a_headline_within_the_servers_limit() -> None:
    # Since the Notices merge (Principal BUG-356) a typed Notice Title is sent,
    # and without one the headline cut from the body's words, never the body.
    assert "const noticeTitle = (title.trim() || headline(bodyText)).slice(0, 200);" in PAGE
    assert "title: noticeTitle," in PAGE
    assert "title: body.trim()," not in PAGE
    assert "function headline(body: string, max = 200): string {" in PAGE
    # The limit the headline keeps to is the server's.
    assert "title: str = Field(min_length=2, max_length=200)" in SCHEMA


def test_the_list_shows_the_whole_notice() -> None:
    # The body is the editor's HTML now: the list shows it formatted, and
    # searches its words.
    assert "text: noticePlainText(a.body) || a.title," in PAGE
    assert "<NoticeBody body={r.body} inline" in PAGE

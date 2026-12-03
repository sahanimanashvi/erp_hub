"""SAI-028: a grounded tutor answer says which course material it came from.

The ask response and the stored messages both carry `sources`; the chat bubble
dropped them, so a student could not tell an answer from their school's notes
from general knowledge.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "tutor" / "page.tsx"


def test_live_and_reopened_answers_keep_their_sources() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "sources: sourceTitles(res.sources)" in source
    assert "sources: sourceTitles(m.sources)" in source


def test_each_title_is_listed_once() -> None:
    assert "[...new Set((sources ?? []).map((s) => (s.title || \"\").trim()).filter(Boolean))]" in PAGE.read_text(encoding="utf-8")


def test_the_bubble_shows_them() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'data-testid="tutor-sources"' in source
    assert "From your course material" in source

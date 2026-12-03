"""LMS-084: Daily Lecture Topics says what the page is for, under its heading."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "lecture-topics" / "page.tsx"


def test_the_subtitle_is_on_the_page() -> None:
    assert 'subtitle="Topic covered each period for syllabus tracking."' in PAGE.read_text(encoding="utf-8")

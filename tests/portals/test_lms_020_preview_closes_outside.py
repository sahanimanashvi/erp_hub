"""LMS-020: clicking outside the Create Homework preview card closes it.

The white panel filled the whole content area and swallowed every click, so there
was nowhere outside it to click and only the X closed the preview.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "homework" / "create" / "page.tsx"


def test_the_panel_lets_a_click_through_to_the_backdrop() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert '<div className="h-full w-full overflow-y-auto bg-white shadow-xl">' in source
    assert re.search(r'z-50 flex bg-slate-900/50" onClick=\{onClose\}', source)


def test_a_click_on_the_card_or_its_header_does_not_close_it() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert re.search(r'<article data-testid="homework-preview"[^>]*onClick=\{\(e\) => e\.stopPropagation\(\)\}', source)
    assert re.search(r'border-b border-slate-100 px-5 py-4" onClick=\{\(e\) => e\.stopPropagation\(\)\}', source)

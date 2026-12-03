"""LIB-033: a loan due today reads Issued, not Overdue, until the day ends.

The Library page compared new Date(due_date), which is midnight UTC, with now,
so every loan was overdue from the start of its due day. The Issue pages took
"today" from toISOString(), UTC's date, which in India is yesterday until 05:30.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app"
LIBRARY = APP / "(principal)" / "app" / "(app)" / "library" / "page.tsx"
ISSUE_PAGES = [
    APP / "(principal)" / "app" / "(app)" / "library" / "issue" / "page.tsx",
    APP / "(staff)" / "staff" / "(app)" / "library" / "issue" / "page.tsx",
]


def test_library_overdue_compares_dates_with_the_local_day() -> None:
    source = LIBRARY.read_text(encoding="utf-8")
    assert "new Date(l.due_date) < new Date()" not in source
    assert 'l.due_date.slice(0, 10) < todayIso ? "Overdue" : "Issued"' in source
    assert "const todayIso = localToday();" in source
    assert "new Date().toISOString().slice(0, 10)" not in source


def test_issue_pages_take_today_from_the_local_calendar() -> None:
    for page in ISSUE_PAGES:
        source = page.read_text(encoding="utf-8")
        line = next(ln for ln in source.splitlines() if ln.startswith("const todayISO"))
        assert "toISOString" not in line and "getFullYear()" in line, page

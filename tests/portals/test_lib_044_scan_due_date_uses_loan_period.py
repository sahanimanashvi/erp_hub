"""LIB-044: Issue (Scan) defaults its due date to the library's loan period.

The dialog on /library read Library Setup and gave today + 7 days; the scan page
had its own 14 and gave today + 14 for the same book and student. Both now read
one helper.
"""

from __future__ import annotations

import pathlib

LIBRARY = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "library"
)


def test_the_scan_page_has_no_loan_period_of_its_own() -> None:
    source = (LIBRARY / "issue" / "page.tsx").read_text(encoding="utf-8")
    assert "LOAN_DAYS" not in source
    assert "plusDays(loanDaysFrom(settingsQ.data?.value))" in source
    assert '"library_settings"' in source


def test_a_date_the_librarian_picked_wins_and_clears_with_the_form() -> None:
    source = (LIBRARY / "issue" / "page.tsx").read_text(encoding="utf-8")
    assert "pickedDue ?? plusDays" in source
    assert "setPickedDue(null)" in source


def test_the_dialog_and_the_scan_page_share_the_rule() -> None:
    assert "loanDaysFrom(libSettings)" in (LIBRARY / "page.tsx").read_text(encoding="utf-8")

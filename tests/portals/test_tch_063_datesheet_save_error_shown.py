"""TCH-063: a datesheet the server refuses (a clash with another exam) says why on the
sheet, and keeps saying it until the sheet is changed - not in a toast that fades."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "exams" / "page.tsx").read_text(encoding="utf-8")
DRAWER = PAGE[PAGE.index("function DatesheetDrawer("):PAGE.index("Save datesheet")]


def test_the_refusal_is_kept_on_the_sheet() -> None:
    assert "setSaveError(why);" in DRAWER
    assert 'role="alert"' in DRAWER and "Not saved: {saveError}" in DRAWER


def test_a_change_to_the_sheet_clears_it() -> None:
    assert 'useEffect(() => setSaveError(""), [rows]);' in DRAWER

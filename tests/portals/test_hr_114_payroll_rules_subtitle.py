"""HR-114: Payroll Rules says what the page is for, under its heading."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "employee-salary" / "payroll-rules" / "page.tsx"


def test_the_subtitle_is_on_the_page() -> None:
    assert "What each month&apos;s salary run applies on top of the salary structure." in PAGE.read_text(encoding="utf-8")

"""LMS-121: on a phone the row's Submit button takes the full width.

The button asked for w-full, but it sat beside the due date in a row, so the date
took the space and the button stayed small at the right.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "assignments" / "page.tsx"


def test_date_and_action_stack_below_the_sm_breakpoint() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert '<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5 sm:pt-0.5">' in source


def test_the_button_is_full_width_until_sm() -> None:
    assert "inline-flex h-9 w-full items-center justify-center" in PAGE.read_text(encoding="utf-8")

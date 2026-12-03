"""HR-031: Check Availability checks, rather than giving one canned answer.

The button answered "Availability is confirmed on save" for any value, including
an email already in use by an employee of the school.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "staff" / "add" / "page.tsx"
)


def test_the_button_looks_at_the_schools_staff() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "await api.staff()" in source
    # The case types an email into the User Name box: either box is held against both.
    assert "const wanted = [name, email].filter(Boolean);" in source
    assert "That email is already used by" in source
    assert "That user name is already used by" in source
    assert "Availability is confirmed on save" not in source

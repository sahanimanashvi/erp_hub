"""XP-074: renaming a student from Edit Student sends both halves of the name.

The edit posts only the fields that changed, and both sides of that diff split
the Full Name box at its first space. A record stored as "QA Student" + "One"
renamed to "QA Student One QA" sent only last_name, so the student became
"QA Student Student One QA".
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "page.tsx"


def test_a_changed_name_sends_first_and_last_name_together() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'if ("first_name" in body || "last_name" in body) {' in source
    assert "body.first_name = nowBody.first_name;" in source
    assert "body.last_name = nowBody.last_name;" in source

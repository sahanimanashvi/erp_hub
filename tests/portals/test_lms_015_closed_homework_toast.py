"""LMS-015: saving a Closed homework does not say it was published.

Only Draft had its own message, so a homework saved as Closed told the principal
"Homework published to the class".
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "homework" / "create" / "page.tsx"


def test_closed_has_its_own_message() -> None:
    assert 'task.publish_status === "closed" ? "Saved as closed' in PAGE.read_text(encoding="utf-8")


def test_published_and_draft_keep_theirs() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert '"Saved as draft ✓"' in source
    # One form for homework and assignments now (round 9, BUG-22/23): the toast names which.
    assert ': `${noun} published to the class ✓`' in source

"""PP-017: the parent's Calendar shows only the child being viewed.

`/ptm/meetings/mine` returns meetings about every child of the parent, so the
Calendar kept a sibling's meeting on screen after the switcher moved. This reads
the source rather than a running portal; the walk itself is in the pull request.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(parent)"
    / "parent"
    / "(app)"
    / "calendar"
    / "page.tsx"
).read_text()


def test_pp017_a_siblings_meeting_stays_off_the_calendar():
    assert "m2.student_id && m2.student_id !== child?.id" in PAGE


def test_pp017_the_calendar_recomputes_when_the_child_changes():
    assert "ptmQ.data, child?.id]" in PAGE

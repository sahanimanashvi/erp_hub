"""E2E-020: the student dashboard's Recent Announcements is newest first.

S1's dashboard listed two 27 Oct notices above the notice published on 29 Oct.
The API lists pinned notices first, which is right for the Announcements board,
and the panel showed the first three rows as they came. A panel called "Recent"
has to sort them by date itself.
"""

from __future__ import annotations

import pathlib
import re

DASHBOARD = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "dashboard" / "page.tsx"
)


def test_the_panel_sorts_by_date_before_taking_its_preview() -> None:
    source = DASHBOARD.read_text(encoding="utf-8")
    assert re.search(r"annQ\.data\?\.items \?\? \[\]\)\]\.sort\(\(a, b\) => b\.created_at\.localeCompare\(a\.created_at\)\)", source)
    assert "announcements.slice(0, PREVIEW)" in source

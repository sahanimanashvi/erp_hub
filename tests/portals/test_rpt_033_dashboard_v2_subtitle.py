"""RPT-033: Dashboard v2 says which school it is a view of.

There is no JS test runner in this frontend, so this reads the source as RPT-032's
do; the browser walk in the PR covers what the page shows.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "dashboard" / "v2" / "page.tsx"
).read_text(encoding="utf-8")


def test_rpt_033_subtitle_names_the_active_school():
    assert "An at-a-glance view of {active.name}." in PAGE
    assert "const { active } = useSchools();" in PAGE

"""RPT-081: Reports & Exports says what the page is for.

PageHeader has rendered a subtitle since the heading moved into the top bar, but
this page never passed one. This reads the source rather than a running portal;
the walk itself is in the pull request.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(principal)"
    / "app"
    / "(app)"
    / "reports"
    / "page.tsx"
).read_text()


def test_rpt081_the_page_passes_its_subtitle():
    assert "Live summaries of the school's key data" in PAGE

"""RPT-032: the principal dashboard's KPI tiles are one per row below 420 px.

The shared stat grid starts at two columns, which is what a 375 px phone got. There
is no JS test runner in this frontend, so this reads the source as WEB-028's do; the
browser walk in the PR covers the layout itself.
"""

from __future__ import annotations

import pathlib

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
UI = (WEBSITE / "portals" / "principal" / "components" / "ui.tsx").read_text(encoding="utf-8")
PAGE = (WEBSITE / "app" / "(principal)" / "app" / "(app)" / "dashboard" / "page.tsx").read_text(encoding="utf-8")


def test_rpt_032_one_tile_per_row_below_420_two_from_420():
    line = next(ln for ln in UI.splitlines() if ln.startswith("export const dashboardStatGrid"))
    assert "grid-cols-1" in line
    assert "min-[420px]:grid-cols-2" in line


def test_rpt_032_the_dashboard_uses_that_grid():
    assert "className={dashboardStatGrid}" in PAGE

"""Teacher bug sheet, TEST 2, BUG-015: "Reports shows no data on screen".

The class/section picker only scoped the four CSV exports; nothing was ever
drawn. Each report is now one loader returning its table, which both the
on-page preview and the export call, under the same query key, so the class
filter applies to both and the file is what the screen shows.
"""

from __future__ import annotations

import pathlib

PAGE = (pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app"
        / "(staff)" / "staff" / "(app)" / "reports" / "page.tsx")


def _src() -> str:
    return PAGE.read_text(encoding="utf-8")


def test_each_report_has_one_loader() -> None:
    src = _src()
    for fn in ("loadRoster", "loadPerformance", "loadAttendance", "loadAssignments"):
        assert f"async function {fn}(sid: string): Promise<ReportTable>" in src


def test_the_preview_and_the_export_share_the_loader_and_key() -> None:
    src = _src()
    assert "queryKey: reportKey(shown)" in src
    assert "queryFn: () => LOADERS[shown](sectionId)" in src
    assert "qc.fetchQuery({ queryKey: reportKey(key), queryFn: () => LOADERS[key](sectionId) })" in src
    assert '["staff-report", key, sectionId]' in src


def test_the_preview_draws_a_table() -> None:
    src = _src()
    assert "previewQ.data.headers.map((h)" in src
    assert "previewQ.data.rows.slice(0, PREVIEW_ROWS)" in src


def test_every_card_can_show_its_report() -> None:
    src = _src()
    assert "setShown(e.key)" in src
    assert "(for exports)" not in src

"""RPT-067: a report's bar chart prints its bars.

A bar is a div with a background colour, which browsers leave out of a print unless
told otherwise, so the chart came out as its labels alone. There is no JS test runner
in this frontend, so this reads the source as RPT-032's do.
"""

from __future__ import annotations

import pathlib

REPORTS = (pathlib.Path(__file__).resolve().parents[2] / "packages" / "shared-ui" / "src" / "reports.tsx").read_text(
    encoding="utf-8"
)


def test_rpt_067_bars_keep_their_colour_in_print():
    chart = REPORTS[REPORTS.index("function BarChart(") :]
    bar = next(ln for ln in chart.splitlines() if "backgroundColor" in ln)
    assert 'printColorAdjust: "exact"' in bar
    assert 'WebkitPrintColorAdjust: "exact"' in bar

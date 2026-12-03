"""TT-036: a day's Lunch can be removed from the principal's timetable.

When every day has its break at the same time the grid draws one band across the
week, and a band has no per-day cell, so no remove button. An editable grid keeps
each day's own cell; read-only timetables keep the band. This reads the source
rather than a running portal; the walk itself is in the pull request.
"""

from __future__ import annotations

import pathlib

GRID = (
    pathlib.Path(__file__).resolve().parents[2] / "packages" / "shared-ui" / "src" / "timetable-grid.tsx"
).read_text()


def test_tt036_only_a_read_only_grid_draws_the_band():
    assert "if (allBreak && !onRemove)" in GRID

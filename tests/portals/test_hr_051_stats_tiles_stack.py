"""HR-051: the KPI tiles stack on a phone instead of truncating.

At 375px the five staff tiles laid out two per row, about 78px each, and every
label was clipped: "Teaching Staff" and "Non-Teaching Staff" both showed 8 above
"Teac..." and "Non-...", so the principal saw five numbers with no reliable way
to tell which was which. Measured on the local app, eleven separate labels
overflowed their box - "Non-Teaching Staff" wanted 116px in a 44px space.

`StatsBar` is shared, so this is also the defect ATT-190 (#98) reports on the
attendance tiles. From `sm:` up nothing changes: the auto-fill track still
decides, so desktop is untouched.
"""

from __future__ import annotations

import pathlib
import re

UI = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "portals"
    / "principal"
    / "components"
    / "ui.tsx"
)


def _stats_grid_classes() -> str:
    source = UI.read_text()
    start = source.index("export function StatsBar")
    block = source[start : source.index("\n}", start)]
    grid = re.search(r"className=\{`grid ([^`]*)`\}", block)
    assert grid is not None, f"the StatsBar grid is not where this test looks:\n{block}"
    return grid.group(1)


def test_one_tile_per_row_on_a_phone() -> None:
    classes = _stats_grid_classes()
    assert "grid-cols-1" in classes, (
        "two tiles per row at 375px truncates every label: " + classes
    )
    assert "grid-cols-2" not in classes


def test_the_wider_layout_is_untouched() -> None:
    """Only the base breakpoint changed; `sm:` and up still auto-fill."""
    classes = _stats_grid_classes()
    assert "sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,11.5rem))]" in classes


def test_the_tiles_can_still_shrink_inside_their_row() -> None:
    """Without min-w-0 the grid refuses to narrow and the page scrolls sideways."""
    classes = _stats_grid_classes()
    assert "min-w-0" in classes
    assert "flex-1" in classes

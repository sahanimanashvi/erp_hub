"""TT-010 and TT-014: untimed periods go after timed ones, and Period No. 0 is refused.

TT-010: grid rows were sorted as one string with untimed ones keyed "~5", but
localeCompare ranks a symbol before a digit, so they went first. TT-014: the
forms sent `Number(v.period_no) || 1`, and 0 is falsy, so it was saved as Period
1. These read the source rather than a running portal; the walk itself is in the
pull request.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
GRID = (ERP / "packages" / "shared-ui" / "src" / "timetable-grid.tsx").read_text()
PAGE = (
    ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "timetable" / "page.tsx"
).read_text()


def test_tt010_rows_do_not_sort_on_a_symbol_key():
    code = "\n".join(line for line in GRID.splitlines() if not line.strip().startswith("//"))
    assert '"~' not in code and "`~" not in code


def test_tt014_period_zero_is_not_turned_into_one():
    assert "Number(v.period_no) || 1" not in PAGE
    assert "Period No. must be a whole number from 1 to 15." in PAGE

"""PP-153: the parent's School Calendar counts holidays, not school events, as Holidays.

P1's October showed "Holidays 3" while the Academic Calendar said "Holidays 1"
(QA Test Holiday, 27 Oct) and "Events 2" (two QA Sports Day entries, 30 Oct):
every academic-calendar entry was plotted as a holiday, in the holiday colour.
The kind now comes from the entry's `source` (portals/parent/lib/calendar.ts).
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
LIB = WEB / "portals" / "parent" / "lib" / "calendar.ts"
PAGE = WEB / "app" / "(parent)" / "parent" / "(app)" / "calendar" / "page.tsx"
OCTOBER = [
    {"title": "QA Test Holiday", "date": "2026-10-27", "source": "holiday"},
    {"title": "QA Sports Day", "date": "2026-10-30", "source": "event"},
    {"title": "QA Sports Day", "date": "2026-10-30", "source": "event"},
    {"title": "from the older holidays route", "date": "2026-10-02"},
]


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_pp_153_two_sports_days_and_one_holiday_are_one_holiday():
    script = (f"import {{ calendarEntryKind }} from {json.dumps(str(LIB))};"
              f"console.log(JSON.stringify({json.dumps(OCTOBER)}.map(calendarEntryKind)));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    assert json.loads(out.stdout) == ["holiday", "event", "event", "holiday"]


def test_pp_153_the_page_plots_and_counts_events_apart():
    page = PAGE.read_text()
    assert "push(day, kind, label)" in page and 'push(day, "holiday", label)' not in page
    assert 'event: { label: "Event"' in page  # its own dot and legend entry, not the holiday green
    assert 'else if (it.kind === "event") event++;' in page

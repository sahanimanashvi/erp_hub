"""PP-059: the parent's Date format and Time zone change how dates read.

P1 set Date format 'YYYY-MM-DD' and Time zone 'Asia/Dubai' on Settings > App
Preferences; they were kept after a refresh, but /parent/fees still read
'10 Sept 2026' and a receipt '27 Oct 2026, 10:58 am' in India time: nothing read
the saved choices. Every parent page now formats through useDates()
(portals/parent/lib/preferences.ts), over portals/parent/lib/dates.ts, run here
under node.
"""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess

import pytest

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
DATES = WEB / "portals" / "parent" / "lib" / "dates.ts"
PAGES = WEB / "app" / "(parent)" / "parent" / "(app)"
PAID = "2026-10-27T05:28:00Z"  # 10:58 am in India, 9:28 am in Dubai
DUE = "2026-11-15"             # a calendar day: the same day in every zone


def _run(expr: str):
    script = (f"import {{ formatDay, formatDayTime, formatTime }} from {json.dumps(str(DATES))};"
              f"console.log(JSON.stringify({expr}));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def test_pp_059_the_default_reads_as_before():
    india = '{format: "DD Mon YYYY", timeZone: "Asia/Kolkata"}'
    assert _run(f'[formatDay("{DUE}", {india}), formatDayTime("{PAID}", {india})]') == ["15 Nov 2026", "27 Oct 2026, 10:58 am"]


def test_pp_059_p1s_choices_change_the_dates():
    dubai = '{format: "YYYY-MM-DD", timeZone: "Asia/Dubai"}'
    assert _run(f'[formatDay("{DUE}", {dubai}), formatDayTime("{PAID}", {dubai}), formatTime("{PAID}", {dubai})]') == [
        "2026-11-15", "2026-10-27, 09:28 am", "09:28 am"]


def test_pp_059_every_format_and_the_short_forms():
    out = _run('["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD Mon YYYY"].map((format) => ['
               f'formatDay("{DUE}", {{format}}), formatDay("{DUE}", {{format}}, {{year: false, weekday: true}})])')
    assert out == [["15/11/2026", "Sun, 15/11"], ["11/15/2026", "Sun, 11/15"], ["2026-11-15", "Sun, 11-15"],
                   ["15 Nov 2026", "Sun, 15 Nov"]]


def test_pp_059_a_calendar_day_never_moves_with_the_zone():
    assert _run(f'["America/Los_Angeles", "Pacific/Kiritimati"].map((timeZone) => formatDay("{DUE}", {{timeZone}}))') == [
        "15 Nov 2026", "15 Nov 2026"]


def test_pp_059_nothing_to_show_and_a_bad_zone():
    assert _run('[formatDay(null), formatDay("", {}, {}, "No due date"), formatDay("not a date"), '
                f'formatDay("{PAID}", {{timeZone: "Not/AZone", format: "YYYY-MM-DD"}})]')[:3] == ["—", "No due date", "—"]


def test_pp_059_no_parent_page_formats_a_date_on_its_own():
    stray = []
    for page in PAGES.rglob("page.tsx"):
        for n, line in enumerate(page.read_text().splitlines(), 1):
            if re.search(r"toLocale(Date|Time)String\(|toLocaleString\(\"en-IN\", \{", line) and "monthLabel" not in line:
                stray.append(f"{page.relative_to(PAGES)}:{n}")
    assert stray == []

"""PP-082: every class on the parent's Live Classes says whether it is live, to come, or over.

P1's list on 31 Oct: every row a Zoom/pasted link from 28-30 Oct, each offering
"Open link" with no badge, so a finished class looked like an upcoming one. Link
rows had no status at all (only live-classroom rows had a badge), and a room
nobody opened still read "Scheduled" days later. These run the page's helper,
listedClassState (packages/shared-api/src/online-class.ts), under node.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
HELPERS = ERP / "packages" / "shared-api" / "src" / "online-class.ts"
PAGE = ERP / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)" / "live-classes" / "page.tsx"
NOW = "2026-10-31T15:00"  # local time, as the helpers read a class's own date and times


def _row(platform, status, date, start, end):
    return {"platform": platform, "status": status, "recording_status": "none",
            "class_date": date, "start_time": start, "end_time": end}


CLASSES = {
    "link-28-oct": _row("external", "scheduled", "2026-10-28", "18:00:00", "19:00:00"),
    "link-now": _row("zoom", "scheduled", "2026-10-31", "14:30:00", "15:30:00"),
    "link-tomorrow": _row("external", "scheduled", "2026-11-01", "10:00:00", "11:00:00"),
    "room-never-opened": _row("classroom", "scheduled", "2026-10-30", "10:00:00", "11:00:00"),
    "room-live": _row("classroom", "live", "2026-10-31", "14:00:00", "16:00:00"),
    "room-tomorrow": _row("classroom", "scheduled", "2026-11-01", "12:00:00", "13:00:00"),
}


@pytest.fixture(scope="module")
def states():
    script = (f"import {{ listedClassState }} from {json.dumps(str(HELPERS))};"
              f"const rows = {json.dumps(CLASSES)}; const now = new Date({json.dumps(NOW)});"
              "console.log(JSON.stringify(Object.fromEntries(Object.entries(rows)"
              ".map(([k, r]) => [k, listedClassState(r, now)]))));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def test_pp_082_a_finished_link_class_reads_ended_and_offers_no_link(states):
    s = states["link-28-oct"]
    assert (s["label"], s["rank"], s["open"]) == ("Ended", 2, False)


def test_pp_082_link_classes_say_on_now_or_scheduled(states):
    assert (states["link-now"]["label"], states["link-now"]["rank"], states["link-now"]["open"]) == ("On now", 0, True)
    assert (states["link-tomorrow"]["label"], states["link-tomorrow"]["rank"]) == ("Scheduled", 1)


def test_pp_082_a_room_nobody_opened_reads_ended_once_its_time_has_gone(states):
    assert (states["room-never-opened"]["label"], states["room-never-opened"]["rank"]) == ("Ended", 2)
    assert (states["room-live"]["label"], states["room-live"]["rank"]) == ("Live now", 0)
    assert (states["room-tomorrow"]["label"], states["room-tomorrow"]["rank"]) == ("Scheduled", 1)


def test_pp_082_the_page_badges_every_row_and_hides_a_dead_link():
    page = PAGE.read_text()
    assert "listedClassState(r, now)" in page
    assert "{room && (" not in page  # the badge was drawn for room rows only
    assert "state.open && (" in page

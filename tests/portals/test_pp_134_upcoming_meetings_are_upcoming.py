"""PP-134: the parent's Upcoming meetings are the ones still to come, soonest first.

P1's "Upcoming · 8" listed meetings from days before — "QA OC PTM Zoom link" on
28 Oct among them, still "scheduled" with a Join button — latest first, because
Upcoming was every meeting whose status was "scheduled", whatever its date. These
run the page's own split (portals/parent/lib/ptm.ts) under node.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
PTM = WEB / "portals" / "parent" / "lib" / "ptm.ts"
PAGE = WEB / "app" / "(parent)" / "parent" / "(app)" / "meetings" / "page.tsx"
NOW = "2026-10-31T11:00:00Z"
MEETINGS = [
    {"title": "zoom-28-oct", "status": "scheduled", "scheduled_at": "2026-10-28T11:30:00Z", "duration_mins": 30},
    {"title": "tomorrow", "status": "scheduled", "scheduled_at": "2026-11-01T10:30:00Z", "duration_mins": 30},
    {"title": "next-week", "status": "scheduled", "scheduled_at": "2026-11-07T10:30:00Z", "duration_mins": 30},
    {"title": "running-now", "status": "scheduled", "scheduled_at": "2026-10-31T10:45:00Z", "duration_mins": 30},
    {"title": "done", "status": "completed", "scheduled_at": "2026-10-29T10:00:00Z", "duration_mins": 30},
    {"title": "off", "status": "cancelled", "scheduled_at": "2026-11-02T10:00:00Z", "duration_mins": 30},
]


def _split():
    script = (f"import {{ splitMeetings }} from {json.dumps(str(PTM))};"
              f"const r = splitMeetings({json.dumps(MEETINGS)}, Date.parse({json.dumps(NOW)}));"
              "console.log(JSON.stringify({up: r.upcoming.map(m => m.title), past: r.past.map(m => m.title)}));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_pp_134_upcoming_is_only_what_has_not_ended_soonest_first():
    assert _split()["up"] == ["running-now", "tomorrow", "next-week"]


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_pp_134_a_past_scheduled_meeting_moves_to_past_latest_first():
    assert _split()["past"] == ["off", "done", "zoom-28-oct"]


def test_pp_134_the_page_uses_the_split_and_offers_no_join_once_over():
    page = PAGE.read_text()
    assert "splitMeetings(meetings, now)" in page
    assert "if (!isUpcoming(m, now)) return null;" in page

"""The student profile's Session chip was a plain label: a principal could not
look at a past session. It is now a picker over the sessions the student was
enrolled in, and the identity card, Academic panel, attendance, results,
conduct and fees follow the session picked (by its dates, sessionRange).
"""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess

import pytest

PROFILE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "[id]"
PAGE = (PROFILE / "page.tsx").read_text()
PROGRESS = (PROFILE / "StudentProgress.tsx").read_text()

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def _range(year: dict | None, current: bool, today: str) -> dict:
    # sessionRange and its date helpers, lifted out of the .tsx (node cannot read JSX).
    helpers = re.search(r"^const pad = .*?^const isoDay = .*?$", PROGRESS, re.S | re.M).group(0)
    fn = re.search(r"^export type SessionRange.*?^}\n", PROGRESS, re.S | re.M).group(0)
    script = (
        f"const RealDate = Date; globalThis.Date = class extends RealDate {{ constructor(...a) {{ super(...(a.length ? a : [{json.dumps(today + 'T12:00:00')}])); }} }};\n"
        f"{helpers}\n{fn}\nconsole.log(JSON.stringify(sessionRange({json.dumps(year)}, {json.dumps(current)})));"
    )
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module-typescript", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@needs_node
def test_a_past_session_covers_its_own_dates():
    r = _range({"name": "2025-26", "start_date": "2025-04-01", "end_date": "2026-03-31"}, False, "2026-11-28")
    assert (r["from"], r["to"], r["current"]) == ("2025-04-01", "2026-03-31", False)


@needs_node
def test_a_session_without_dates_runs_april_to_march_of_its_name():
    r = _range({"name": "2024-25"}, False, "2026-11-28")
    assert (r["from"], r["to"]) == ("2024-04-01", "2025-03-31")


@needs_node
def test_the_current_session_runs_to_today():
    r = _range({"name": "2026-27", "start_date": "2026-04-01", "end_date": "2027-03-31"}, True, "2026-11-28")
    assert (r["from"], r["to"]) == ("2026-04-01", "2026-11-28")


def test_the_session_chip_is_a_picker():
    assert 'aria-label="Session"' in PAGE
    assert "onChange={(e) => setYearId(e.target.value)}" in PAGE
    assert "Back to current session" in PAGE


def test_every_tab_follows_the_picked_session():
    for tab in ("StudentProgressTiles", "StudentAttendanceTab", "StudentResultsTab", "StudentConductTab"):
        assert f"<{tab} studentId={{id}} range={{range}} />" in PAGE
    assert "useSessionStart" not in PROGRESS
    assert "inRange(r.occurred_on, range)" in PROGRESS
    assert "inRange(r.exam_date, range)" in PROGRESS
    assert "return d >= range.from && d <= range.to;" in PAGE

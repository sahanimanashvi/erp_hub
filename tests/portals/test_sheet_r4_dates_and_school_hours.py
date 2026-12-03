"""Bug sheet TEST 2, past dates and school hours, on the forms.

Teacher BUG-009  Assignments: Date of Homework and Last date took past days.
Teacher BUG-010  Exams & Report Cards: an exam's start and a paper's date took past days.
Teacher BUG-014  Meetings: any time of day, 15:30 by default; now school hours only.
Teacher BUG-016  Leave: From took past days, and today after school.
Parent  BUG-04   Leave: From reached 7 days back.
Parent  BUG-05   Leave: today after the school day was over.

The rules are the server's (backend/erp-service tests/test_sheet_r4_dates_and_school_hours.py);
these prove the forms bound their pickers the same way. The shared clock helper
(packages/shared-api/src/school-hours.ts) is run under node.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
HELPER = ERP / "packages" / "shared-api" / "src" / "school-hours.ts"
APP = ERP / "frontend" / "website" / "app"
STAFF = APP / "(staff)" / "staff" / "(app)"
PARENT = APP / "(parent)" / "parent" / "(app)"
HOURS = {"start": "08:30", "end": "14:30", "timezone": "Asia/Kolkata"}


def _run(expr: str):
    if shutil.which("node") is None:
        pytest.skip("node is not installed")
    script = (f"import * as h from {json.dumps(str(HELPER))};"
              f"const hours = {json.dumps(HOURS)};"
              f"console.log(JSON.stringify({expr}));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def _src(path: pathlib.Path) -> str:
    return path.read_text()


def test_the_school_clock_is_the_schools_not_the_browsers():
    # 23 Nov 18:45 UTC is already 24 Nov, 00:15, in India.
    assert _run('h.schoolClock("Asia/Kolkata", new Date("2026-11-23T18:45:00Z"))') == {"date": "2026-11-24", "time": "00:15"}


def test_tch_016_par_05_today_only_while_the_school_day_runs():
    morning, evening = "2026-11-24T04:30:00Z", "2026-11-24T11:00:00Z"  # 10:00 and 16:30 IST
    assert _run(f'h.firstLeaveDay(hours, new Date("{morning}"))') == "2026-11-24"
    assert _run(f'h.firstLeaveDay(hours, new Date("{evening}"))') == "2026-11-25"
    assert "school day ended at 2:30 PM" in _run(f'h.firstDayProblem("2026-11-24", hours, new Date("{evening}"))')
    assert "past date" in _run(f'h.firstDayProblem("2026-11-23", hours, new Date("{morning}"))')
    assert _run(f'h.firstDayProblem("2026-11-24", hours, new Date("{morning}"))') is None


def test_tch_014_a_meeting_fits_inside_school_hours():
    assert "school hours, 8:30 AM to 2:30 PM" in _run('h.meetingTimeProblem("15:30", 30, hours)')
    assert _run('h.meetingTimeProblem("14:15", 30, hours)') is not None
    assert _run('h.meetingTimeProblem("08:00", 30, hours)') is not None
    assert _run('h.meetingTimeProblem("14:00", 30, hours)') is None
    assert _run('h.latestMeetingStart(hours, 30)') == "14:00"


def test_tch_014_meeting_forms_bound_the_time():
    staff = _src(STAFF / "meetings" / "page.tsx")
    assert 'useState(initial?.time ?? "15:30")' not in staff
    assert "min={hours?.start}" in staff and "latestMeetingStart(hours, minutes)" in staff
    assert "meetingTimeProblem(time, minutes, hours)" in staff
    assert "min={schoolToday(hours)}" in staff
    parent = _src(PARENT / "meetings" / "page.tsx")
    assert "meetingTimeProblem(when.slice(11, 16), 30, hours)" in parent


def test_tch_009_homework_dates_start_today():
    page = _src(STAFF / "assignments" / "page.tsx")
    assert "min={earliest(savedDates?.assigned)}" in page
    assert "earliest(savedDates?.last)" in page
    assert "The date of homework can't be in the past." in page
    assert "min={schoolToday()}" in _src(STAFF / "ai" / "assignments" / "page.tsx")


def test_tch_010_exam_and_paper_dates_start_today():
    page = _src(STAFF / "exams" / "page.tsx")
    assert '<input type="date" value={v.start} min={today}' in page
    assert "min={earliestFor(r)}" in page


def test_tch_016_staff_leave_from_starts_at_the_first_allowed_day():
    page = _src(STAFF / "leave" / "page.tsx")
    assert "min={earliest}" in page and "firstDayProblem(form.from_date, hours)" in page


def test_par_04_par_05_parent_leave_no_longer_reaches_back():
    page = _src(PARENT / "leave-requests" / "page.tsx")
    assert "LEAVE_BACK_DAYS" not in page
    assert "const earliest = firstLeaveDay(hours);" in page
    assert "firstDayProblem(from, hours)" in page

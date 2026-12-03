"""Principal BUG-185 to BUG-189, BUG-198: a scheduled report has a name, real
addresses, a format it really sends, and a day and time it keeps."""

from __future__ import annotations

import io
import zipfile
from datetime import datetime, timedelta, timezone

import pytest
from app.reports import scheduling, xlsx
from app.schemas_reports import ScheduleCreate
from pydantic import ValidationError

IST = scheduling.SCHOOL_TZ
# Monday 16 Nov 2026, 10:00 IST
NOW = datetime(2026, 11, 16, 10, 0, tzinfo=IST).astimezone(timezone.utc)


@pytest.mark.parametrize("bad", [
    {"name": "", "recipients": ["a@school.in"]},
    {"name": "  x ", "recipients": ["a@school.in"]},
    {"name": "Weekly", "recipients": ["office.school.in"]},
    {"name": "Weekly", "recipients": []},
    {"name": "Weekly", "recipients": ["a@school.in"], "export_format": "pdf2"},
])
def test_a_bad_schedule_is_refused(bad) -> None:
    with pytest.raises(ValidationError):
        ScheduleCreate(report_key="overview.dashboard", **bad)


def test_addresses_are_trimmed_and_deduplicated() -> None:
    s = ScheduleCreate(report_key="k", name=" Monday  report ", recipients=[" a@school.in", "A@school.in", ""])
    assert s.name == "Monday report" and s.recipients == ["a@school.in"]
    # Excel by default: CSV is no longer offered beside it (Principal BUG-029).
    assert s.export_format == "excel"


def test_weekly_runs_on_the_chosen_day_and_time() -> None:
    first = scheduling.first_run("weekly", at_time="08:00", weekday=2, month_day=None, now=NOW).astimezone(IST)
    assert (first.weekday(), first.hour, first.minute) == (2, 8, 0) and first.date().isoformat() == "2026-11-18"


def test_today_has_passed_so_daily_starts_tomorrow() -> None:
    first = scheduling.first_run("daily", at_time="09:30", weekday=None, month_day=None, now=NOW).astimezone(IST)
    assert first.date().isoformat() == "2026-11-17" and (first.hour, first.minute) == (9, 30)


def test_monthly_keeps_its_day() -> None:
    first = scheduling.first_run("monthly", at_time="07:00", weekday=None, month_day=5, now=NOW)
    assert first.astimezone(IST).date().isoformat() == "2026-12-05"
    nxt = scheduling.advance("monthly", first, now=first + timedelta(minutes=1))
    assert nxt.astimezone(IST).date().isoformat() == "2027-01-05" and nxt.astimezone(IST).hour == 7


def test_a_missed_week_is_skipped_not_replayed() -> None:
    anchor = datetime(2026, 11, 2, 8, 0, tzinfo=IST).astimezone(timezone.utc)
    nxt = scheduling.advance("weekly", anchor, now=NOW).astimezone(IST)
    assert nxt.date().isoformat() == "2026-11-23" and nxt.hour == 8


def test_the_excel_file_is_a_real_workbook() -> None:
    data = xlsx.from_report({"title": "School Overview", "columns": [{"key": "m", "header": "Metric"}, {"key": "v", "header": "Value"}],
                             "rows": [{"m": "Students", "v": 12}, {"m": "Fees <paid>", "v": "₹100"}]})
    z = zipfile.ZipFile(io.BytesIO(data))
    sheet = z.read("xl/worksheets/sheet1.xml").decode()
    assert "<v>12</v>" in sheet and "Fees &lt;paid&gt;" in sheet and "₹100" in sheet
    assert "xl/workbook.xml" in z.namelist()

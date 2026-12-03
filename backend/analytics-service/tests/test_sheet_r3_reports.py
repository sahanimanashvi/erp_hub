"""Principal Reports, bug sheet round 3, the server half.

BUG-024  Exam Performance shows the exams that have results, by their whole names
BUG-026  the Overview Dashboard has no filters to apply (so no filter panel)
BUG-029  a schedule is Excel by default; CSV is still taken for old schedules
BUG-030  an address without an @ is told it needs one
BUG-031  "Average by class" and the other percentage bars are on a 0-100 scale
BUG-035  the payment-mode donut carries each mode's receipts, for the ring's total

The portal half is ERP_SMS/tests/portals/test_sheet_r3_reports.py.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.reports import academic_breakdowns as ab
from app.reports import catalog, engine, fee_reports
from app.schemas_reports import ScheduleCreate, ScheduleUpdate, email_problem


def _overview(perf: list[dict], monkeypatch) -> dict:
    async def fin(*_a, **_k):
        return {"total_collected": "3088", "outstanding": "912", "collection_rate_pct": 77.2}

    async def acad(*_a, **_k):
        return {"exam_performance": perf, "overall_avg_pct": 50.0}

    async def count(*_a, **_k):
        return 1

    monkeypatch.setattr(engine, "build_finance", fin)
    monkeypatch.setattr(engine, "build_academic", acad)
    monkeypatch.setattr(engine, "_count", count)
    ctx = {"client": None, "settings": SimpleNamespace(comm_service_url="http://x"), "token": "t",
           "counts": {"students": 3, "staff": 2, "classes": 1}}
    return asyncio.run(engine._h_overview(ctx))


def test_bug024_exam_performance_reads_the_exams_with_results(monkeypatch) -> None:
    # Six gradebook tests with no marks yet came first and filled the six places.
    perf = [{"title": f"Class test {i}", "avg_pct": 0.0, "results": 0} for i in range(6)]
    perf.append({"title": "Half Yearly Examination 2026", "avg_pct": 64.2, "results": 30})
    out = _overview(perf, monkeypatch)
    chart = next(c for c in out["charts"] if c["title"] == "Exam Performance")
    assert chart["points"] == [{"label": "Half Yearly Examination 2026", "value": 64.2}]
    assert chart["unit"] == "pct" and chart["max"] == 100
    fees = next(c for c in out["charts"] if c["title"] == "Fees")
    assert fees["unit"] == "inr"


def test_bug026_the_overview_has_no_filters() -> None:
    rep = next(r for r in catalog.REPORTS if r.key == "overview.dashboard")
    assert rep.filters == ()


def test_bug029_a_schedule_is_excel_by_default_and_csv_still_taken() -> None:
    s = ScheduleCreate(report_key="overview.dashboard", name="Weekly", recipients=["a@school.in"])
    assert s.export_format == "excel"
    assert ScheduleCreate(report_key="overview.dashboard", name="Weekly", recipients=["a@school.in"], export_format="").export_format == "excel"
    assert ScheduleUpdate(export_format="csv").export_format == "csv"  # an old CSV schedule can be saved as it is


@pytest.mark.parametrize(("addr", "says"), [
    ("principalschool.com", "has no @. An e-mail address needs an @, like name@school.com."),
    ("a@@school.com", "has more than one @"),
    ("@school.com", "needs a name before the @"),
    ("name@school", "needs a domain after the @"),
])
def test_bug030_the_address_is_told_what_it_lacks(addr: str, says: str) -> None:
    assert says in (email_problem(addr) or "")
    with pytest.raises(ValidationError) as err:
        ScheduleCreate(report_key="overview.dashboard", name="Weekly", recipients=[addr])
    assert says in str(err.value)
    assert email_problem("name@school.com") is None


def test_bug031_average_by_class_is_on_a_percentage_scale() -> None:
    data = {
        "exams": [{"id": "e1"}],
        "results": [[{"student_id": "s1", "student_name": "Asha", "percentage": 49.4, "passed": True}]],
        "class_name": {"c1": "Class 3"},
        "class_of": lambda ex: "c1",
        "section_students": None,
    }
    chart = ab.class_performance(data, {})["charts"][0]
    assert chart["title"] == "Average by class" and chart["unit"] == "pct" and chart["max"] == 100
    assert chart["points"] == [{"label": "Class 3", "value": 49.4}]


def test_bug031_exam_result_summary_bars_are_the_graded_exams(monkeypatch) -> None:
    perf = [{"title": "Half Yearly Examination", "avg_pct": 71.0, "results": 12},
            {"title": "Unit Test (no marks yet)", "avg_pct": 0.0, "results": 0}]

    async def acad(*_a, **_k):
        return {"exam_performance": perf, "overall_avg_pct": 71.0}

    monkeypatch.setattr(engine, "build_academic", acad)
    ctx = {"client": None, "settings": SimpleNamespace(), "token": "t", "filters": {},
           "report": SimpleNamespace(key="academic.exam_result_summary")}
    chart = asyncio.run(engine._h_academic(ctx))["charts"][0]
    assert chart["points"] == [{"label": "Half Yearly Examination", "value": 71.0}]
    assert chart["unit"] == "pct" and chart["max"] == 100


def test_bug035_payment_modes_carry_their_receipts() -> None:
    d = {"receipts": [{"method": "online", "amount": 2000}, {"method": "online", "amount": 1088}]}
    chart = fee_reports.payment_mode(d)["charts"][0]
    assert chart["type"] == "donut" and chart["unit"] == "inr" and chart["countNoun"] == "receipt"
    assert chart["segments"] == [{"label": "Online", "value": 3088, "count": 2}]

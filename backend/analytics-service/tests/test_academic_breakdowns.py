"""Principal BUG-197, BUG-202, BUG-207 to BUG-209: Class, Subject and Student
Performance read the school's formal exam results, with filters."""

from __future__ import annotations

import asyncio

import pytest
from app.reports import academic_breakdowns as ab

EXAMS = [
    {"id": "e1", "name": "Unit Test 1", "class_id": "c3", "section_id": None, "academic_year_id": "y1", "marks_status": "completed"},
    {"id": "e2", "name": "Unit Test 1", "class_id": "c4", "section_id": "s4a", "academic_year_id": "y1", "marks_status": "in_progress"},
    {"id": "e3", "name": "Half-Yearly", "class_id": "c3", "section_id": None, "academic_year_id": "y1", "marks_status": "scheduled"},
]
CLASSES = [{"id": "c3", "name": "Class 3"}, {"id": "c4", "name": "Class 4"}]
SECTIONS = [{"id": "s3a", "class_id": "c3", "name": "A"}, {"id": "s4a", "class_id": "c4", "name": "A"}]


def _sub(name, got, mx=50, pass_marks=17, absent=False):
    return {"subject": name, "max_marks": mx, "pass_marks": pass_marks, "marks_obtained": got, "is_absent": absent}


RESULTS = {
    "e1": [
        {"student_id": "a", "student_name": "Akash Kumar", "admission_no": "A1", "percentage": 70.6, "passed": True,
         "subjects": [_sub("General Knowledge", 40), _sub("Science", 30)]},
        {"student_id": "b", "student_name": "Bina", "admission_no": "B1", "percentage": 28.2, "passed": False,
         "subjects": [_sub("General Knowledge", 24), _sub("Science", 8)]},
        {"student_id": "c", "student_name": "Chand", "admission_no": "C1", "percentage": None, "passed": False,
         "subjects": [_sub("General Knowledge", None), _sub("Science", None, absent=True)]},
    ],
    "e2": [
        {"student_id": "d", "student_name": "Dev", "admission_no": "D1", "percentage": 50.0, "passed": True,
         "subjects": [_sub("Science", 25)]},
    ],
}


@pytest.fixture(autouse=True)
def _stub(monkeypatch):
    async def fake_get(client, url, token, params=None):
        if url.endswith("/api/erp/exams"):
            items = [e for e in EXAMS if not (params or {}).get("academic_year_id") or e["academic_year_id"] == params["academic_year_id"]]
            return {"items": items}
        if url.endswith("/api/erp/classes"):
            return {"items": CLASSES}
        if url.endswith("/api/erp/sections"):
            return {"items": SECTIONS}
        if url.endswith("/api/erp/students"):
            return {"items": [{"id": "a"}]}  # section s3a holds only Akash
        if "/results" in url:
            return RESULTS.get(url.split("/exams/")[1].split("/")[0], [])
        raise AssertionError(url)

    monkeypatch.setattr(ab, "_get", fake_get)


class _S:
    erp_service_url = "http://erp"


def _run(builder, filters=None):
    data = asyncio.run(ab.load(None, _S(), "t", filters or {}))
    return builder(data, filters or {})


def test_class_performance_from_the_marks() -> None:
    out = _run(ab.class_performance)
    by = {r["class"]: r for r in out["rows"]}
    assert set(by) == {"Class 3", "Class 4"}  # the scheduled exam adds nothing
    assert by["Class 3"]["average"] == 49.4 and by["Class 3"]["results"] == 2  # the unmarked student is not a zero
    assert by["Class 3"]["pass_rate"] == 50.0 and by["Class 3"]["topper"] == "Akash Kumar (70.6%)"
    assert out["summary"][1]["value"] == "Class 4 (50.0%)"
    assert out["live"] is True


def test_subject_performance_best_and_weakest() -> None:
    out = _run(ab.subject_performance)
    by = {r["subject"]: r for r in out["rows"]}
    assert by["General Knowledge"]["average"] == 64.0
    assert by["Science"]["results"] == 3  # the absentee's paper is left out
    assert out["summary"][1]["value"].startswith("General Knowledge")
    assert out["summary"][2]["value"].startswith("Science")


def test_student_performance_top_score() -> None:
    out = _run(ab.student_performance)
    assert out["rows"][0]["student"] == "Akash Kumar" and out["rows"][0]["class"] == "Class 3"
    assert out["summary"][0]["value"] == 3


@pytest.mark.parametrize(("filters", "classes"), [
    ({"class_id": "c4"}, {"Class 4"}),
    ({"exam": "e1"}, {"Class 3"}),
    ({"academic_year": "y2"}, set()),
])
def test_filters_narrow_the_exams(filters, classes) -> None:
    assert {r["class"] for r in _run(ab.class_performance, filters)["rows"]} == classes


def test_a_section_filter_is_the_sections_roll() -> None:
    out = _run(ab.student_performance, {"section_id": "s3a"})
    assert [r["student"] for r in out["rows"]] == ["Akash Kumar"]

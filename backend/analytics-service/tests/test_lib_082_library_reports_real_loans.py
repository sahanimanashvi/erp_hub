"""LIB-082: the Library Reports read the school's real books, loans and fines.

They used to be representative: tiles seeded by the report key, so a library of
13 copies with one ₹6 fine read "Fines ₹29,000", with monthly figures invented.
The rows here have the shapes erp-service /api/erp/lib/books and /loans return.
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from app.reports import engine
from app.reports.catalog import get_report

TODAY = date.today()
D = lambda n: (TODAY - timedelta(days=n)).isoformat()  # noqa: E731

BOOKS = [{"title": "QA Wings of Fire", "total_copies": 2}, {"title": "QA Test Book 1", "total_copies": 11}]
LOANS = [
    {"student_id": "s1", "student_name": "QA Student One", "book_title": "QA Wings of Fire", "author": "Kalam",
     "issued_at": D(3), "due_date": D(6), "returned_at": D(3), "fine_amount": 6, "status": "returned"},
    {"student_id": "s1", "student_name": "QA Student One", "book_title": "QA Test Book 1", "author": None,
     "issued_at": D(2), "due_date": D(8), "returned_at": None, "fine_amount": 0, "status": "issued"},
    {"student_id": "s2", "student_name": "QA Student Two", "book_title": "QA Wings of Fire", "author": "Kalam",
     "issued_at": D(1), "due_date": (TODAY + timedelta(days=6)).isoformat(), "returned_at": None,
     "fine_amount": 0, "status": "issued"},
]


class _Settings:
    tenancy_service_url = erp_service_url = lms_service_url = "http://x"
    payment_service_url = comm_service_url = ai_service_url = "http://x"


async def _run(key: str) -> dict:
    return await engine.generate(
        None, _Settings(), report=get_report(key), token="t", school_id="sch1", filters={}, generated_by="pr",
    )


@pytest.fixture
def lib(monkeypatch):
    state = {"up": True}

    async def fake_get(client, url, token, params=None):
        if url.endswith("/api/erp/lib/books"):
            return BOOKS if state["up"] else None
        if url.endswith("/api/erp/lib/loans"):
            return LOANS if state["up"] else None
        return {"items": [], "total": 0}

    async def fake_counts(client, settings, token):
        return {"students": 300, "staff": 0, "classes": 0, "courses": 0}

    monkeypatch.setattr(engine, "_get", fake_get)
    monkeypatch.setattr(engine, "enrollment_counts", fake_counts)
    return state


def _cards(result: dict) -> dict:
    return {c["label"]: c["value"] for c in result["summary"]}


@pytest.mark.parametrize("key", ["library.issued", "library.overdue", "library.fines", "library.member_activity"])
async def test_lib_082_tiles_are_the_real_counts(lib, key):
    result = await _run(key)
    assert result["live"] is True
    assert _cards(result) == {"Total Books": 13, "Issued": 2, "Overdue": 1, "Fines": "₹6"}
    assert all(c["note"] != "representative" for c in result["summary"])


async def test_lib_082_each_report_lists_its_own_loans(lib):
    issued = await _run("library.issued")
    assert [(r["book"], r["status"]) for r in issued["rows"]] == [("QA Test Book 1", "Overdue"), ("QA Wings of Fire", "Issued")]
    overdue = await _run("library.overdue")
    assert [(r["book"], r["days"]) for r in overdue["rows"]] == [("QA Test Book 1", 8)]
    fines = await _run("library.fines")
    assert [(r["member"], r["fine"]) for r in fines["rows"]] == [("QA Student One", 6)]
    members = await _run("library.member_activity")
    assert [(r["member"], r["loans"], r["out"], r["overdue"], r["fines"]) for r in members["rows"]] == [
        ("QA Student One", 2, 1, 1, 6), ("QA Student Two", 1, 1, 0, 0)]


async def test_lib_082_unreadable_library_shows_no_figures(lib):
    lib["up"] = False
    result = await _run("library.issued")
    assert [r.get("note") for r in result["rows"]] == [
        "The library's books and loans could not be read just now, so this report has no figures. Try again."]
    assert "Fines" in [c["label"] for c in result["summary"]]
    assert "₹6" not in [c["value"] for c in result["summary"]]

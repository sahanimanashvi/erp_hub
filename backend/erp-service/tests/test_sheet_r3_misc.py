"""Principal bug sheet, TEST 2 round 3: class order and the Attendance Certificate.

BUG-018: Classes & Subjects listed a class renamed to "Class 13" between Class 9
and Class 10. The order came from the stored level (Class Sequence), which a
rename keeps; the number in the name now decides, the level only for a name
without one.

BUG-022: the Attendance Certificate asked for a chosen student's working days
and days present to be typed. With a period they are now the register's,
counted by the API, and anything typed alongside is ignored; without a period
(the by-hand mode) the clerk's counts are kept as before.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import ValidationError as SchemaError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from skolar_common.exceptions import ValidationError  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402

import app.api.routes.academics as academics  # noqa: E402
import app.api.routes.attendance as att  # noqa: E402
import app.api.routes.certificates as certs  # noqa: E402
from app.schemas import CertificateAttendance  # noqa: E402

SID = str(uuid.uuid4())


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _Db:
    """Answers the one GROUP BY status query with canned counts, and keeps it."""

    def __init__(self, rows):
        self.rows = rows
        self.queries = []

    async def execute(self, q):
        self.queries.append(q)
        return _Rows(self.rows)


def _run(coro):
    return asyncio.run(coro)


# ---- BUG-018: class order -------------------------------------------------

def test_classes_are_ordered_by_the_number_in_their_name_before_the_level(monkeypatch) -> None:
    seen = {}

    class _Repo:
        model = academics.ClassRepository.model

        def __init__(self, db):
            pass

        async def list_paginated(self, **kw):
            seen.update(kw)
            return [], 0

    monkeypatch.setattr(academics, "ClassRepository", _Repo)
    _run(academics.list_classes(academic_year_id=None, pg=PaginationParams(limit=50, offset=0), _=None, db=None))
    order = [str(c.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})) for c in seen["order_by"]]
    grade = order[0]
    # Pre-primary first, then the name's number, and only then the stored level.
    # (The rule lives in app/class_order.py, shared with the section lists
    # since Teacher BUG-005; it also trims the name before comparing.)
    assert "lower(trim(classes.name)) IN ('nursery', 'lkg', 'ukg')" in grade
    assert "coalesce(CAST(nullif(SUBSTRING(classes.name FROM '[0-9]{1,9}'), '') AS INTEGER), classes.level" in grade
    # The level still breaks a tie between two classes with the same number.
    assert order[2] == "classes.level" and order[3] == "classes.name"


# ---- BUG-022: the register's counts ---------------------------------------

def test_a_period_needs_both_ends_in_order() -> None:
    with pytest.raises(SchemaError, match="start and end"):
        CertificateAttendance(start=date(2026, 4, 1))
    with pytest.raises(SchemaError, match="cannot be before its start"):
        CertificateAttendance(start=date(2026, 6, 1), end=date(2026, 4, 1))
    a = CertificateAttendance(start=date(2026, 4, 1), end=date(2026, 6, 30))
    assert a.from_register
    assert not CertificateAttendance(present=10, total=12).from_register


def test_student_totals_counts_marked_days_and_a_late_as_attended() -> None:
    db = _Db([("present", 150), ("late", 6), ("absent", 24)])
    out = _run(att.student_totals(db, SID, date(2026, 4, 1), date(2026, 11, 20)))
    assert out["working_days"] == 180
    assert out["present"] == 156 and out["late"] == 6 and out["absent"] == 24
    sql = str(db.queries[0].compile(dialect=postgresql.dialect()))
    assert "attendance.person_type" in sql and "attendance.person_id" in sql
    assert "attendance.date >=" in sql and "attendance.date <=" in sql


def test_student_totals_refuses_a_backwards_period_and_a_bad_id() -> None:
    with pytest.raises(ValidationError):
        _run(att.student_totals(_Db([]), SID, date(2026, 6, 1), date(2026, 4, 1)))
    with pytest.raises(ValidationError):
        _run(att.student_totals(_Db([]), "not-a-uuid", date(2026, 4, 1), date(2026, 6, 1)))


def test_with_a_period_the_register_replaces_what_was_typed() -> None:
    db = _Db([("present", 90), ("late", 0), ("absent", 10)])
    typed = CertificateAttendance(present=200, total=200, percentage="100", start=date(2026, 4, 1), end=date(2026, 9, 30))
    got = _run(certs.register_figures(db, SID, typed))
    assert (got.present, got.total, got.percentage) == (90, 100, None)
    data = certs._attendance_data(got)
    assert data["present"] == "90" and data["total"] == "100" and data["percentage"] == "90.00"
    assert data["from"] == "01 Apr 2026" and data["to"] == "30 Sep 2026"


def test_a_period_with_nothing_marked_is_refused() -> None:
    period = CertificateAttendance(start=date(2026, 4, 1), end=date(2026, 4, 30))
    with pytest.raises(ValidationError, match="No attendance is marked"):
        _run(certs.register_figures(_Db([]), SID, period))
    with pytest.raises(ValidationError, match="Choose the student"):
        _run(certs.register_figures(_Db([]), None, period))


def test_by_hand_the_clerks_counts_are_kept() -> None:
    typed = CertificateAttendance(present=180, total=200, percentage="90")
    db = _Db([("present", 1)])
    assert _run(certs.register_figures(db, SID, typed)) is typed
    assert db.queries == []
    assert _run(certs.register_figures(db, SID, None)) is None
    assert "from" not in certs._attendance_data(typed)


def test_create_certificate_counts_before_it_renders() -> None:
    src = Path(certs.__file__).read_text(encoding="utf-8")
    body = src[src.index("async def create_certificate"):]
    assert "attendance = await register_figures(db, body.student_id, body.attendance) if issued" in body
    assert "attendance=attendance, transfer=transfer," in body


def test_the_totals_route_is_scoped_to_a_teachers_sections() -> None:
    src = Path(att.__file__).read_text(encoding="utf-8")
    route = src[src.index('@router.get("/student-totals"'):src.index('@router.get("/range"')]
    assert "Depends(_view)" in route
    assert "my_section_ids(principal, db)" in route
    assert "AttendanceRecord.section_id.in_(mine)" in route


def test_the_route_answers_from_the_helper() -> None:
    db = _Db([("present", 3), ("absent", 1)])

    async def _all_sections(principal, db):
        return None

    att_my = att.my_section_ids
    att.my_section_ids = _all_sections
    try:
        out = _run(att.student_totals_route(student_id=SID, start=date(2026, 4, 1), end=date(2026, 4, 10),
                                            principal=SimpleNamespace(), db=db))
    finally:
        att.my_section_ids = att_my
    assert out["working_days"] == 4 and out["present"] == 3

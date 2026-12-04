"""Parent portal bug-sheet rows (TEST 2 and the BUG-0xx list) fixed on the
backend: the Portfolio 500 (TEST 2 BUG-01), assignment grades from every store
(BUG-028), and certificates a family should no longer hold (BUG-110).

No database: the session is a stub that answers each query by what it reads,
so the route code itself runs, query by query.
"""

from __future__ import annotations

import asyncio
import os
import re
import sys
import uuid
from datetime import UTC, date, datetime
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.certificates as certs  # noqa: E402
from app.api.routes import people, student_files  # noqa: E402
from app.assignment_grades import assignment_grades, score_of  # noqa: E402
from app.models import Certificate, IssuedDocument  # noqa: E402
from app.schemas import CertificateUpdate, DocumentRevokeIn  # noqa: E402
from skolar_common.exceptions import NotFoundError, ValidationError  # noqa: E402
from skolar_common.rbac import Principal  # noqa: E402

SCHOOL = uuid.uuid4()
STUDENT = str(uuid.uuid4())


class _Rows:
    def __init__(self, rows=None, one=None, first=None, scalar=None):
        self._rows, self._one, self._first, self._scalar = rows or [], one, first, scalar

    def all(self):
        return list(self._rows)

    def one(self):
        return self._one

    def first(self):
        return self._first

    def scalars(self):
        return list(self._rows)

    def scalar_one_or_none(self):
        return self._scalar


# --------------------------------------------------------------------------
# TEST 2 BUG-01: the parent's Portfolio answered 500
# --------------------------------------------------------------------------
class _PortfolioDb:
    """Answers the portfolio's queries. A bare ``exams`` is the LMS table,
    which has no ``name`` or ``result_status`` column: Postgres refuses it,
    and so does this stub."""

    def __init__(self):
        self.sql: list[str] = []

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        self.sql.append(sql)
        if re.search(r"\b(?<!erp_)exams\b", sql):
            raise RuntimeError('column "name" does not exist (LMS exams table)')
        if "FROM students s" in sql:
            return _Rows(first=NS(id=STUDENT, first_name="QA", last_name="Student", admission_no="ADM-1",
                                  class_name="Class 3", section_name="A", gender="F", date_of_birth=None,
                                  status="active", profile={}))
        if "FROM student_enrollments" in sql or "FROM exam_marks" in sql or "FROM student_ratings" in sql:
            return _Rows()
        if "FROM attendance" in sql:
            return _Rows(one=NS(p=0, l=0, a=0))
        if "FROM student_records" in sql:
            return _Rows([
                NS(kind="achievement", title="Topper in Science, Half Yearly", category="academic", points=None,
                   occurred_on=None, note=None),
                NS(kind="achievement", title="1st in Class 3, Unit Test 1", category="academic", points=None,
                   occurred_on=None, note=None),
            ])
        if "erp_exams" in sql:
            return _Rows([NS(name="Half Yearly")])
        if "FROM student_documents" in sql:
            return _Rows(one=NS(v=0, n=0))
        raise AssertionError(f"unexpected query: {sql}")


def test_sheet_parent_t2_01_portfolio_loads_for_a_parent():
    db = _PortfolioDb()
    out = asyncio.run(student_files._portfolio(db, STUDENT, published_only=True))
    # The award of the exam whose result is not out is still held back.
    assert [a["title"] for a in out["achievements"]] == ["1st in Class 3, Unit Test 1"]


def test_sheet_parent_t2_01_unpublished_exams_come_from_erp_exams():
    db = _PortfolioDb()
    asyncio.run(student_files._portfolio(db, STUDENT, published_only=True))
    hidden = [s for s in db.sql if "erp_exams" in s]
    assert len(hidden) == 1
    assert "erp_exams.name" in hidden[0] and "erp_exams.result_status" in hidden[0]


def test_sheet_parent_t2_01_no_erp_route_reads_the_lms_exams_table_by_mistake():
    """Only the LMS gradebook join (exam_results -> exams) may name ``exams``."""
    routes = _HERE.parents[1] / "app" / "api" / "routes"
    hits = []
    for f in routes.glob("*.py"):
        for line in f.read_text().splitlines():
            if re.search(r"\b(FROM|JOIN|UPDATE|INTO)\s+exams\b", line):
                hits.append((f.name, line.strip()))
    assert all(name == "people.py" and "exam_results r JOIN exams e" in line for name, line in hits), hits


# --------------------------------------------------------------------------
# BUG-028: Grades & Performance shows every marked assignment
# --------------------------------------------------------------------------
def _hw(**k):
    base = dict(id=uuid.uuid4(), title="Fractions", task_type="homework", max_marks=None, subject="Maths",
                submitted_at=datetime(2026, 11, 2, tzinfo=UTC), is_late=False, grade=None,
                feedback=None, ai_status=None, ai_marks=None, ai_max_marks=None)
    base.update(k)
    return NS(**base)


def _course(**k):
    base = dict(id=uuid.uuid4(), title="Essay", max_points=20, course="English 3A",
                submitted_at=datetime(2026, 11, 5, tzinfo=UTC), points=15, feedback="Good")
    base.update(k)
    return NS(**base)


def test_sheet_parent_bug_028_course_assignments_are_listed_with_their_score():
    out = assignment_grades([], [_course()])
    [item] = out["items"]
    assert item["source"] == "course" and item["grade"] == "15/20" and item["percent"] == 75.0


def test_sheet_parent_bug_028_numeric_marks_without_a_grade_string_count():
    assert score_of("14/20", None) == (14.0, 20.0)
    assert score_of("8", 10) == (8.0, 10.0)
    assert score_of("A", 10) == (None, None)
    out = assignment_grades([_hw(grade="8", max_marks=10)], [])
    assert out["items"][0]["percent"] == 80.0


def test_sheet_parent_bug_028_an_ai_mark_waits_for_the_teacher():
    # The AI's mark is a suggestion until a teacher approves it (approving is
    # what writes `grade`), so the parent's list leaves it out until then.
    out = assignment_grades([_hw(ai_status="graded", ai_marks=6, ai_max_marks=10)], [_course()])
    assert [x["source"] for x in out["items"]] == ["course"]
    assert out["summary"] == {"graded": 1, "scored": 1, "average_percent": 75.0}
    approved = assignment_grades(
        [_hw(grade="6/10", ai_status="graded", ai_marks=6, ai_max_marks=10)], [_course()])
    hw = next(x for x in approved["items"] if x["source"] == "homework")
    assert hw["grade"] == "6/10" and not hw["provisional"]


def test_sheet_parent_bug_028_unmarked_work_is_left_out_and_newest_comes_first():
    out = assignment_grades([_hw(), _hw(grade="A", title="Poem")], [_course()])
    assert [x["title"] for x in out["items"]] == ["Essay", "Poem"]
    assert out["summary"]["graded"] == 2 and out["summary"]["scored"] == 1


def test_sheet_parent_bug_028_the_endpoint_reads_homework_and_lms_grades(monkeypatch):
    seen: list[str] = []

    class Db:
        async def execute(self, stmt, params=None):
            seen.append(str(stmt))
            return _Rows([_hw(grade="9/10")] if "homework_submissions" in str(stmt) else [_course()])

    async def owned(db, principal, child_id):
        return NS(id=uuid.UUID(STUDENT))

    monkeypatch.setattr(people, "_owned_child", owned)
    out = asyncio.run(people.child_assignment_grades(STUDENT, principal=None, db=Db()))
    assert {x["source"] for x in out["items"]} == {"homework", "course"}
    assert out["summary"]["average_percent"] == 82.5
    assert any("JOIN grades g" in s for s in seen)


# --------------------------------------------------------------------------
# BUG-110: a revoked certificate, or a TC for a child still here, is gone
# --------------------------------------------------------------------------
def _cert(cert_type="bonafide", status="issued", document_id=None):
    return Certificate(
        id=uuid.uuid4(), school_id=SCHOOL, certificate_no=f"CERT/{uuid.uuid4().hex[:6]}",
        student_id=uuid.UUID(STUDENT), student_name="QA Student", adm_no="ADM-1", class_section="Class 3 - A",
        cert_type=cert_type, request_date=date(2026, 9, 1), issued_date=date(2026, 9, 2), status=status,
        approved_by="Principal", issued_document_id=document_id,
    )


def test_sheet_parent_bug_110_who_a_family_is_shown():
    assert certs.shown_to_family("issued", "bonafide", "active", False)
    assert not certs.shown_to_family("issued", "bonafide", "active", True)  # document revoked
    assert not certs.shown_to_family("revoked", "bonafide", "active", False)
    assert not certs.shown_to_family("issued", "transfer", "active", False)  # still studying here
    assert not certs.shown_to_family("verified", "migration", None, False)
    assert certs.shown_to_family("issued", "transfer", "transferred", False)


def test_sheet_parent_bug_110_parent_list_drops_revoked_and_impossible_tcs(monkeypatch):
    def row(cert_type, status="issued", revoked=False, student_status="active"):
        return NS(id=uuid.uuid4(), certificate_no="C-1", cert_type=cert_type, status=status,
                  request_date=date(2026, 9, 1), issued_date=date(2026, 9, 2), student_name="QA Student",
                  adm_no="ADM-1", class_section="Class 3 - A",
                  revoked_at=datetime.now(UTC) if revoked else None, student_status=student_status)

    rows = [row("bonafide"), row("character", revoked=True), row("transfer"), row("study", status="pending")]

    class Db:
        async def execute(self, stmt, params=None):
            assert "issued_documents" in str(stmt)
            return _Rows(rows)

    async def owned(db, principal, child_id):
        return NS(id=uuid.UUID(STUDENT))

    monkeypatch.setattr(people, "_owned_child", owned)
    out = asyncio.run(people.child_certificates(STUDENT, requests=True, principal=None, db=Db()))
    assert [c["cert_type"] for c in out] == ["bonafide", "study"]


def test_sheet_parent_bug_110_student_list_drops_them_too():
    keep, gone_doc, tc = _cert(), _cert("character"), _cert("transfer")

    class Db:
        async def execute(self, stmt, params=None):
            return _Rows([(keep, None, "active"), (gone_doc, datetime.now(UTC), "active"), (tc, None, "active")])

    out = asyncio.run(certs._certificates_for(Db(), uuid.UUID(STUDENT)))
    assert [c.cert_type for c in out] == ["bonafide"]


def test_sheet_parent_bug_110_a_tc_link_for_a_child_still_here_is_not_found():
    class Db:
        async def scalar(self, stmt):
            return "active"

        async def execute(self, *a, **k):
            raise AssertionError("must refuse before reading the document")

    with pytest.raises(NotFoundError):
        asyncio.run(certs.family_copy(Db(), _cert("transfer")))


class _RevokeDb:
    def __init__(self, doc):
        self.doc, self.commits = doc, 0

    async def execute(self, *a, **k):
        return _Rows(scalar=self.doc)

    async def flush(self):
        pass

    async def refresh(self, row):
        pass

    async def commit(self):
        self.commits += 1


def _repo_with(monkeypatch, row):
    class Repo:
        def __init__(self, db):
            pass

        async def get(self, _id):
            return row

    monkeypatch.setattr(certs, "CertificateRepository", Repo)


def test_sheet_parent_bug_110_principal_revokes_an_issued_certificate(monkeypatch):
    doc = IssuedDocument(id=uuid.uuid4(), school_id=SCHOOL, doc_type="bonafide", document_no="C-1",
                         rendered_html="<p/>", verify_token="t" * 43, issued_on=date(2026, 9, 2))
    row = _cert(document_id=doc.id)
    _repo_with(monkeypatch, row)
    audits = []

    async def audit(db, **k):
        audits.append(k)

    monkeypatch.setattr(certs, "record_audit", audit)
    db = _RevokeDb(doc)
    principal = Principal(user_id=str(uuid.uuid4()), school_id=str(SCHOOL), email="p@school.example")
    out = asyncio.run(certs.revoke_certificate(str(row.id), DocumentRevokeIn(reason="Issued in error"), principal, db))
    assert out.status == "revoked" and db.commits == 1
    assert doc.revoked_at is not None and doc.revoke_reason == "Issued in error"
    assert audits and audits[0]["action"] == "certificate.revoke"


def test_sheet_parent_bug_110_only_an_issued_certificate_can_be_revoked(monkeypatch):
    _repo_with(monkeypatch, _cert(status="pending"))
    principal = Principal(user_id=str(uuid.uuid4()), school_id=str(SCHOOL), email="p@school.example")
    with pytest.raises(ValidationError):
        asyncio.run(certs.revoke_certificate("x", DocumentRevokeIn(reason="Wrong"), principal, _RevokeDb(None)))


def test_sheet_parent_bug_110_a_revoked_certificate_cannot_be_flipped_back(monkeypatch):
    _repo_with(monkeypatch, _cert(status="revoked"))
    principal = Principal(user_id=str(uuid.uuid4()), school_id=str(SCHOOL), email="p@school.example")
    with pytest.raises(ValidationError):
        asyncio.run(certs.update_certificate("x", CertificateUpdate(status="issued"), principal, _RevokeDb(None)))

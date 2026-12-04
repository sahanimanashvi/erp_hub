"""Security regressions: who may read and change formal exams.

* Admit cards (GET /exams/{id}/hall-tickets) were LMS_READ, which parents and
  students hold, and returned the whole cohort: names, photos, fathers' names,
  roll and admission numbers. GET /exams listed every exam id to a family.
* Results were published and withdrawn with LMS_MANAGE (every teacher), with no
  scope, by POST /exams/publish or a result_status PATCH; grading schemes were
  written with LMS_MANAGE too. Both now need ERP_MANAGE, and withdrawing a
  published result is audited.
* Exam attendance (absent clears the mark) took any pupil on any paper.
* The datesheet save, schedule withdrawal and the exam PATCH had no section
  scope, unlike delete and publish.

No database: the handlers run against a stand-in session, with the scope
lookups replaced, as in test_security_teacher_scope_reads_and_deletes.py.
"""
from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.exam_papers as ep  # noqa: E402
import app.api.routes.exams as exams  # noqa: E402
from app.schemas import ExamAttendanceIn, ExamAttendanceSave, ExamPaperIn, ExamUpdate  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
MINE, OTHER = str(uuid.uuid4()), str(uuid.uuid4())


class _Result:
    def __init__(self, rows=()):
        self._rows = list(rows)

    def all(self):
        return self._rows

    def scalars(self):
        return iter(self._rows)

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None

    def __iter__(self):
        return iter(self._rows)


class _DB:
    """Every read answers empty; records the statements it was handed."""

    def __init__(self):
        self.statements: list = []
        self.added: list = []
        self.commits = 0

    async def execute(self, stmt, *a, **k):
        self.statements.append(stmt)
        return _Result()

    async def scalar(self, stmt, *a, **k):
        self.statements.append(stmt)
        return 0

    async def flush(self):
        pass

    async def refresh(self, row):
        pass

    async def commit(self):
        self.commits += 1


def _who(role):
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role)


def _route_deps(router, path, method):
    route = next(r for r in router.routes if r.path == path and method in r.methods)
    return [d.call for d in route.dependant.dependencies]


def _exam(section=OTHER, **kw):
    base = dict(id=uuid.uuid4(), name="Half Yearly", section_id=uuid.UUID(section) if section else None,
                class_id=None, result_status="not_published", schedule_published_at=None,
                marks_locked_at=None, start_date=None, end_date=None, academic_year_id=None)
    base.update(kw)
    return SimpleNamespace(**base)


@pytest.fixture
def teaches_mine(monkeypatch):
    """A teacher who teaches MINE; everyone else is unscoped."""
    async def mine(principal, db):
        return {MINE} if principal.role is Role.TEACHER else None

    monkeypatch.setattr("skolar_common.teacher_scope.my_section_ids", mine)
    monkeypatch.setattr(ep, "my_section_ids", mine, raising=False)


# ---- admit cards and the family's view of exams ----------------------------

def test_admit_cards_are_for_staff_only() -> None:
    deps = _route_deps(ep.router, "/api/erp/exams/{exam_id}/hall-tickets", "GET")
    assert ep._staff_students in deps and ep._view not in deps
    for family in (Role.PARENT, Role.STUDENT):
        with pytest.raises(ForbiddenError):
            asyncio.run(ep._staff_students(principal=_who(family)))
    asyncio.run(ep._staff_students(principal=_who(Role.PRINCIPAL)))


def test_a_teacher_prints_admit_cards_for_their_own_sections_only(monkeypatch, teaches_mine) -> None:
    pupils = [SimpleNamespace(id=uuid.uuid4(), section_id=uuid.UUID(s)) for s in (MINE, OTHER)]

    async def exam_or_404(db, exam_id):
        return _exam(section=None, class_id=uuid.uuid4())

    async def roster(db, exam):
        return pupils

    async def ticket(db, exam, student):
        return student.id

    monkeypatch.setattr(ep, "_exam_or_404", exam_or_404)
    monkeypatch.setattr(ep, "_roster", roster)
    monkeypatch.setattr(ep, "_hall_ticket", ticket)
    assert asyncio.run(ep.hall_tickets("x", _who(Role.TEACHER), _DB())) == [pupils[0].id]
    assert asyncio.run(ep.hall_tickets("x", _who(Role.PRINCIPAL), _DB())) == [p.id for p in pupils]


def _where(stmt) -> str:
    """The part of an exam query after FROM: its filters, not its column list."""
    return str(stmt).split("FROM erp_exams", 1)[1]


def _list(principal, db):
    pg = PaginationParams(limit=50, offset=0)
    return asyncio.run(exams.list_exams(
        pg=pg, section_id=None, class_id=None, class_year_detail_id=None, academic_year_id=None,
        exam_type=None, exam_term=None, result_status=None, q=None, principal=principal, db=db,
    ))


def test_a_parent_lists_only_their_childs_published_exams(monkeypatch) -> None:
    async def family(db, principal):
        return {MINE}

    monkeypatch.setattr(ep, "family_section_ids", family)
    db = _DB()
    _list(_who(Role.PARENT), db)
    sql = _where(db.statements[0])
    assert "schedule_published_at" in sql and "is_enabled" in sql and "section_id" in sql


def test_a_family_login_with_no_children_lists_nothing(monkeypatch) -> None:
    async def family(db, principal):
        return set()

    monkeypatch.setattr(ep, "family_section_ids", family)
    db = _DB()
    _list(_who(Role.STUDENT), db)
    assert "false" in _where(db.statements[0]).lower()


def test_staff_listing_is_unchanged() -> None:
    db = _DB()
    _list(_who(Role.TEACHER), db)
    assert "WHERE" not in _where(db.statements[0])


def test_a_family_cannot_open_another_classs_datesheet(monkeypatch) -> None:
    async def family(db, principal):
        return {MINE}

    monkeypatch.setattr(ep, "family_section_ids", family)
    with pytest.raises(ep.NotFoundError):
        asyncio.run(ep.list_papers(str(uuid.uuid4()), _who(Role.PARENT), _DB()))


# ---- results and grading schemes -------------------------------------------

def test_publishing_results_needs_erp_manage() -> None:
    assert exams._publish in _route_deps(exams.router, "/api/erp/exams/publish", "POST")
    with pytest.raises(ForbiddenError):
        asyncio.run(exams._publish(principal=_who(Role.TEACHER)))
    asyncio.run(exams._publish(principal=_who(Role.PRINCIPAL)))


def _patch_exam(monkeypatch, row):
    class _Repo:
        def __init__(self, db):
            pass

        async def get(self, exam_id):
            return row

        async def update(self, r, **kw):
            for k, v in kw.items():
                setattr(r, k, v)

    monkeypatch.setattr(exams, "ExamRepository", _Repo)
    # The row is a stand-in, not an ORM object: hand it back as it is.
    monkeypatch.setattr(exams, "_ser", lambda r: r)
    monkeypatch.setattr(exams, "ExamOut", SimpleNamespace(model_validate=lambda r: r))


def test_a_teacher_cannot_publish_results_by_patch(monkeypatch, teaches_mine) -> None:
    row = _exam(section=MINE)
    _patch_exam(monkeypatch, row)
    with pytest.raises(ForbiddenError):
        asyncio.run(exams.update_exam(str(row.id), ExamUpdate(result_status="published"),
                                      _who(Role.TEACHER), _DB()))
    assert row.result_status == "not_published"


def test_withdrawing_published_results_is_audited(monkeypatch) -> None:
    row = _exam(section=MINE, result_status="published")
    _patch_exam(monkeypatch, row)
    seen: list = []

    async def audit(db, **kw):
        seen.append(kw)

    monkeypatch.setattr(exams, "record_audit", audit)
    asyncio.run(exams.update_exam(str(row.id), ExamUpdate(result_status="not_published"),
                                  _who(Role.PRINCIPAL), _DB()))
    assert row.result_status == "not_published"
    assert [a["action"] for a in seen] == ["exam.results_unpublished"]


@pytest.mark.parametrize("path,method", [("", "POST"), ("/{scheme_id}", "PATCH"), ("/{scheme_id}", "DELETE")])
def test_grading_scheme_writes_need_erp_manage(path, method) -> None:
    deps = _route_deps(ep.scheme_router, f"/api/erp/grading-schemes{path}", method)
    assert ep._scheme_edit in deps and ep._edit not in deps
    with pytest.raises(ForbiddenError):
        asyncio.run(ep._scheme_edit(principal=_who(Role.TEACHER)))


# ---- exam attendance --------------------------------------------------------

def test_a_teacher_cannot_mark_another_sections_candidate_absent(monkeypatch) -> None:
    paper = SimpleNamespace(id=uuid.uuid4(), subject_id=uuid.uuid4(), subject_name="Maths")
    theirs = SimpleNamespace(id=uuid.uuid4(), section_id=uuid.UUID(OTHER))

    async def exam_or_404(db, exam_id):
        return _exam(section=None, class_id=uuid.uuid4())

    async def papers(db, exam_id):
        return [paper]

    async def roster(db, exam):
        return [theirs]

    async def marking(db, principal, subject_id):
        return {MINE}

    created: list = []

    class _Marks:
        def __init__(self, db):
            pass

        async def create(self, **kw):
            created.append(kw)

    monkeypatch.setattr(ep, "_exam_or_404", exam_or_404)
    monkeypatch.setattr(ep, "_papers", papers)
    monkeypatch.setattr(ep, "_roster", roster)
    monkeypatch.setattr(ep, "marking_sections", marking)
    monkeypatch.setattr(ep, "ExamMarkRepository", _Marks)
    body = ExamAttendanceSave(entries=[ExamAttendanceIn(
        paper_id=str(paper.id), student_id=str(theirs.id), status="absent")])
    db = _DB()
    with pytest.raises(ForbiddenError):
        asyncio.run(ep.save_exam_attendance("x", body, _who(Role.TEACHER), db))
    assert created == [] and db.commits == 0


# ---- datesheet, schedule withdrawal and the exam PATCH ---------------------

def test_a_teacher_cannot_save_another_classs_datesheet(monkeypatch, teaches_mine) -> None:
    async def exam_or_404(db, exam_id):
        return _exam(section=OTHER)

    monkeypatch.setattr(ep, "_exam_or_404", exam_or_404)
    db = _DB()
    with pytest.raises(ForbiddenError):
        asyncio.run(ep.save_papers("x", [ExamPaperIn(subject_name="Maths")], _who(Role.TEACHER), db))
    assert db.commits == 0


def test_a_teacher_cannot_withdraw_another_classs_schedule(monkeypatch, teaches_mine) -> None:
    from datetime import datetime, timezone

    row = _exam(section=OTHER, schedule_published_at=datetime.now(timezone.utc))
    _patch_exam(monkeypatch, row)
    with pytest.raises(ForbiddenError):
        asyncio.run(exams.unpublish_schedule(str(row.id), _who(Role.TEACHER), _DB()))
    assert row.schedule_published_at is not None


def test_a_teacher_cannot_edit_another_classs_exam(monkeypatch, teaches_mine) -> None:
    row = _exam(section=OTHER, is_enabled=True)
    _patch_exam(monkeypatch, row)
    with pytest.raises(ForbiddenError):
        asyncio.run(exams.update_exam(str(row.id), ExamUpdate(is_enabled=False), _who(Role.TEACHER), _DB()))
    assert row.is_enabled is True


def test_a_teacher_cannot_move_their_exam_onto_another_section(monkeypatch, teaches_mine) -> None:
    row = _exam(section=MINE)
    _patch_exam(monkeypatch, row)
    with pytest.raises(ForbiddenError):
        asyncio.run(exams.update_exam(str(row.id), ExamUpdate(section_id=OTHER), _who(Role.TEACHER), _DB()))
    assert str(row.section_id) == MINE

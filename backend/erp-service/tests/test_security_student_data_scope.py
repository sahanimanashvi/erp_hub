"""Security regressions: a child's documents, dues and records stay with the
people who should see them.

* Student documents (Aadhaar, birth, caste and income certificates, parents'
  ID scans): the list, the download, the school-wide register and the
  portfolio were STUDENT_READ with no teacher scope, so every teacher and staff
  login could open any child's papers. Downloads and the register now need
  STUDENT_WRITE (the office), and every one of them is held to a teacher's own
  pupils.
* GET /students/fee-dues gave every teacher each family's dues; it now needs
  FEE_MANAGE (Promote Students, the only caller, is the principal's).
* Student records: medical and healthcare entries need STUDENT_WRITE, and a
  teacher reads behaviour and discipline only for the pupils they teach.
* The issued-document register: staff documents need HR_READ, and a teacher
  sees only documents about their own pupils.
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

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.documents as docs  # noqa: E402
import app.api.routes.student_files as sf  # noqa: E402
import app.api.routes.student_records as sr  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.exceptions import ValidationError as AppValidationError  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from skolar_common.rbac import Permission, Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
MINE, OTHER = str(uuid.uuid4()), str(uuid.uuid4())
MY_PUPIL, THEIR_PUPIL = str(uuid.uuid4()), str(uuid.uuid4())
SECTION_OF = {MY_PUPIL: MINE, THEIR_PUPIL: OTHER}


class _Result:
    def __init__(self, rows=()):
        self._rows = list(rows)

    def all(self):
        return self._rows

    def first(self):
        return self._rows[0] if self._rows else None

    def scalars(self):
        return iter(self._rows)

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None


class _DB:
    """Answers the pupil lookups teacher_scope makes and the document's owner;
    every other read is empty. Records the statements it was handed."""

    def __init__(self, document=None, doc_owner=None):
        self.document = document
        self.doc_owner = doc_owner
        self.statements: list = []

    async def execute(self, stmt, params=None, *a, **k):
        sql = str(stmt)
        self.statements.append(stmt)
        if "FROM students WHERE id = :sid" in sql:
            sec = SECTION_OF.get(str(params["sid"]))
            return _Result([SimpleNamespace(section_id=sec)] if sec else [])
        if "FROM student_documents WHERE id" in sql and self.doc_owner:
            return _Result([SimpleNamespace(student_id=self.doc_owner)])
        if "FROM issued_documents" in sql and self.document is not None:
            return _Result([self.document])
        return _Result()

    async def scalar(self, stmt, *a, **k):
        self.statements.append(stmt)
        return 0


def _who(role, *extra):
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role,
                     permissions=frozenset(extra))


def _route_deps(router, path, method):
    route = next(r for r in router.routes if r.path == path and method in r.methods)
    return [d.call for d in route.dependant.dependencies]


@pytest.fixture(autouse=True)
def teaches_mine(monkeypatch):
    """A teacher teaches MINE; everyone else is unscoped."""
    async def mine(principal, db):
        return {MINE} if principal.role is Role.TEACHER else None

    monkeypatch.setattr("skolar_common.teacher_scope.my_section_ids", mine)
    for module in (sf, sr, docs):
        monkeypatch.setattr(module, "my_section_ids", mine, raising=False)


# ---- student documents ------------------------------------------------------

def test_document_downloads_and_the_register_are_the_offices() -> None:
    for path in ("/api/erp/student-documents/{doc_id}/file", "/api/erp/student-documents/register"):
        assert sf._office in _route_deps(sf.router, path, "GET"), path
    for role in (Role.TEACHER, Role.STAFF, Role.ACCOUNTANT):
        with pytest.raises(ForbiddenError):
            asyncio.run(sf._office(principal=_who(role)))
    asyncio.run(sf._office(principal=_who(Role.PRINCIPAL)))


def test_a_teacher_cannot_list_another_classs_pupils_documents() -> None:
    with pytest.raises(ForbiddenError):
        asyncio.run(sf.list_documents(THEIR_PUPIL, False, _who(Role.TEACHER), _DB()))


def test_even_an_office_granted_teacher_downloads_only_their_pupils_files() -> None:
    granted = _who(Role.TEACHER, Permission.STUDENT_WRITE)
    db = _DB(doc_owner=THEIR_PUPIL)
    with pytest.raises(ForbiddenError):
        asyncio.run(sf.document_file(str(uuid.uuid4()), granted, db))


def test_a_teacher_cannot_pull_the_school_wide_register() -> None:
    granted = _who(Role.TEACHER, Permission.STUDENT_WRITE)
    with pytest.raises(AppValidationError):
        asyncio.run(sf.document_register("aadhaar", None, granted, _DB()))
    with pytest.raises(ForbiddenError):
        asyncio.run(sf.document_register("aadhaar", OTHER, granted, _DB()))


def test_a_teacher_cannot_open_another_classs_portfolio() -> None:
    with pytest.raises(ForbiddenError):
        asyncio.run(sf.portfolio(THEIR_PUPIL, _who(Role.TEACHER), _DB()))


def test_fee_dues_need_fee_manage() -> None:
    assert sf._fees in _route_deps(sf.router, "/api/erp/students/fee-dues", "GET")
    with pytest.raises(ForbiddenError):
        asyncio.run(sf._fees(principal=_who(Role.TEACHER)))
    asyncio.run(sf._fees(principal=_who(Role.ACCOUNTANT)))


# ---- student records ----------------------------------------------------------

@pytest.mark.parametrize("kind", ["medical", "healthcare"])
@pytest.mark.parametrize("role", [Role.TEACHER, Role.STAFF, Role.ACCOUNTANT])
def test_health_records_need_student_write(kind, role) -> None:
    with pytest.raises(ForbiddenError):
        asyncio.run(sr.list_records(kind=kind, student_id=MY_PUPIL, principal=_who(role), db=_DB()))


def test_the_health_office_reads_health_records() -> None:
    nurse = _who(Role.STAFF, Permission.STUDENT_READ, Permission.STUDENT_WRITE)
    assert asyncio.run(sr.list_records(kind="medical", student_id=None, principal=nurse, db=_DB())) == []


def test_a_teacher_cannot_read_another_classs_discipline_notes() -> None:
    with pytest.raises(ForbiddenError):
        asyncio.run(sr.list_records(kind="discipline", student_id=THEIR_PUPIL,
                                    principal=_who(Role.TEACHER), db=_DB()))


def test_a_teachers_school_wide_list_is_their_sections_only() -> None:
    db = _DB()
    asyncio.run(sr.list_records(kind="behaviour", student_id=None, principal=_who(Role.TEACHER), db=db))
    assert "students.section_id IN" in str(db.statements[-1])


# ---- issued documents ------------------------------------------------------------

def _issued(subject_type, subject_id):
    return SimpleNamespace(
        id=uuid.uuid4(), doc_type="experience_letter", document_no="EXP/1", template_id=None,
        template_version=1, subject_type=subject_type, subject_id=uuid.UUID(subject_id),
        subject_name="Someone", verify_token="t" * 43, issued_by_name=None, issued_on=date(2026, 8, 1),
        revoked_at=None, revoke_reason=None, rendered_html="<p></p>", data={}, created_at=None,
    )


def test_staff_documents_need_hr_read() -> None:
    row = _issued("staff", str(uuid.uuid4()))
    for role in (Role.STAFF, Role.TEACHER, Role.ACCOUNTANT):
        with pytest.raises(ForbiddenError):
            asyncio.run(docs.read_issued(str(row.id), _who(role), _DB(document=row)))


def test_a_teacher_cannot_open_another_classs_certificate() -> None:
    row = _issued("student", THEIR_PUPIL)
    with pytest.raises(ForbiddenError):
        asyncio.run(docs.read_issued(str(row.id), _who(Role.TEACHER), _DB(document=row)))


def test_the_register_is_filtered_for_who_is_asking() -> None:
    pg = PaginationParams(limit=50, offset=0)
    db = _DB()
    asyncio.run(docs.list_issued(pg, None, None, _who(Role.TEACHER), db))
    sql = str(db.statements[0])
    assert "subject_type" in sql and "students.section_id IN" in sql

    db = _DB()
    asyncio.run(docs.list_issued(pg, None, None, _who(Role.STAFF), db))
    sql = str(db.statements[0])
    assert "subject_type !=" in sql and "students" not in sql

    db = _DB()
    asyncio.run(docs.list_issued(pg, None, None, _who(Role.PRINCIPAL), db))
    assert "WHERE" not in str(db.statements[0])

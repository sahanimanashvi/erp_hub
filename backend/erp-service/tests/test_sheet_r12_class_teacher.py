"""Principal BUG-004 (TEST 1, re-test 30 Nov): a teacher is class teacher of one section.

"Only one teacher can be assigned as a class teacher at a time" - the tester:
"if a teacher is selected as a class teacher then it should not appear for
another class". Creating or editing a section now refuses (409, naming the
other section) a class teacher who already has another section in the same
session. Only a new or changed class teacher is checked, so a section saved
before the rule with a shared teacher can still be edited otherwise. The rule is
about the main class teacher: a co-class teacher elsewhere does not count.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ConflictError  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402

from app.api.routes import academics  # noqa: E402
from app.api.routes.academics import class_teacher_elsewhere_query, create_section, update_section  # noqa: E402
from app.schemas import SectionCreate, SectionUpdate  # noqa: E402

ASHA, RAVI, YEAR = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()


class _Result:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value

    def first(self):
        return self.value


class _Db:
    """Answers the session lookup, then the other-section lookup, and records each query."""

    def __init__(self, clash=None):
        self.clash = clash
        self.queries: list = []

    async def execute(self, q):
        self.queries.append(q)
        return _Result(YEAR if len(self.queries) == 1 else self.clash)

    async def flush(self):
        pass

    async def refresh(self, _row):
        pass


class _Repo:
    row = None
    created: dict | None = None

    def __init__(self, _db):
        pass

    async def get(self, _id):
        return _Repo.row

    async def create(self, **kw):
        _Repo.created = kw
        return NS(id=uuid.uuid4(), **{k: v for k, v in kw.items() if k != "school_id"})


def _setup(monkeypatch, row=None):
    _Repo.row, _Repo.created = row, None
    monkeypatch.setattr(academics, "SectionRepository", _Repo)
    monkeypatch.setattr(academics, "active_school_id", lambda _p: uuid.uuid4())
    monkeypatch.setattr(
        academics, "_ser", lambda r: {k: (str(v) if isinstance(v, uuid.UUID) else v) for k, v in vars(r).items()}
    )


def _section(teacher=None, co=None):
    return NS(id=uuid.uuid4(), class_id=uuid.uuid4(), name="B", capacity=40, class_teacher_id=teacher, assistant_teacher_id=co)


TAKEN = ("Asha", "Rao", "Class 5", "A")


def test_sheet_r12_class_teacher_of_another_section_is_refused_on_edit(monkeypatch) -> None:
    row = _section()
    _setup(monkeypatch, row)
    with pytest.raises(ConflictError) as e:
        asyncio.run(update_section(str(row.id), SectionUpdate(class_teacher_id=str(ASHA)), NS(), _Db(TAKEN)))
    assert "Asha Rao is already the class teacher of Class 5-A" in str(e.value.message)
    assert row.class_teacher_id is None


def test_sheet_r12_class_teacher_of_another_section_is_refused_on_create(monkeypatch) -> None:
    _setup(monkeypatch)
    body = SectionCreate(class_id=str(uuid.uuid4()), name="B", class_teacher_id=str(ASHA))
    with pytest.raises(ConflictError):
        asyncio.run(create_section(body, NS(), _Db(TAKEN)))
    assert _Repo.created is None


def test_a_free_teacher_is_saved(monkeypatch) -> None:
    row = _section()
    _setup(monkeypatch, row)
    db = _Db(None)
    asyncio.run(update_section(str(row.id), SectionUpdate(class_teacher_id=str(RAVI)), NS(), db))
    assert str(row.class_teacher_id) == str(RAVI)
    assert len(db.queries) == 2

    _setup(monkeypatch)
    asyncio.run(create_section(SectionCreate(class_id=str(uuid.uuid4()), name="C", class_teacher_id=str(RAVI)), NS(), _Db(None)))
    assert _Repo.created["class_teacher_id"] == str(RAVI)


def test_sheet_r12_unchanged_teacher_is_not_rechecked(monkeypatch) -> None:
    """A section that already shares its teacher (saved before the rule) still saves its name."""
    row = _section(teacher=ASHA)
    _setup(monkeypatch, row)
    db = _Db(TAKEN)
    asyncio.run(update_section(str(row.id), SectionUpdate(name="B2", class_teacher_id=str(ASHA).upper()), NS(), db))
    assert row.name == "B2"
    assert db.queries == []


def test_clearing_or_not_sending_the_class_teacher_skips_the_check(monkeypatch) -> None:
    row = _section(teacher=ASHA)
    _setup(monkeypatch, row)
    db = _Db(TAKEN)
    asyncio.run(update_section(str(row.id), SectionUpdate(assistant_teacher_id=str(RAVI)), NS(), db))
    asyncio.run(update_section(str(row.id), SectionUpdate(class_teacher_id=None), NS(), db))
    assert db.queries == [] and row.class_teacher_id is None

    _setup(monkeypatch)
    db = _Db(TAKEN)
    asyncio.run(create_section(SectionCreate(class_id=str(uuid.uuid4()), name="D"), NS(), db))
    assert db.queries == []


def _sql(q) -> str:
    return str(q.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})).replace("\n", " ")


def test_sheet_r12_lookup_is_main_class_teacher_same_session_other_section() -> None:
    me = uuid.uuid4()
    sql = _sql(class_teacher_elsewhere_query(ASHA, YEAR, me))
    assert f"sections.class_teacher_id = '{ASHA}'" in sql
    assert "assistant_teacher_id" not in sql  # a co-class teacher elsewhere does not count
    assert f"sections.id != '{me}'" in sql
    # Same session; a class with no session shows under every session, so it counts too.
    assert "academic_year_id IS NULL OR" in sql and f"academic_year_id = '{YEAR}'" in sql
    # A class with no session of its own is checked against every section.
    assert "academic_year_id" not in _sql(class_teacher_elsewhere_query(ASHA, None, None))

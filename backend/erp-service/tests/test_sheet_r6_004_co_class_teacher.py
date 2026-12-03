"""Principal BUG-004 (re-test): only one teacher could be a section's class teacher.

A section now takes a co-class teacher beside its class teacher, stored in the
sections.assistant_teacher_id column that migration 0051 added and nothing used
(no new migration). The co-class teacher is a different person, only beside a
class teacher, and counts as a class teacher of the section in the teacher scope,
so they keep its daily register too.
"""

from __future__ import annotations

import asyncio
import inspect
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

from skolar_common import teacher_scope  # noqa: E402
from skolar_common.exceptions import ValidationError  # noqa: E402

from app.api.routes import academics  # noqa: E402
from app.api.routes.academics import co_class_teacher_problem, update_section  # noqa: E402
from app.schemas import SectionCreate, SectionOut, SectionUpdate  # noqa: E402

A, B = str(uuid.uuid4()), str(uuid.uuid4())


def test_sheet_r6_004_two_different_teachers_can_share_a_section() -> None:
    assert co_class_teacher_problem(A, B) is None
    assert co_class_teacher_problem(A, None) is None
    assert co_class_teacher_problem(None, None) is None


def test_the_same_teacher_twice_is_refused() -> None:
    assert "different teacher" in (co_class_teacher_problem(A, A) or "")


def test_a_co_class_teacher_needs_a_class_teacher() -> None:
    assert "class teacher first" in (co_class_teacher_problem(None, B) or "")


def test_sheet_r6_004_the_api_takes_and_returns_the_second_teacher() -> None:
    assert SectionCreate(class_id=A, name="A", class_teacher_id=A, assistant_teacher_id=B).assistant_teacher_id == B
    assert "assistant_teacher_id" in SectionUpdate(assistant_teacher_id=B).model_dump(exclude_unset=True)
    out = SectionOut(id=A, class_id=B, name="A", capacity=40, class_teacher_id=A, assistant_teacher_id=B)
    assert out.assistant_teacher_id == B


class _Repo:
    row = None

    def __init__(self, _db):
        pass

    async def get(self, _id):
        return _Repo.row


class _Db:
    async def flush(self):
        pass

    async def refresh(self, _row):
        pass


def _section(**kw):
    base = dict(id=uuid.uuid4(), class_id=uuid.uuid4(), name="A", capacity=40, class_teacher_id=A, assistant_teacher_id=None)
    base.update(kw)
    return NS(**base)


def _patch(row, body, monkeypatch):
    _Repo.row = row
    monkeypatch.setattr(academics, "SectionRepository", _Repo)
    monkeypatch.setattr(academics, "_ser", lambda r: {k: (str(v) if isinstance(v, uuid.UUID) else v) for k, v in vars(r).items()})
    return asyncio.run(update_section(str(row.id), body, NS(), _Db()))


def test_sheet_r6_004_saving_a_co_class_teacher_keeps_the_class_teacher(monkeypatch) -> None:
    row = _section()
    out = _patch(row, SectionUpdate(assistant_teacher_id=B), monkeypatch)
    assert (row.class_teacher_id, row.assistant_teacher_id) == (A, B)
    assert out.assistant_teacher_id == B


def test_the_class_teacher_as_co_class_teacher_is_refused_on_save(monkeypatch) -> None:
    with pytest.raises(ValidationError):
        _patch(_section(), SectionUpdate(assistant_teacher_id=A), monkeypatch)


def test_clearing_the_class_teacher_clears_the_co_class_teacher(monkeypatch) -> None:
    row = _section(assistant_teacher_id=B)
    _patch(row, SectionUpdate(class_teacher_id=None), monkeypatch)
    assert (row.class_teacher_id, row.assistant_teacher_id) == (None, None)


def test_sheet_r6_004_a_co_class_teacher_counts_as_class_teacher_in_the_scope() -> None:
    both = inspect.getsource(teacher_scope.my_class_teacher_section_ids)
    assert "class_teacher_id = :s OR assistant_teacher_id = :s" in both
    assert "class_teacher_id = :s OR assistant_teacher_id = :s" in inspect.getsource(teacher_scope.my_section_ids)

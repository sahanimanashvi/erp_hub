"""Parent BUG-024 to BUG-026: a parent can open their child's class material, a
class is not given one file twice, and each file names its subject."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import course_materials as cm  # noqa: E402
from app.schemas import CourseMaterialOut  # noqa: E402

SEC = str(uuid.uuid4())


class _Res:
    def __init__(self, items):
        self.items = items

    def scalar_one_or_none(self):
        return self.items[0] if self.items else None

    def scalars(self):
        return self.items


class _DB:
    """First query: the student behind the token (none: a parent). Second: the
    sections of the parent's children."""

    def __init__(self, *results):
        self.results = list(results)

    async def execute(self, *_a, **_k):
        return _Res(self.results.pop(0))


def test_a_parent_may_open_their_childs_class_material():
    p = SimpleNamespace(user_id=uuid.uuid4())
    assert asyncio.run(cm._readable_sections(_DB([], [SEC]), p)) == {SEC}


def test_one_file_once_per_class():
    old = [SimpleNamespace(file_name="chapter-1-notes.txt", file_data="QUJD", title="Chapter 1")]
    assert "Chapter 1" in cm.same_file_problem(old, "Chapter-1-Notes.txt", "QUJD")
    assert cm.same_file_problem(old, "chapter-1-notes.txt", "WFla") is None  # new content


def test_material_carries_its_subject_name():
    assert "subject_name" in CourseMaterialOut.model_fields


def test_only_the_uploader_or_the_principal_may_change_a_file():
    """Student BUG-003 follow-up: who may set or change the class a file is shared with."""
    import pytest
    from skolar_common.exceptions import ForbiddenError
    from skolar_common.rbac import Role

    me, other = uuid.uuid4(), uuid.uuid4()
    row = SimpleNamespace(uploaded_by=me)
    asyncio.run(cm._assert_mine(row, SimpleNamespace(user_id=me, role=Role.TEACHER, role_key="teacher"), None))
    asyncio.run(cm._assert_mine(row, SimpleNamespace(user_id=other, role=Role.PRINCIPAL, role_key="principal"), None))
    for role in (Role.TEACHER, Role.ACCOUNTANT):
        with pytest.raises(ForbiddenError):
            asyncio.run(cm._assert_mine(row, SimpleNamespace(user_id=other, role=role, role_key=role.value), None))


def test_a_teacher_files_notes_only_under_their_own_subjects(monkeypatch):
    """Teacher BUG-002."""
    import pytest
    from skolar_common.exceptions import ForbiddenError
    from skolar_common.rbac import Role

    async def staff(*_a, **_k):
        return "staff-1"

    class _R:
        def __init__(self, row):
            self.row = row

        def first(self):
            return self.row

    class _DB:
        def __init__(self, row):
            self.row = row

        async def execute(self, *_a, **_k):
            return _R(self.row)

    monkeypatch.setattr(cm, "my_staff_id", staff)
    teacher = SimpleNamespace(user_id=uuid.uuid4(), role=Role.TEACHER, role_key="teacher")
    asyncio.run(cm.assert_teaches_subject(_DB((1,)), teacher, "sec", "maths"))
    with pytest.raises(ForbiddenError):
        asyncio.run(cm.assert_teaches_subject(_DB(None), teacher, "sec", "science"))
    principal = SimpleNamespace(user_id=uuid.uuid4(), role=Role.PRINCIPAL, role_key="principal")
    asyncio.run(cm.assert_teaches_subject(_DB(None), principal, "sec", "science"))

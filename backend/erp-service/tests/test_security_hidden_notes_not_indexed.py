"""Security regression: a note hidden from the class stays out of the AI index.

A teacher's note was sent to the AI service whether or not it was shared with
the class. The index is one store: the students' tutor retrieves from it with
no visibility filter, so a note the teacher kept back (an answer key, a
draft test) could be read back to the class by the tutor. Only a shared note
is indexed now, hiding one takes it back out, and "Send to AI" refuses a
hidden one.
"""

from __future__ import annotations

import asyncio
import base64
import os
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi import BackgroundTasks

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ValidationError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

from app.api.routes import course_materials as cm  # noqa: E402
from app.models import CourseMaterial  # noqa: E402
from app.schemas import CourseMaterialCreate, CourseMaterialUpdate  # noqa: E402

SCHOOL = str(uuid.uuid4())
SECTION = str(uuid.uuid4())
TEACHER = Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.TEACHER)
DATA = base64.b64encode(b"Answer key: 1-b 2-c").decode()


def _row(*, shown: bool, ai_status: str | None) -> CourseMaterial:
    return CourseMaterial(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), section_id=uuid.UUID(SECTION),
        subject_id=None, title="Test 3 answers", file_name="answers.txt",
        file_type="text/plain", file_size=20, file_data=DATA, category="note",
        uploaded_by=uuid.UUID(TEACHER.user_id), visible_to_students=shown,
        description=None, ai_status=ai_status, ai_error=None, created_at=datetime.now(UTC),
    )


class _Res:
    def scalars(self):
        return []


class _Db:
    async def execute(self, *_a, **_k):
        return _Res()

    async def flush(self):
        pass

    async def refresh(self, _row):
        pass

    async def commit(self):
        pass


@pytest.fixture
def wired(monkeypatch):
    async def ok(*_a, **_k):
        return None

    monkeypatch.setattr(cm, "assert_section_in_scope", ok)
    monkeypatch.setattr(cm, "assert_teaches_subject", ok)
    monkeypatch.setattr(cm, "_assert_mine", ok)
    monkeypatch.setattr(cm, "store_upload", lambda **kw: kw["raw_b64"])
    monkeypatch.setattr(cm, "session_factory", lambda: None)
    monkeypatch.setattr(cm, "get_settings", lambda: None)

    holder: dict = {}

    class _Repo:
        def __init__(self, _db):
            pass

        async def create(self, **kw):
            holder["row"] = CourseMaterial(id=uuid.uuid4(), created_at=datetime.now(UTC), **kw)
            return holder["row"]

        async def get(self, _id):
            return holder["row"]

    monkeypatch.setattr(cm, "CourseMaterialRepository", _Repo)
    return holder


def _task_names(bg: BackgroundTasks) -> list[str]:
    return [t.func.__name__ for t in bg.tasks]


def _upload(shown: bool) -> tuple[BackgroundTasks, object]:
    bg = BackgroundTasks()
    body = CourseMaterialCreate(section_id=SECTION, title="Test 3 answers", file_name="answers.txt",
                                file_type="text/plain", file_data=DATA, category="note",
                                visible_to_students=shown)
    out = asyncio.run(cm.create_material(body, bg, principal=TEACHER, db=_Db()))
    return bg, out


def test_a_hidden_note_is_not_sent_to_the_ai(wired):
    bg, out = _upload(shown=False)
    assert _task_names(bg) == [] and out.ai_status is None


def test_a_shared_note_still_is(wired):
    bg, out = _upload(shown=True)
    assert _task_names(bg) == ["index_note"] and out.ai_status == "pending"


def test_hiding_a_note_takes_it_out_of_the_index(wired):
    wired["row"] = _row(shown=True, ai_status="indexed")
    bg = BackgroundTasks()
    out = asyncio.run(cm.update_material("m", CourseMaterialUpdate(visible_to_students=False), bg,
                                         principal=TEACHER, db=_Db()))
    assert _task_names(bg) == ["forget_note"] and out.ai_status is None


def test_sharing_a_hidden_note_sends_it(wired):
    wired["row"] = _row(shown=False, ai_status=None)
    bg = BackgroundTasks()
    out = asyncio.run(cm.update_material("m", CourseMaterialUpdate(visible_to_students=True), bg,
                                         principal=TEACHER, db=_Db()))
    assert _task_names(bg) == ["index_note"] and out.ai_status == "pending"


def test_renaming_a_hidden_note_does_not_send_it(wired):
    wired["row"] = _row(shown=False, ai_status=None)
    bg = BackgroundTasks()
    asyncio.run(cm.update_material("m", CourseMaterialUpdate(title="Renamed"), bg,
                                   principal=TEACHER, db=_Db()))
    assert _task_names(bg) == []


def test_send_to_ai_refuses_a_hidden_note(wired):
    wired["row"] = _row(shown=False, ai_status=None)
    with pytest.raises(ValidationError, match="isn't shared with the class"):
        asyncio.run(cm.reindex_material("m", BackgroundTasks(), principal=TEACHER, db=_Db()))

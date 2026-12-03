"""PP-012: a "Results published" notice opens the marks, not the exam timetable.

P1's bell entry "Results published: QA PP-098 Class-wide" opened /parent/exams
instead of /parent/grades: publishing results and scheduling an exam both rang the
bell with kind "exam", and every portal's bell maps "exam" to its Exams page and
"result" to Grades (Gradebook for staff).
"""

from __future__ import annotations

import asyncio
import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import exams  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402


def _rang(monkeypatch, kind):
    sent = []

    async def recipients(_db, _section):
        return ["parent-1"]

    async def notify(_db, **kw):
        sent.append(kw)

    monkeypatch.setattr(exams, "recipients_of_section", recipients)
    monkeypatch.setattr(exams, "notify_users", notify)
    monkeypatch.setattr(exams, "active_school_id", lambda _p: "school-1")
    row = SimpleNamespace(id=uuid.uuid4(), name="QA PP-098 Class-wide", section_id=uuid.uuid4(),
                          class_id=None, start_date=None, end_date=None)
    who = Principal(user_id=str(uuid.uuid4()), school_id="school-1", role=Role.PRINCIPAL)
    asyncio.run(exams._announce(None, who, row, kind=kind))
    return sent[0]


def test_pp_012_results_published_rings_as_a_result(monkeypatch):
    n = _rang(monkeypatch, "published")
    assert n["kind"] == "result" and n["title"] == "Results published: QA PP-098 Class-wide"


@pytest.mark.parametrize("kind", ["scheduled", "schedule"])
def test_pp_012_an_exam_being_scheduled_still_rings_as_an_exam(monkeypatch, kind):
    assert _rang(monkeypatch, kind)["kind"] == "exam"

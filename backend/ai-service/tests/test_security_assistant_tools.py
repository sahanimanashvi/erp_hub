"""Security regression: what the portal assistant's tools read and send.

* ``announcements`` (every persona) and the ``notices`` lookup read the six or
  ten newest notices in the school with no audience or display-window filter,
  so a student or parent was read staff-only notices and notices scheduled for
  later. They now filter as comm-service's notice board does.
* ``find_student`` sits in the teacher persona, which the accountant, HR and
  every staff member also ask as, and read any pupil's attendance for all of
  them. It now needs STUDENT_READ, and a teacher finds only their own pupils.
* ``post_announcement`` left notify_users' ``email_sms`` at its default, True,
  so one chat turn e-mailed and texted the whole school; and stored the model's
  text with no cleaning, where comm-service cleans every notice body.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from skolar_common.rbac import Principal, Role  # noqa: E402

from app import assistant  # noqa: E402

SCHOOL = str(uuid.uuid4())


def _p(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role)


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows

    def first(self):
        return self.rows[0] if self.rows else None

    def scalar(self):
        return "ann-1"


class _Nested:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_a):
        return False


class _Db:
    """Records every statement and its parameters; answers with no rows."""

    def __init__(self):
        self.calls: list[tuple[str, dict]] = []

    async def execute(self, stmt, params=None):
        self.calls.append((str(stmt), dict(params or {})))
        return _Result([])

    def begin_nested(self):
        return _Nested()


# --- notices ------------------------------------------------------------------


@pytest.mark.parametrize("role,roles", [
    (Role.STUDENT, ["%,student,%"]),
    (Role.PARENT, ["%,parent,%"]),
    (Role.TEACHER, ["%,teacher,%", "%,staff,%"]),
    (Role.PRINCIPAL, ["%,principal,%", "%,staff,%"]),
])
def test_the_assistant_reads_only_the_notices_the_reader_may_see(role, roles):
    db = _Db()
    caller = _p(role)
    asyncio.run(assistant.announcements(db, caller))
    sql, params = db.calls[0]
    assert "audience_type = 'school'" in sql and "starts_on" in sql and "ends_on" in sql
    assert params["roles"] == roles
    assert params["every"] is False and params["me"] == caller.user_id


def test_the_super_admin_inside_a_school_sees_every_notice():
    db = _Db()
    asyncio.run(assistant.announcements(db, _p(Role.SUPERADMIN)))
    assert db.calls[0][1]["every"] is True


def test_the_notices_lookup_is_filtered_too():
    db = _Db()
    asyncio.run(assistant.erp_lookup(db, _p(Role.PRINCIPAL), topic="notices"))
    sql, params = db.calls[0]
    assert "audience_type = 'school'" in sql and params["roles"] == ["%,principal,%", "%,staff,%"]


# --- find_student ---------------------------------------------------------------


def test_hr_cannot_look_up_a_student():
    db = _Db()
    out = asyncio.run(assistant.find_student(db, _p(Role.HR), name="Asha"))
    assert "permission" in out and db.calls == []


def test_a_teacher_finds_only_pupils_in_their_own_sections(monkeypatch):
    mine = {str(uuid.uuid4()), str(uuid.uuid4())}

    async def sections(_p, _db):
        return mine

    monkeypatch.setattr(assistant, "my_section_ids", sections)
    db = _Db()
    asyncio.run(assistant.find_student(db, _p(Role.TEACHER), name="Asha"))
    sql, params = db.calls[0]
    assert "section_id = ANY" in sql and sorted(params["secs"]) == sorted(mine)


def test_a_teacher_with_no_classes_finds_nobody(monkeypatch):
    async def sections(_p, _db):
        return set()

    monkeypatch.setattr(assistant, "my_section_ids", sections)
    db = _Db()
    out = asyncio.run(assistant.find_student(db, _p(Role.TEACHER), name="Asha"))
    assert "no classes" in out and db.calls == []


def test_the_principal_and_the_office_look_up_school_wide(monkeypatch):
    async def sections(_p, _db):
        return None

    monkeypatch.setattr(assistant, "my_section_ids", sections)
    for role in (Role.PRINCIPAL, Role.ACCOUNTANT):
        db = _Db()
        asyncio.run(assistant.find_student(db, _p(role), name="Asha"))
        assert "secs" not in db.calls[0][1]


# --- post_announcement ------------------------------------------------------------


def _post(monkeypatch, **kw):
    sent: list[dict] = []

    async def members(_db, _school, role=None):
        return ["u1", "u2"]

    async def notify(_db, **k):
        sent.append(k)
        return 2

    monkeypatch.setattr(assistant, "members_of_school", members)
    monkeypatch.setattr(assistant, "notify_users", notify)
    db = _Db()
    asyncio.run(assistant.post_announcement(db, _p(Role.PRINCIPAL), title="Holiday", **kw))
    return db, sent


def test_a_posted_notice_rings_the_bell_without_emailing_or_texting(monkeypatch):
    _db, sent = _post(monkeypatch, body="School is closed on Friday.")
    assert len(sent) == 1 and sent[0]["email_sms"] is False


def test_email_and_sms_only_when_asked_for(monkeypatch):
    _db, sent = _post(monkeypatch, body="School is closed on Friday.", email_sms=True)
    assert sent[0]["email_sms"] is True


def test_the_body_is_cleaned_as_comm_service_cleans_a_notice(monkeypatch):
    body = ('<p>Closed <b>Friday</b></p><script>steal()</script>'
            '<img src="x" onerror="steal()"><a href="javascript:steal()">here</a>')
    db, sent = _post(monkeypatch, body=body)
    stored = next(params["body"] for sql, params in db.calls if "INSERT INTO announcements" in sql)
    assert stored == "<p>Closed <strong>Friday</strong></p><a>here</a>"
    assert "script" not in stored and "onerror" not in stored and "javascript" not in stored
    # The bell shows text: it gets the words, not the tags.
    assert sent[0]["body"] == "Closed Friday\nhere"

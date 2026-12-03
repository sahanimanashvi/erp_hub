"""COM-091 — a teacher can see which student wrote to them.

A student messaged their teacher; the message arrived, the bell fired, the
reply got back. But on /staff/messages the thread was listed as "SM / School
member / Conversation" and its header said the same, so a teacher with two
student threads saw two identical rows and could not tell who had written. A
parent thread opened minutes later read "QA Parent One / Parent" correctly.

The portals named the other end of a thread from the **contact list** — the
people you may START a conversation with — and a teacher's deliberately
excludes students, because that same list is the authorisation rule in
``start_conversation``. Naming is a different question from permission, so it
is answered separately now.

These tests pin both halves: that a student in one of your threads gets named,
and that nothing about who a teacher may message has changed.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import messages  # noqa: E402


class _Row:
    def __init__(self, uid, first_name, last_name, role):
        self.uid, self.first_name, self.last_name, self.role = uid, first_name, last_name, role


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows

    def first(self):
        return self._rows[0] if self._rows else None


class _Db:
    """Answers each table's query from a canned school."""

    def __init__(self, staff=(), guardians=(), students=()):
        self.staff, self.guardians, self.students = list(staff), list(guardians), list(students)
        self.asked: list[str] = []

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        self.asked.append(sql)
        ids = set((params or {}).get("ids") or [])

        def pick(rows):
            return [r for r in rows if not ids or r.uid in ids]

        if "FROM staff" in sql:
            return _Result(pick(self.staff))
        if "FROM guardians" in sql:
            return _Result(pick(self.guardians))
        if "FROM students" in sql:
            return _Result(pick(self.students))
        return _Result([])


T1 = _Row("u-t1", "QA Teacher", "One", "Teacher")
P1 = _Row("u-p1", "QA Parent", "One", "Parent")
S1 = _Row("u-s1", "QA Student", "One", "Student")
S2 = _Row("u-s2", "QA Student", "Two", "Student")


def _school():
    return _Db(staff=[T1], guardians=[P1], students=[S1, S2])


def test_com_091_a_student_in_your_thread_is_named():
    names = asyncio.run(messages._names_for(_school(), {"u-s1"}))
    assert names["u-s1"] == ("QA Student One", "Student"), (
        'the teacher saw "School member" where this name belongs'
    )


def test_com_091_two_student_threads_are_told_apart():
    names = asyncio.run(messages._names_for(_school(), {"u-s1", "u-s2"}))
    assert names["u-s1"][0] == "QA Student One"
    assert names["u-s2"][0] == "QA Student Two"
    assert names["u-s1"][0] != names["u-s2"][0], "two identical rows was the whole complaint"


def test_com_091_staff_and_parents_are_still_named_as_they_were():
    names = asyncio.run(messages._names_for(_school(), {"u-t1", "u-p1"}))
    assert names["u-t1"] == ("QA Teacher One", "Teacher")
    assert names["u-p1"] == ("QA Parent One", "Parent")


def test_com_091_nobody_to_name_asks_the_database_nothing():
    db = _school()
    assert asyncio.run(messages._names_for(db, set())) == {}
    assert db.asked == []


def test_com_091_an_unknown_id_is_simply_not_named():
    # A deleted account stays unnamed rather than breaking the list; the portal
    # falls back to "School member" for that one row, as it always did.
    names = asyncio.run(messages._names_for(_school(), {"u-ghost"}))
    assert names == {}


class _Principal:
    user_id = "u-t1"
    school_id = "school-1"


def test_com_091_naming_a_student_does_not_let_a_teacher_message_one():
    """The authorisation rule is untouched.

    ``_contacts_for`` is what ``start_conversation`` checks against, and a
    teacher's list still holds staff and parents only. Students can write to
    staff; staff still cannot open a thread with a student.
    """
    contacts = asyncio.run(messages._contacts_for(_Principal(), _school()))
    kinds = {c["kind"] for c in contacts}
    assert kinds <= {"staff", "parent"}, f"students must not appear here: {contacts}"
    assert not any(c["user_id"] in ("u-s1", "u-s2") for c in contacts)

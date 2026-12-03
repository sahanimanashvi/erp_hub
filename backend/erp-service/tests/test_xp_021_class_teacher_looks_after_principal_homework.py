"""XP-021: homework the principal sets for a class is the class teacher's to mark.

It was on no teacher's Assignments page (that list shows a teacher their own
tasks) and a student's hand-in on it rang no teacher's bell. A task set from
outside the class - no owner, or an owner who does not teach the section - is
now looked after by the section's class teacher.
"""

from __future__ import annotations

import os
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-test-secret-test-secret-00")

from app.api.routes.homework import _looked_after  # noqa: E402

SEC_5A, SEC_6A = "sec-5a", "sec-6a"
T1, T2, PRINCIPAL = "staff-t1", "staff-t2", "staff-principal"
CLASS_TEACHERS = {SEC_5A: T1}
# T2 teaches English in 5-A; T1 teaches 5-A too (as well as being its class teacher).
TEACHES = {(T2, SEC_5A), (T1, SEC_5A)}


def _task(tid: str, section: str, owner: str | None):
    return SimpleNamespace(id=tid, section_id=section, teacher_id=owner)


def test_the_principals_homework_is_the_class_teachers() -> None:
    tasks = [_task("by-principal", SEC_5A, PRINCIPAL), _task("no-owner", SEC_5A, None)]
    assert _looked_after(tasks, CLASS_TEACHERS, TEACHES) == {"by-principal": T1, "no-owner": T1}


def test_a_teachers_own_homework_stays_theirs() -> None:
    tasks = [_task("by-t2", SEC_5A, T2), _task("by-t1", SEC_5A, T1)]
    assert _looked_after(tasks, CLASS_TEACHERS, TEACHES) == {}


def test_a_class_with_no_class_teacher_has_nobody_to_hand_it_to() -> None:
    assert _looked_after([_task("by-principal", SEC_6A, PRINCIPAL)], CLASS_TEACHERS, TEACHES) == {}

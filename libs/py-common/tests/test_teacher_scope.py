"""Teacher scoping — the rule the staff-portal run found missing everywhere.

Every "you don't teach that class" refusal in erp-service and lms-service goes
through ``skolar_common.teacher_scope``, so the behaviour worth pinning is here
rather than in each route: which roles it narrows, what an unlinked login gets,
and the difference between "no restriction" and "restricted to nothing" — the
distinction that decides whether a mistake in this module becomes a hole or a
lockout.

No database. The session is a stub returning canned rows, because what is under
test is the decision, not the SQL.
"""

from __future__ import annotations

import uuid

import pytest
from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Principal, Role
from skolar_common.teacher_scope import (
    assert_section_in_scope,
    assert_sections_in_scope,
    assert_student_in_scope,
    is_teacher,
    my_section_ids,
)

MINE = str(uuid.uuid4())
THEIRS = str(uuid.uuid4())
STAFF_ROW = uuid.uuid4()


class _Row:
    def __init__(self, **cols):
        self.__dict__.update(cols)


class _Result:
    def __init__(self, rows=()):
        self._rows = list(rows)

    def first(self):
        return self._rows[0] if self._rows else None

    def __iter__(self):
        return iter(self._rows)


class FakeDB:
    """Answers each execute() with the next queued result, in call order."""

    def __init__(self, *results):
        self._queue = list(results)

    async def execute(self, *_a, **_k):
        return self._queue.pop(0) if self._queue else _Result()


def _teacher():
    return Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.TEACHER)


def _principal():
    return Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.PRINCIPAL)


def _linked_teacher_db(*sections):
    """A teacher whose login resolves to a staff row teaching `sections`."""
    return FakeDB(
        _Result([_Row(id=STAFF_ROW)]),
        _Result([_Row(section_id=s) for s in sections]),
    )


# ---------------------------------------------------------------------------
# Who the rule applies to
# ---------------------------------------------------------------------------
def test_only_the_teacher_role_is_narrowed():
    assert is_teacher(_teacher())
    assert not is_teacher(_principal())
    for role in (Role.STAFF, Role.HR, Role.ACCOUNTANT, Role.SUPERADMIN):
        assert not is_teacher(Principal(user_id="u", school_id="s", role=role))


async def test_a_principal_has_no_section_restriction():
    """None, not an empty set — a principal runs the whole school."""
    assert await my_section_ids(_principal(), FakeDB()) is None


async def test_a_teacher_gets_exactly_their_own_sections():
    got = await my_section_ids(_teacher(), _linked_teacher_db(MINE))
    assert got == {MINE}


async def test_an_unlinked_teacher_login_teaches_nothing():
    """Empty, never unrestricted.

    A teacher token with no staff row behind it cannot be shown to teach
    anything — so it must reach nothing. Returning None here would hand an
    unlinked account the entire school, which is the failure mode this
    distinction exists to prevent.
    """
    assert await my_section_ids(_teacher(), FakeDB(_Result([]))) == set()


# ---------------------------------------------------------------------------
# Sections
# ---------------------------------------------------------------------------
async def test_a_teacher_may_touch_their_own_section():
    await assert_section_in_scope(MINE, _teacher(), _linked_teacher_db(MINE))


async def test_a_teacher_may_not_touch_another_section():
    with pytest.raises(ForbiddenError):
        await assert_section_in_scope(THEIRS, _teacher(), _linked_teacher_db(MINE))


async def test_a_null_section_is_school_wide_and_passes():
    """Some records genuinely have no class — a resource shared with everyone."""
    await assert_section_in_scope(None, _teacher(), FakeDB())


async def test_a_principal_may_touch_any_section():
    await assert_section_in_scope(THEIRS, _principal(), FakeDB())


async def test_a_batch_passes_only_when_every_section_is_theirs():
    await assert_sections_in_scope({MINE}, _teacher(), _linked_teacher_db(MINE))
    with pytest.raises(ForbiddenError):
        await assert_sections_in_scope({MINE, THEIRS}, _teacher(), _linked_teacher_db(MINE))


# ---------------------------------------------------------------------------
# Students
# ---------------------------------------------------------------------------
async def test_a_student_who_does_not_exist_is_refused():
    """The run posted attendance for an invented uuid and got 201 back."""
    with pytest.raises(ForbiddenError):
        await assert_student_in_scope(str(uuid.uuid4()), _teacher(), FakeDB(_Result([])))


async def test_a_malformed_student_id_is_refused_not_crashed():
    with pytest.raises(ForbiddenError):
        await assert_student_in_scope("not-a-uuid", _teacher(), FakeDB())


async def test_a_pupil_in_another_teachers_section_is_refused():
    db = FakeDB(
        _Result([_Row(section_id=THEIRS)]),      # the pupil's own section
        _Result([_Row(id=STAFF_ROW)]),           # the caller's staff row
        _Result([_Row(section_id=MINE)]),        # what the caller teaches
    )
    with pytest.raises(ForbiddenError):
        await assert_student_in_scope(str(uuid.uuid4()), _teacher(), db)


async def test_a_pupil_from_the_wrong_class_is_refused_even_for_a_principal():
    """The section clause is about the RECORD, not about authority.

    A mark belongs to the class its sheet was written for, so a pupil from
    another class is the wrong pupil however senior the person entering it.
    """
    db = FakeDB(_Result([_Row(section_id=THEIRS)]))
    with pytest.raises(ForbiddenError):
        await assert_student_in_scope(str(uuid.uuid4()), _principal(), db, section_id=MINE)


async def test_a_pupil_in_the_callers_own_section_passes():
    db = FakeDB(
        _Result([_Row(section_id=MINE)]),
        _Result([_Row(id=STAFF_ROW)]),
        _Result([_Row(section_id=MINE)]),
    )
    await assert_student_in_scope(str(uuid.uuid4()), _teacher(), db)

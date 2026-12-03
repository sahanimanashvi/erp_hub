"""Regressions from the Student Portal test pass.

Each test here pins one defect that reached production. They are unit tests over
the handlers' own helpers and source, because the failures were not in the SQL —
they were in serialisation order, route ordering and permission choice, all of
which are checkable without a database.
"""

from __future__ import annotations

import ast
import inspect
import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import attendance as att  # noqa: E402
from app.api.routes import homework as hw  # noqa: E402
from app.api.routes import library as lib  # noqa: E402
from app.api.routes import online_exams as oe  # noqa: E402
from app.api.routes import (
    people,  # noqa: E402
    setup,  # noqa: E402
)
from pydantic_core import PydanticUndefined  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Permission, Role  # noqa: E402

NOW = datetime(2026, 9, 8, 10, 0, tzinfo=UTC)


def _statements(fn) -> ast.FunctionDef:
    """The handler's own AST, for asserting on the ORDER of its statements."""
    src = inspect.getsource(fn)
    # getsource keeps the decorator's indentation; dedent so ast can parse it.
    tree = ast.parse(inspect.cleandoc(src))
    node = tree.body[0]
    assert isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
    return node


def _call_names(node) -> list[str]:
    """Every attribute-call in source order, e.g. 'db.refresh', 'db.commit'."""
    # ast.walk does not preserve source order, so iterate the body positionally
    # and only walk WITHIN each top-level statement.
    out: list[str] = []
    for sub in ast.iter_child_nodes(node):
        for inner in ast.walk(sub):
            if isinstance(inner, ast.Call) and isinstance(inner.func, ast.Attribute):
                val = inner.func.value
                if isinstance(val, ast.Name):
                    out.append(f"{val.id}.{inner.func.attr}")
    return out


# ---------------------------------------------------------------------------
# TC-QZ-017 — submitting a quiz returned 500 and the student never saw a result
#
# The attempt is mutated in place rather than through BaseRepository.update(),
# so nothing reloaded the server-side `onupdate` column (updated_at). It stayed
# expired past the commit, and reading it from the synchronous serializer fired
# a lazy SELECT outside the async context. The write had already landed, so the
# score was right and only the response blew up.
# ---------------------------------------------------------------------------
def test_submit_attempt_refreshes_before_serialising():
    calls = _call_names(_statements(oe.submit_attempt))
    assert "db.refresh" in calls, "submit_attempt must refresh the mutated attempt"
    assert calls.index("db.refresh") < calls.index("db.commit"), (
        "the refresh has to happen inside the async context, before the commit"
    )


def test_submit_attempt_builds_its_response_before_committing():
    src = inspect.getsource(oe.submit_attempt)
    build = src.index("ExamAttemptOut.model_validate")
    commit = src.rindex("await db.commit()")
    assert build < commit, (
        "the response must be built while every column is still loaded; "
        "serialising after the commit is what raised MissingGreenlet"
    )


# ---------------------------------------------------------------------------
# TC-QZ-021 — in-progress answers were never saved, so resuming lost the lot
# ---------------------------------------------------------------------------
def test_an_autosave_endpoint_exists_for_in_progress_answers():
    assert hasattr(oe, "save_attempt_answers")


def test_autosave_refuses_a_submitted_attempt():
    src = inspect.getsource(oe.save_attempt_answers)
    assert 'attempt.status == "submitted"' in src, (
        "a finished paper must not be editable through the autosave route"
    )


def test_autosave_refuses_someone_elses_attempt():
    src = inspect.getsource(oe.save_attempt_answers)
    assert "ForbiddenError" in src and "attempt.student_id" in src


def test_autosave_enforces_the_same_clock_as_submit():
    src = inspect.getsource(oe.save_attempt_answers)
    assert "_deadline(" in src and "SUBMIT_GRACE" in src, (
        "autosave must not be a way to keep writing after the paper closes"
    )


def test_autosave_does_not_grade():
    src = inspect.getsource(oe.save_attempt_answers)
    assert "correct_index" not in src, "grading belongs to submit_attempt alone"
    assert 'attempt.status = "submitted"' not in src


def test_autosave_drops_keys_that_are_not_this_exams_questions():
    src = inspect.getsource(oe.save_attempt_answers)
    assert "valid" in src and "if str(k) in valid" in src, (
        "a crafted payload must not be able to stuff arbitrary keys into the JSONB"
    )


def test_autosave_also_refreshes_before_serialising():
    calls = _call_names(_statements(oe.save_attempt_answers))
    assert "db.refresh" in calls
    assert calls.index("db.refresh") < calls.index("db.commit")


# ---------------------------------------------------------------------------
# TC-LIB-006 / TC-LIB-011 — the catalogue 403'd for every student, and the
# failure rendered as an empty shelf
# ---------------------------------------------------------------------------
def test_students_cannot_reach_the_staff_book_route():
    # The premise of the bug: /lib/books is ERP_READ, which no student holds.
    assert Permission.ERP_READ not in ROLE_PERMISSIONS[Role.STUDENT]


def test_a_catalogue_route_exists_for_school_members():
    assert hasattr(lib, "browse_catalogue")


def test_the_catalogue_is_not_gated_on_a_staff_permission():
    sig = inspect.signature(lib.browse_catalogue)
    default = sig.parameters["_"].default
    # Depends(current_principal) — signed in, nothing more.
    assert getattr(default, "dependency", None) is not None
    assert default.dependency.__name__ != "require"


def test_the_catalogue_exposes_no_borrower_data():
    # Body only — the docstring legitimately mentions loans to say they are NOT
    # here, and matching against it would pass or fail on prose.
    node = _statements(lib.browse_catalogue)
    body = ast.unparse(ast.Module(body=node.body[1:], type_ignores=[]))
    for leak in ("LibraryLoan", "student_id", "loan"):
        assert leak not in body, f"the catalogue must not carry {leak}"


# ---------------------------------------------------------------------------
# TC-PROF-004 / 005 / 008 and TC-GRD-014 — the Profile page and report card
# needed labels that only staff-only routes could produce
# ---------------------------------------------------------------------------
def test_a_self_service_profile_route_exists():
    assert hasattr(people, "my_student_profile")


def test_the_profile_route_takes_no_student_id():
    # The whole point: there is no id in the URL to point at someone else.
    assert "student_id" not in inspect.signature(people.my_student_profile).parameters


def test_the_profile_route_resolves_the_caller_from_the_token():
    src = inspect.getsource(people.my_student_profile)
    assert "user_id=principal.user_id" in src


def test_me_routes_are_declared_before_the_wildcard_student_route():
    """FastAPI matches in declaration order, so "me" must win over {student_id}."""
    src = Path(inspect.getfile(people)).read_text()
    me = src.index('@router.get("/students/me"')
    me_profile = src.index('@router.get("/students/me/profile"')
    wildcard = src.index('@router.get("/students/{student_id}"')
    assert me < wildcard and me_profile < wildcard


# ---------------------------------------------------------------------------
# TC-ATT-013 — attendance was an upsert with no way back, so a mark made in
# error could not be withdrawn (DELETE answered 404 / 405)
# ---------------------------------------------------------------------------
def test_my_profile_carries_the_class_subjects_for_skolar_ai():
    """Skolar AI gives a school student their class's subjects from this field
    (a student token cannot read the staff-only /subjects). It is a list even
    when the school has set none up, so "none" is never mistaken for "unknown"."""
    from app.schemas import StudentSelfProfileOut

    field = StudentSelfProfileOut.model_fields["subjects"]
    assert field.default == []
    src = inspect.getsource(people.my_student_profile)
    assert "FROM subjects WHERE class_id = :cid AND is_enabled" in src


def test_attendance_can_be_deleted_by_record_and_by_day():
    assert hasattr(att, "delete_record")
    assert hasattr(att, "delete_day")


def test_deleting_attendance_needs_the_same_permission_as_marking():
    mark = inspect.signature(att.mark_bulk).parameters["principal"].default
    one = inspect.signature(att.delete_record).parameters["principal"].default
    whole_day = inspect.signature(att.delete_day).parameters["principal"].default
    assert one.dependency is mark.dependency
    assert whole_day.dependency is mark.dependency


def test_clearing_a_day_requires_a_date():
    """Without a required date an unqualified call would empty the table."""
    date_param = inspect.signature(att.delete_day).parameters["date"]
    # Query(...) normalises Ellipsis to PydanticUndefined; either spelling means
    # "no default", i.e. the caller must supply it.
    assert date_param.default.default in (Ellipsis, PydanticUndefined)
    # And the section filter must stay optional, so a whole day is clearable.
    assert att.delete_day.__defaults__ is not None
    section = inspect.signature(att.delete_day).parameters["section_id"]
    assert section.default.default is None


# ---------------------------------------------------------------------------
# TC-PROF-014 — Account Settings rows did nothing because the routes their API
# client called had never been written
# ---------------------------------------------------------------------------
def test_user_preference_routes_exist():
    assert hasattr(setup, "get_preference")
    assert hasattr(setup, "put_preference")


def test_preferences_are_scoped_to_the_caller_not_the_school():
    for fn in (setup.get_preference, setup.put_preference):
        src = inspect.getsource(fn)
        assert "UserPreference.user_id == principal.user_id" in src, (
            f"{fn.__name__} must filter on the caller, or one person's settings "
            "would be readable from another's session"
        )


def test_an_unset_preference_reads_as_empty_rather_than_erroring():
    src = inspect.getsource(setup.get_preference)
    assert "value={}" in src


@pytest.mark.parametrize("fn_name", ["get_preference", "put_preference"])
def test_preferences_are_not_gated_on_a_staff_permission(fn_name):
    fn = getattr(setup, fn_name)
    dep = inspect.signature(fn).parameters["principal"].default
    assert dep.dependency.__name__ != "require"


# ---------------------------------------------------------------------------
# TC-DASH-009 / TC-TT-009 — day_of_week was seeded 1-based against a 0-based
# column, rendering every timetable one day late
# ---------------------------------------------------------------------------
SEEDS = Path(__file__).resolve().parents[3] / "scripts"


def test_seeds_write_monday_as_zero():
    demo = (SEEDS / "seed" / "demo_school.py").read_text(encoding="utf-8")
    assert "for day in range(5):" in demo, (
        "the demo seed must write days 0..4 (Mon..Fri); range(1, 6) put "
        "Monday's periods under the value the UI reads as Tuesday"
    )
    assert "for day in range(1, 6):" not in demo


def test_the_renumbering_migration_shifts_days_in_a_collision_free_order():
    """day_of_week is part of uq_slot_section_day_period, so a shift down has to
    walk ascending (1->0 frees 1 before 2 needs it) and a shift up descending."""
    mig = (
        SEEDS.parent / "backend" / "erp-service" / "alembic" / "versions"
        / "0040_timetable_day_of_week_zero_based.py"
    ).read_text()
    assert "range(1, 7), -1" in mig, "downward shift must be ascending"
    assert "range(5, -1, -1), +1" in mig, "upward shift must be descending"


def test_the_migration_snapshots_affected_schools_before_mutating():
    """The predicate ('nothing on day 0') stops being true after the first
    UPDATE, so re-evaluating it per statement would half-shift every school."""
    mig = (
        SEEDS.parent / "backend" / "erp-service" / "alembic" / "versions"
        / "0040_timetable_day_of_week_zero_based.py"
    ).read_text()
    tree = ast.parse(mig)
    upgrade = next(
        n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "upgrade"
    )
    calls = [
        n.func.id
        for n in ast.walk(upgrade)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
    ]
    assert calls.count("_schools") == 1, "the school list must be resolved exactly once"


def test_the_migration_is_a_noop_on_already_correct_data():
    """A school with a slot on day 0 fails MIN(day_of_week) >= 1 and is skipped,
    which is also what makes a second run harmless."""
    mig = (
        SEEDS.parent / "backend" / "erp-service" / "alembic" / "versions"
        / "0040_timetable_day_of_week_zero_based.py"
    ).read_text()
    assert "MIN(day_of_week) >= :low" in mig
    assert "GROUP BY school_id" in mig, "the verdict must be per school, not global"


def test_shift_ordering_never_collides():
    """Simulates the migration against a full Mon-Fri grid: the unique key is
    (section, day, period), so every row must land on a vacant slot."""
    rows = {(sec, d, p) for sec in ("A", "B") for d in range(1, 6) for p in range(1, 9)}

    def shift(start, days, delta):
        cur = set(start)
        for day in days:
            for r in [r for r in cur if r[1] == day]:
                target = (r[0], r[1] + delta, r[2])
                assert target not in cur, f"collision at {target}"
                cur.discard(r)
                cur.add(target)
        return cur

    after = shift(rows, range(1, 7), -1)
    assert {d for _, d, _ in after} == {0, 1, 2, 3, 4}
    assert shift(after, range(5, -1, -1), +1) == rows, "downgrade must round-trip"


# ---------------------------------------------------------------------------
# TC-QZ-011 sanity: the exam clock helper still behaves after the edits above
# ---------------------------------------------------------------------------
def test_deadline_helper_untouched_by_the_autosave_work():
    exam = oe.OnlineExam(
        id=uuid.uuid4(), school_id=uuid.uuid4(), section_id=uuid.uuid4(),
        title="Algebra", status="live", duration_mins=60, scheduled_at=NOW, pass_marks=35,
    )
    attempt = oe.ExamAttempt(
        id=uuid.uuid4(), school_id=exam.school_id, exam_id=exam.id,
        student_id=uuid.uuid4(), status="in_progress", started_at=NOW,
    )
    assert oe._deadline(exam, attempt) == NOW + timedelta(minutes=60)


# ---------------------------------------------------------------------------
# SP-054: a student's assignment card named the subject and nobody else
# ---------------------------------------------------------------------------
def test_sp_054_assignment_card_names_the_teacher_who_set_it():
    """`teacher` came from Staff.profile, where the name usually is not.

    first_name/last_name are real columns on Staff; the profile JSON only holds
    what the Add Teacher form captured on top of them. So every task set by a
    teacher added through the normal path reported `teacher: null`, and the
    student could not tell who had set the homework.
    """
    staff = hw.Staff(
        id=uuid.uuid4(), school_id=uuid.uuid4(), employee_no="QA-T1",
        first_name="QA", last_name="Teacher One", designation="Teacher",
    )
    assert hw._staff_name(staff) == "QA Teacher One"

    # The profile stays the fallback, for a row that only carries the name there.
    only_profile = hw.Staff(
        id=uuid.uuid4(), school_id=uuid.uuid4(), employee_no="QA-T2",
        first_name="", last_name=None,
        profile={"first_name": "QA", "last_name": "Teacher Two"},
    )
    assert hw._staff_name(only_profile) == "QA Teacher Two"

    # A name nobody filled in is still null, not a stray space.
    assert hw._staff_name(hw.Staff(
        id=uuid.uuid4(), school_id=uuid.uuid4(), employee_no="QA-T3",
        first_name="", last_name=None, profile={},
    )) is None
    assert hw._staff_name(None) is None


def test_sp_054_both_homework_lists_read_the_name_the_same_way():
    """The student's own list and a parent's view of their child's both used the
    profile-only form; neither may go back to it."""
    src = inspect.getsource(hw)
    assert "_staff_name(st)" in src
    assert src.count("teachers[st.id] = _staff_name(st)") == 2, (
        "both homework lists must derive the teacher's name through the helper"
    )


def test_sp_054_a_student_only_sees_their_own_section():
    """The other half of SP-054: 'QA HW 6A is NOT listed'. The scope is a single
    WHERE on the student's section, so it cannot widen by accident."""
    node = _statements(hw.my_homework.__wrapped__ if hasattr(hw.my_homework, "__wrapped__") else hw.my_homework)
    src = ast.unparse(node)
    assert "HomeworkTask.section_id == student.section_id" in src
    assert 'HomeworkTask.publish_status != \'draft\'' in src

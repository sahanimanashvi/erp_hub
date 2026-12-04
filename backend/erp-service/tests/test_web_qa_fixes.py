"""Regressions from the web QA pass on :3006 (QA-REPORT-Web 2026-09-25).

The two that stopped work outright: a student admitted from the pipeline could
never be given a login (W-02), and the pipeline's own record of the admission
fee had no word for "raised but not paid" (W-04), so the row read "Not Started"
over a live invoice.
"""

from __future__ import annotations

import inspect
import os
from datetime import date, timedelta

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import academics, admissions, parent_logins, student_logins  # noqa: E402
from app.schemas import AdmissionUpdate  # noqa: E402
from pydantic import ValidationError as PydanticValidationError  # noqa: E402


# ── W-02 — there was no way to give a student a login ───────────────────────
#
# A login could only be made in the single moment the full admission form was
# saved with an e-mail in it. Admitted from the pipeline, imported in bulk, or
# admitted without an address, the child had none — and StudentUpdate carries
# no user_id (it must not), so nothing could repair it afterwards.
def test_a_student_login_can_be_created_and_reissued():
    paths = {r.path for r in student_logins.router.routes}
    assert "/api/erp/student-logins" in paths
    assert "/api/erp/student-logins/{student_id}/reset-password" in paths


def test_creating_one_links_the_account_to_the_student():
    src = inspect.getsource(student_logins.create_student_login)
    assert "student.user_id = uuid.UUID(user_id)" in src
    # …and admits them to THIS school, which is what the context switch checks.
    assert "INSERT INTO memberships" in src
    # Active for an active student; an inactive one's login starts closed (XP-079).
    assert "'student', :st" in src
    assert "membership_status_for(student.status)" in src


def test_a_second_login_for_the_same_child_is_refused():
    src = inspect.getsource(student_logins.create_student_login)
    assert "if student.user_id:" in src
    assert "ConflictError" in src


def test_the_family_address_is_never_quietly_adopted():
    """The parent's login is made from the same address the enquiry gave.

    Creating the student's from it did not make an account — auth answers
    "existed" and hands back the parent's — so a child and their parent would
    have shared one login between two portals.
    """
    src = inspect.getsource(student_logins.create_student_login)
    assert "_taken_by" in src
    taken = inspect.getsource(student_logins._taken_by)
    assert "FROM guardians" in taken
    assert "FROM students" in taken


@pytest.mark.parametrize("module", [student_logins, parent_logins])
def test_a_generated_address_is_one_the_validator_accepts(module):
    """`.local` is a reserved name and auth's address validator refuses it, so
    the branch for a person with no e-mail — most pupils — could never create
    an account at all.

    Both routes now make the address in one place (app/school_logins.py), which
    also puts the school in it so two schools' pupil 1001 never share a login
    (tests/test_security_school_logins.py)."""
    from app import school_logins

    assert "made_up_address(" in inspect.getsource(module)
    kind = "student" if module is student_logins else "parent"
    address = school_logins.made_up_address(kind, "1001", "6f1c2d3e-0000-0000-0000-000000000000")
    assert not address.endswith(".local")
    assert address.endswith("skolarbot.com")


# ── W-03 — the admission-fee invoice was addressed to the principal ─────────
def test_making_a_parent_login_re_addresses_the_family_s_open_fees():
    src = inspect.getsource(parent_logins.create_parent_login)
    assert "UPDATE invoices SET recipient_user_id" in src
    # Paid ones keep the name they were paid under: that is history.
    assert "status IN ('pending', 'unpaid', 'partial')" in src


# ── W-04 — the student Enrol created was a stub ─────────────────────────────
def test_enrolling_can_carry_what_the_enquiry_never_held():
    body = admissions.AdmissionEnrollIn(
        gender="female", date_of_birth=date(2015, 4, 1), roll_no="6A-11"
    )
    assert (body.gender, body.roll_no) == ("female", "6A-11")
    # Every field optional: the pipeline's job is to get the child on the roll.
    assert admissions.AdmissionEnrollIn().date_of_birth is None


def test_enrolling_refuses_a_birthday_that_has_not_happened():
    with pytest.raises(PydanticValidationError) as e:
        admissions.AdmissionEnrollIn(date_of_birth=date.today() + timedelta(days=1))
    assert "future" in str(e.value)


def test_what_was_collected_reaches_the_student_record():
    src = inspect.getsource(admissions.enroll_admission)
    for field in ("gender=body.gender", "date_of_birth=body.date_of_birth", "roll_no=body.roll_no"):
        assert field in src, field


def test_a_direct_admission_is_mirrored_whole():
    """Start Admission logs its own pipeline row after the fact.

    The row could say neither of the two things that had just happened: it
    landed on "Not Started" over a fee raised a second earlier, and on
    "Enrolled" with no student to open, because the create schema carried
    neither field.
    """
    from app.schemas import AdmissionCreate

    a = AdmissionCreate(
        applicant_name="QA", stage="enrolled",
        fee_status="admission_invoiced", enrolled_student_id="abc",
    )
    assert (a.fee_status, a.enrolled_student_id) == ("admission_invoiced", "abc")
    assert AdmissionCreate(applicant_name="QA").fee_status == "not_started"

    src = inspect.getsource(admissions.create_admission)
    assert "fee_status=body.fee_status" in src
    assert "enrolled_student_id=body.enrolled_student_id" in src


def test_the_fee_status_has_a_word_for_raised_but_unpaid():
    AdmissionUpdate(fee_status="admission_invoiced")
    with pytest.raises(PydanticValidationError):
        AdmissionUpdate(fee_status="invented")


# ── The timetable generator staffed periods with the wrong teachers ────────
#
# "a teacher of this subject, else ANYONE free" staffs every period and quietly
# puts the maths teacher in front of a Hindi class — and that booking is not
# cosmetic: it becomes her own timetable, the period she is marked against in
# attendance, and the subject she is offered for homework.
def test_a_teacher_is_only_booked_for_a_subject_she_teaches():
    from app.api.routes import timetable

    src = inspect.getsource(timetable.generate_timetable)
    assert "mapped_teachers" in src
    assert "pool = skilled if mapped_teachers else teachers" in src


def test_a_school_that_has_mapped_nobody_still_gets_a_week():
    """There is nothing to be faithful to, and a week of empty periods helps
    no one — so the load is spread, and the result says that is what happened."""
    from app.api.routes import timetable

    src = inspect.getsource(timetable.generate_timetable)
    assert "else teachers" in src
    assert "mapped_teachers=mapped_teachers" in src


def test_the_school_s_own_assignment_decides_who_takes_the_class():
    """The teacher assigned to a subject in this section takes it. The generator
    once read only staff.profile.subjects (a teacher mapped to Maths for Class 6
    was as eligible for Class 9), then the mapping's lower-cased NAMES; it now
    reads teaching_assignments by id."""
    from app.api.routes import timetable

    src = inspect.getsource(timetable.generate_timetable)
    assert "FROM teaching_assignments" in src
    assert 'return 0 if role == "primary" else 1' in src   # this section's own teacher first
    assert "fit.get(t.id, 9)" in src             # best fit first, then load


def test_the_periods_left_open_are_counted():
    from app.schemas import TimetableGenerateResult

    r = TimetableGenerateResult(created=30, days=5, periods_per_day=6,
                                subjects_used=5, teachers_used=10,
                                expert_matched=12, unstaffed=18, mapped_teachers=3)
    assert r.unstaffed == 18
    # Old callers still work: both fields default.
    assert TimetableGenerateResult(created=0, days=0, periods_per_day=0,
                                   subjects_used=0, teachers_used=0).unstaffed == 0


# ── W-10 — class pickers sorted as text ─────────────────────────────────────
#
# Class 1, Class 100, Class 11, Class 12, Class 2 … `level` is only filled in
# when somebody types it and nothing asks, so every class tied at 0 and the
# tiebreak sorted the name as a string.
def test_classes_are_ordered_by_the_grade_in_their_name():
    # The keys live in class_teaching_order(), shared with the section list.
    assert "class_teaching_order()" in inspect.getsource(academics.list_classes)
    src = inspect.getsource(academics.class_teaching_order)
    assert "substring" in src
    assert "grade" in src


def test_a_new_class_records_the_grade_its_name_states():
    src = inspect.getsource(academics.create_class)
    assert 'values["level"]' in src
    assert 'r"\\d+"' in src or "\\d+" in src


# ── A student's password could only ever be generated ───────────────────────
#
# Creating a student made no login, and the login route took no password: the
# school could neither choose one nor be handed an easy one to read out.
def test_the_school_can_choose_the_student_s_password():
    body = student_logins.StudentLoginCreate(student_id="s1", password="Secret12")
    assert body.password == "Secret12"
    # Left out, one is generated.
    assert student_logins.StudentLoginCreate(student_id="s1").password is None
    with pytest.raises(PydanticValidationError):
        student_logins.StudentLoginCreate(student_id="s1", password="abc")
    assert student_logins.StudentPasswordSet(password="Secret12").password == "Secret12"


def test_a_generated_student_password_is_easy_to_read_out():
    # Two words, a symbol and four digits ("MapleTiger#4821"): read aloud
    # easily, and about 31 bits rather than the old one word and four digits.
    from skolar_common.security import PASSWORD_SYMBOLS, PASSWORD_WORDS
    seen = set()
    for _ in range(50):
        pw = student_logins._temp_password()
        words, symbol, digits = pw[:-5], pw[-5], pw[-4:]
        assert symbol in PASSWORD_SYMBOLS and digits.isdigit()
        assert any(words == a + b for a in PASSWORD_WORDS for b in PASSWORD_WORDS)
        seen.add(pw)
    assert len(seen) > 45


# ── The runbook pass (QA-REPORT-Runbook-App 2026-09-28) ─────────────────────
def test_records_are_scoped_to_the_callers_school():
    """RB-01, a cross-tenant leak: module_records was one of nine tenant tables
    the RLS pass had missed, and list_records filtered by module alone."""
    from app.api.routes import records

    for fn in (records.list_records, records.update_record, records.delete_record):
        src = inspect.getsource(fn)
        assert "ModuleRecord.school_id == active_school_id(principal)" in src, fn.__name__


def test_the_rls_gap_is_closed_by_migration():
    from pathlib import Path

    mig = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0049_rls_gaps.py"
    src = mig.read_text()
    for table in ("module_records", "class_year_details", "library_books", "ptm_meetings",
                  "staff_loans", "transport_routes", "transport_assignments",
                  "library_loans", "device_tokens"):
        assert table in src, table
    # The control plane is not a school's data and must NOT be scoped this way.
    assert "cp_schools" not in src


def test_a_session_cannot_end_before_it_starts():
    """RB-06: Add Session saved 31/03/2027 → 01/04/2026 without a word."""
    from datetime import date as _date

    from app.schemas import AcademicYearCreate, AcademicYearUpdate

    for model, kw in ((AcademicYearCreate, {"name": "2026-2027"}), (AcademicYearUpdate, {})):
        with pytest.raises(PydanticValidationError) as e:
            model(start_date=_date(2027, 3, 31), end_date=_date(2026, 4, 1), **kw)
        assert "on or after" in str(e.value)
    AcademicYearCreate(name="2026-2027", start_date=_date(2026, 4, 1), end_date=_date(2027, 3, 31))


def test_passing_marks_cannot_exceed_the_total():
    """RB-07: a subject with 150 passing out of 100 is one nobody can pass."""
    from app.schemas import SubjectCreate, SubjectUpdate

    with pytest.raises(PydanticValidationError) as e:
        SubjectCreate(name="Maths", code="MAT", total_marks=100, passing_marks=150)
    assert "Passing marks" in str(e.value)
    with pytest.raises(PydanticValidationError):
        SubjectUpdate(total_marks=50, passing_marks=70)
    SubjectCreate(name="Maths", code="MAT", total_marks=100, passing_marks=33)

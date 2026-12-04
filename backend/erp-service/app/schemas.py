"""Pydantic contracts for erp-service."""

from __future__ import annotations

import re
from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- contact fields, shared by every schema that takes one ----
# An Indian mobile number, the only kind a school dials: ten digits starting
# 6-9. How it was typed is not the school's problem, so the country code,
# spaces, dashes and brackets are taken off here rather than trusted to every
# client - the public admission form validated the stripped number but posted
# the raw text, so "+91 98765 00013" was refused after the form had accepted it.
_PHONE_RE = re.compile(r"^[6-9]\d{9}$")
# Deliberately loose — enough to reject "notanemail" and "a@b", not enough to
# argue with a real address. An admission e-mail becomes the parent's login, so
# one that cannot receive mail costs the family their account.
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s.]+\.[^@\s]{2,}$")


def _blank_to_none(v: object) -> object:
    """An empty box is "not given", not "given, and invalid".

    The forms send "" for every field the user left alone, and a rule refuses
    "" as readily as it refuses "12345".
    """
    return None if isinstance(v, str) and not v.strip() else v


def _normalise_phone(v: str) -> str:
    """"+91 98765 00013", "098765 00013" and "98765-00013" are one number.

    Only the punctuation a phone number is really written with comes off -
    spaces, dashes, dots, brackets and a leading plus. Anything else is left in
    place for the rule below to refuse, so "98765 43210x" stays a typo instead
    of quietly becoming a valid number.

    Then only a length that can only be a prefix is trimmed, so a bare ten
    digits is never touched: 9198765000 is somebody's number, not 91 followed
    by eight digits.
    """
    digits = re.sub(r"[\s\-().]", "", v.strip()).lstrip("+")
    if len(digits) == 13 and digits.startswith("091"):
        digits = digits[3:]
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    return digits


#: What a school writes in a Gender column, and the value the ERP stores for it.
#: One spelling per row of data: the roster, the Boys/Girls cards, the hostel's
#: boys/girls rooms and the U-DISE and AISHE returns all read `students.gender`
#: and all expect "male", "female" or "other".
GENDER_WORDS = {
    "male": "male", "m": "male", "boy": "male", "b": "male",
    "female": "female", "f": "female", "girl": "female", "g": "female",
    "other": "other", "o": "other", "transgender": "other", "t": "other",
}


def normalise_gender(v: object) -> tuple[str | None, bool]:
    """The value to store for a Gender cell, and whether it was understood.

    `(None, True)` for an empty cell - not every school records it - and
    `(None, False)` for something nobody can act on, so the caller can refuse
    the row instead of storing a word that counts as no gender at all. Returns
    a pair rather than raising because it is used where a whole spreadsheet is
    being checked and every bad cell has to be reported at once.
    """
    word = " ".join(str(v or "").split()).casefold()
    if not word:
        return None, True
    stored = GENDER_WORDS.get(word)
    return stored, stored is not None


def _valid_phone(v: str | None) -> str | None:
    """Said in words, not in regex.

    Pydantic's own `pattern=` failure reads "String should match pattern
    '^[6-9]\\d{9}$'", and both clients show the server's message verbatim — so
    that regex is what the school's front desk would have been asked to fix.

    The number is stored as the ten digits a school dials, whatever shape it
    arrived in: one enquiry's phone should not sort or search differently from
    the next because a parent typed their country code.
    """
    if v is None:
        return v
    digits = _normalise_phone(v)
    if not _PHONE_RE.match(digits):
        raise ValueError("Enter a valid 10-digit Indian mobile number")
    return digits


def _valid_email(v: str | None) -> str | None:
    """A real address, kept lower-case: addresses are not case-sensitive, and
    sign-in stores them lower-case, so "Rohitkumar@" on the school record and
    "rohitkumar@" at sign-in read as two emails (Parent BUG-114, BUG-119)."""
    if v is not None and not _EMAIL_RE.match(v.strip()):
        raise ValueError("Enter a valid email address")
    return v.strip().lower() if v else v


# ---- Academic Year ----
def _ends_after_it_starts(start: date | None, end: date | None) -> None:
    """A period has to run forwards.

    Add Session took Start 31/03/2027 with End 01/04/2026 and saved it without
    a word; everything that asks "which session are we in" then answers with a
    window that never contains today. Exams already check this — sessions did
    not.
    """
    if start and end and end < start:
        raise ValueError("The end date must be on or after the start date.")


class AcademicYearCreate(BaseModel):
    name: str = Field(min_length=4, max_length=32)
    code: str | None = Field(default=None, max_length=32)
    description: str | None = None
    timetable_session_id: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    is_enabled: bool = True
    is_current: bool = False

    @model_validator(mode="after")
    def _dates(self):
        _ends_after_it_starts(self.start_date, self.end_date)
        return self


class AcademicYearOut(ORMModel):
    id: str
    name: str
    code: str | None = None
    description: str | None = None
    timetable_session_id: str | None = None
    start_date: date | None
    end_date: date | None
    is_enabled: bool = True
    is_current: bool
    created_at: datetime | None = None


class AcademicYearUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=4, max_length=32)
    code: str | None = Field(default=None, max_length=32)
    description: str | None = None
    timetable_session_id: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    is_enabled: bool | None = None
    is_current: bool | None = None

    @model_validator(mode="after")
    def _dates(self):
        _ends_after_it_starts(self.start_date, self.end_date)
        return self


# ---- Class ----
class ClassCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    level: int = Field(default=0, ge=0, le=20)   # "Class Sequence" on the Add Class screen
    academic_year_id: str | None = None
    department: str | None = Field(default=None, max_length=64)
    class_type: str | None = Field(default=None, max_length=32)
    no_of_sessions: int = Field(default=1, ge=1, le=12)
    code: str | None = Field(default=None, max_length=64)
    description: str | None = None
    is_enabled: bool = True


class ClassOut(ORMModel):
    id: str
    name: str
    level: int
    academic_year_id: str | None = None
    department: str | None = None
    class_type: str | None = None
    no_of_sessions: int = 1
    code: str | None = None
    description: str | None = None
    is_enabled: bool = True


class ClassUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    level: int | None = Field(default=None, ge=0, le=20)
    academic_year_id: str | None = None
    department: str | None = Field(default=None, max_length=64)
    class_type: str | None = Field(default=None, max_length=32)
    no_of_sessions: int | None = Field(default=None, ge=1, le=12)
    code: str | None = Field(default=None, max_length=64)
    description: str | None = None
    is_enabled: bool | None = None


# ---- Class year details ----
class ClassYearDetailIn(BaseModel):
    year_no: int = Field(default=1, ge=1, le=12)
    name: str | None = Field(default=None, max_length=64)
    code: str | None = Field(default=None, max_length=64)
    max_internal_exam: int | None = Field(default=None, ge=0, le=20)
    best_internal_count: int | None = Field(default=None, ge=0, le=20)
    elective_subject_count: int | None = Field(default=None, ge=0, le=20)
    is_enabled: bool = True


class ClassYearDetailsSave(BaseModel):
    class_id: str
    academic_year_id: str | None = None
    years: list[ClassYearDetailIn]


class ClassYearDetailOut(ORMModel):
    id: str
    class_id: str
    academic_year_id: str | None = None
    year_no: int
    name: str | None = None
    code: str | None = None
    max_internal_exam: int | None = None
    best_internal_count: int | None = None
    elective_subject_count: int | None = None
    is_enabled: bool = True


# ---- Section ----
class SectionCreate(BaseModel):
    class_id: str
    name: str = Field(min_length=1, max_length=16)
    capacity: int = Field(default=40, ge=1, le=200)
    class_teacher_id: str | None = None
    # A second class teacher for the section (Principal BUG-004), kept in the
    # long-standing sections.assistant_teacher_id column: no migration.
    assistant_teacher_id: str | None = None


class SectionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=16)
    capacity: int | None = Field(default=None, ge=1, le=200)
    class_teacher_id: str | None = None
    assistant_teacher_id: str | None = None


class SectionOut(ORMModel):
    id: str
    class_id: str
    name: str
    capacity: int
    class_teacher_id: str | None
    assistant_teacher_id: str | None = None


# ---- Subject ----
class SubjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=1, max_length=32)
    academic_year_id: str | None = None
    class_id: str | None = None
    class_year_detail_id: str | None = None
    sort_order: int = Field(default=0, ge=0, le=999)
    total_marks: float | None = Field(default=None, ge=0, le=9999)
    passing_marks: float | None = Field(default=None, ge=0, le=9999)
    is_elective: bool = False
    is_enabled: bool = True

    @model_validator(mode="after")
    def _marks(self):
        """A pass mark above the total is a subject nobody can pass.

        The form accepted passing 150 out of a total of 100, and the mark entry
        screens compare against it on every result.
        """
        if (
            self.total_marks is not None
            and self.passing_marks is not None
            and self.passing_marks > self.total_marks
        ):
            raise ValueError(
                "Passing marks cannot be more than the total marks "
                f"({self.passing_marks:g} of {self.total_marks:g})."
            )
        return self


class SubjectOut(ORMModel):
    id: str
    name: str
    code: str
    academic_year_id: str | None = None
    class_id: str | None = None
    class_year_detail_id: str | None = None
    sort_order: int = 0
    total_marks: float | None = None
    passing_marks: float | None = None
    is_elective: bool = False
    is_enabled: bool = True
    created_at: datetime | None = None


class SubjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    code: str | None = Field(default=None, min_length=1, max_length=32)
    academic_year_id: str | None = None
    class_id: str | None = None
    class_year_detail_id: str | None = None
    sort_order: int | None = Field(default=None, ge=0, le=999)
    total_marks: float | None = Field(default=None, ge=0, le=9999)
    passing_marks: float | None = Field(default=None, ge=0, le=9999)
    is_elective: bool | None = None
    is_enabled: bool | None = None

    @model_validator(mode="after")
    def _marks(self):
        """A pass mark above the total is a subject nobody can pass.

        The form accepted passing 150 out of a total of 100, and the mark entry
        screens compare against it on every result.
        """
        if (
            self.total_marks is not None
            and self.passing_marks is not None
            and self.passing_marks > self.total_marks
        ):
            raise ValueError(
                "Passing marks cannot be more than the total marks "
                f"({self.passing_marks:g} of {self.total_marks:g})."
            )
        return self


# ---- Staff ----
_NOT_A_NAME = {"none", "null", "undefined", "nan"}


def _staff_last_name(v: object) -> object:
    """A blank last name, or the word a program wrote for a missing one, is no
    last name: "Divyansh None" (Principal BUG-233)."""
    if isinstance(v, str) and (not v.strip() or v.strip().lower() in _NOT_A_NAME):
        return None
    return v.strip() if isinstance(v, str) else v


def _tidy_designation(v: object) -> object:
    return " ".join(str(v).split()) if isinstance(v, str) else v


def staff_designation(v: object) -> object:
    """A designation is a role in words, at most 80 characters: "3425567894" was
    stored as one and counted in the HR reports (Principal BUG-233). Checked on
    a new employee, and on an edit only when it changes the designation
    (people.update_staff)."""
    if v is None:
        return v
    d = " ".join(str(v).split())
    if not d:
        raise ValueError("Designation is required.")
    if len(d) > 80:
        raise ValueError("Designation can be at most 80 characters.")
    if not re.search(r"[A-Za-z]", d):
        raise ValueError("Designation must be a role in words, such as Teacher or Accountant.")
    return d


class StaffCreate(BaseModel):
    # Blank: the school's next EMP-<n> is given (Principal BUG-134).
    employee_no: str = Field(default="", max_length=32)
    first_name: str = Field(min_length=1, max_length=128)
    last_name: str | None = None
    email: str | None = None
    phone: str | None = None
    designation: str = "Teacher"
    status: str = Field(default="active", pattern=r"^(active|inactive)$")
    user_id: str | None = None
    profile: dict = Field(default_factory=dict)

    _last = field_validator("last_name", mode="before")(_staff_last_name)
    _designation = field_validator("designation")(staff_designation)


class StaffUpdate(BaseModel):
    # Employee ID is on the edit form and was NOT on this model, so pydantic
    # dropped it: the office corrected an employee number, the save reported
    # success, and the record kept the old one. Every other field the form
    # sends is here — this was the one hole.
    employee_no: str | None = Field(default=None, min_length=1, max_length=32)
    first_name: str | None = None
    last_name: str | None = None
    email: str | None = None
    phone: str | None = None
    designation: str | None = None
    status: str | None = Field(default=None, pattern=r"^(active|inactive)$")
    profile: dict | None = None

    _last = field_validator("last_name", mode="before")(_staff_last_name)
    # Tidied here; refused only when the edit changes it (people.update_staff).
    _designation = field_validator("designation")(_tidy_designation)


class StaffSelfUpdate(BaseModel):
    """The fields an employee may change about themselves.

    Deliberately much narrower than ``StaffUpdate``. Designation, employee
    number, status, school and role are the office's record OF an employee, not
    the employee's own account details — a teacher who could set their own
    designation could grant themselves whatever a designation unlocks. The
    profile screen offered ROLE, SCHOOL and EMPLOYEE ID as free-text inputs;
    none of them arrive here, and the screen no longer offers them.

    What is left is what a person legitimately keeps current: how to reach them,
    and who to call if something happens to them at work.
    """

    phone: str | None = Field(default=None, max_length=32)
    emergency_contact: str | None = Field(default=None, max_length=64)
    emergency_relation: str | None = Field(default=None, max_length=64)

    @field_validator("phone", "emergency_contact")
    @classmethod
    def _plausible_number(cls, v: str | None) -> str | None:
        """A phone number, or nothing.

        The form accepted "not-a-phone!!" and reported success, so this is the
        first thing between a typo and the number the school would ring in an
        emergency. Deliberately permissive about shape — countries differ, and
        staff record extensions and landlines — but it has to be dialable.
        """
        if v is None:
            return None
        v = v.strip()
        if not v:
            return None
        if not re.fullmatch(r"[0-9+()\-.\s]{6,32}", v):
            raise ValueError("Enter a phone number using digits, spaces, + - ( ) only.")
        return v


class StaffOut(ORMModel):
    id: str
    # The tenant this record lives in — see StudentOut. Matters in the super
    # admin's pooled "All schools" view, where rows from every school share a table.
    school_id: str
    employee_no: str
    first_name: str
    last_name: str | None
    email: str | None
    phone: str | None
    designation: str
    status: str
    user_id: str | None
    profile: dict = {}


# ---- Student ----
def _not_in_the_future(v: date | None) -> date | None:
    """A date of birth in the future is a typo, always.

    The date picker offered 2030 and the form took it; nothing downstream
    checks, so the child's age — which decides class eligibility and shows on
    every certificate — would have been negative.
    """
    if v is not None and v > date.today():
        raise ValueError("Date of birth cannot be in the future")
    return v


class StudentCreate(BaseModel):
    # Blank = the server issues the next number in the school's admission series.
    admission_no: str | None = Field(default=None, max_length=32)
    first_name: str = Field(min_length=1, max_length=128)
    last_name: str | None = None
    gender: str | None = Field(default=None, pattern=r"^(male|female|other)$")
    date_of_birth: date | None = None
    roll_no: str | None = None
    section_id: str | None = None
    academic_year_id: str | None = None
    user_id: str | None = None
    profile: dict = Field(default_factory=dict)

    @field_validator("date_of_birth")
    @classmethod
    def _dob(cls, v: date | None) -> date | None:
        return _not_in_the_future(v)


class StudentUpdate(BaseModel):
    first_name: str | None = None
    last_name: str | None = None
    # Edit Student has an Admission No. box; without this field the change was
    # dropped on the floor and the save still answered 200 (STU-044).
    admission_no: str | None = Field(default=None, min_length=1, max_length=32)
    gender: str | None = Field(default=None, pattern=r"^(male|female|other)$")
    date_of_birth: date | None = None
    roll_no: str | None = None
    section_id: str | None = None
    # Promotion moves a child forward in time as well as up a class. Without
    # this the session could not be changed at all, so "enrol last year's
    # cohort in the new session" had no way to happen.
    academic_year_id: str | None = None
    status: str | None = Field(default=None, pattern=r"^(active|inactive|graduated|transferred)$")
    profile: dict | None = None

    @field_validator("date_of_birth")
    @classmethod
    def _dob(cls, v: date | None) -> date | None:
        return _not_in_the_future(v)


class StudentOut(ORMModel):
    id: str
    # The tenant this record lives in. Always set (it is the RLS key), but a
    # scoped caller already knows it — it matters to the super admin's pooled
    # "All schools" view, where rows from every tenant sit in one table and are
    # otherwise indistinguishable.
    school_id: str
    admission_no: str
    first_name: str
    last_name: str | None
    gender: str | None
    date_of_birth: date | None
    roll_no: str | None
    section_id: str | None
    academic_year_id: str | None
    status: str
    user_id: str | None  # linked login account (used for billing/messaging)
    profile: dict = {}
    # Bulk-migration provenance. Stored since Module 19 but never surfaced, so a
    # record imported from a school's old ERP looked hand-entered. The super
    # admin's student detail view reads these to answer "where did this row come
    # from?" during onboarding and support work. Optional: pre-migration records
    # and anything created through the form legitimately have none.
    legacy_id: str | None = None
    source_system: str | None = None
    migration_batch_id: str | None = None
    orig_admission_date: date | None = None
    attendance_from: date | None = None
    # When the row was created — the New Admission Report's admission date when
    # no original admission date was recorded.
    created_at: datetime | None = None
    # "Class 10 · A", resolved from the section. Not stored on the row: filled in
    # by the readers whose caller cannot look a section up for themselves — a
    # parent holds no ERP_READ, so /classes and /sections are refused them and
    # their child's report card printed with no class on it at all. Left None
    # everywhere else; staff screens already join the section themselves.
    class_label: str | None = None
    # The linked primary guardian, so a roster names the same parent the child's
    # own profile does instead of the one typed on the admission form. None when
    # the family has no guardian record — the reader falls back to the profile.
    guardian_name: str | None = None
    # The section's class teacher, for the parent's My Children card (Parent
    # BUG-013); the user id lets the card open a conversation with them.
    class_teacher: str | None = None
    class_teacher_user_id: str | None = None
    guardian_phone: str | None = None



class StudentGuardianOut(BaseModel):
    """One parent/guardian on a student's own profile."""

    name: str
    relation: str
    phone: str | None = None
    email: str | None = None
    is_primary: bool = False


class StudentSelfProfileOut(BaseModel):
    """Everything the student portal's Profile page needs, in one call.

    The page used to hardcode a fictitious "Dev Student" because the pieces were
    spread across staff-only endpoints (``/classes``, ``/sections``, ``/staff``)
    that a student token is rightly refused. Rather than widen those, this
    resolves the caller's OWN record and the labels that hang off it. Every
    field is derived from the caller's row — there is no id in the URL to
    tamper with.
    """

    student: StudentOut
    # Resolved labels. Null where the school has not set the thing up yet, so
    # the page can show a dash instead of inventing a value.
    class_name: str | None = None
    section_name: str | None = None
    class_label: str | None = None       # "Class 6 · A", ready to print
    academic_year: str | None = None
    class_teacher: str | None = None
    # The class's enabled subjects for this session, in the school's order.
    # Empty when the school has not set any up.
    subjects: list[str] = []
    # Contact identity, from the linked login account rather than a literal.
    email: str | None = None
    phone: str | None = None
    guardians: list[StudentGuardianOut] = []


# ---- Guardian ----
#
# A guardian's phone is the number the school rings when a child is ill, so it
# is held to the same rule as every other contact field here: "abc" and "a@b"
# were saved as typed, and Upload Student had been refusing exactly those for
# its own rows all along (STU-090).
class GuardianCreate(BaseModel):
    first_name: str = Field(min_length=1, max_length=128)
    last_name: str | None = None
    relation: str = "parent"
    phone: str | None = None
    email: str | None = None
    # Link this guardian to an existing auth user so they can use the Parent Portal.
    user_id: str | None = None
    is_primary: bool = True

    _blank = field_validator("phone", "email", "last_name", mode="before")(_blank_to_none)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        return _valid_phone(v)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        return _valid_email(v)


class GuardianUpdate(BaseModel):
    first_name: str | None = None
    last_name: str | None = None
    relation: str | None = None
    phone: str | None = None
    email: str | None = None
    # Link this guardian to an auth user (id) to grant Parent Portal access.
    user_id: str | None = None

    _blank = field_validator("phone", "email", "last_name", mode="before")(_blank_to_none)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        return _valid_phone(v)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        return _valid_email(v)


class GuardianOut(ORMModel):
    id: str
    first_name: str
    last_name: str | None
    relation: str
    phone: str | None
    email: str | None
    user_id: str | None = None


class GuardianStudentLink(BaseModel):
    student_id: str
    student_name: str
    section_id: str | None = None
    is_primary: bool = True


class GuardianRow(BaseModel):
    """A guardian plus the students they're linked to (for the Parents list)."""
    id: str
    first_name: str
    last_name: str | None
    relation: str
    phone: str | None
    email: str | None
    user_id: str | None
    students: list[GuardianStudentLink] = []


# ---- Timetable ----
def _period_runs_forwards(start: time | None, end: time | None) -> None:
    """A period has to end after it begins.

    Add Slot took Start 10:00 with End 09:00 and saved it without a word. The
    grid then showed "10:00 - 09:00", and everything that reads a slot's hours
    — the clash guard, period attendance, the parent's day view — was handed a
    window that no minute of the day falls inside.

    A period of zero length is refused for the same reason: it is a row the
    bell can never ring for.
    """
    if start and end and end <= start:
        raise ValueError("The end time must be after the start time.")


class TimetableSlotCreate(BaseModel):
    section_id: str
    subject_id: str
    teacher_id: str | None = None
    day_of_week: int = Field(ge=0, le=6)
    period_no: int = Field(ge=1, le=15)
    start_time: time | None = None
    end_time: time | None = None

    @model_validator(mode="after")
    def _check_times(self):
        _period_runs_forwards(self.start_time, self.end_time)
        return self


class TimetableSlotUpdate(BaseModel):
    """Partial update for a single slot — only the provided fields change."""

    subject_id: str | None = None
    teacher_id: str | None = None
    day_of_week: int | None = Field(default=None, ge=0, le=6)
    period_no: int | None = Field(default=None, ge=1, le=15)
    start_time: time | None = None
    end_time: time | None = None

    # Only catches an edit that sends both hours. One of the two moving on its
    # own is checked against the hour already stored, in update_slot.
    @model_validator(mode="after")
    def _check_times(self):
        _period_runs_forwards(self.start_time, self.end_time)
        return self


class TimetableSlotOut(ORMModel):
    id: str
    section_id: str
    subject_id: str | None
    teacher_id: str | None
    day_of_week: int
    period_no: int
    start_time: time | None
    end_time: time | None
    is_break: bool = False
    label: str | None = None


class MessageOut(BaseModel):
    message: str


# ============================================================================
# Setup module (Configuration)
# ============================================================================
class SchoolSettingIn(BaseModel):
    value: dict


class SchoolSettingOut(ORMModel):
    key: str
    value: dict
    updated_at: datetime | None = None


class HouseCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    color: str = Field(default="blue", max_length=16)
    master: str | None = Field(default=None, max_length=128)
    members: int = Field(default=0, ge=0)
    points: int = Field(default=0, ge=0)
    senior: int = Field(default=0, ge=0)
    middle: int = Field(default=0, ge=0)
    junior: int = Field(default=0, ge=0)
    male: int = Field(default=0, ge=0)
    female: int = Field(default=0, ge=0)
    is_active: bool = True
    # The classes the house takes, by name; none for every class (BUG-306).
    # Kept in the house_classes settings document, not on the row.
    classes: list[str] | None = Field(default=None, max_length=100)


class HouseUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    color: str | None = Field(default=None, max_length=16)
    master: str | None = Field(default=None, max_length=128)
    members: int | None = Field(default=None, ge=0)
    points: int | None = Field(default=None, ge=0)
    senior: int | None = Field(default=None, ge=0)
    middle: int | None = Field(default=None, ge=0)
    junior: int | None = Field(default=None, ge=0)
    male: int | None = Field(default=None, ge=0)
    female: int | None = Field(default=None, ge=0)
    is_active: bool | None = None
    classes: list[str] | None = Field(default=None, max_length=100)


class HouseOut(ORMModel):
    id: str
    name: str
    color: str
    master: str | None
    members: int
    points: int
    senior: int
    middle: int
    junior: int
    male: int
    female: int
    is_active: bool
    #: The classes it takes; empty when it takes every class.
    classes: list[str] = Field(default_factory=list)


class SetupAuditOut(ORMModel):
    id: str
    actor_id: str | None
    resource: str
    action: str
    summary: str | None
    created_at: datetime


class UserPreferenceIn(BaseModel):
    value: dict


class UserPreferenceOut(ORMModel):
    key: str
    value: dict
    updated_at: datetime | None = None


# ============================================================================
# Bulk Migration & Provisioning (Module 19)
# ============================================================================
class RawRow(BaseModel):
    """A mapped source row (columns from the legacy export)."""

    admission_no: str = Field(min_length=1, max_length=32)
    # The Add Student form has one Full Name box; a sheet may carry that, or a
    # First Name and Last Name. A full name is split as the form splits it.
    name: str | None = Field(default=None, max_length=256)
    first_name: str | None = Field(default=None, max_length=128)
    last_name: str | None = None
    gender: str | None = None
    date_of_birth: str | None = None          # ISO string; parsed at commit
    roll_no: str | None = None
    class_name: str | None = None
    section_name: str | None = None
    legacy_id: str | None = None
    orig_admission_date: str | None = None
    guardian_name: str | None = None
    guardian_phone: str | None = None
    guardian_email: str | None = None
    guardian_relation: str | None = "parent"
    prior_dues: float | None = None
    annual_income: float | None = None
    # One row is one student in one session: the same student on several rows,
    # one per session, gives them their class history. Blank = the current session.
    session: str | None = None
    # How that session ended for the student: promoted (default for a past
    # session), completed (passed out), withdrawn (left), transferred.
    session_status: str | None = None
    # The admission form's details, stored on the student's profile.
    blood_group: str | None = None
    category: str | None = None
    religion: str | None = None
    nationality: str | None = None
    aadhaar: str | None = None
    pen: str | None = None
    apaar: str | None = None
    smart_card: str | None = None
    reg_no: str | None = None
    admission_type: str | None = None
    previous_school: str | None = None
    email: str | None = None
    phone: str | None = None
    address: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    remarks: str | None = None
    father_name: str | None = None
    father_phone: str | None = None
    father_email: str | None = None
    father_occupation: str | None = None
    father_aadhaar: str | None = None
    mother_name: str | None = None
    mother_phone: str | None = None
    mother_email: str | None = None
    mother_occupation: str | None = None
    mother_aadhaar: str | None = None
    # The rest of the admission forms (Start Admission's Basic, Academic,
    # Admission, Hostel, Transport and Parent cards), under the same profile keys.
    height: str | None = None
    weight: str | None = None
    father_qualification: str | None = None
    mother_qualification: str | None = None
    permanent_address: str | None = None
    prev_course: str | None = None
    prev_passing_year: str | None = None
    prev_marks: str | None = None
    prev_institution: str | None = None
    fee_plan: str | None = None
    hostel_required: str | None = None
    hostel_name: str | None = None
    hostel_room: str | None = None
    transport_required: str | None = None
    transport_route: str | None = None
    bus_no: str | None = None

    @model_validator(mode="after")
    def _split_full_name(self) -> RawRow:
        """Full Name -> first name and the rest, the way the Add Student form saves it."""
        if not (self.first_name or "").strip() and (self.name or "").strip():
            first, _, rest = " ".join(self.name.split()).partition(" ")
            self.first_name = first
            self.last_name = self.last_name or rest or None
        return self


class BatchCreate(BaseModel):
    source_system: str = Field(min_length=1, max_length=64)
    file_name: str | None = Field(default=None, max_length=255)


class BatchUpdate(BaseModel):
    """Edit an import batch: its name, as the Import Batch Overview lists it
    (sheet Pushkar BUG-171). The rows themselves are corrected one by one (Fix)."""
    source_system: str = Field(min_length=1, max_length=64)

    @field_validator("source_system")
    @classmethod
    def _named(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Give the batch a name")
        return v


class MigrationBatchImpact(BaseModel):
    """What deleting a batch takes with it (sheet Pushkar BUG-171): the
    students it created that are still in the school, the past-session class
    records it added to students who were already there, and the parents left
    with no other child. ``removed`` (after a delete) names the sessions,
    classes and sections it had added that nothing else used."""
    rows: int
    students: int
    class_records: int
    parents: int
    removed: list[str] = Field(default_factory=list)


class MigrationSummaryOut(BaseModel):
    """Every import of the school counted from its rows (sheet Pushkar BUG-170).
    ``rows`` keys: uploaded (not validated yet), validated (passed, waiting for
    Approve), approved (staged, waiting for Provision), provisioned, failed
    (refused at validation or provisioning), skipped (already in the school for
    that session), rolled_back."""
    batches: int
    batches_provisioned: int
    batches_pending_validation: int
    total_rows: int
    students: int
    rows: dict[str, int]


class RowsUpload(BaseModel):
    rows: list[RawRow] = Field(min_length=1)


class RowFix(BaseModel):
    """Corrected source values for one failed row (merged over the existing raw)."""
    raw: dict[str, str | float | None] = Field(default_factory=dict)


class MigrationBatchOut(ORMModel):
    id: str
    source_system: str
    file_name: str | None
    uploaded_by: str | None
    # Who uploaded it, by name, and whether the file itself is kept (0087).
    uploaded_by_name: str | None = None
    file_size: int | None = None
    has_file: bool = False
    total_rows: int
    success_count: int
    error_count: int
    status: str
    started_at: datetime
    completed_at: datetime | None


class BatchFileUpload(BaseModel):
    """The uploaded sheet, as the browser read it: base64 of the file's bytes."""
    file_name: str = Field(min_length=1, max_length=255)
    content_type: str | None = Field(default=None, max_length=128)
    data: str = Field(min_length=1, max_length=14_000_000)  # ~10 MB of file


class MigrationActivityOut(BaseModel):
    id: str
    action: str
    summary: str | None
    actor_name: str | None
    actor_email: str | None
    created_at: datetime | None


class MigrationRowOut(ORMModel):
    id: str
    batch_id: str
    row_index: int
    raw: dict
    validation_errors: list | None
    dedup_status: str
    matched_student_id: str | None
    status: str
    student_id: str | None
    provisioning: dict | None


# ---- Attendance ----
class AttendanceMark(BaseModel):
    person_type: str = Field(pattern=r"^(student|staff)$")
    person_id: str
    date: date
    status: str = Field(pattern=r"^(present|absent|late)$")
    section_id: str | None = None


class AttendanceBulk(BaseModel):
    records: list[AttendanceMark]


class AttendanceOut(ORMModel):
    id: str
    person_type: str
    person_id: str
    date: date
    status: str
    section_id: str | None = None


class AttendanceSummary(BaseModel):
    date: date
    person_type: str
    total: int
    present: int
    absent: int
    late: int
    present_pct: float


# ---- Leave ----
# A leave type is a short code, not a display name: schools add their own types
# (Accident, Maternity, ...) from the Leave Type screen, so the old
# casual|sick|earned|unpaid whitelist rejected anything they created. The bound
# matches leave_requests.leave_type, which is varchar(16); the human label lives
# in the school's `leave_types` setting.
LEAVE_TYPE_CODE = r"^[a-z][a-z0-9_]{0,15}$"


class LeaveCreate(BaseModel):
    staff_id: str
    leave_type: str = Field(default="casual", pattern=LEAVE_TYPE_CODE)
    from_date: date
    to_date: date
    reason: str | None = None
    # The office's "Record past leave" tick on Add Employee Leave (sheet round 10,
    # BUG-98): only with it may from_date be a past day, back to the start of the
    # current session (hr.backdated_floor). Off, a past day is refused as before.
    # LeaveApply (self-service) has no such field, so staff can never send it.
    backdated: bool = False


class LeaveApply(BaseModel):
    """A staff member applying for their OWN leave — staff_id comes from the token."""
    leave_type: str = Field(default="casual", pattern=LEAVE_TYPE_CODE)
    from_date: date
    to_date: date
    reason: str | None = None


class LeaveDecision(BaseModel):
    status: str = Field(pattern=r"^(approved|rejected)$")


class LeaveOut(ORMModel):
    id: str
    staff_id: str
    leave_type: str
    from_date: date
    to_date: date
    days: int
    reason: str | None
    status: str
    decided_by: str | None = None
    decided_at: datetime | None = None


class LeaveBalanceOut(BaseModel):
    """One leave type's allowance for one employee this calendar year.

    ``used`` is what the server counts against ``assigned`` (pending + approved),
    ``taken`` only the approved days (sheet round 9, BUG-91 / BUG-95)."""
    code: str
    name: str
    paid: bool
    assigned: int
    taken: int
    pending: int
    used: int
    balance: int


# ---- Payroll ----
class PayrollRunCreate(BaseModel):
    # Defaults to the current calendar month server-side when omitted.
    month: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")
    # Generate for ONE employee instead of every active staff member.
    staff_id: str | None = None
    # Or for the employees ticked on Create Employee Salary (Principal BUG-020).
    # Like "everyone", a month is topped up: those who already have a payslip
    # are left as they are unless ``replace`` is set.
    staff_ids: list[str] | None = Field(default=None, min_length=1, max_length=5000)
    # Re-generating a month that already has payslips is refused (409) unless
    # the caller says so explicitly — a second run must never double-pay.
    replace: bool = False


class PayslipPayIn(BaseModel):
    """Mark a whole month (optionally one employee, or the ticked ones) as paid."""

    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    staff_id: str | None = None
    staff_ids: list[str] | None = Field(default=None, min_length=1, max_length=5000)


class PayslipPayOut(BaseModel):
    month: str
    updated: int
    # Payslips left pending because their net pay is zero — an employee with no
    # salary structure. Reported so the caller can say why the count is short.
    skipped_zero: int = 0
    run_status: str | None = None


class PayslipOut(ORMModel):
    id: str
    run_id: str
    staff_id: str
    month: str
    basic: float
    allowances: float
    deductions: float
    net: float
    status: str
    lines: list[dict] = []
    employer: dict = {}
    gross: float | None = None
    working_days: int | None = None
    paid_days: float | None = None
    lop_days: float = 0
    arrears: float = 0
    # When the salary was released (Salary Payment Process); None while pending.
    paid_at: datetime | None = None


class PayrollRunOut(ORMModel):
    id: str
    month: str
    status: str
    staff_count: int
    total_net: float
    notes: str | None = None
    created_at: datetime | None = None
    # This run only (a run's totals cover the whole month): payslips written
    # now, and ticked employees left as they were because they already had one.
    generated: int | None = None
    already: int | None = None


# ---- HR staff summary (one row per staff for the HR & Payroll table) ----
class StaffHrRow(BaseModel):
    staff_id: str
    attendance_present: int
    attendance_total: int
    attendance_pct: float | None      # null when no attendance marked this month
    leave_allotment: int
    leave_balance: int
    payroll_status: str | None        # 'paid' | 'pending' | null (no payslip this month)
    net_pay: float | None             # null when no payslip this month


class StaffHrSummary(BaseModel):
    month: str
    pending_leave: int                # count of pending leave requests (school-wide)
    payroll_total: float | None       # total net for the month, null if no run yet
    payroll_status: str | None        # latest run status for the month
    rows: list[StaffHrRow]


# ---- Admissions ----
# The five built-in sources plus any school-defined "Primary Source" (the
# Add Primary Source screen), stored as a lower-case slug (e.g. "newspaper").
_SOURCE = r"^[a-z0-9_]{1,16}$"
_STAGE = r"^(enquiry|application|interview|offer|enrolled)$"
_DOC = r"^(pending|complete|missing)$"
# Where following up an enquiry has got to (kept in the application's `extra`, under "follow").
_FOLLOW = r"^(new|contacted|follow_up|not_interested)$"
_CONTACT = r"^(call|whatsapp|sms|email|any)$"
# "admission_invoiced" is the state between the two that had no name: the
# admission fee has been RAISED and not yet paid. Without it, enrolling an
# applicant left the pipeline reading "Not Started" over a live ₹1000 invoice.
_FEE = r"^(not_started|registration_paid|admission_invoiced|admission_paid)$"



class AdmissionCreate(BaseModel):
    """An enquiry, from staff.

    Every length here matches the column it is written to. Without them a
    600-character note reached Postgres, violated `String(512)`, and surfaced as
    "An unexpected error occurred" — a 500 for what is a user correcting a
    field, and the enquiry silently lost.
    """

    applicant_name: str = Field(min_length=1, max_length=256)
    # The session the child would join, by name. Blank: the school's current one.
    academic_year: str = Field(default="", max_length=16)
    class_applied: str | None = Field(default=None, max_length=64)
    parent_name: str | None = Field(default=None, max_length=256)
    phone: str | None = None
    email: str | None = Field(default=None, max_length=320)
    source: str = Field(default="website", pattern=_SOURCE)
    stage: str = Field(default="enquiry", pattern=_STAGE)
    notes: str | None = Field(default=None, max_length=512)
    # A direct admission is mirrored into the pipeline after the fact, already
    # enrolled and already invoiced. Without these two the mirror row could say
    # neither: it landed on "Not Started" over a fee that had just been raised,
    # and "Enrolled" with nothing to open, because the student it was made from
    # could not be named.
    fee_status: str = Field(default="not_started", pattern=_FEE)
    enrolled_student_id: str | None = None
    # Following the enquiry up: its status, the next thing to do and when.
    follow_status: str | None = Field(default=None, pattern=_FOLLOW)
    next_action: str | None = Field(default=None, max_length=256)
    next_action_on: date | None = None
    # Who is following the enquiry up, how the family wants to be reached, and the campaign
    # it came from (stored in `extra.lead`).
    assigned_to: str | None = Field(default=None, max_length=120)
    contact_mode: str | None = Field(default=None, pattern=_CONTACT)
    campaign_id: str | None = Field(default=None, max_length=64)
    # Where the family lives (stored in `extra.address`), for the catchment map.
    locality: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, max_length=80)
    pincode: str | None = Field(default=None, pattern=r"^[0-9]{6}$|^$")

    @field_validator("phone", "email", "class_applied", "parent_name", "notes", mode="before")
    @classmethod
    def _blank_is_none(cls, v: object) -> object:
        return _blank_to_none(v)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        return _valid_phone(v)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        return _valid_email(v)


class PublicEnquiryCreate(BaseModel):
    """A prospective parent submitting an admission enquiry from the public form.
    The school is resolved from its subdomain slug; no auth."""

    school_slug: str = Field(min_length=2, max_length=120)
    applicant_name: str = Field(min_length=2, max_length=256)
    # Blank: the school's current session.
    academic_year: str = Field(default="", max_length=16)
    class_applied: str | None = Field(default=None, max_length=64)
    parent_name: str | None = Field(default=None, max_length=256)
    phone: str | None = None
    email: str | None = Field(default=None, max_length=320)
    source: str = Field(default="website", max_length=32)
    # Honeypot: the form hides this box from people; a bot fills it in.
    company: str | None = Field(default=None, max_length=200)

    @field_validator("phone", "email", "class_applied", "parent_name", mode="before")
    @classmethod
    def _blank_is_none(cls, v: object) -> object:
        return _blank_to_none(v)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        return _valid_phone(v)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        return _valid_email(v)


class AdmissionUpdate(BaseModel):
    applicant_name: str | None = Field(default=None, min_length=1, max_length=256)
    class_applied: str | None = Field(default=None, max_length=64)
    parent_name: str | None = Field(default=None, max_length=256)
    phone: str | None = None
    email: str | None = Field(default=None, max_length=320)
    source: str | None = Field(default=None, pattern=_SOURCE)
    stage: str | None = Field(default=None, pattern=_STAGE)
    doc_status: str | None = Field(default=None, pattern=_DOC)
    missing_docs: int | None = Field(default=None, ge=0)
    fee_status: str | None = Field(default=None, pattern=_FEE)
    notes: str | None = Field(default=None, max_length=512)
    # Set when an enquiry is converted through the Start Admission form: links
    # the application to the Student it produced (and marks it converted).
    enrolled_student_id: str | None = None
    # Following the enquiry up (stored in `extra.follow`); a blank next action clears it.
    follow_status: str | None = Field(default=None, pattern=_FOLLOW)
    next_action: str | None = Field(default=None, max_length=256)
    next_action_on: date | None = None
    # Who is following the enquiry up, how the family wants to be reached, and the campaign
    # it came from (stored in `extra.lead`).
    assigned_to: str | None = Field(default=None, max_length=120)
    contact_mode: str | None = Field(default=None, pattern=_CONTACT)
    campaign_id: str | None = Field(default=None, max_length=64)
    # Where the family lives (stored in `extra.address`), for the catchment map.
    locality: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, max_length=80)
    pincode: str | None = Field(default=None, pattern=r"^[0-9]{6}$|^$")

    @field_validator("phone", "email", "class_applied", "parent_name", "notes", mode="before")
    @classmethod
    def _blank_is_none(cls, v: object) -> object:
        return _blank_to_none(v)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str | None) -> str | None:
        return _valid_phone(v)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        return _valid_email(v)


class AdmissionOut(ORMModel):
    id: str
    application_no: str
    academic_year: str
    applicant_name: str
    class_applied: str | None
    parent_name: str | None
    phone: str | None
    email: str | None
    source: str
    stage: str
    doc_status: str
    missing_docs: int
    fee_status: str
    notes: str | None = None
    enrolled_student_id: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    # Following the enquiry up, read from `extra.follow`. "new" until someone records otherwise.
    follow_status: str = "new"
    next_action: str | None = None
    next_action_on: date | None = None
    # From `extra.lead`: who follows it up, how the family wants to be reached, the campaign.
    assigned_to: str | None = None
    contact_mode: str | None = None
    campaign_id: str | None = None
    # From `extra.address`: where the family lives.
    locality: str | None = None
    city: str | None = None
    pincode: str | None = None
    # From the admission payments: the application form (number, sold_on, returned_on)
    # and the seat (status reserved | confirmed | released, and when).
    form: dict | None = None
    seat: dict | None = None

    @model_validator(mode="before")
    @classmethod
    def _follow_from_extra(cls, data: object) -> object:
        if isinstance(data, dict):
            follow = ((data.get("extra") or {}).get("follow") or {}) if isinstance(data.get("extra"), dict) else {}
            extra = data.get("extra") if isinstance(data.get("extra"), dict) else {}
            lead = extra.get("lead") or {}
            data = {**data, "follow_status": follow.get("status") or "new", "next_action": follow.get("next_action"), "next_action_on": follow.get("next_action_on"),
                    "assigned_to": lead.get("assigned_to"), "contact_mode": lead.get("contact_mode"), "campaign_id": lead.get("campaign_id"),
                    "form": extra.get("form") or None, "seat": extra.get("seat") or None,
                    "locality": (extra.get("address") or {}).get("locality"), "city": (extra.get("address") or {}).get("city"),
                    "pincode": (extra.get("address") or {}).get("pincode")}
        return data


class FunnelStage(BaseModel):
    label: str
    value: int


class SourceCount(BaseModel):
    source: str
    value: int


class AdmissionSummary(BaseModel):
    total_enquiries: int
    applications_received: int
    interviews: int
    offers_sent: int
    enrolled: int
    enrolled_students: int          # students actually on roll in the school
    conversion_pct: float
    funnel: list[FunnelStage]
    sources: list[SourceCount]


# ---- Certificates ----
# The 12 kinds the Certificate module issues. "transfer" is the School Leaving
# certificate's stored name; the rest match their screens one-for-one. Widened
# from five because seven of the screens had no type they could be saved under.
_CERT_TYPE = (
    r"^(bonafide|transfer|character|study|fee|conduct|migration|provisional"
    r"|attendance|experience|salary|insurance)$"
)
_CERT_STATUS = r"^(draft|pending|issued|verified|rejected)$"


class CertificateAttendance(BaseModel):
    """The attendance an Attendance Certificate certifies.

    Two ways (Principal BUG-022). With a period (`start`, `end`) and a chosen
    student, the counts are the attendance register's for that period: the API
    works them out and anything typed is ignored. Without a period they are the
    clerk's own, as before - a count the school agreed for a time it did not keep
    in Skolar. Either way they reach the template's `attendance.*` variables,
    which had no resolver for a certificate and so printed blank (CERT-028).
    """

    present: int | None = Field(default=None, ge=0)
    total: int | None = Field(default=None, ge=0)
    # Free text, because the form's field is: "90", "90.5", even "90%" - the
    # template prints its own % sign, so a typed one is stripped off.
    percentage: str | None = Field(default=None, max_length=16)
    # The period the register is counted over (Principal BUG-022).
    start: date | None = None
    end: date | None = None

    @model_validator(mode="after")
    def _present_within_total(self) -> "CertificateAttendance":
        # 5 days present out of 1 working day was issued without a word
        # (Principal BUG-128).
        if self.present is not None and self.total is not None and self.present > self.total:
            raise ValueError(f"Total present ({self.present}) cannot be more than total working days ({self.total})")
        if (self.start is None) != (self.end is None):
            raise ValueError("Give the period's start and end, or neither")
        if self.start is not None and self.end is not None and self.end < self.start:
            raise ValueError("The period's end cannot be before its start")
        return self

    @property
    def from_register(self) -> bool:
        return self.start is not None and self.end is not None


class CertificateTransfer(BaseModel):
    """What a transfer / migration certificate states about the leaving (Parent
    BUG-112). The date defaults to the day the student was marked as left."""

    reason: str = Field(min_length=3, max_length=200)
    last_date: date | None = None
    conduct: str | None = Field(default=None, max_length=60)
    # "Candidate qualified for higher classes" on the School Leaving form: the
    # form asked and never sent it, so the TC could not say whether the last
    # class was passed (Parent BUG-112).
    qualified: str | None = Field(default=None, pattern=r"^(Yes|No)$")


class CertificateCreate(BaseModel):
    student_id: str | None = None
    student_name: str = Field(min_length=1, max_length=256)
    adm_no: str | None = None
    class_section: str | None = None
    cert_type: str = Field(pattern=_CERT_TYPE)
    status: str = Field(default="issued", pattern=_CERT_STATUS)
    approved_by: str | None = None
    # Where the printed "Verify at …" line and the QR code should land, e.g.
    # "https://skolarbot.com/app/verify". The document is rendered the moment the
    # certificate is issued, so the base has to arrive with the issue — the print
    # call later cannot add it to a document that is already signed (CERT-048).
    verify_base_url: str | None = Field(default=None, max_length=300)
    # What the clerk typed on an Attendance Certificate. Rendered into the
    # document as it is issued; the certificate row itself does not keep it,
    # because the stored copy is the artefact a school hands over (CERT-028).
    attendance: CertificateAttendance | None = None
    # A transfer or migration certificate's leaving details (BUG-112).
    transfer: CertificateTransfer | None = None
    # The certificate's date, chosen on every certificate form and printed as
    # its date of issue. Required for one issued now (Principal BUG-125); a
    # request (pending) is dated when it is approved.
    issued_date: date | None = None


class CertificateUpdate(BaseModel):
    status: str | None = Field(default=None, pattern=_CERT_STATUS)
    approved_by: str | None = None
    transfer: CertificateTransfer | None = None
    # As on CertificateCreate: approving a request is where its document is
    # rendered, so that is the last moment the verify address can reach it.
    verify_base_url: str | None = Field(default=None, max_length=300)


class CertificateOut(ORMModel):
    id: str
    certificate_no: str
    student_id: str | None
    student_name: str
    adm_no: str | None
    class_section: str | None
    cert_type: str
    request_date: date
    issued_date: date | None
    status: str
    approved_by: str | None
    # The document issued from the school's own template (§22–26). NULL until the
    # certificate is issued, or until an older one is printed for the first time.
    issued_document_id: str | None = None


class CertTypeCount(BaseModel):
    cert_type: str
    value: int


class CertificateSummary(BaseModel):
    issued: int                 # issued + verified (live certificates)
    pending: int
    transfer: int               # transfer certificates count
    verification: int           # verified (verification completed)
    verified: int
    rejected: int
    total: int
    types: list[CertTypeCount]


# ---- Timetable auto-generate ----
class TimetableGenerate(BaseModel):
    section_id: str
    periods_per_day: int = Field(default=8, ge=1, le=12)   # teaching periods (excludes lunch)
    days: int = Field(default=6, ge=1, le=7)               # 6 = Mon–Sat
    period_minutes: int = Field(default=45, ge=20, le=120)
    start_hour: int = Field(default=8, ge=5, le=12)
    lunch_after: int = Field(default=4, ge=0, le=12)       # teaching periods before lunch (0 = no lunch)
    lunch_minutes: int = Field(default=30, ge=0, le=90)
    overwrite: bool = True


class TimetableGenerateResult(BaseModel):
    created: int
    days: int
    periods_per_day: int
    subjects_used: int
    teachers_used: int
    expert_matched: int = 0   # periods assigned to a teacher who teaches that subject
    # Periods left with nobody, because no teacher of that subject was free.
    # Only ever above zero when the school HAS said who teaches what: a period
    # nobody is mapped to is left open rather than given to the wrong teacher.
    unstaffed: int = 0
    # How many teachers have any subjects on file. Zero means the generator had
    # nothing to match on and spread the load instead — which the screen says,
    # because the week it produced looks exactly as finished either way.
    mapped_teachers: int = 0
    # Of the staffed periods, how many went to a teacher the school mapped to
    # this subject FOR THIS CLASS — the strongest evidence there is, and the
    # thing Employee Subject Mapping exists to record.
    class_matched: int = 0


# ---- Homework & Assignments ----
class HomeworkAttachment(BaseModel):
    name: str = Field(max_length=256)
    type: str = Field(default="", max_length=128)
    url: str  # data: URL (self-contained) or an https link


class HomeworkQuestion(BaseModel):
    """One question on a task. ``answer`` is the teacher's expected answer — read
    by the AI marker, never sent to a student. ``id`` is kept across edits so
    answers already handed in still point at their question."""

    id: str | None = Field(default=None, max_length=32)
    text: str = Field(max_length=5000)
    marks: int = Field(default=1, ge=1, le=1000)
    answer: str = Field(default="", max_length=5000)
    options: list[str] = Field(default_factory=list, max_length=10)


class HomeworkCreate(BaseModel):
    section_id: str
    academic_year_id: str | None = None
    title: str = Field(min_length=1, max_length=256)
    max_marks: int | None = None
    description: str = ""
    task_type: str = Field(default="homework", pattern=r"^(homework|assignment)$")
    publish_status: str = Field(default="published", pattern=r"^(draft|published|closed)$")
    allow_upload: bool = True
    notify: bool = True
    subject_id: str | None = None
    teacher_id: str | None = None
    assigned_date: date | None = None
    due_date: date | None = None
    last_submission_date: date | None = None
    total_students: int = Field(default=0, ge=0)
    submissions_count: int = Field(default=0, ge=0)
    attachments: list[HomeworkAttachment] = Field(default_factory=list)
    # Teacher-only answer key for the AI marker (see HomeworkTask.marking_guide).
    marking_guide: str | None = Field(default=None, max_length=20000)
    # Set question by question. When present, max_marks is their sum.
    questions: list[HomeworkQuestion] = Field(default_factory=list, max_length=100)


class HomeworkUpdate(BaseModel):
    """Editable fields of an existing task. Every field is optional — only the
    ones actually sent are applied (``exclude_unset``), so a partial edit never
    blanks the rest.

    This is typed rather than a bare ``dict`` because the date columns need real
    ``date`` objects: asyncpg rejects a "2026-08-26" string with "'str' object
    has no attribute 'toordinal'". Pydantic parses the wire string for us.

    ``section_id`` is deliberately absent — the task's notifications have already
    gone out to that section, so re-pointing it would leave the wrong class told.
    """

    title: str | None = Field(default=None, min_length=1, max_length=256)
    max_marks: int | None = None
    description: str | None = None
    task_type: str | None = Field(default=None, pattern=r"^(homework|assignment)$")
    publish_status: str | None = Field(default=None, pattern=r"^(draft|published|closed)$")
    allow_upload: bool | None = None
    notify: bool | None = None
    academic_year_id: str | None = None
    subject_id: str | None = None
    teacher_id: str | None = None
    assigned_date: date | None = None
    due_date: date | None = None
    last_submission_date: date | None = None
    marking_guide: str | None = Field(default=None, max_length=20000)
    # Whole-list replace. Existing ids are kept, so answers stay attached.
    questions: list[HomeworkQuestion] | None = Field(default=None, max_length=100)
    total_students: int | None = Field(default=None, ge=0)
    submissions_count: int | None = Field(default=None, ge=0)
    late_count: int | None = Field(default=None, ge=0)
    reviewed_count: int | None = Field(default=None, ge=0)
    # Send the full list you want to keep — it replaces the stored one, so
    # dropping an entry removes that file. An empty list clears them all.
    attachments: list[HomeworkAttachment] | None = None


class HomeworkOut(ORMModel):
    id: str
    section_id: str
    academic_year_id: str | None = None
    subject_id: str | None
    teacher_id: str | None
    title: str
    max_marks: int | None = None
    description: str = ""
    task_type: str
    publish_status: str = "published"
    allow_upload: bool = True
    notify: bool = True
    assigned_date: date
    due_date: date | None
    last_submission_date: date | None = None
    total_students: int
    submissions_count: int
    late_count: int
    reviewed_count: int
    status: str          # derived: active | due_soon | overdue | completed
    # The class teacher's staff id when the task was set from outside the class
    # (by the principal or the office): theirs to see and mark. Null otherwise,
    # and on every read but the staff list.
    looked_after_by: str | None = None
    attachments: list[HomeworkAttachment] = []
    # Staff only — blanked for anyone who cannot read submissions.
    marking_guide: str | None = None
    # Each question's expected `answer` is stripped the same way.
    questions: list[HomeworkQuestion] = []


class HomeworkAnswer(BaseModel):
    """A student's answer to one question: typed text, pages, or both."""

    question_id: str = Field(max_length=32)
    text: str = Field(default="", max_length=20000)
    attachments: list[HomeworkAttachment] = Field(default_factory=list, max_length=10)


class HomeworkSubmissionCreate(BaseModel):
    """A student handing work in. Either a written answer, files, or both —
    or, for a task set question by question, one answer per question."""

    content: str = ""
    attachments: list[HomeworkAttachment] = Field(default_factory=list)
    answers: list[HomeworkAnswer] = Field(default_factory=list, max_length=100)


class HomeworkQuestionMark(BaseModel):
    question_id: str = Field(max_length=32)
    marks: float = Field(ge=0)
    feedback: str | None = Field(default=None, max_length=5000)


class HomeworkMarksIn(BaseModel):
    """The teacher's marks for a question-by-question hand-in. Each one
    replaces whatever the AI gave that question; the total follows."""

    questions: list[HomeworkQuestionMark] = Field(min_length=1, max_length=100)
    feedback: str | None = Field(default=None, max_length=5000)


class HomeworkSubmissionRecord(BaseModel):
    """Staff recording a hand-in for a student — the paper-register path."""

    submitted: bool = True
    # None keeps what the student typed. A register update (status, grade,
    # remark) used to send nothing here, and the "" default overwrote the answer.
    content: str | None = None
    is_late: bool = False
    grade: str | None = Field(default=None, max_length=32)
    feedback: str | None = None
    # Staff scanning paper work need somewhere to put the scan. Omitted entirely
    # (not sent as []) the existing files are kept, so recording a grade against
    # a hand-in never silently discards what the student already attached.
    attachments: list[HomeworkAttachment] | None = None


class HomeworkSubmissionReview(BaseModel):
    grade: str | None = Field(default=None, max_length=32)
    feedback: str | None = None


class HomeworkSubmissionOut(ORMModel):
    id: str
    task_id: str
    student_id: str
    student_name: str | None = None
    admission_no: str | None = None
    content: str = ""
    attachments: list[HomeworkAttachment] = []
    submitted_at: datetime | None = None
    is_late: bool = False
    status: str = "submitted"
    grade: str | None = None
    feedback: str | None = None
    reviewed_at: datetime | None = None

    # What the AI made of the work. Separate from `grade`/`feedback` above so a
    # reader can always tell a machine's mark from a teacher's.
    ai_status: str | None = None          # pending | graded | unreadable | failed
    ai_marks: float | None = None
    ai_max_marks: float | None = None
    ai_feedback: str | None = None
    ai_confidence: str | None = None      # high | medium | low
    ai_model: str | None = None
    ai_graded_at: datetime | None = None
    ai_error: str | None = None

    # Question by question — see app/homework_marks.py.
    answers: list[HomeworkAnswer] = []
    ai_breakdown: list[dict] | None = None
    question_marks: dict = {}
    # Each question's mark as it stands (teacher's, else the AI's) and who gave it.
    question_results: list[dict] = []


class HomeworkAiCheckOut(BaseModel):
    """What a "Check with AI" request started. The marks arrive afterwards.

    Reading takes tens of seconds a page, so the request answers with the size
    of the job rather than its result — the portal polls the submissions for
    the marks themselves.
    """

    queued: int
    task_id: str


class HomeworkStatusCount(BaseModel):
    status: str
    value: int


class HomeworkSummary(BaseModel):
    active_homework: int
    active_assignments: int
    pending_submissions: int
    overdue_tasks: int
    submitted: int
    pending: int
    late: int
    reviewed: int
    total: int
    statuses: list[HomeworkStatusCount]


# ---- Online Exams & Quizzes ----
class OnlineExamCreate(BaseModel):
    section_id: str
    title: str = Field(min_length=1, max_length=256)
    exam_type: str = Field(default="exam", pattern=r"^(exam|quiz)$")
    subject_id: str | None = None
    teacher_id: str | None = None
    scheduled_at: datetime | None = None
    duration_mins: int = Field(default=60, ge=1, le=600)
    total_marks: int = Field(default=100, ge=1)
    pass_marks: int = Field(default=35, ge=0)
    num_questions: int = Field(default=0, ge=0)
    total_students: int = Field(default=0, ge=0)
    instructions: str | None = None
    status: str = Field(default="scheduled", pattern=r"^(draft|scheduled|live|completed|cancelled)$")


class OnlineExamUpdate(BaseModel):
    title: str | None = None
    subject_id: str | None = None
    teacher_id: str | None = None
    scheduled_at: datetime | None = None
    duration_mins: int | None = Field(default=None, ge=1, le=600)
    total_marks: int | None = Field(default=None, ge=1)
    pass_marks: int | None = Field(default=None, ge=0)
    num_questions: int | None = Field(default=None, ge=0)
    participants: int | None = Field(default=None, ge=0)
    instructions: str | None = None
    status: str | None = Field(default=None, pattern=r"^(draft|scheduled|live|completed|cancelled)$")


class OnlineExamOut(ORMModel):
    id: str
    section_id: str
    subject_id: str | None
    teacher_id: str | None
    title: str
    exam_type: str
    scheduled_at: datetime | None
    duration_mins: int
    total_marks: int
    pass_marks: int
    num_questions: int
    total_students: int
    participants: int
    instructions: str | None
    status: str          # effective (derived) status


class ExamStatusCount(BaseModel):
    status: str
    value: int


class OnlineExamSummary(BaseModel):
    total: int
    scheduled: int
    live: int
    completed: int
    drafts: int
    exams: int
    quizzes: int
    statuses: list[ExamStatusCount]


# ---- Exams & Results ----
_MARKS = r"^(scheduled|in_progress|pending|completed)$"
_RESULT = r"^(upcoming|draft|not_published|published)$"
# The three the Manage Exam screen offers, plus the longer list earlier screens
# were built against — kept valid so existing rows still validate.
_EXAM_TYPE = (
    r"^(test|internal|term_final"
    r"|unit_test|mid_term|quarterly|half_yearly|final|pre_board|practical|other)$"
)


class ExamCreate(BaseModel):
    # Either a section (one division) or a class-year (every section of the
    # class) — the Manage Exam screen defines exams at class-year level.
    section_id: str | None = None
    academic_year_id: str | None = None
    class_id: str | None = None
    class_year_detail_id: str | None = None
    exam_term: str = Field(default="", max_length=32)
    description: str = ""
    hall_plan: str | None = Field(default=None, max_length=128)
    marks_include: bool = True
    is_enabled: bool = True
    name: str = Field(min_length=1, max_length=256)
    exam_type: str = Field(default="unit_test", pattern=_EXAM_TYPE)
    subject_scope: str = Field(default="All Subjects", max_length=256)
    coordinator_id: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    total_students: int = Field(default=0, ge=0)
    grading_scheme_id: str | None = None
    instructions: str = ""
    # The datesheet can be authored with the exam in one call.
    papers: list["ExamPaperIn"] = Field(default_factory=list)


class ExamUpdate(BaseModel):
    name: str | None = None
    exam_type: str | None = Field(default=None, pattern=_EXAM_TYPE)
    subject_scope: str | None = None
    coordinator_id: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    marks_status: str | None = Field(default=None, pattern=_MARKS)
    result_status: str | None = Field(default=None, pattern=_RESULT)
    pass_pct: float | None = Field(default=None, ge=0, le=100)
    grading_scheme_id: str | None = None
    instructions: str | None = None
    exam_term: str | None = Field(default=None, max_length=32)
    description: str | None = None
    hall_plan: str | None = Field(default=None, max_length=128)
    marks_include: bool | None = None
    is_enabled: bool | None = None
    section_id: str | None = None
    class_year_detail_id: str | None = None

    @field_validator("marks_status", "pass_pct")
    @classmethod
    def _derived(cls, v):
        # Both are worked out from the mark sheets (exam_papers._recompute). A
        # typed pass % or a "completed" stamp is a result nobody marked — the
        # principal's old Enter Marks form did exactly that.
        if v is not None:
            raise ValueError("is worked out from the marks entered; enter marks on the paper's mark sheet instead")
        return v


class ExamOut(ORMModel):
    id: str
    section_id: str | None = None
    academic_year_id: str | None = None
    class_id: str | None = None
    class_year_detail_id: str | None = None
    exam_term: str = ""
    description: str = ""
    hall_plan: str | None = None
    marks_include: bool = True
    is_enabled: bool = True
    created_at: datetime | None = None
    coordinator_id: str | None
    name: str
    exam_type: str
    subject_scope: str
    start_date: date | None
    end_date: date | None
    marks_status: str
    result_status: str
    pass_pct: float | None
    total_students: int
    grading_scheme_id: str | None = None
    published_at: datetime | None = None
    instructions: str = ""
    paper_count: int = 0
    # Set once the datesheet has been released to students and parents.
    schedule_published_at: datetime | None = None
    # Set: no mark of this exam can be entered or changed (0081).
    marks_locked_at: datetime | None = None


class ExamResultCount(BaseModel):
    status: str
    value: int


# ---- Exam datesheet (papers), marks, and grading schemes ------------------
class ExamPaperIn(BaseModel):
    """One subject on the datesheet."""

    # The saved paper this row edits. Optional: a row without one is matched to
    # a saved paper by subject, so a client that never echoes ids back still
    # edits papers in place instead of replacing them (and their marks).
    id: str | None = None
    subject_id: str | None = None
    subject_name: str = Field(default="", max_length=128)
    paper_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None
    room: str | None = Field(default=None, max_length=64)
    max_marks: float = Field(default=100, gt=0, le=9999)
    pass_marks: float = Field(default=33, ge=0, le=9999)
    position: int = Field(default=0, ge=0)


class ExamPaperOut(ORMModel):
    id: str
    exam_id: str
    subject_id: str | None = None
    subject_name: str = ""
    paper_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None
    room: str | None = None
    max_marks: float
    pass_marks: float
    position: int = 0


class ExamMarkIn(BaseModel):
    student_id: str
    marks_obtained: float | None = Field(default=None, ge=0, le=9999)
    is_absent: bool = False
    remarks: str | None = Field(default=None, max_length=255)


class ExamMarksSave(BaseModel):
    """A whole paper's mark sheet, saved in one go."""

    marks: list[ExamMarkIn] = Field(default_factory=list)


class ExamMarkRow(BaseModel):
    """A student's line on one paper's mark sheet."""

    student_id: str
    student_name: str | None = None
    roll_no: str | None = None
    admission_no: str | None = None
    marks_obtained: float | None = None
    is_absent: bool = False
    grade_letter: str | None = None
    remarks: str | None = None


class ExamPaperMarks(BaseModel):
    paper: ExamPaperOut
    rows: list[ExamMarkRow]


# ---- Exam attendance ----
# Presence is stored on the mark row rather than in a table of its own: a paper's
# absentee list and its mark sheet are the same fact, and keeping two of them lets
# them disagree. A row that exists with no mark means "sat the paper, not marked
# yet"; no row at all means attendance was never taken.
class ExamAttendanceIn(BaseModel):
    """One student's presence at one paper."""

    paper_id: str
    student_id: str
    status: Literal["present", "absent"]


class ExamAttendanceSave(BaseModel):
    entries: list[ExamAttendanceIn] = Field(default_factory=list)


class ExamAttendanceRow(BaseModel):
    """A student's line across the whole exam, one entry per paper sat."""

    student_id: str
    student_name: str | None = None
    roll_no: str | None = None
    admission_no: str | None = None
    # paper_id -> "present" | "absent". A paper missing from the map has not had
    # its attendance taken.
    attendance: dict[str, str] = Field(default_factory=dict)
    present: int = 0
    absent: int = 0


class ExamAttendanceSheet(BaseModel):
    exam_id: str
    exam: str
    papers: list[ExamPaperOut]
    rows: list[ExamAttendanceRow]


class SubjectResult(BaseModel):
    paper_id: str
    subject: str
    max_marks: float
    pass_marks: float
    marks_obtained: float | None = None
    is_absent: bool = False
    grade_letter: str | None = None
    passed: bool = False


class StudentResult(BaseModel):
    """One student's whole result for an exam — the report-card row."""

    student_id: str
    student_name: str | None = None
    roll_no: str | None = None
    admission_no: str | None = None
    subjects: list[SubjectResult]
    total_marks: float = 0
    total_max: float = 0
    percentage: float | None = None
    grade_letter: str | None = None
    passed: bool = False
    # "pass" / "fail" once every paper is marked (or marked absent), else
    # "pending": a student with marks still to come has no result yet, not a
    # fail (Principal BUG-105). `passed` stays for older readers.
    result: str = "pending"
    rank: int | None = None


class GradeBand(BaseModel):
    grade: str = Field(min_length=1, max_length=8)
    min_pct: float = Field(ge=0, le=100)
    max_pct: float = Field(ge=0, le=100)
    points: float | None = Field(default=None, ge=0, le=10)
    remark: str | None = Field(default=None, max_length=64)


class GradingSchemeIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    description: str = ""
    bands: list[GradeBand] = Field(default_factory=list)
    is_default: bool = False
    is_enabled: bool = True


class GradingSchemeUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    description: str | None = None
    bands: list[GradeBand] | None = None
    is_default: bool | None = None
    is_enabled: bool | None = None


class GradingSchemeOut(ORMModel):
    id: str
    name: str
    description: str = ""
    bands: list[GradeBand] = []
    is_default: bool = False
    is_enabled: bool = True


class HallTicketPaper(BaseModel):
    subject: str
    paper_date: date | None = None
    start_time: time | None = None
    # When the candidate must be at the centre — the admit card states this
    # separately from the start time.
    reporting_time: time | None = None
    end_time: time | None = None
    room: str | None = None
    max_marks: float


class HallTicket(BaseModel):
    """Everything printed on one student's admit card."""

    # Identifies this card, not the exam: exam code + the student's admission no.
    hall_ticket_no: str = ""
    exam: str
    exam_type: str
    student_name: str | None = None
    guardian_name: str | None = None
    photo_url: str | None = None
    roll_no: str | None = None
    admission_no: str | None = None
    class_name: str | None = None
    section: str | None = None
    # "Term 1" / "Annual" — the card's Semester / Year line.
    semester: str = ""
    # The exam centre as a whole; each paper carries its own room.
    exam_center: str | None = None
    instructions: str = ""
    papers: list[HallTicketPaper]


class ExamsSummary(BaseModel):
    total: int
    results_published: int
    pending_marks: int
    avg_pass_rate: float | None
    scheduled: int
    ongoing: int
    published: int
    pending_review: int
    results: list[ExamResultCount]


# ---- Student records (achievements / behaviour / discipline / medical / healthcare / activity) ----
class StudentRecordAttachment(BaseModel):
    """One of the student's documents, attached to a record (see 0084)."""

    document_id: str = Field(min_length=1, max_length=64)
    file_name: str = Field(min_length=1, max_length=255)
    content_type: str | None = Field(default=None, max_length=120)


class StudentRecordCreate(BaseModel):
    student_id: str
    kind: str = Field(pattern=r"^(achievement|behaviour|discipline|medical|healthcare|activity)$")
    title: str = Field(min_length=1, max_length=200)
    category: str | None = Field(default=None, max_length=64)
    points: int | None = None
    occurred_on: date
    note: str | None = None
    attachments: list[StudentRecordAttachment] = Field(default_factory=list, max_length=10)


class StudentRecordUpdate(BaseModel):
    """An edit to a record. The student and the kind stay as recorded: an entry
    logged against the wrong child is deleted and logged again."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    category: str | None = Field(default=None, max_length=64)
    points: int | None = None
    occurred_on: date | None = None
    note: str | None = None
    attachments: list[StudentRecordAttachment] | None = Field(default=None, max_length=10)


class StudentRecordOut(ORMModel):
    id: str
    student_id: str
    kind: str
    title: str
    category: str | None
    points: int | None
    occurred_on: date
    note: str | None
    attachments: list[StudentRecordAttachment] = Field(default_factory=list)
    student_name: str | None = None


# ---- Course materials (study files uploaded per section) ----
class CourseMaterialCreate(BaseModel):
    section_id: str | None = None
    subject_id: str | None = None
    title: str = Field(min_length=1, max_length=200)
    file_name: str = Field(min_length=1, max_length=255)
    # What the uploader's browser said. Not stored: the server decides the type
    # from the name and the bytes (course_materials.material_type), because the
    # portals open the file as a blob of that type on their own origin.
    file_type: str = Field(min_length=1, max_length=100)
    file_size: int = Field(default=0, ge=0)
    file_data: str  # base64-encoded file bytes
    category: str = Field(default="resource", pattern=r"^(resource|lesson_plan|note)$")
    visible_to_students: bool = True
    description: str | None = Field(default=None, max_length=2000)


class CourseMaterialUpdate(BaseModel):
    """The details of an uploaded file that can be corrected after the fact.

    Not the bytes: replacing content under an unchanged title is a new upload,
    and a pupil who already downloaded the old one would have no way to tell.
    """

    title: str | None = Field(default=None, min_length=1, max_length=200)
    section_id: str | None = None
    subject_id: str | None = None
    category: str | None = Field(default=None, pattern=r"^(resource|lesson_plan|note)$")
    visible_to_students: bool | None = None
    description: str | None = Field(default=None, max_length=2000)


class CourseMaterialOut(ORMModel):
    id: str
    section_id: str | None
    subject_id: str | None
    title: str
    file_name: str
    file_type: str
    file_size: int
    category: str = "resource"
    uploaded_by: str | None
    visible_to_students: bool = True
    description: str | None = None
    ai_status: str | None = None
    ai_error: str | None = None
    created_at: datetime
    # Filled in by the class readers (student, parent); None elsewhere.
    subject_name: str | None = None


# ---- Quiz engine: exam questions & student attempts ----
class ExamQuestionCreate(BaseModel):
    text: str = Field(min_length=1)
    options: list[str] = Field(min_length=2)
    correct_index: int = Field(ge=0)
    marks: int = Field(default=1, ge=1)
    position: int = Field(default=0, ge=0)


class ExamQuestionBulk(BaseModel):
    """A whole paper at once — the AI Quiz Builder's save."""

    questions: list[ExamQuestionCreate] = Field(min_length=1, max_length=100)
    replace: bool = False


class ExamQuestionUpdate(BaseModel):
    text: str | None = None
    options: list[str] | None = None
    correct_index: int | None = Field(default=None, ge=0)
    marks: int | None = Field(default=None, ge=1)
    position: int | None = Field(default=None, ge=0)


class ExamQuestionOut(ORMModel):
    id: str
    exam_id: str
    text: str
    options: list[str]
    correct_index: int
    marks: int
    position: int


class StudentQuestionOut(BaseModel):
    """Question as shown to a student — the correct answer is withheld."""

    id: str
    text: str
    options: list[str]
    marks: int
    position: int


class ExamAttemptOut(ORMModel):
    id: str
    exam_id: str
    student_id: str
    status: str
    score: int
    max_score: int
    answers: dict[str, int]
    # When this student opened the paper — the start of their own clock, so a
    # client can count down the same deadline submit_attempt enforces.
    started_at: datetime | None = None
    submitted_at: datetime | None


class AttemptSubmit(BaseModel):
    answers: dict[str, int]  # {question_id: selected_index}


class TakeExamOut(BaseModel):
    exam: OnlineExamOut
    questions: list[StudentQuestionOut]
    attempt: ExamAttemptOut | None = None


class StudentExamRow(BaseModel):
    exam: OnlineExamOut
    attempt: ExamAttemptOut | None = None


class ExamResultRow(BaseModel):
    attempt_id: str
    student_id: str
    student_name: str | None
    roll_no: str | None
    status: str
    score: int
    max_score: int
    submitted_at: datetime | None
    passed: bool


# ---- Parent-Teacher Meetings (PTM) ----------------------------------------
class PtmMeetingCreate(BaseModel):
    title: str
    scheduled_at: datetime
    student_id: str | None = None
    guardian_id: str | None = None
    section_id: str | None = None
    parent_name: str | None = None
    student_name: str | None = None
    meeting_type: str = "academic"
    duration_mins: int = 30
    mode: str = "in_person"
    location: str | None = None
    meeting_url: str | None = None
    topic: str | None = None


class PtmMeetingUpdate(BaseModel):
    """Editable fields of an existing meeting. Every field is optional — only
    the ones actually sent are applied (``exclude_unset``), so marking a meeting
    done never disturbs its time, and rescheduling never disturbs its outcome.

    The details below (title, time, mode…) used to be absent, which made a
    scheduled meeting unchangeable: a teacher who needed to move one by an hour
    had to cancel it and book again, and the parent got told twice.
    """

    status: str | None = None          # scheduled | completed | cancelled
    outcome: str | None = None
    notes: str | None = None
    cancelled_reason: str | None = None

    title: str | None = Field(default=None, min_length=1, max_length=256)
    scheduled_at: datetime | None = None
    student_id: str | None = None
    meeting_type: str | None = None
    duration_mins: int | None = Field(default=None, gt=0, le=600)
    mode: str | None = None
    location: str | None = None
    meeting_url: str | None = None
    topic: str | None = None


class PtmMeetingOut(ORMModel):
    id: str
    teacher_id: str | None = None
    student_id: str | None = None
    student_name: str | None = None
    parent_name: str | None = None
    title: str
    meeting_type: str
    scheduled_at: datetime
    duration_mins: int
    mode: str
    location: str | None = None
    meeting_url: str | None = None
    topic: str | None = None
    status: str
    outcome: str | None = None
    # Why a meeting is off. Stored and written by the Cancel action, but never
    # returned until now — so the family was told it was cancelled and not why.
    cancelled_reason: str | None = None
    notes: str | None = None
    completed_at: datetime | None = None
    created_at: datetime | None = None
    # Who the meeting is with, for the family's list (Parent BUG-069).
    teacher_name: str | None = None


class PtmRequestIn(BaseModel):
    """A parent asking one of their child's teachers for a meeting (Parent BUG-072)."""

    student_id: str
    teacher_id: str                     # the staff id
    preferred_at: datetime
    mode: str = Field(default="in_person", pattern=r"^(in_person|online|phone)$")
    topic: str = Field(min_length=3, max_length=500)


# ---- Transport --------------------------------------------------------------
class TransportStop(BaseModel):
    name: str
    # The morning run: when the bus picks children up here on the way to school.
    time: str | None = None
    # The return run: when the bus drops children here on the way home, HH:MM
    # (Principal BUG-353, TEST 2 BUG-036). Optional; kept in the route's stops
    # JSONB beside ``time``, so no column of its own.
    drop_time: str | None = None
    # Where the stop is. Optional; with it, a GPS position tells which stop the
    # bus has reached instead of the office having to say so.
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)


class TransportRouteCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    vehicle_no: str | None = None
    driver_name: str | None = None
    driver_phone: str | None = None
    stops: list[TransportStop] = []
    fare: int = 0
    is_active: bool = True
    gps_device_id: str | None = Field(default=None, max_length=64)


class TransportDriverRename(BaseModel):
    old_name: str = Field(min_length=1, max_length=128)
    new_name: str = Field(min_length=1, max_length=128)


class TransportRouteUpdate(BaseModel):
    name: str | None = None
    vehicle_no: str | None = None
    driver_name: str | None = None
    driver_phone: str | None = None
    stops: list[TransportStop] | None = None
    fare: int | None = None
    is_active: bool | None = None
    gps_device_id: str | None = Field(default=None, max_length=64)


class TransportRouteOut(ORMModel):
    id: str
    name: str
    vehicle_no: str | None = None
    driver_name: str | None = None
    driver_phone: str | None = None
    stops: list[dict] = []
    fare: int
    is_active: bool
    gps_device_id: str | None = None
    created_at: datetime | None = None
    # Said on a save, never stored: a drop-off time that is not after the school
    # day ends, which is allowed (a half day, an early class) but worth a look.
    warnings: list[str] = []


class TransportAssignCreate(BaseModel):
    student_id: str
    route_id: str
    stop_name: str | None = None
    # The stop for the way back, when it is not where the student boards (BUG-353).
    drop_stop_name: str | None = None


class TransportAssignmentOut(ORMModel):
    id: str
    student_id: str
    route_id: str
    stop_name: str | None = None
    drop_stop_name: str | None = None


# ---- Student leave (guardian-filed) ----
class StudentLeaveIn(BaseModel):
    student_id: str
    leave_type: Literal["sick", "casual", "family", "other"] = "sick"
    from_date: date
    to_date: date
    reason: str | None = Field(default=None, max_length=512)
    # Shown to staff as who filed it; the id comes from the token, not here.
    requested_by_name: str | None = Field(default=None, max_length=128)


class StudentLeaveDecision(BaseModel):
    status: Literal["approved", "rejected", "pending"]


class StudentLeaveOut(BaseModel):
    id: str
    student_id: str
    student_name: str | None = None
    leave_type: str
    from_date: date
    to_date: date
    days: int
    reason: str | None = None
    status: str
    requested_by_name: str | None = None
    decided_at: datetime | None = None
    created_at: datetime


# ---- Student ratings (overall behaviour) ----
# The areas a teacher assesses. "academics" here is a judgement of how a child
# works, not a restatement of their marks — the two live in different tables so
# neither can be mistaken for the other.
RATING_CATEGORIES = ("academics", "sports", "co_curricular", "behaviour")


class StudentRatingIn(BaseModel):
    student_id: str
    category: Literal["academics", "sports", "co_curricular", "behaviour"]
    # None takes this teacher's rating for the area and term back off the card.
    rating: int | None = Field(ge=1, le=5)
    term: str | None = Field(default=None, max_length=32)
    remark: str | None = Field(default=None, max_length=500)


class StudentRatingSave(BaseModel):
    """A whole card for one child, saved in one go — the way a teacher fills it."""

    ratings: list[StudentRatingIn] = Field(default_factory=list)


class StudentRatingOut(BaseModel):
    id: str
    student_id: str
    category: str
    rating: int
    term: str | None = None
    remark: str | None = None
    rated_by: str | None = None
    rated_by_name: str | None = None
    created_at: datetime


class CategoryAverage(BaseModel):
    category: str
    # Stored on the 1-5 scale the teacher rates on; `average_10` is the same
    # figure doubled, which is how every screen shows it.
    average: float
    average_10: float
    count: int


class StudentRatingCard(BaseModel):
    """One child's standing for the year: the average per area, the year score
    out of 10, and every rating behind them."""

    student_id: str
    student_name: str | None = None
    overall: float | None = None
    # The headline: every rating this child has been given this year, averaged
    # and put on a 0-10 scale. Computed here so all four portals show the same
    # number rather than each doing its own arithmetic.
    year_score: float | None = None
    # Which terms the score draws on, so "7 / 10" can say what it covers.
    terms: list[str] = Field(default_factory=list)
    by_category: list[CategoryAverage] = Field(default_factory=list)
    ratings: list[StudentRatingOut] = Field(default_factory=list)


# ---- Transport tracking ----
class TransportPingIn(BaseModel):
    """One position report. Sent by the vehicle's device or keyed by the office."""

    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    speed_kmph: float | None = Field(default=None, ge=0, le=200)
    heading_deg: int | None = Field(default=None, ge=0, le=359)
    last_stop: str | None = Field(default=None, max_length=128)
    occupancy: int | None = Field(default=None, ge=0)
    # Omit for "now" — a device replaying a buffered trail sends its own stamp.
    recorded_at: datetime | None = None


class TransportPingOut(BaseModel):
    lat: float
    lng: float
    speed_kmph: float | None = None
    heading_deg: int | None = None
    last_stop: str | None = None
    occupancy: int | None = None
    recorded_at: datetime


class RouteTracking(BaseModel):
    """A route as the tracking screens show it: the bus, where it is, and who is on it."""

    route_id: str
    route_name: str
    vehicle_no: str | None = None
    driver_name: str | None = None
    driver_phone: str | None = None
    is_active: bool = True
    stops: list = Field(default_factory=list)
    gps_device_id: str | None = None
    students: int = 0
    # "moving" | "idle" | "offline" | "no_signal" — derived from the newest ping's
    # age and speed, never stored, so it can't go stale in the table.
    status: str = "no_signal"
    minutes_since_ping: int | None = None
    last: TransportPingOut | None = None


class ChildBusTracking(BaseModel):
    """What a parent's Bus Tracker shows for one child."""

    student_id: str
    student_name: str | None = None
    stop_name: str | None = None
    # Where their stop falls in the route order, and where the bus has reached.
    stop_index: int | None = None
    stops_away: int | None = None
    route: RouteTracking
    # Whether the school sends "bus is near your stop" notifications (Parent BUG-089).
    alerts_on: bool | None = None


class ChildTransportOut(BaseModel):
    student_id: str
    student_name: str | None = None
    route: TransportRouteOut | None = None
    stop_name: str | None = None
    drop_stop_name: str | None = None
    # The conductor / attendant on the route's vehicle (Parent BUG-083).
    attendant_name: str | None = None
    attendant_phone: str | None = None


# ---- Library ----------------------------------------------------------------
class LibraryBookCreate(BaseModel):
    title: str = Field(min_length=1, max_length=256)
    author: str | None = None
    isbn: str | None = None
    category: str | None = None
    total_copies: int = Field(default=1, ge=1)


class LibraryBookUpdate(BaseModel):
    title: str | None = None
    author: str | None = None
    isbn: str | None = None
    category: str | None = None
    total_copies: int | None = Field(default=None, ge=0)


class LibraryBookOut(ORMModel):
    id: str
    title: str
    author: str | None = None
    isbn: str | None = None
    category: str | None = None
    total_copies: int
    available_copies: int


class LibraryIssue(BaseModel):
    book_id: str
    student_id: str
    due_date: date | None = None


class LibraryLoanOut(ORMModel):
    id: str
    book_id: str
    student_id: str
    student_name: str | None = None
    issued_at: date
    due_date: date | None = None
    returned_at: date | None = None
    fine_amount: int
    status: str


# ---- Staff Loans ------------------------------------------------------------
class StaffLoanCreate(BaseModel):
    staff_id: str
    amount: int = Field(gt=0)
    reason: str | None = None
    installments: int = Field(default=1, ge=1, le=120)


class StaffLoanUpdate(BaseModel):
    # approved | rejected | closed. Any string was taken, so a loan already paid
    # out could be set back to "rejected" (or anything) and payroll stopped
    # deducting it; which status may follow which is checked in loans.py.
    status: str | None = Field(default=None, pattern=r"^(approved|rejected|closed)$")
    notes: str | None = None


class StaffLoanOut(ORMModel):
    id: str
    staff_id: str
    amount: int
    reason: str | None = None
    installments: int
    monthly_emi: int
    status: str
    requested_at: date
    approved_at: date | None = None
    notes: str | None = None


# ---- Generic module records -------------------------------------------------
class ModuleRecordIn(BaseModel):
    data: dict = Field(default_factory=dict)


class ModuleRecordOut(ORMModel):
    id: str
    module: str
    data: dict = {}
    created_at: datetime | None = None


# ---- Online classes ----
class OnlineClassBase(BaseModel):
    title: str = Field(min_length=1, max_length=256)
    academic_year_id: str | None = None
    class_id: str | None = None
    section_id: str | None = None
    subject_id: str | None = None
    teacher_id: str | None = None
    # Labels as shown when the class was scheduled — kept so a past class stays
    # readable after a teacher leaves or a subject is renamed.
    session_name: str = Field(default="", max_length=64)
    class_name: str = Field(default="", max_length=64)
    section_name: str = Field(default="", max_length=64)
    subject_name: str = Field(default="", max_length=128)
    teacher_name: str = Field(default="", max_length=128)
    class_date: date
    start_time: time
    end_time: time
    # A join URL entered by hand; wins over whatever Zoom booked.
    manual_link: str | None = Field(default=None, max_length=1024)
    # Record the live class (video + board) for the class to watch later.
    record: bool = False
    # The timetable period this class is for, when it was picked from one.
    timetable_slot_id: str | None = None
    period_no: int | None = None


class OnlineClassCreate(OnlineClassBase):
    pass


class OnlineClassGoLive(BaseModel):
    """Start a live class now — from a timetable period, or a section + subject."""

    timetable_slot_id: str | None = None
    section_id: str | None = None
    subject_id: str | None = None
    title: str | None = Field(default=None, max_length=256)
    # Used when the period has no end time, or none was picked.
    minutes: int = Field(default=45, ge=5, le=240)
    record: bool = False


class OnlineClassEnd(BaseModel):
    # The saved My Notes entry holding the board, when the teacher kept it.
    board_material_id: str | None = None


class OnlineClassModerate(BaseModel):
    # mute | remove | lock | unlock (lock/unlock without identity = every student)
    action: str = Field(pattern="^(mute|remove|lock|unlock)$")
    identity: str | None = Field(default=None, max_length=128)
    track_sid: str | None = Field(default=None, max_length=64)


class OnlineClassJoin(BaseModel):
    url: str
    token: str
    room: str
    identity: str
    role: str
    name: str
    can_record: bool = False


class OnlineClassAttendeeOut(BaseModel):
    user_id: str | None = None
    student_id: str | None = None
    role: str
    name: str
    roll_no: str | None = None
    first_joined_at: datetime | None = None
    last_left_at: datetime | None = None
    seconds: int = 0
    joins: int = 0
    in_room: bool = False
    present: bool = False


class OnlineClassUpdate(BaseModel):
    """Every field optional — only what is sent is applied."""

    title: str | None = Field(default=None, min_length=1, max_length=256)
    academic_year_id: str | None = None
    class_id: str | None = None
    section_id: str | None = None
    subject_id: str | None = None
    teacher_id: str | None = None
    session_name: str | None = Field(default=None, max_length=64)
    class_name: str | None = Field(default=None, max_length=64)
    section_name: str | None = Field(default=None, max_length=64)
    subject_name: str | None = Field(default=None, max_length=128)
    teacher_name: str | None = Field(default=None, max_length=128)
    class_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None
    manual_link: str | None = Field(default=None, max_length=1024)
    record: bool | None = None


class OnlineClassOut(ORMModel):
    id: str
    title: str
    academic_year_id: str | None = None
    class_id: str | None = None
    section_id: str | None = None
    subject_id: str | None = None
    teacher_id: str | None = None
    session_name: str = ""
    class_name: str = ""
    section_name: str = ""
    subject_name: str = ""
    teacher_name: str = ""
    class_date: date
    start_time: time
    end_time: time
    # none | booked | error. `error` carries why in zoom_error, so an operator
    # can see a misconfigured Zoom rather than an inexplicably missing link.
    zoom_status: str = "none"
    zoom_meeting_id: str | None = None
    zoom_join_url: str | None = None
    zoom_error: str | None = None
    manual_link: str | None = None
    created_by: str | None = None
    created_at: datetime | None = None
    # ---- The live classroom ----
    platform: str = "external"
    status: str = "scheduled"
    timetable_slot_id: str | None = None
    period_no: int | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None
    record: bool = False
    recording_status: str = "none"
    recording_seconds: int | None = None
    recording_error: str | None = None
    board_material_id: str | None = None
    notices: list = []


class HolidayOut(ORMModel):
    """One entry of the school holiday calendar, normalized out of a module record."""

    id: str
    date: str          # YYYY-MM-DD — the first day
    # The last day, inclusive. Equals `date` for a single-day holiday, so a
    # client can always treat an entry as the range [date, end_date].
    end_date: str = ""
    name: str
    type: str = ""
    description: str = ""


class CalendarEntryOut(HolidayOut):
    """One dated thing the whole school shares — a holiday or an event.

    Same shape as a holiday plus `source`, so a calendar can colour and filter
    the two apart without inspecting the type string, which is free text.
    """

    source: str = "holiday"


# A holiday's first day is called `date` in the payload, and a model with a field
# of that name shadows the `date` type for its own annotations. Alias it.
_Day = date


class HolidayIn(BaseModel):
    """What the principal's Add Event & Holiday form sends."""

    name: str = Field(min_length=1, max_length=128)
    date: _Day
    end_date: _Day | None = None
    type: str = Field(default="", max_length=64)
    description: str = Field(default="", max_length=1024)


class HolidayUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    date: _Day | None = None
    end_date: _Day | None = None
    type: str | None = Field(default=None, max_length=64)
    description: str | None = Field(default=None, max_length=1024)


# ============================================================================
# School website CMS (see models.SiteSettings / SitePage / SiteMedia)
# ============================================================================
class SiteSettingsIn(BaseModel):
    template_key: str | None = Field(default=None, max_length=64)
    theme: dict | None = None
    content: dict | None = None
    # The site-wide stylesheet and script. Capped generously rather than tightly:
    # a hand-written school site's CSS runs to tens of kilobytes, and a limit
    # that truncates a stylesheet breaks every page at once.
    custom_css: str | None = Field(default=None, max_length=400_000)
    custom_js: str | None = Field(default=None, max_length=200_000)


class SiteSettingsOut(ORMModel):
    school_id: str
    template_key: str
    theme: dict = {}
    content: dict = {}
    custom_css: str | None = None
    custom_js: str | None = None
    status: str
    published_at: datetime | None = None
    # True once the draft differs from what the public site is serving, so the
    # editor can show "unpublished changes" instead of guessing from timestamps.
    has_unpublished_changes: bool = False


class SiteSectionIn(BaseModel):
    """One block on a page. ``id`` is client-generated so the builder can
    reorder and re-render without a round trip per drag."""

    id: str = Field(min_length=1, max_length=64)
    type: str = Field(min_length=1, max_length=48)
    content: dict = Field(default_factory=dict)
    visible: bool = True


class SiteSectionType(BaseModel):
    """A palette entry — what the builder offers, and what fields it edits."""

    key: str
    name: str
    description: str
    icon: str
    group: str
    fields: list[dict] = []
    defaults: dict = {}
    # Single-occupancy position ("hero"): at most one per page, pinned first.
    slot: str | None = None
    # Variants offered as separate palette cards that all insert this same type.
    presets: list[dict] = []


class SitePageIn(BaseModel):
    # Slug is validated against RESERVED_PAGE_SLUGS in the route, not here: the
    # reserved list is shared with the subdomain guard and lives in skolar_common.
    slug: str = Field(min_length=1, max_length=120, pattern=r"^[a-z0-9-]+$")
    title: str = Field(min_length=1, max_length=200)
    parent_id: str | None = None
    nav_label: str | None = Field(default=None, max_length=120)
    is_home: bool = False
    show_in_nav: bool = True
    sort_order: int = 0
    content: dict = Field(default_factory=dict)
    sections: list[SiteSectionIn] | None = None
    # The page as a written HTML document. When set it *is* the page; `sections`
    # is then ignored by the renderer.
    html: str | None = Field(default=None, max_length=800_000)
    seo: dict = Field(default_factory=dict)


class SitePageUpdate(BaseModel):
    slug: str | None = Field(default=None, min_length=1, max_length=120, pattern=r"^[a-z0-9-]+$")
    title: str | None = Field(default=None, min_length=1, max_length=200)
    parent_id: str | None = None
    nav_label: str | None = Field(default=None, max_length=120)
    is_home: bool | None = None
    show_in_nav: bool | None = None
    sort_order: int | None = None
    content: dict | None = None
    sections: list[SiteSectionIn] | None = None
    html: str | None = Field(default=None, max_length=800_000)
    seo: dict | None = None


class SitePageOut(ORMModel):
    id: str
    parent_id: str | None = None
    slug: str
    title: str
    nav_label: str | None = None
    is_home: bool = False
    show_in_nav: bool = True
    sort_order: int = 0
    status: str = "draft"
    content: dict = {}
    sections: list[dict] = []
    html: str | None = None
    # Whether the page has a written document, and how long it is — reported
    # separately so a caller can ask that without being sent the document. A
    # meta listing (``GET /pages?fields=meta``) blanks `html` and keeps these.
    written: bool = False
    html_length: int = 0
    # How many blocks a legacy block-built page holds. Reported for the same
    # reason as `written`: "does this page have anything on it" must be
    # answerable from a meta listing, and for a pre-0039 site the answer lives
    # in `sections` rather than in `html`.
    section_count: int = 0
    seo: dict = {}
    # Full public path ("about/vision-mission"), assembled from the tree so the
    # editor can show the real URL without re-walking parents client-side.
    path: str = ""
    has_unpublished_changes: bool = False
    updated_at: datetime | None = None


class SiteMediaIn(BaseModel):
    """An upload, as JSON.

    Base64 rather than multipart because ``skolar_common.storage.store_upload``
    takes base64 and, in local mode, stores it verbatim — decoding a multipart
    body only to re-encode it would be work done twice for the common case.
    """

    filename: str = Field(min_length=1, max_length=255)
    content_type: str = Field(min_length=1, max_length=128)
    data_b64: str = Field(min_length=1)
    alt_text: str | None = Field(default=None, max_length=255)
    width: int | None = None
    height: int | None = None


class SiteMediaOut(ORMModel):
    id: str
    storage_key: str
    filename: str
    content_type: str
    size_bytes: int = 0
    width: int | None = None
    height: int | None = None
    alt_text: str | None = None
    url: str = ""
    created_at: datetime | None = None


class SiteTemplateOut(BaseModel):
    """A template the principal can choose. Static catalogue — the renderer owns
    the actual React implementation; this is just what the gallery shows.
    The full field schema comes from GET /templates/{key}, not from here."""

    key: str
    name: str
    description: str
    preview_image: str
    accent: str
    # Who the template is written for — the gallery shows it, because "which of
    # these is for a school like mine" is the actual question being asked.
    best_for: str = ""
    palette: dict = {}
    bilingual: bool = False
    section_count: int = 0


# ---- Public renderer payloads (anonymous; published content only) ----
class PublicNavItem(BaseModel):
    label: str
    path: str
    children: list[PublicNavItem] = Field(default_factory=list)


class PublicSiteOut(BaseModel):
    """Everything the renderer needs to draw a school's site chrome."""

    school_name: str
    slug: str
    template_key: str
    theme: dict = {}
    content: dict = {}
    custom_css: str | None = None
    custom_js: str | None = None
    nav: list[PublicNavItem] = Field(default_factory=list)
    # Does this site consist of written HTML documents, or of template blocks?
    #
    # The renderer has to know, because its behaviour when a page is missing
    # differs completely between the two. A block site with an unwritten page
    # should fall back to the template's own layout — that IS the design. An
    # authored site must never do that: dropping a school's own written site
    # into a stock React template mid-navigation is the single most alarming
    # thing this module can do, and it is what a dead nav link used to produce.
    #
    # Computed from the pages already loaded for the nav, so it costs nothing.
    authored: bool = False


class PublicPageOut(BaseModel):
    title: str
    path: str
    content: dict = {}
    # The published document. When present the renderer serves it verbatim and
    # ignores `sections` below.
    html: str | None = None
    # Published sections, in order. Empty means the renderer should fall back to
    # the template's own layout for this page.
    sections: list[dict] = []
    seo: dict = {}


# PublicNavItem refers to itself, so its annotation stays a forward reference
# until the class exists. Pydantic needs telling to resolve it.
PublicNavItem.model_rebuild()

# `ExamCreate.papers` forward-references `ExamPaperIn`, which is defined further
# down this file, so pydantic leaves the model deferred at import. It cannot fix
# that lazily on the first request: backend/server.py loads every service under
# the same `app` package name and purges `app*` from sys.modules between them, so
# by request time the parent namespace pydantic would resolve against is gone and
# validation raises PydanticUserError — a bare 500 on "create exam". Resolving it
# here, while the module namespace is still intact, is what makes the screen work.
ExamCreate.model_rebuild()


# ---- Report-card publication (Result Management) ----
class ReportCardPublicationIn(BaseModel):
    """Release or withdraw one section's report cards for one term."""

    term: str = Field(min_length=1, max_length=64)
    published: bool = True


class ReportCardPublication(BaseModel):
    section_id: str
    term: str
    published_at: str | None = None


class ReportCardPublications(BaseModel):
    items: list[ReportCardPublication] = Field(default_factory=list)


class ReportCardSubjectLine(BaseModel):
    """One subject row, already worked out and formatted as it prints (§50)."""

    subject: str = Field(min_length=1, max_length=120)
    marks: str = Field(max_length=16)
    max_marks: str = Field(max_length=16)
    grade: str = Field(default="", max_length=8)


class ReportCardIssueItem(BaseModel):
    """One student's card in the template's shape, built from the computed card.

    The figures come from ``report_cards.compute_section`` on the server; this is
    only their printed form, so the template never re-adds subject marks.
    """

    student_id: str
    subjects: list[ReportCardSubjectLine] = Field(default_factory=list, max_length=60)
    total: str = Field(max_length=16)
    max_total: str = Field(max_length=16)
    percentage: str = Field(max_length=16)
    grade: str = Field(default="", max_length=8)
    result: str | None = Field(default=None, max_length=16)
    rank: int | None = Field(default=None, ge=1)
    class_size: int | None = Field(default=None, ge=1)
    remarks: str | None = Field(default=None, max_length=2000)
    attendance_present: int | None = Field(default=None, ge=0)
    attendance_total: int | None = Field(default=None, ge=0)
    attendance_percentage: str | None = Field(default=None, max_length=16)


class ReportCardIssueIn(BaseModel):
    """Issue a section's report cards for a term from the school's template.

    The server works the cards out itself (``GET /report-cards/section/{id}``):
    the browser no longer posts the figures it wants printed.
    """

    section_id: str
    term: str = Field(min_length=1, max_length=64)
    # Only these students; absent, every student of the section with results.
    student_ids: list[str] | None = Field(default=None, max_length=500)
    # Revoke the cards already issued for this term and number new ones.
    reissue: bool = False
    reason: str | None = Field(default=None, max_length=300)
    # Absent uses the school's default report-card template, then the built-in one.
    template_id: str | None = None
    verify_base_url: str | None = Field(default=None, max_length=300)


class ReportCardIssueOut(BaseModel):
    documents: list["IssuedDocumentOut"]
    # Every card as one printable file, a page each.
    html: str
    # How many of ``documents`` were already issued for this term and come back
    # as the stored copy rather than a new number.
    reprinted: int = 0


class ReportCardSubject(BaseModel):
    subject_id: str | None = None
    subject: str
    obtained: float
    max: float
    pct: float | None = None
    grade: str | None = None
    passed: bool = False
    # Marked papers behind the line (one per exam of the term that set it).
    papers: int = 0
    teacher: str | None = None


class ReportCardArea(BaseModel):
    """One co-scholastic area and its grade (Work Education: A)."""

    area: str
    grade: str


class ReportCard(BaseModel):
    """One student's report card for a term, worked out on the server."""

    student_id: str
    student_name: str
    roll_no: str | None = None
    admission_no: str | None = None
    subjects: list[ReportCardSubject] = Field(default_factory=list)
    total_obtained: float = 0
    total_max: float = 0
    percentage: float | None = None
    grade: str | None = None
    # Pass | Fail | "" (nothing marked yet)
    result: str = ""
    rank: int | None = None
    class_size: int | None = None
    attendance_present: int | None = None
    attendance_total: int | None = None
    attendance_pct: float | None = None
    co_scholastic: list[ReportCardArea] = Field(default_factory=list)
    remark: str | None = None


class SectionReportCards(BaseModel):
    section_id: str
    class_label: str
    term: str
    class_teacher: str | None = None
    # The grading scheme the grades were read from.
    scheme: str | None = None
    # The released exams of this term that the cards are built from.
    exams: list[str] = Field(default_factory=list)
    # Exams of this term whose results are still held back — not on the cards.
    held_back: list[str] = Field(default_factory=list)
    # Released exams of this section with no term set: on no card until they get one.
    no_term: list[str] = Field(default_factory=list)
    published_at: str | None = None
    cards: list[ReportCard] = Field(default_factory=list)


class ExamPerformance(BaseModel):
    """One released exam and the cohort's average in it, as a percentage."""

    title: str
    avg_pct: float
    results: int


# ---- Numbering (master spec §27) ----
class NumberingRuleUpdate(BaseModel):
    """One school's format for one numbered series.

    ``next_seq`` is optional because most edits change the format, not the
    counter; moving the counter is how a school carries a series over from the
    ERP it is leaving, and the route refuses to move it backwards.
    """

    prefix: str = Field(default="", max_length=16)
    suffix: str = Field(default="", max_length=16)
    separator: str = Field(default="-", max_length=4)
    include_year: bool = True
    include_session: bool = False
    include_campus: bool = False
    padding: int = Field(default=5, ge=1, le=12)
    reset_rule: Literal["never", "yearly", "monthly", "session"] = "yearly"
    next_seq: int | None = Field(default=None, ge=1)
    active: bool = True

    @model_validator(mode="after")
    def _one_year(self):
        # A number carries the calendar year or the session, not both: the two
        # boxes could be ticked together, and the session silently won
        # (Principal BUG-313).
        if self.include_session:
            self.include_year = False
        return self


class NumberingRuleOut(BaseModel):
    doc_type: str
    label: str
    # False while the school is still on the platform default, so Settings can
    # say so rather than implying somebody chose this format.
    configured: bool
    prefix: str
    suffix: str
    separator: str
    include_year: bool
    include_session: bool
    include_campus: bool
    padding: int
    next_seq: int
    reset_rule: str
    active: bool
    # What the next document would carry, from the same pure formatter that
    # numbers a real one.
    preview: str


# ---- Custom fields (master spec §5) ----
class CustomFieldOption(BaseModel):
    value: str = Field(min_length=1, max_length=120)
    label: str = Field(min_length=1, max_length=120)


class CustomFieldCreate(BaseModel):
    entity: Literal["student", "staff", "admission", "guardian"]
    # The stable identifier the answers are filed under. Immutable once created —
    # renaming it would orphan every answer already collected.
    field_key: str = Field(min_length=1, max_length=40)
    label: str = Field(min_length=1, max_length=120)
    help_text: str | None = Field(default=None, max_length=500)
    data_type: Literal[
        "text", "textarea", "number", "decimal", "date", "datetime", "boolean",
        "select", "multiselect", "file", "image", "email", "phone", "url",
    ]
    required: bool = False
    default_value: str | None = Field(default=None, max_length=500)
    options: list[CustomFieldOption] = Field(default_factory=list)
    validation: dict = Field(default_factory=dict)
    visibility: dict = Field(default_factory=dict)
    display_order: int = Field(default=0, ge=0, le=999)
    active: bool = True


class CustomFieldUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=120)
    help_text: str | None = Field(default=None, max_length=500)
    # Present so a mistaken change is REFUSED with an explanation rather than
    # silently ignored: a school that retyped the type needs to be told why the
    # answers it already holds stop that.
    data_type: str | None = None
    required: bool | None = None
    default_value: str | None = Field(default=None, max_length=500)
    options: list[CustomFieldOption] | None = None
    validation: dict | None = None
    visibility: dict | None = None
    display_order: int | None = Field(default=None, ge=0, le=999)
    active: bool | None = None


class CustomFieldOut(BaseModel):
    id: str
    entity: str
    field_key: str
    label: str
    help_text: str | None
    data_type: str
    required: bool
    default_value: str | None
    options: list[dict]
    validation: dict
    visibility: dict
    display_order: int
    active: bool


# ---- Streams (master spec §10) ----
class StreamCreate(BaseModel):
    class_id: str
    # Optional: a stream inherits its class's session when this is left out, and
    # the two disagreeing is a filter that silently returns nothing.
    academic_year_id: str | None = None
    name: str = Field(min_length=1, max_length=64)
    code: str | None = Field(default=None, max_length=32)
    description: str | None = None
    display_order: int = Field(default=0, ge=0, le=999)
    is_enabled: bool = True


class StreamUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    code: str | None = Field(default=None, max_length=32)
    description: str | None = None
    display_order: int | None = Field(default=None, ge=0, le=999)
    is_enabled: bool | None = None


class StreamOut(BaseModel):
    id: str
    class_id: str
    academic_year_id: str | None
    name: str
    code: str | None
    description: str | None
    display_order: int
    is_enabled: bool
    sections: int = 0


# ---- Enrollment (master spec §14) ----
class EnrollmentCreate(BaseModel):
    student_id: str
    academic_year_id: str
    # A section already implies its class and stream; naming a contradicting one
    # is refused rather than guessed at.
    class_id: str | None = None
    stream_id: str | None = None
    section_id: str | None = None
    roll_no: str | None = Field(default=None, max_length=16)
    admission_no: str | None = Field(default=None, max_length=32)
    enrolled_on: date | None = None
    status: Literal[
        "active", "promoted", "transferred", "withdrawn", "completed", "cancelled"
    ] = "active"
    house_id: str | None = None
    category: str | None = Field(default=None, max_length=32)
    uses_transport: bool = False
    uses_hostel: bool = False
    notes: str | None = None
    # Whether this becomes the enrollment the portals mean by "their class".
    make_current: bool = True


class EnrollmentUpdate(BaseModel):
    class_id: str | None = None
    stream_id: str | None = None
    section_id: str | None = None
    roll_no: str | None = Field(default=None, max_length=16)
    admission_no: str | None = Field(default=None, max_length=32)
    enrolled_on: date | None = None
    left_on: date | None = None
    status: str | None = None
    house_id: str | None = None
    category: str | None = Field(default=None, max_length=32)
    uses_transport: bool | None = None
    uses_hostel: bool | None = None
    notes: str | None = None
    make_current: bool | None = None


class EnrollmentOut(BaseModel):
    id: str
    student_id: str
    student_name: str | None = None
    academic_year_id: str
    session_name: str | None = None
    class_id: str | None
    class_name: str | None = None
    stream_id: str | None
    stream_name: str | None = None
    section_id: str | None
    section_name: str | None = None
    roll_no: str | None
    admission_no: str | None
    enrolled_on: date | None
    left_on: date | None
    status: str
    house_id: str | None
    category: str | None
    uses_transport: bool
    uses_hostel: bool
    is_current: bool
    notes: str | None


class PromotionPlan(BaseModel):
    """Move a cohort into the next session. The old enrollments are left as they
    are — see §61: "old enrollment must remain unchanged"."""

    from_academic_year_id: str
    to_academic_year_id: str
    from_section_id: str | None = None
    to_class_id: str | None = None
    to_stream_id: str | None = None
    to_section_id: str | None = None
    # Promote only these students; empty means everyone the filters matched.
    student_ids: list[str] = Field(default_factory=list, max_length=2000)
    enrolled_on: date | None = None
    notes: str | None = None
    # Show what would happen and write nothing. A promotion is hard to unpick, so
    # the screen offers this first.
    dry_run: bool = False
    # Leave out anyone with fees past their due date; they stay where they are and
    # are listed as skipped until the dues are cleared.
    hold_fee_due: bool = False


class PromotionResult(BaseModel):
    promoted: int
    skipped: int
    dry_run: bool
    session_name: str
    students: list[str] = Field(default_factory=list)
    # Who was left out and why — a student already enrolled in the target session
    # is skipped, never promoted twice.
    skipped_students: list[dict] = Field(default_factory=list)
    # Everyone in the batch who owes fees, promoted or not: student_id, student_name,
    # outstanding and due_now.
    fee_due_students: list[dict] = Field(default_factory=list)


# ---- Document templates (master spec §23–26, §50–51) ----
class DocumentTemplateCreate(BaseModel):
    doc_type: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    is_default: bool = False
    # Copy the platform's built-in layout for this type as version 1. A school
    # asked to write a bonafide certificate into an empty box will not, and the
    # builder becomes the dead UI §65 forbids.
    start_from_default: bool = True


class DocumentTemplateOut(BaseModel):
    id: str
    doc_type: str
    type_label: str
    name: str
    description: str | None
    is_default: bool
    is_active: bool
    current_version: int
    versions: int = 0


class DocumentVersionIn(BaseModel):
    """One saved layout. Edits the current version while it has issued nothing,
    and otherwise becomes the next one (§26)."""

    page_size: Literal["A4", "A5", "Letter", "Legal"] = "A4"
    orientation: Literal["portrait", "landscape"] = "portrait"
    margins: dict = Field(default_factory=lambda: {"top": 20, "right": 18,
                                                   "bottom": 20, "left": 18})
    header: str = Field(default="", max_length=20000)
    body: str = Field(default="", max_length=120000)
    footer: str = Field(default="", max_length=20000)
    watermark: str = Field(default="", max_length=64)
    styles: str = Field(default="", max_length=20000)
    notes: str | None = Field(default=None, max_length=500)


class DocumentVersionOut(BaseModel):
    id: str
    template_id: str
    version: int
    page_size: str
    orientation: str
    margins: dict
    header: str
    body: str
    footer: str
    watermark: str
    styles: str
    # The variable paths this version refers to, recorded when it was saved.
    variables: list[str] = Field(default_factory=list)
    notes: str | None
    # How many documents were issued from this version. Non-zero means the next
    # save writes a new version rather than editing this one.
    issued_count: int = 0
    created_at: datetime


class RenderPreviewIn(BaseModel):
    """Render a layout against sample data. Pass a template_id to preview what is
    saved, or the parts to preview an unsaved edit."""

    doc_type: str = Field(min_length=1, max_length=40)
    template_id: str | None = None
    page_size: Literal["A4", "A5", "Letter", "Legal"] = "A4"
    orientation: Literal["portrait", "landscape"] = "portrait"
    margins: dict = Field(default_factory=dict)
    header: str = Field(default="", max_length=20000)
    body: str = Field(default="", max_length=120000)
    footer: str = Field(default="", max_length=20000)
    watermark: str = Field(default="", max_length=64)
    styles: str = Field(default="", max_length=20000)


class RenderPreviewOut(BaseModel):
    html: str
    used: list[str] = Field(default_factory=list)
    # Variables the template asked for that the data did not have — a misspelling,
    # usually, and better learned here than from a parent.
    missing: list[str] = Field(default_factory=list)
    # Variables that are not in the controlled schema for this document type (§24).
    unknown: list[str] = Field(default_factory=list)
    # Block tags left unclosed, mismatched or nested too deep. Stripped from the
    # output rather than printed on a document somebody signs.
    stray: list[str] = Field(default_factory=list)


class DocumentIssueIn(BaseModel):
    """Issue a real document for a real subject."""

    doc_type: str = Field(min_length=1, max_length=40)
    # Absent uses the school's default template for the type, and failing that the
    # platform's built-in one.
    template_id: str | None = None
    subject_type: Literal["student", "staff", "invoice", "payment", "admission"] = "student"
    subject_id: str | None = None
    subject_name: str | None = Field(default=None, max_length=200)
    issue_date: date | None = None
    # Values the resolver cannot know: a transfer certificate's reason, an exam
    # result, a fee balance the payments service computed (§50 — the template must
    # never work one out).
    data: dict = Field(default_factory=dict)
    # Where a scanned QR code should land, e.g. "https://app.school.example/verify".
    verify_base_url: str | None = Field(default=None, max_length=300)


class DocumentRevokeIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class IssuedDocumentOut(BaseModel):
    id: str
    doc_type: str
    type_label: str
    document_no: str
    template_id: str | None
    template_version: int | None
    subject_type: str
    subject_id: str | None
    subject_name: str | None
    verify_token: str
    issued_by_name: str | None
    issued_on: date
    revoked: bool = False
    revoke_reason: str | None = None
    # The document as it was issued. Present on issue and on a single read (the
    # reprint), left out of the register's list so a page of fifty is not megabytes.
    html: str | None = None


# Declared before IssuedDocumentOut, which it lists.
ReportCardIssueOut.model_rebuild()

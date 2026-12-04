"""ERP core models — the academic backbone. Every table is tenant-scoped
(``school_id`` + RLS). Cross-service references (user ids) are plain UUIDs.

Structure:
  AcademicYear   — a school year (2025-2026), one marked current
  SchoolClass    — a grade level (Grade 5)
  Section        — a division of a class (Grade 5 - A)
  Subject        — a taught subject (Mathematics)
  Staff          — teachers/admin staff (optionally linked to an auth user)
  Student        — enrolled students (optionally linked to an auth user)
  Guardian       — parents/guardians; linked to students via StudentGuardian
  TimetableSlot  — a period: section × subject × teacher × day × time
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, time

from skolar_common.database import Base
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship


class TenantBase(Base):
    """Abstract base: uuid pk, school_id (tenant key), timestamps."""

    __abstract__ = True

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    school_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class AcademicYear(TenantBase):
    __tablename__ = "academic_years"
    __table_args__ = (UniqueConstraint("school_id", "name", name="uq_ay_school_name"),)

    name: Mapped[str] = mapped_column(String(32), nullable=False)  # "2025-2026"
    code: Mapped[str | None] = mapped_column(String(32))           # batch code, e.g. "09"
    description: Mapped[str | None] = mapped_column(Text)
    # A session can inherit another session's timetable instead of rebuilding it —
    # points at the session the periods are copied from. Self-referential, so it
    # is a plain uuid column rather than a FK that would order-lock the table.
    timetable_session_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # `is_enabled` = visible for selection anywhere; `is_current` = the one active
    # session the system defaults to. A session can be enabled without being
    # current, which is how a school keeps last year selectable for reports.
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    is_current: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class SchoolClass(TenantBase):
    __tablename__ = "classes"
    # Scoped by session, not school-wide. A class belongs to ONE academic year
    # (the Add Class form has a Session picker), so a school opening 2026-27
    # must be able to create its own "Class 1" while 2025-26 still has one —
    # the school-wide key rejected every class of the new session as a
    # duplicate (0048_class_session_scope). nulls_not_distinct keeps classes
    # carrying no session colliding on name alone, exactly as before.
    __table_args__ = (
        UniqueConstraint(
            "school_id", "academic_year_id", "name",
            name="uq_class_school_year_name",
            postgresql_nulls_not_distinct=True,
        ),
    )

    name: Mapped[str] = mapped_column(String(64), nullable=False)     # "Grade 5"
    # `level` doubles as the Add Class screen's "Class Sequence" — it already
    # orders the class pickers, so a second sequence column would be a rival
    # source of truth for the same thing.
    level: Mapped[int] = mapped_column(Integer, default=0, nullable=False)  # ordering
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    department: Mapped[str | None] = mapped_column(String(64))
    class_type: Mapped[str | None] = mapped_column(String(32))        # Yearly | Semester | …
    no_of_sessions: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    code: Mapped[str | None] = mapped_column(String(64))
    description: Mapped[str | None] = mapped_column(Text)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    sections: Mapped[list[Section]] = relationship(
        back_populates="school_class", cascade="all, delete-orphan"
    )


class ClassYearDetail(TenantBase):
    """Per-year configuration for a class within one session.

    A class runs for `SchoolClass.no_of_sessions` years (1 for an annual class,
    more for a multi-year course), and each year carries its own name, code and
    exam rules — so this is one row per (class, session, year) rather than more
    columns on `classes`.
    """

    __tablename__ = "class_year_details"
    # nulls_not_distinct matters: session is optional on the screen, and without
    # it two NULL sessions count as different keys, so the upsert stops deduping
    # and every re-submit stacks another row (0030_cyd_null_session).
    __table_args__ = (
        UniqueConstraint(
            "school_id", "class_id", "academic_year_id", "year_no",
            name="uq_class_year_detail",
            postgresql_nulls_not_distinct=True,
        ),
    )

    class_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    year_no: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    name: Mapped[str | None] = mapped_column(String(64))
    code: Mapped[str | None] = mapped_column(String(64))
    max_internal_exam: Mapped[int | None] = mapped_column(Integer)
    # How many of the internal exams count toward the result — "best 3 of 5".
    best_internal_count: Mapped[int | None] = mapped_column(Integer)
    elective_subject_count: Mapped[int | None] = mapped_column(Integer)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Stream(TenantBase):
    """An optional layer between a class and its sections (master spec §10).

    Class 11 → Science → PCM → section A. A small school never creates one and
    every section's ``stream_id`` stays NULL: the spec's rule is "never force a
    stream where the school does not use one".

    One row per class per stream rather than a school-wide "Science": Class 11
    Science and Class 12 Science have different subjects, different sections and
    different teachers, so sharing one row would tie them together for ever.
    """

    __tablename__ = "streams"
    __table_args__ = (
        UniqueConstraint("school_id", "class_id", "name", name="uq_stream_class_name"),
    )

    class_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False
    )
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)     # "Science"
    code: Mapped[str | None] = mapped_column(String(32))
    description: Mapped[str | None] = mapped_column(Text)
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Section(TenantBase):
    __tablename__ = "sections"
    __table_args__ = (
        UniqueConstraint("school_id", "class_id", "name", name="uq_section_class_name"),
    )

    class_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False
    )
    # NULL unless the school streams this class — see Stream.
    stream_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("streams.id", ondelete="SET NULL"), index=True
    )
    name: Mapped[str] = mapped_column(String(16), nullable=False)     # "A"
    code: Mapped[str | None] = mapped_column(String(32))
    room: Mapped[str | None] = mapped_column(String(64))
    capacity: Mapped[int] = mapped_column(Integer, default=40, nullable=False)
    class_teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL")
    )
    assistant_teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL")
    )
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    school_class: Mapped[SchoolClass] = relationship(back_populates="sections")


class Subject(TenantBase):
    """A subject taught to one class in one session.

    Codes are reused across classes ("002" is Nursery Urdu and Class 1 Urdu), so
    the key is the scope plus the code rather than the code alone. nulls_not_
    distinct keeps rows that carry no session/class colliding on code, which is
    what the old school-wide key enforced (0031_subject_details).
    """

    __tablename__ = "subjects"
    __table_args__ = (
        UniqueConstraint(
            "school_id", "academic_year_id", "class_id", "code",
            name="uq_subject_scope_code",
            postgresql_nulls_not_distinct=True,
        ),
    )

    name: Mapped[str] = mapped_column(String(128), nullable=False)
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    class_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    # Which year/semester of a multi-year class this subject belongs to.
    class_year_detail_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # "Order" on the subject list — the sequence subjects are shown and marked in.
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_marks: Mapped[float | None] = mapped_column(Numeric(6, 2))
    passing_marks: Mapped[float | None] = mapped_column(Numeric(6, 2))
    is_elective: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # The content bank offering this subject is ("cbse.10.math"), or None.
    # School subject names are free text, so nothing else connects the two;
    # the code carries the class, so the class needs no column of its own.
    content_offering: Mapped[str | None] = mapped_column(String(64), index=True)
    # For a school-wide subject (class_id IS NULL), which bank subject it is
    # ("math"). The offering is composed with the class being asked about, since
    # one row is shared by every class that teaches it. See migration 0083.
    content_subject: Mapped[str | None] = mapped_column(String(32), index=True)


class Staff(TenantBase):
    __tablename__ = "staff"
    __table_args__ = (
        UniqueConstraint("school_id", "employee_no", name="uq_staff_school_empno"),
    )

    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    employee_no: Mapped[str] = mapped_column(String(32), nullable=False)
    first_name: Mapped[str] = mapped_column(String(128), nullable=False)
    last_name: Mapped[str | None] = mapped_column(String(128))
    email: Mapped[str | None] = mapped_column(String(320))
    phone: Mapped[str | None] = mapped_column(String(32))
    designation: Mapped[str] = mapped_column(String(64), default="Teacher", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    # Extended staff/teacher details captured by the Add Teacher form.
    profile: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


class Student(TenantBase):
    __tablename__ = "students"
    __table_args__ = (
        UniqueConstraint("school_id", "admission_no", name="uq_student_school_admno"),
    )

    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    admission_no: Mapped[str] = mapped_column(String(32), nullable=False)
    first_name: Mapped[str] = mapped_column(String(128), nullable=False)
    last_name: Mapped[str | None] = mapped_column(String(128))
    gender: Mapped[str | None] = mapped_column(String(16))
    date_of_birth: Mapped[date | None] = mapped_column(Date)
    roll_no: Mapped[str | None] = mapped_column(String(16))
    section_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="SET NULL"), index=True
    )
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("academic_years.id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    # Extended student/admission details captured by the Add Student form
    # (blood group, category, address, parent/guardian, contact, email, …).
    profile: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # ---- Bulk-migration provenance (Module 19: existing-student onboarding) ----
    legacy_id: Mapped[str | None] = mapped_column(String(64), index=True)   # id in the old ERP
    source_system: Mapped[str | None] = mapped_column(String(64))           # e.g. "Old ERP / Excel"
    migration_batch_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    orig_admission_date: Mapped[date | None] = mapped_column(Date)
    attendance_from: Mapped[date | None] = mapped_column(Date)              # P6: start, no backfill


class Guardian(TenantBase):
    __tablename__ = "guardians"

    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    first_name: Mapped[str] = mapped_column(String(128), nullable=False)
    last_name: Mapped[str | None] = mapped_column(String(128))
    relation: Mapped[str] = mapped_column(String(32), default="parent", nullable=False)
    phone: Mapped[str | None] = mapped_column(String(32))
    email: Mapped[str | None] = mapped_column(String(320))


    # Where this school's own guardian fields live (custom_field_definitions,
    # entity "guardian"), under the reserved "custom" key.
    extra: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


class StudentGuardian(TenantBase):
    __tablename__ = "student_guardians"
    __table_args__ = (
        UniqueConstraint("student_id", "guardian_id", name="uq_student_guardian"),
    )

    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), nullable=False
    )
    guardian_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("guardians.id", ondelete="CASCADE"), nullable=False
    )
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class StudentEnrollment(TenantBase):
    """A student's academic relationship with ONE session (master spec §14).

    The spec calls this design mandatory, and the reason is historical accuracy:
    a student carrying ``section_id`` directly loses last year's class the moment
    they are promoted, so "which section was this child in when that mark was
    given" becomes unanswerable. One row per student per session, and promotion
    writes a new one rather than editing the old.

    ``students.section_id`` / ``students.academic_year_id`` remain as the
    denormalised pointer to the current enrollment: every existing roster,
    attendance and report query reads them. ``is_current`` is the authority, and a
    partial unique index allows exactly one per student.
    """

    __tablename__ = "student_enrollments"
    __table_args__ = (
        UniqueConstraint(
            "school_id", "student_id", "academic_year_id", name="uq_enrollment_student_session"
        ),
    )

    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    academic_year_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("academic_years.id", ondelete="RESTRICT"), nullable=False
    )
    class_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="SET NULL")
    )
    stream_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("streams.id", ondelete="SET NULL")
    )
    section_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="SET NULL")
    )
    roll_no: Mapped[str | None] = mapped_column(String(16))
    # Snapshotted: a school that renumbers its admission numbers must not silently
    # rewrite what last year's records say.
    admission_no: Mapped[str | None] = mapped_column(String(32))
    enrolled_on: Mapped[date | None] = mapped_column(Date)
    left_on: Mapped[date | None] = mapped_column(Date)
    # active | promoted | transferred | withdrawn | completed | cancelled
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    house_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    category: Mapped[str | None] = mapped_column(String(32))
    uses_transport: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    uses_hostel: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_current: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    # Which enrollment this one was promoted from — the chain a school reads as a
    # student's academic history.
    promoted_from_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("student_enrollments.id", ondelete="SET NULL")
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class TeachingAssignment(TenantBase):
    """One teacher on one subject in one section — who teaches what to whom.

    See migration 0080. ``role`` is primary (at most one current per section and
    subject), co-teacher or lab; an assignment that ends gets ``to_date`` and is
    kept as history.
    """

    __tablename__ = "teaching_assignments"

    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("academic_years.id", ondelete="CASCADE")
    )
    section_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="CASCADE"), nullable=False
    )
    subject_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False
    )
    staff_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), default="primary", nullable=False)
    periods_per_week: Mapped[int | None] = mapped_column(Integer)
    from_date: Mapped[date | None] = mapped_column(Date)
    to_date: Mapped[date | None] = mapped_column(Date)
    source: Mapped[str | None] = mapped_column(String(24))
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class TimetableSlot(TenantBase):
    __tablename__ = "timetable_slots"
    __table_args__ = (
        UniqueConstraint(
            "section_id", "day_of_week", "period_no", name="uq_slot_section_day_period"
        ),
    )

    section_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="CASCADE"), nullable=False
    )
    # Null for break rows (e.g. Lunch), which carry a ``label`` instead.
    subject_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subjects.id", ondelete="CASCADE")
    )
    teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL")
    )
    day_of_week: Mapped[int] = mapped_column(Integer, nullable=False)  # 0=Mon..6=Sun
    period_no: Mapped[int] = mapped_column(Integer, nullable=False)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
    is_break: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    label: Mapped[str | None] = mapped_column(String(64))  # "Lunch" / "Break" for break rows


# ============================================================================
# Bulk Migration & Provisioning (Module 19)
# Existing students enter via an import pipeline that provisions every dependent
# module in one transaction. These tables track the batch + staged rows.
# ============================================================================
class MigrationBatch(TenantBase):
    """BAT — one bulk import run and its lifecycle."""

    __tablename__ = "migration_batches"

    source_system: Mapped[str] = mapped_column(String(64), nullable=False)
    file_name: Mapped[str | None] = mapped_column(String(255))
    # The uploaded file (0087). Its bytes - a skolar_common.storage reference in
    # file_ref - are left off the model on purpose: read and written by SQL in
    # routes/migration.py, so listing batches never loads every file kept.
    file_type: Mapped[str | None] = mapped_column(String(128))
    file_size: Mapped[int | None] = mapped_column(Integer)
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    total_rows: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    success_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # uploaded | validated | deduped | staged | committed | failed | rolled_back
    status: Mapped[str] = mapped_column(String(16), default="uploaded", nullable=False, index=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    rows: Mapped[list[MigrationRow]] = relationship(
        back_populates="batch", cascade="all, delete-orphan"
    )


class MigrationRow(TenantBase):
    """A single staged record moving through the pipeline."""

    __tablename__ = "migration_rows"

    batch_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("migration_batches.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    row_index: Mapped[int] = mapped_column(Integer, nullable=False)
    raw: Mapped[dict] = mapped_column(JSONB, nullable=False)            # mapped source columns
    validation_errors: Mapped[list | None] = mapped_column(JSONB)
    # new | matched | merged | invalid
    dedup_status: Mapped[str] = mapped_column(String(12), default="new", nullable=False)
    matched_student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # uploaded | valid | invalid | staged | committed | failed | rolled_back
    status: Mapped[str] = mapped_column(String(12), default="uploaded", nullable=False, index=True)
    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # per-module provisioning result: {student, parent, academic, attendance, id_card, auth, fees, comm}
    provisioning: Mapped[dict | None] = mapped_column(JSONB)

    batch: Mapped[MigrationBatch] = relationship(back_populates="rows")


class IdCard(TenantBase):
    """P8 — a student's provisioned ID card."""

    __tablename__ = "id_cards"

    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    qr_code: Mapped[str] = mapped_column(String(128), nullable=False)
    rfid_tag: Mapped[str | None] = mapped_column(String(64))
    photo_url: Mapped[str | None] = mapped_column(String(1024))
    issued_date: Mapped[date | None] = mapped_column(Date, server_default=func.current_date())
    valid_till: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(16), default="issued", nullable=False)


# ============================================================================
# Setup module (Configuration) — school-scoped settings, collections, audit.
# Singleton config pages persist as one JSONB blob per key (SchoolSetting);
# collection pages (e.g. houses) get their own normalized tables. Sensitive
# changes are recorded in SetupAuditLog.
# ============================================================================
class SchoolSetting(TenantBase):
    """One config document per (school, key), e.g. key='general' / 'grading'."""

    __tablename__ = "school_settings"
    __table_args__ = (UniqueConstraint("school_id", "key", name="uq_school_setting_key"),)

    key: Mapped[str] = mapped_column(String(64), nullable=False)
    value: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class House(TenantBase):
    """A school house (Nilgiri, Aravali…) with its master and points."""

    __tablename__ = "houses"
    __table_args__ = (UniqueConstraint("school_id", "name", name="uq_house_school_name"),)

    name: Mapped[str] = mapped_column(String(64), nullable=False)
    color: Mapped[str] = mapped_column(String(16), default="blue", nullable=False)
    master: Mapped[str | None] = mapped_column(String(128))
    members: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    points: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # demographic breakdown used by the members-summary table
    senior: Mapped[int] = mapped_column(Integer, default=0, nullable=False)   # VI–XII
    middle: Mapped[int] = mapped_column(Integer, default=0, nullable=False)   # III–V
    junior: Mapped[int] = mapped_column(Integer, default=0, nullable=False)   # I–II
    male: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    female: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class SetupAuditLog(TenantBase):
    """Append-only trail of sensitive Setup changes."""

    __tablename__ = "setup_audit_log"

    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    resource: Mapped[str] = mapped_column(String(64), nullable=False)   # "houses" / "settings:general"
    action: Mapped[str] = mapped_column(String(32), nullable=False)     # created | updated | deleted
    summary: Mapped[str | None] = mapped_column(String(255))
    detail: Mapped[dict | None] = mapped_column(JSONB)


class UserPreference(Base):
    """Per-user preference document keyed by name (e.g. 'notifications',
    'privacy'). Scoped to the calling USER (not a school) — used by the
    Teacher/Student/Parent/Tutor/Staff setup pages. NOT school-RLS'd; every
    query filters by user_id."""

    __tablename__ = "user_preferences"
    __table_args__ = (UniqueConstraint("user_id", "key", name="uq_user_pref_key"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(64), nullable=False)
    value: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class AttendanceRecord(TenantBase):
    """Daily attendance for a student or a staff member (one row per person per day)."""

    __tablename__ = "attendance"
    __table_args__ = (
        UniqueConstraint(
            "school_id", "person_type", "person_id", "date",
            name="uq_attendance_person_date",
        ),
    )

    person_type: Mapped[str] = mapped_column(String(16), nullable=False)  # student | staff
    person_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False)  # present | absent | late
    section_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    marked_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


# ============================================================================
# HR — Leave & Payroll
# Two staff-facing modules layered on the Staff table. Leave tracks applications
# and derives a per-staff balance (annual allotment − approved days YTD). Payroll
# runs generate one Payslip per staff for a month, computed from the staff's
# ``profile.payroll.basicSalary``.
# ============================================================================
class LeaveRequest(TenantBase):
    """A staff leave application and its approval state."""

    __tablename__ = "leave_requests"

    staff_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="CASCADE"), nullable=False, index=True
    )
    leave_type: Mapped[str] = mapped_column(String(16), default="casual", nullable=False)  # casual|sick|earned|unpaid
    from_date: Mapped[date] = mapped_column(Date, nullable=False)
    to_date: Mapped[date] = mapped_column(Date, nullable=False)
    days: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(512))
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False, index=True)  # pending|approved|rejected
    decided_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class StudentLeaveRequest(TenantBase):
    """A guardian's notice that their child will be absent, and its approval.

    Separate from `LeaveRequest`, which is staff leave and feeds payroll. Filing
    one does not mark the register: attendance stays the teacher's act, and a
    request the office has not seen should not quietly change a record.
    """

    __tablename__ = "student_leave_requests"
    __table_args__ = (CheckConstraint("to_date >= from_date", name="ck_student_leave_dates"),)

    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True
    )
    requested_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    requested_by_name: Mapped[str | None] = mapped_column(String(128))
    leave_type: Mapped[str] = mapped_column(String(16), default="sick", nullable=False)
    from_date: Mapped[date] = mapped_column(Date, nullable=False)
    to_date: Mapped[date] = mapped_column(Date, nullable=False)
    days: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(512))
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False, index=True)
    decided_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PayrollRun(TenantBase):
    """One payroll cycle for a month (``YYYY-MM``); owns the generated payslips."""

    __tablename__ = "payroll_runs"
    __table_args__ = (UniqueConstraint("school_id", "month", name="uq_payroll_run_month"),)

    month: Mapped[str] = mapped_column(String(7), nullable=False)  # "2026-07"
    status: Mapped[str] = mapped_column(String(16), default="completed", nullable=False)  # draft|completed
    run_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    staff_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_net: Mapped[float] = mapped_column(Numeric(14, 2), default=0, nullable=False)
    notes: Mapped[str | None] = mapped_column(String(255))

    payslips: Mapped[list[Payslip]] = relationship(
        back_populates="run", cascade="all, delete-orphan"
    )


class Payslip(TenantBase):
    """A single staff member's pay for a run/month."""

    __tablename__ = "payslips"
    __table_args__ = (
        UniqueConstraint("school_id", "staff_id", "month", name="uq_payslip_staff_month"),
    )

    run_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("payroll_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    staff_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="CASCADE"), nullable=False, index=True
    )
    month: Mapped[str] = mapped_column(String(7), nullable=False, index=True)
    basic: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    allowances: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    deductions: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    net: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)  # pending|paid
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Under the school's payroll rules (app/payroll_engine.py): each earning and
    # deduction, the employer's contributions, the days paid and not, arrears.
    # Empty on a payslip made without them, whose four figures above are the whole story.
    lines: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    employer: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    gross: Mapped[float | None] = mapped_column(Numeric(12, 2))
    working_days: Mapped[int | None] = mapped_column(Integer)
    paid_days: Mapped[float | None] = mapped_column(Numeric(6, 2))
    lop_days: Mapped[float] = mapped_column(Numeric(6, 2), default=0, nullable=False)
    arrears: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)

    run: Mapped[PayrollRun] = relationship(back_populates="payslips")


# ============================================================================
# Admissions — enquiry → application → interview → offer → enrolled pipeline.
# One row per applicant tracks the full funnel plus document & fee state and the
# lead source. Converting an applicant to a Student sets ``enrolled_student_id``.
# ============================================================================
class AdmissionApplication(TenantBase):
    __tablename__ = "admission_applications"
    __table_args__ = (
        UniqueConstraint("school_id", "application_no", name="uq_admission_appno"),
    )

    application_no: Mapped[str] = mapped_column(String(32), nullable=False)     # "ADM-2025-001"
    academic_year: Mapped[str] = mapped_column(String(16), nullable=False)      # "2025-26"
    applicant_name: Mapped[str] = mapped_column(String(256), nullable=False)
    class_applied: Mapped[str | None] = mapped_column(String(64))
    parent_name: Mapped[str | None] = mapped_column(String(256))
    phone: Mapped[str | None] = mapped_column(String(32))
    email: Mapped[str | None] = mapped_column(String(320))
    # website | walk_in | referral | campaign | other
    source: Mapped[str] = mapped_column(String(16), default="website", nullable=False, index=True)
    # enquiry | application | interview | offer | enrolled
    stage: Mapped[str] = mapped_column(String(16), default="enquiry", nullable=False, index=True)
    # pending | complete | missing
    doc_status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    missing_docs: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # not_started | registration_paid | admission_paid
    fee_status: Mapped[str] = mapped_column(String(20), default="not_started", nullable=False)
    notes: Mapped[str | None] = mapped_column(String(512))
    enrolled_student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # Where this school's own admission-form fields live (custom_field_definitions,
    # entity "admission"), under the reserved "custom" key.
    extra: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


# ============================================================================
# Certificates — bonafide/transfer/character/study/fee documents issued to
# students, with an approval + verification lifecycle. Student identity is
# snapshotted (name/adm/class) since a certificate is a point-in-time document.
# ============================================================================
class Certificate(TenantBase):
    __tablename__ = "certificates"
    __table_args__ = (
        UniqueConstraint("school_id", "certificate_no", name="uq_certificate_no"),
    )

    certificate_no: Mapped[str] = mapped_column(String(40), nullable=False)
    student_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="SET NULL"), index=True
    )
    student_name: Mapped[str] = mapped_column(String(256), nullable=False)
    adm_no: Mapped[str | None] = mapped_column(String(40))
    class_section: Mapped[str | None] = mapped_column(String(40))
    # bonafide | transfer | character | study | fee
    cert_type: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    request_date: Mapped[date] = mapped_column(Date, nullable=False, server_default=func.current_date())
    issued_date: Mapped[date | None] = mapped_column(Date)
    # draft | pending | issued | verified | rejected
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False, index=True)
    approved_by: Mapped[str | None] = mapped_column(String(128))
    # The document this certificate was rendered as, from the school's own
    # template (§22–26). NULL until the certificate is issued — a draft has no
    # number to print — and for certificates issued before the builder existed,
    # which get theirs the first time somebody prints them.
    issued_document_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("issued_documents.id", ondelete="SET NULL")
    )


# ============================================================================
# Homework & Assignments — per class-section tasks (homework/assignment) with
# submission tracking. Status (active/due_soon/overdue/completed) is derived
# from the due date and submission counts.
# ============================================================================
# ============================================================================
# Document and certificate templates (master spec §23–26, §50–51) — a school
# changes a certificate's layout without a developer. A version is never edited
# once a document has been issued from it; editing makes the next version, and the
# issued document keeps the version it was rendered from, so a reprint years later
# comes out as it was signed.
# ============================================================================
class DocumentTemplate(TenantBase):
    __tablename__ = "document_templates"
    __table_args__ = (
        UniqueConstraint("school_id", "doc_type", "name", name="uq_document_template_name"),
    )

    doc_type: Mapped[str] = mapped_column(String(40), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    # The one used when a document is issued without naming a template. A partial
    # unique index allows exactly one per type.
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    current_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    versions: Mapped[list[DocumentTemplateVersion]] = relationship(
        back_populates="template", cascade="all, delete-orphan",
        order_by="DocumentTemplateVersion.version",
    )


class DocumentTemplateVersion(TenantBase):
    __tablename__ = "document_template_versions"
    __table_args__ = (
        UniqueConstraint("template_id", "version", name="uq_document_version"),
    )

    template_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("document_templates.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    page_size: Mapped[str] = mapped_column(String(12), default="A4", nullable=False)
    orientation: Mapped[str] = mapped_column(String(12), default="portrait", nullable=False)
    margins: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    header: Mapped[str] = mapped_column(Text, default="", nullable=False)
    body: Mapped[str] = mapped_column(Text, default="", nullable=False)
    footer: Mapped[str] = mapped_column(Text, default="", nullable=False)
    watermark: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    styles: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # The variable paths this version uses, recorded when it is saved, so the
    # editor can warn about a misspelling without re-rendering.
    variables: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    template: Mapped[DocumentTemplate] = relationship(back_populates="versions")


class IssuedDocument(TenantBase):
    """One document actually issued, and everything §51 says it must carry."""

    __tablename__ = "issued_documents"
    __table_args__ = (
        UniqueConstraint("school_id", "doc_type", "document_no",
                         name="uq_issued_document_no"),
    )

    doc_type: Mapped[str] = mapped_column(String(40), nullable=False)
    document_no: Mapped[str] = mapped_column(String(64), nullable=False)
    template_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("document_templates.id", ondelete="SET NULL")
    )
    template_version_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("document_template_versions.id", ondelete="SET NULL")
    )
    template_version: Mapped[int | None] = mapped_column(Integer)
    # student | staff | invoice | payment | admission
    subject_type: Mapped[str] = mapped_column(String(24), default="student", nullable=False)
    subject_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    subject_name: Mapped[str | None] = mapped_column(String(200))
    # The resolved variables, exactly as rendered. A reprint years later comes out
    # as it was signed, whatever the school has changed since (§26).
    data: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    rendered_html: Mapped[str | None] = mapped_column(Text)
    file_ref: Mapped[str | None] = mapped_column(Text)
    # §51's QR verification. Random rather than derived from the id, so a token
    # cannot be worked out from a document number on a photograph.
    verify_token: Mapped[str] = mapped_column(String(43), nullable=False)
    issued_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    issued_by_name: Mapped[str | None] = mapped_column(String(120))
    issued_on: Mapped[date] = mapped_column(Date, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoke_reason: Mapped[str | None] = mapped_column(Text)


class HomeworkTask(TenantBase):
    __tablename__ = "homework_tasks"

    section_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="CASCADE"), nullable=False, index=True
    )
    subject_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subjects.id", ondelete="SET NULL")
    )
    teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL")
    )
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    # The body of the task. A title alone can't say what the work actually is.
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    task_type: Mapped[str] = mapped_column(String(16), default="homework", nullable=False)  # homework | assignment
    # draft = authored but not yet visible to students; closed = no longer accepting
    # work. Distinct from the derived active/due_soon/overdue/completed status, which
    # is about the calendar, not about the teacher's intent.
    publish_status: Mapped[str] = mapped_column(String(16), default="published", nullable=False)
    allow_upload: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Whether publishing this task should ring the section's bells.
    notify: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    assigned_date: Mapped[date] = mapped_column(Date, nullable=False, server_default=func.current_date())
    due_date: Mapped[date | None] = mapped_column(Date)
    # Final cutoff — submissions are accepted (as late) up to this date.
    last_submission_date: Mapped[date | None] = mapped_column(Date)
    # What the work is marked out of. Homework never had a ceiling — the AI
    # grader treats NULL as 100 and says so in its feedback.
    max_marks: Mapped[int | None] = mapped_column(Integer)
    total_students: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    submissions_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    late_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    reviewed_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # NB: submissions_count / late_count / reviewed_count below are aggregates
    # recomputed from HomeworkSubmission rows — see routes/homework.py.

    # Teacher-attached files (PDFs / images), stored as [{name, type, url}] where url
    # is a data: URL — self-contained, no object store required.
    attachments: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    # Teacher-only: the expected answers the AI marker checks a hand-in against.
    # Never returned on a student or guardian route.
    marking_guide: Mapped[str | None] = mapped_column(Text)
    # [{id, text, marks, answer, options}] — set question by question. `answer`
    # is the teacher's expected answer and is stripped on every student route.
    # Empty for a task set as one piece of work. See app/homework_marks.py.
    questions: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")


class HomeworkSubmission(TenantBase):
    """One student's hand-in for one task.

    The counters on ``HomeworkTask`` are a cache recomputed from these rows, so
    "3/40 submitted" now means three students actually handed work in rather than
    a number somebody typed. Unique on (task, student): re-submitting before the
    cutoff replaces the previous attempt instead of stacking a second row.
    """

    __tablename__ = "homework_submissions"
    __table_args__ = (UniqueConstraint("task_id", "student_id", name="uq_hw_submission_task_student"),)

    task_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("homework_tasks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True
    )
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    attachments: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    # Stamped at submit time against the task's due date — a task whose due date is
    # later edited must not silently un-late work that was handed in late.
    is_late: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="submitted", nullable=False)  # submitted | reviewed
    grade: Mapped[str | None] = mapped_column(String(32))
    feedback: Mapped[str | None] = mapped_column(Text)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    # What the AI made of the work, kept apart from the teacher's own grade so
    # the record can always answer "did a person decide this?". `grade` above
    # stays the teacher's field and outranks anything here.
    ai_status: Mapped[str | None] = mapped_column(String(16), index=True)  # pending|graded|unreadable|failed
    ai_marks: Mapped[float | None] = mapped_column(Numeric(6, 2))
    ai_max_marks: Mapped[float | None] = mapped_column(Numeric(6, 2))
    ai_feedback: Mapped[str | None] = mapped_column(Text)
    ai_confidence: Mapped[str | None] = mapped_column(String(16))   # high|medium|low
    ai_model: Mapped[str | None] = mapped_column(String(64))
    ai_graded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ai_error: Mapped[str | None] = mapped_column(Text)

    # Question by question, for a task that has questions (app/homework_marks.py):
    # the student's answer to each, the AI's mark for each, and the teacher's
    # own mark for any question they changed — which outranks the AI's.
    answers: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    ai_breakdown: Mapped[list | None] = mapped_column(JSONB)
    question_marks: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")



class OnlineClass(TenantBase):
    """One scheduled live class, and the Zoom meeting booked for it.

    Ids and labels are both kept: the ids are the real relationships, the labels
    are what a past class reads as after a teacher leaves or a subject is
    renamed. `zoom_start_url` is deliberately absent — Zoom's host link carries a
    short-lived token granting host control, and storing those is a credential
    leak waiting to be selected.
    """

    __tablename__ = "online_classes"

    title: Mapped[str] = mapped_column(String(256), nullable=False)
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    class_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    section_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="SET NULL")
    )
    subject_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subjects.id", ondelete="SET NULL")
    )
    teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL")
    )
    session_name: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    class_name: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    section_name: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    subject_name: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    teacher_name: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    class_date: Mapped[date] = mapped_column(Date, nullable=False)
    start_time: Mapped[time] = mapped_column(Time, nullable=False)
    end_time: Mapped[time] = mapped_column(Time, nullable=False)
    # none | booked | error — see the Zoom client for what each means.
    zoom_status: Mapped[str] = mapped_column(String(16), default="none", nullable=False)
    zoom_meeting_id: Mapped[str | None] = mapped_column(String(32))
    zoom_join_url: Mapped[str | None] = mapped_column(String(1024))
    zoom_error: Mapped[str | None] = mapped_column(Text)
    manual_link: Mapped[str | None] = mapped_column(String(1024))
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # ---- The live classroom (migration 0046) ----
    # classroom = our own live room; external = Zoom / a pasted link.
    platform: Mapped[str] = mapped_column(String(16), default="external", nullable=False)
    # scheduled | live | ended | cancelled
    status: Mapped[str] = mapped_column(String(16), default="scheduled", nullable=False)
    timetable_slot_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("timetable_slots.id", ondelete="SET NULL")
    )
    period_no: Mapped[int | None] = mapped_column(Integer)
    room_name: Mapped[str | None] = mapped_column(String(128))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    record: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # none | recording | processing | ready | failed
    recording_status: Mapped[str] = mapped_column(String(16), default="none", nullable=False)
    recording_egress_id: Mapped[str | None] = mapped_column(String(64))
    recording_file: Mapped[str | None] = mapped_column(String(1024))
    recording_seconds: Mapped[int | None] = mapped_column(Integer)
    recording_bytes: Mapped[int | None] = mapped_column(BigInteger)
    recording_error: Mapped[str | None] = mapped_column(Text)
    board_state: Mapped[dict | None] = mapped_column(JSONB)
    board_material_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # What the class was told: [{kind, at, app, whatsapp: {sent, failed, ...}}]
    notices: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OnlineClassAttendee(TenantBase):
    """Who came to a live class, and for how long (from the media server's callbacks)."""

    __tablename__ = "online_class_attendees"
    __table_args__ = (
        UniqueConstraint("online_class_id", "user_id", name="uq_online_class_attendee"),
    )

    online_class_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("online_classes.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    name: Mapped[str] = mapped_column(String(256), default="", nullable=False)
    first_joined_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_joined_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_left_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    joins: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    in_room: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


# ============================================================================
# Online Exams & Quizzes — scheduled online assessments for a class-section.
# Effective status (scheduled/live/completed) is derived from ``scheduled_at``
# and ``duration_mins`` unless the exam is a draft/cancelled.
# ============================================================================
class OnlineExam(TenantBase):
    __tablename__ = "online_exams"

    section_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="CASCADE"), nullable=False, index=True
    )
    subject_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subjects.id", ondelete="SET NULL")
    )
    teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL")
    )
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    exam_type: Mapped[str] = mapped_column(String(16), default="exam", nullable=False)  # exam | quiz
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    duration_mins: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    total_marks: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    pass_marks: Mapped[int] = mapped_column(Integer, default=35, nullable=False)
    num_questions: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_students: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    participants: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # draft | scheduled | live | completed | cancelled  (scheduled derives live/completed by time)
    status: Mapped[str] = mapped_column(String(16), default="scheduled", nullable=False, index=True)
    instructions: Mapped[str | None] = mapped_column(String(1024))


# ============================================================================
# Exams & Results — formal exams (unit test, mid term, …) with a marks-entry
# and result-publishing lifecycle plus a pass-rate snapshot.
# ============================================================================
class Exam(TenantBase):
    # NB: 'exams' is owned by the LMS service in this shared DB — use erp_exams.
    __tablename__ = "erp_exams"

    # Null when the exam is defined for a whole class-year rather than one
    # section — the Manage Exam screen works at class-year level.
    section_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="CASCADE"), index=True
    )
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    class_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    class_year_detail_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    coordinator_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL")
    )
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    # Which term of the year this exam belongs to ("Term 1", "Annual", …).
    exam_term: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    hall_plan: Mapped[str | None] = mapped_column(String(128))
    # Whether the marks roll up into the final result, or this is practice that is
    # recorded but not counted.
    marks_include: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # unit_test | mid_term | quarterly | half_yearly | final | pre_board | practical | other
    exam_type: Mapped[str] = mapped_column(String(20), default="unit_test", nullable=False, index=True)
    subject_scope: Mapped[str] = mapped_column(String(256), default="All Subjects", nullable=False)
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    # scheduled | in_progress | pending | completed — derived from exam_marks.
    marks_status: Mapped[str] = mapped_column(String(16), default="scheduled", nullable=False)
    # upcoming | draft | not_published | published
    result_status: Mapped[str] = mapped_column(String(16), default="upcoming", nullable=False, index=True)
    # Share of students who passed every paper — derived, not typed in.
    pass_pct: Mapped[float | None] = mapped_column(Numeric(5, 2))
    total_students: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    grading_scheme_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Marks lock (0081): set, no mark of this exam can be entered or changed.
    marks_locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    marks_locked_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    instructions: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # When the datesheet was released to students and parents. NULL is a draft
    # the office is still building — invisible to families. Independent of
    # ``result_status``: dates go out weeks before marks do.
    schedule_published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # NB: deliberately no ORM relationship to ExamPaper. The single-process server
    # registers erp-service and lms-service models in ONE declarative registry, and
    # both define a class called `Exam` (erp_exams vs exams) — so a relationship
    # whose target resolves by class name raises "Multiple classes found for path
    # 'Exam'" and takes every mapper down with it. Papers are loaded with explicit
    # selects, and the cascade is the FK's ON DELETE CASCADE, not the ORM's.


class ExamPaper(TenantBase):
    """One subject sat within an exam — the row a datesheet is made of.

    The exam used to be a single row with a free-text "subject scope", so there
    was no date, time, room or max marks per paper. Hall tickets, sitting plans
    and per-subject marks all hang off this.
    """

    __tablename__ = "exam_papers"

    exam_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("erp_exams.id", ondelete="CASCADE"), nullable=False, index=True
    )
    subject_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subjects.id", ondelete="SET NULL")
    )
    # Kept alongside the FK because a datesheet is a historical document: it must
    # still read correctly after a subject is renamed or removed.
    subject_name: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    paper_date: Mapped[date | None] = mapped_column(Date)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
    room: Mapped[str | None] = mapped_column(String(64))
    max_marks: Mapped[float] = mapped_column(Numeric(6, 2), default=100, nullable=False)
    pass_marks: Mapped[float] = mapped_column(Numeric(6, 2), default=33, nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class ExamMark(TenantBase):
    """One student's mark for one paper. Absent is a state, not a zero."""

    __tablename__ = "exam_marks"
    __table_args__ = (UniqueConstraint("paper_id", "student_id", name="uq_exam_mark_paper_student"),)

    paper_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("exam_papers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True
    )
    marks_obtained: Mapped[float | None] = mapped_column(Numeric(6, 2))
    is_absent: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    grade_letter: Mapped[str | None] = mapped_column(String(8))
    remarks: Mapped[str | None] = mapped_column(String(255))


class GradingScheme(TenantBase):
    """Percentage bands → grade letters.

    Grade letters used to be free text typed per result, so two teachers could
    disagree about what 78% is called. `bands` is [{grade, min_pct, max_pct,
    points, remark}] ordered high → low.
    """

    __tablename__ = "grading_schemes"

    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    bands: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class StudentRecordEntry(TenantBase):
    """A dated record about a student — powers achievements, behaviour, discipline,
    medical-room, healthcare and co-curricular modules via the ``kind`` field."""

    __tablename__ = "student_records"

    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    # achievement | behaviour | discipline | medical | healthcare | activity
    kind: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    category: Mapped[str | None] = mapped_column(String(64))
    points: Mapped[int | None] = mapped_column(Integer)
    occurred_on: Mapped[date] = mapped_column(Date, nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    recorded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # Papers that go with the entry (a doctor's certificate, a vaccination card):
    # [{"document_id", "file_name", "content_type"}], each one of the student's
    # student_documents, where the file itself is kept (0084).
    attachments: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)


class CourseMaterial(TenantBase):
    """A study-material file (PDF / image / doc) uploaded for a class section.
    File bytes are stored base64 in ``file_data`` (small study files)."""

    __tablename__ = "course_materials"

    section_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    subject_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    file_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    file_data: Mapped[str] = mapped_column(Text, nullable=False)
    # 'resource' (study files) | 'lesson_plan' | 'note' (a teacher's notes for a
    # class and subject) — separates the teacher pages.
    category: Mapped[str] = mapped_column(String(24), default="resource", nullable=False)
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # Off keeps a note for the teacher only: not the class, and not the AI index
    # (course_materials.py). On by default: every resource and lesson plan was
    # always visible.
    visible_to_students: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    # Whether the text reached the AI knowledge store:
    # pending | indexed | unsupported | failed. NULL = never sent (older rows).
    ai_status: Mapped[str | None] = mapped_column(String(16))
    ai_error: Mapped[str | None] = mapped_column(Text)


class ExamQuestion(TenantBase):
    """An MCQ question belonging to an online exam/quiz."""

    __tablename__ = "exam_questions"

    exam_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("online_exams.id", ondelete="CASCADE"), nullable=False, index=True
    )
    text: Mapped[str] = mapped_column(Text, nullable=False)
    options: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    correct_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    marks: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class ExamAttempt(TenantBase):
    """A student's single, auto-graded attempt at an online exam/quiz."""

    __tablename__ = "exam_attempts"
    # Mirrors the constraint migration 0017 created. The model was missing it, so
    # an autogenerate would have proposed dropping the very index that keeps
    # take/start from finding two attempts for one student.
    __table_args__ = (UniqueConstraint("exam_id", "student_id", name="uq_exam_attempt"),)

    exam_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("online_exams.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(16), default="in_progress", nullable=False)  # in_progress | submitted
    score: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_score: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    answers: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)  # {question_id: selected_index}
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ============================================================================
# Parent-Teacher Meetings (PTM) — a teacher schedules a 1:1 with a parent about
# a student; the parent sees it on their portal. Table was created by migration
# 0019_ptm_meetings; this model maps it (previously the table had no ORM model).
# ============================================================================
class PtmMeeting(TenantBase):
    __tablename__ = "ptm_meetings"

    teacher_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    guardian_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    section_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    parent_name: Mapped[str | None] = mapped_column(String(256))
    student_name: Mapped[str | None] = mapped_column(String(256))
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    meeting_type: Mapped[str] = mapped_column(String(32), default="academic", nullable=False)
    scheduled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    duration_mins: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    mode: Mapped[str] = mapped_column(String(16), default="in_person", nullable=False)  # in_person | online | phone
    location: Mapped[str | None] = mapped_column(String(128))
    meeting_url: Mapped[str | None] = mapped_column(String(1024))
    topic: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="scheduled", nullable=False)  # scheduled | completed | cancelled
    notes: Mapped[str | None] = mapped_column(Text)
    outcome: Mapped[str | None] = mapped_column(Text)
    cancelled_reason: Mapped[str | None] = mapped_column(String(255))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


# ============================================================================
# Transport — bus routes + per-student assignment. See migration 0022_transport.
# ============================================================================
class TransportRoute(TenantBase):
    __tablename__ = "transport_routes"

    name: Mapped[str] = mapped_column(String(128), nullable=False)
    vehicle_no: Mapped[str | None] = mapped_column(String(32))
    driver_name: Mapped[str | None] = mapped_column(String(128))
    driver_phone: Mapped[str | None] = mapped_column(String(32))
    stops: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)  # [{name, time}]
    fare: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # The bus's tracker in Traccar: its IMEI, or the identifier the Traccar
    # Client app shows on the driver's phone. Null for a bus with no tracker.
    gps_device_id: Mapped[str | None] = mapped_column(String(64))


class TransportAssignment(TenantBase):
    __tablename__ = "transport_assignments"

    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    route_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    stop_name: Mapped[str | None] = mapped_column(String(128))
    # Where the student gets off on the way back; blank means where they board.
    # Migration 0085_transport_drop_stop.
    drop_stop_name: Mapped[str | None] = mapped_column(String(128))


# ============================================================================
# Library — books catalogue + issue/return loans. See migration 0023_library.
# ============================================================================
class StudentRating(TenantBase):
    """A teacher's 1-5 assessment of one student in one area, per term.

    Deliberately not stored with marks: a mark is a measurement, this is a named
    person's judgement, and the two should never be mistaken for each other.
    """

    __tablename__ = "student_ratings"
    __table_args__ = (
        CheckConstraint("rating >= 1 AND rating <= 5", name="ck_student_rating_range"),
        UniqueConstraint("student_id", "rated_by", "category", "term", name="uq_student_rating_once"),
    )

    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True
    )
    rated_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    # Kept alongside the id so the rating still names its author after that staff
    # member leaves.
    rated_by_name: Mapped[str | None] = mapped_column(String(128))
    # academics | sports | co_curricular | behaviour
    category: Mapped[str] = mapped_column(String(24), nullable=False)
    rating: Mapped[int] = mapped_column(Integer, nullable=False)
    term: Mapped[str | None] = mapped_column(String(32))
    remark: Mapped[str | None] = mapped_column(String(500))


class TransportPing(TenantBase):
    """One position report from a vehicle on a route.

    Append-only: the tracking screens read the newest row per route, but keeping
    the trail is what makes lateness answerable after the fact.
    """

    __tablename__ = "transport_pings"

    route_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("transport_routes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # Kept alongside the route so a ping still reads correctly after the route is
    # reassigned to a different bus.
    vehicle_no: Mapped[str | None] = mapped_column(String(32))
    lat: Mapped[float] = mapped_column(Numeric(9, 6), nullable=False)
    lng: Mapped[float] = mapped_column(Numeric(9, 6), nullable=False)
    speed_kmph: Mapped[float | None] = mapped_column(Numeric(5, 1))
    heading_deg: Mapped[int | None] = mapped_column(Integer)
    last_stop: Mapped[str | None] = mapped_column(String(128))
    occupancy: Mapped[int | None] = mapped_column(Integer)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class LibraryBook(TenantBase):
    __tablename__ = "library_books"

    title: Mapped[str] = mapped_column(String(256), nullable=False)
    author: Mapped[str | None] = mapped_column(String(200))
    isbn: Mapped[str | None] = mapped_column(String(32))
    category: Mapped[str | None] = mapped_column(String(64))
    total_copies: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    available_copies: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


class LibraryLoan(TenantBase):
    __tablename__ = "library_loans"

    book_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    student_name: Mapped[str | None] = mapped_column(String(256))
    issued_at: Mapped[date] = mapped_column(Date, nullable=False, server_default=func.current_date())
    due_date: Mapped[date | None] = mapped_column(Date)
    returned_at: Mapped[date | None] = mapped_column(Date)
    fine_amount: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="issued", nullable=False)  # issued | returned


# ============================================================================
# Audit trail — general 'who changed what' log. See migration 0024_audit_events.
# ============================================================================
class AuditEvent(TenantBase):
    __tablename__ = "audit_events"

    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    action: Mapped[str] = mapped_column(String(48), nullable=False)
    entity_type: Mapped[str | None] = mapped_column(String(48))
    entity_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    summary: Mapped[str | None] = mapped_column(Text)


# ============================================================================
# Staff Loans — request / approve / track. See migration 0025_staff_loans.
# ============================================================================
class StaffLoan(TenantBase):
    __tablename__ = "staff_loans"

    staff_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    amount: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(256))
    installments: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    monthly_emi: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)  # pending|approved|rejected|closed
    requested_at: Mapped[date] = mapped_column(Date, nullable=False, server_default=func.current_date())
    approved_at: Mapped[date | None] = mapped_column(Date)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    notes: Mapped[str | None] = mapped_column(Text)


# ============================================================================
# Generic per-module record store. See migration 0026_module_records.
# ============================================================================
class ModuleRecord(TenantBase):
    __tablename__ = "module_records"

    module: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    data: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


# ============================================================================
# School website CMS. See migration 0032_school_site_cms.
#
# Every school gets a public site at <slug>.skolarbot.com. The principal picks a
# template and edits content here; the renderer serves it. ``content`` is what
# the principal is editing, ``published_content`` is what the public sees —
# publishing copies one to the other, so editing never touches the live site.
# ============================================================================
class SiteSettings(Base):
    """One row per school — the site's template, theme, and live state.

    Not a ``TenantBase``: ``school_id`` *is* the primary key here, because a
    school has exactly one website. Making that structural means no code path
    can accidentally create a second one.
    """

    __tablename__ = "site_settings"

    school_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    template_key: Mapped[str] = mapped_column(String(64), nullable=False, default="heritage")
    # Colour/font/logo overrides the chosen template reads. Shape is the
    # template's business; the CMS just stores what the editor produced.
    theme: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # Site-wide content: header, footer, contact block, social links.
    content: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    published_content: Mapped[dict | None] = mapped_column(JSONB)
    # The stylesheet and script every page of this school's site links, written
    # once and shared. This is what keeps twelve hand-written pages looking like
    # one site, and what lets a restyle be a single edit.
    custom_css: Mapped[str | None] = mapped_column(Text)
    published_custom_css: Mapped[str | None] = mapped_column(Text)
    custom_js: Mapped[str | None] = mapped_column(Text)
    published_custom_js: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="draft")
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class SitePage(TenantBase):
    """A page in the school's site. ``parent_id`` gives one level of nesting, so
    ``/about`` and ``/about/vision-mission`` are two rows."""

    __tablename__ = "site_pages"

    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("site_pages.id", ondelete="CASCADE")
    )
    slug: Mapped[str] = mapped_column(String(120), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    nav_label: Mapped[str | None] = mapped_column(String(120))
    # The home page answers "/" — its slug is not part of any URL. At most one
    # per school (partial unique index uq_site_page_home).
    is_home: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    show_in_nav: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    content: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    published_content: Mapped[dict | None] = mapped_column(JSONB)
    # Ordered list of {id, type, content, visible}. Empty means "no sections of
    # its own", and the renderer falls back to the template's designed layout —
    # see migration 0034 and app/site_sections.py.
    sections: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    published_sections: Mapped[list | None] = mapped_column(JSONB)
    # The page as a written HTML document. When this is set it *is* the page and
    # the block list above is ignored — see migration 0039. Blocks remain only so
    # that sites built before the change keep rendering.
    html: Mapped[str | None] = mapped_column(Text)
    published_html: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="draft")
    seo: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


class SiteMedia(TenantBase):
    """An uploaded image. The bytes live in the object store (see
    ``skolar_common/storage.py``); this row is the catalogue entry."""

    __tablename__ = "site_media"

    # Text, not String: in local storage mode this holds the base64 payload
    # itself rather than a URL (see skolar_common.storage).
    storage_key: Mapped[str] = mapped_column(Text, nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(128), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)
    alt_text: Mapped[str | None] = mapped_column(String(255))
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

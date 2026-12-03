"""LMS models — courses, content, assignments, submissions, grading, exams.

Tenant-scoped (RLS). References to ERP entities (subject/section/teacher/student)
are plain UUIDs (cross-service — no DB FK). FKs WITHIN the LMS are enforced.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from skolar_common.models import TenantModel
from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship


class Course(TenantModel):
    __tablename__ = "courses"

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    # Cross-service references to ERP rows (no FK).
    subject_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    section_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    teacher_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)


class Lesson(TenantModel):
    __tablename__ = "lessons"

    course_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # content_type: text | video | file | link
    content_type: Mapped[str] = mapped_column(String(16), default="text", nullable=False)
    body: Mapped[str | None] = mapped_column(Text)
    content_url: Mapped[str | None] = mapped_column(String(1024))
    is_published: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class Assignment(TenantModel):
    __tablename__ = "assignments"

    course_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    due_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    max_points: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    is_published: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Submission(TenantModel):
    __tablename__ = "submissions"
    __table_args__ = (
        UniqueConstraint("assignment_id", "student_id", name="uq_submission_assignment_student"),
    )

    assignment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("assignments.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    content: Mapped[str | None] = mapped_column(Text)
    attachment_url: Mapped[str | None] = mapped_column(String(1024))
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    status: Mapped[str] = mapped_column(String(16), default="submitted", nullable=False)

    grade: Mapped[Grade | None] = relationship(
        back_populates="submission", cascade="all, delete-orphan", uselist=False
    )


class Grade(TenantModel):
    __tablename__ = "grades"

    submission_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("submissions.id", ondelete="CASCADE"),
        nullable=False, unique=True,
    )
    points: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False)
    feedback: Mapped[str | None] = mapped_column(Text)
    graded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    submission: Mapped[Submission] = relationship(back_populates="grade")


class Exam(TenantModel):
    __tablename__ = "exams"

    course_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    subject_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    exam_type: Mapped[str] = mapped_column(String(16), default="unit", nullable=False)
    exam_date: Mapped[date | None] = mapped_column(Date)
    max_marks: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    # Whose sheet, and for which class (0003_exam_scope). Cross-service ERP
    # references, so plain uuids with no FK. Nullable because a sheet can predate
    # the columns — see the migration on what NULL means.
    teacher_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    section_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    class_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class ExamResult(TenantModel):
    __tablename__ = "exam_results"
    __table_args__ = (
        UniqueConstraint("exam_id", "student_id", name="uq_result_exam_student"),
    )

    exam_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("exams.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    # Null when the student was absent (0004_result_absent). A zero is a score;
    # scoring a child nothing for a paper they never sat says something else
    # about them entirely.
    marks_obtained: Mapped[Decimal | None] = mapped_column(Numeric(6, 2))
    is_absent: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    grade_letter: Mapped[str | None] = mapped_column(String(4))
    remarks: Mapped[str | None] = mapped_column(String(255))


class KidsAttempt(TenantModel):
    """One finished step in Skolar Kids (the Nursery–Class 5 app), by a student.

    Sent by the app in batches (POST /api/kids/progress/attempts). ``client_id``
    is made on the device when the step is finished and is the idempotency key:
    a batch re-sent because its answer was lost lands on the unique constraint
    and is accepted again without being counted twice.

    ``step_id`` names a step in the app's own syllabus files
    (``<grade>-<subject>-<n>`` or ``<grade>-<subject>-match``, e.g. ``c1-en-6``);
    the platform holds no copy of that syllabus, so it is stored as given.
    """

    __tablename__ = "kids_attempts"
    __table_args__ = (
        UniqueConstraint("school_id", "student_id", "client_id", name="uq_kids_attempt_client"),
        Index("ix_kids_attempts_student_step", "school_id", "student_id", "step_id"),
    )

    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    client_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    step_id: Mapped[str] = mapped_column(String(32), nullable=False)
    grade: Mapped[str] = mapped_column(String(4), nullable=False)
    subject: Mapped[str] = mapped_column(String(4), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    score: Mapped[int] = mapped_column(Integer, nullable=False)
    max_score: Mapped[int] = mapped_column(Integer, nullable=False)
    stars: Mapped[int] = mapped_column(Integer, nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    # The A–Z trace sends one attempt per letter, with the letter's index.
    item: Mapped[int | None] = mapped_column(Integer)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    app_version: Mapped[str] = mapped_column(String(32), nullable=False)
    device_id: Mapped[str | None] = mapped_column(String(64))


class Maths10Progress(TenantModel):
    """A student's progress in Skolar Maths 10 (the NCERT Class 10 maths book at
    /maths-10/), one row per student.

    The app keeps its whole progress record in the browser and sends it here
    when the student is signed in (PUT /api/maths10/progress/me), so it follows
    them to another device. ``state`` is that record as the app wrote it; the
    app merges and this row only stores, guarded by ``version`` (the client
    sends the version it last saw as If-Match, and a stale write is refused, so
    two devices cannot overwrite each other's work). ``digest`` is the part
    staff read — mastery per chapter, study days, quiz scores — worked out from
    ``state`` on every write, so a class list never reads or returns the blob.
    """

    __tablename__ = "maths10_progress"
    __table_args__ = (
        UniqueConstraint("school_id", "student_id", name="uq_maths10_progress_student"),
    )

    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    state: Mapped[dict] = mapped_column(JSONB, nullable=False)
    digest: Mapped[dict] = mapped_column(JSONB, nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    # The app's own updatedAt (ms since the epoch) and the latest activity in the record.
    client_updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    last_active_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    app_version: Mapped[str | None] = mapped_column(String(32))

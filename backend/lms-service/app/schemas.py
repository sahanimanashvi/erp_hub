"""Pydantic contracts for lms-service."""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- Course ----
class CourseCreate(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    description: str | None = None
    subject_id: str | None = None
    section_id: str | None = None
    teacher_id: str | None = None
    academic_year_id: str | None = None


class CourseUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = None
    teacher_id: str | None = None
    status: str | None = Field(default=None, pattern=r"^(active|archived)$")


class CourseOut(ORMModel):
    id: str
    title: str
    description: str | None
    subject_id: str | None
    section_id: str | None
    teacher_id: str | None
    academic_year_id: str | None
    status: str


# ---- Lesson ----
class LessonCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    position: int = Field(default=0, ge=0)
    content_type: str = Field(default="text", pattern=r"^(text|video|file|link)$")
    body: str | None = None
    content_url: str | None = None
    is_published: bool = False


class LessonOut(ORMModel):
    id: str
    course_id: str
    title: str
    position: int
    content_type: str
    body: str | None
    content_url: str | None
    is_published: bool


# ---- Assignment ----
class AssignmentCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    due_date: datetime | None = None
    max_points: int = Field(default=100, ge=1, le=1000)
    is_published: bool = True


class AssignmentOut(ORMModel):
    id: str
    course_id: str
    title: str
    description: str | None
    due_date: datetime | None
    max_points: int
    is_published: bool


# ---- Submission ----
class SubmissionCreate(BaseModel):
    student_id: str
    content: str | None = None
    attachment_url: str | None = None


class SubmissionOut(ORMModel):
    id: str
    assignment_id: str
    student_id: str
    content: str | None
    attachment_url: str | None
    status: str
    submitted_at: datetime


# ---- Grade ----
class GradeCreate(BaseModel):
    points: Decimal = Field(ge=0)
    feedback: str | None = None


class GradeOut(ORMModel):
    id: str
    submission_id: str
    points: Decimal
    feedback: str | None
    graded_by: str | None


# ---- Exam ----
class ExamCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    course_id: str | None = None
    subject_id: str | None = None
    exam_type: str = Field(default="unit", pattern=r"^(unit|midterm|final|quiz)$")
    exam_date: date | None = None
    max_marks: int = Field(default=100, ge=1, le=1000)
    # The cohort the sheet is for. Optional so the older callers that never sent
    # one keep working, but the Gradebook always does — it is what makes a sheet
    # findable again, and what a result's student is checked against.
    section_id: str | None = None
    class_id: str | None = None


class ExamUpdate(BaseModel):
    """Editable fields of a mark sheet.

    Existed nowhere: a sheet could be created and results re-recorded against it,
    but the sheet itself — its title, date, or maximum — was immutable, so a
    typo in the maximum meant every percentage on it stayed wrong.
    """

    title: str | None = Field(default=None, min_length=1, max_length=200)
    subject_id: str | None = None
    exam_type: str | None = Field(default=None, pattern=r"^(unit|midterm|final|quiz)$")
    exam_date: date | None = None
    max_marks: int | None = Field(default=None, ge=1, le=1000)
    section_id: str | None = None
    class_id: str | None = None


class ExamOut(ORMModel):
    id: str
    course_id: str | None
    subject_id: str | None
    title: str
    exam_type: str
    exam_date: date | None
    max_marks: int
    teacher_id: str | None = None
    section_id: str | None = None
    class_id: str | None = None


# ---- Exam Result ----
class ExamResultCreate(BaseModel):
    student_id: str
    # Null for an absentee — the gradebook had no way to say "sat nothing", so a
    # missed paper had to be left blank, and a blank row is skipped on save.
    marks_obtained: Decimal | None = Field(default=None, ge=0)
    is_absent: bool = False
    grade_letter: str | None = Field(default=None, max_length=4)
    remarks: str | None = None

    @model_validator(mode="after")
    def _mark_or_absence(self) -> "ExamResultCreate":
        """One of the two, never both and never neither.

        A row carrying neither is the blank the caller should not have sent; a
        row carrying both claims the student scored 60 while not being there.
        """
        if self.is_absent:
            if self.marks_obtained is not None:
                raise ValueError("An absent student can't also have a mark.")
        elif self.marks_obtained is None:
            raise ValueError("Enter a mark, or record the student as absent.")
        return self


class ExamResultOut(ORMModel):
    id: str
    exam_id: str
    student_id: str
    marks_obtained: Decimal | None
    is_absent: bool = False
    grade_letter: str | None
    remarks: str | None


class MessageOut(BaseModel):
    message: str


# ---- Skolar Kids progress (docs/kids-api.md in the skolar-bot repo) ----
KIDS_KINDS = ("lines", "trace", "read", "practice", "solve", "grammar", "poem",
              "story", "write", "match", "game")
KIDS_STEP_ID = r"^(nur|kg|c[1-5])-(en|num|hi)-([1-9][0-9]?|match)$"
KIDS_BATCH_MAX = 100


class KidsAttemptIn(BaseModel):
    """One finished step, as both Skolar Kids clients send it (snake_case)."""

    model_config = ConfigDict(extra="ignore")

    client_id: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")
    step_id: str = Field(pattern=KIDS_STEP_ID)
    # The web pages leave these out; they are read off step_id either way.
    grade: str | None = None
    subject: str | None = None
    kind: str
    score: int = Field(ge=0, le=100_000)
    max_score: int = Field(ge=0, le=100_000)
    stars: int = Field(ge=1, le=3)
    # A day: anything longer is a tablet left open, not a step.
    duration_ms: int = Field(ge=0, le=86_400_000)
    item: int | None = Field(default=None, ge=0, le=1000)
    started_at: datetime
    finished_at: datetime

    @model_validator(mode="after")
    def _consistent(self) -> "KidsAttemptIn":
        if self.kind not in KIDS_KINDS:
            raise ValueError(f"unknown kind {self.kind!r}")
        grade, subject, _ = self.step_id.split("-", 2)
        if self.grade not in (None, grade) or self.subject not in (None, subject):
            raise ValueError("grade and subject must match step_id")
        self.grade, self.subject = grade, subject
        if self.finished_at < self.started_at:
            raise ValueError("finished_at is before started_at")
        return self


class KidsAttemptBatch(BaseModel):
    """The envelope. Each attempt is checked on its own (KidsAttemptIn) by the
    route, not here: one malformed attempt must not refuse the ninety-nine good
    ones beside it, or the app's queue would stick on it for ever."""

    model_config = ConfigDict(extra="ignore")

    app_version: str = Field(min_length=1, max_length=32)
    device_id: str | None = Field(default=None, max_length=64)
    attempts: list[dict] = Field(min_length=1, max_length=KIDS_BATCH_MAX)


class KidsRejected(BaseModel):
    client_id: str
    reason: str


class KidsAccepted(BaseModel):
    # Held by the server (new or already had): the client drops these.
    accepted: list[str]
    # Malformed and never storable: the client drops these too, and stops
    # re-sending them. An attempt with no usable client_id cannot be named and
    # is simply skipped.
    rejected: list[KidsRejected] = []


class KidsStepBest(BaseModel):
    step_id: str
    grade: str
    subject: str
    kind: str
    best_stars: int
    attempts: int
    # Distinct items finished, for a multi-item step (the A–Z trace sends one
    # attempt per letter); 0 for every other step.
    items_done: int
    last_at: datetime


class KidsStudentSummary(BaseModel):
    student_id: str
    name: str
    admission_no: str | None
    roll_no: str | None
    section_id: str | None
    steps_done: int
    stars: int
    attempts: int
    last_at: datetime | None


# ---- Skolar Maths 10 progress (maths-10/js/tools/sync.js) ----
MATHS10_MAX_BYTES = 1024 * 1024
MATHS10_CHAPTER = r"^ch(0[1-9]|1[0-4])$"
MATHS10_DAY = r"^\d{4}-\d{2}-\d{2}$"


class Maths10State(BaseModel):
    """The app's progress record (js/store.js), checked as far as the server
    reads it. Everything else in it is the app's own business and is kept as
    sent (extra keys allowed), so a newer app can add fields without a deploy."""

    model_config = ConfigDict(extra="allow")

    v: int = Field(ge=1, le=1)
    updatedAt: float = Field(default=0, ge=0)
    chapters: dict[str, dict] = {}
    summary: dict[str, dict] = {}
    days: dict[str, dict] = {}
    quiz: dict[str, dict | None] = {}
    profile: dict = {}
    last: str | None = None

    @model_validator(mode="after")
    def _keys(self) -> "Maths10State":
        for name, keys, pattern in (("chapters", self.chapters, MATHS10_CHAPTER),
                                    ("summary", self.summary, MATHS10_CHAPTER),
                                    ("days", self.days, MATHS10_DAY),
                                    ("quiz", self.quiz, MATHS10_DAY)):
            bad = next((k for k in keys if not re.match(pattern, k)), None)
            if bad is not None:
                raise ValueError(f"{name}: unexpected key {bad[:20]!r}")
        if len(self.days) > 3000:
            raise ValueError("days: too many")
        return self


class Maths10Put(BaseModel):
    model_config = ConfigDict(extra="ignore")

    app_version: str = Field(default="web", min_length=1, max_length=32)
    state: Maths10State


class Maths10Stored(BaseModel):
    # 0 and no state: nothing stored yet. The next PUT sends If-Match: "0".
    version: int
    state: dict | None
    updated_at: datetime | None = None


class Maths10Saved(BaseModel):
    version: int
    updated_at: datetime


class Maths10Chapter(BaseModel):
    chapter: str              # "ch04"
    mastery: int              # 0-100, the app's chapter mastery
    lessons_mastered: int
    lessons: int
    solved: int               # NCERT exercise questions solved
    questions: int
    test_score: int | None = None
    test_total: int | None = None


class Maths10Quiz(BaseModel):
    week: str                 # the week's Monday, YYYY-MM-DD
    score: int
    total: int


class Maths10Lesson(BaseModel):
    lesson: str
    title: str
    mastery: int              # 0-100
    understood: bool
    practised: bool
    remembered: bool
    last_seen_at: datetime | None = None


class Maths10Mistake(BaseModel):
    chapter: str
    name: str
    times: int


class Maths10StudentRow(BaseModel):
    student_id: str
    name: str
    admission_no: str | None
    roll_no: str | None
    section_id: str | None
    started: bool                     # any progress saved at all
    chapters_started: int
    mastery: int                      # mean over the 14 chapters, 0-100
    chapters: list[Maths10Chapter]    # the chapters started
    study_days_4w: int                # days studied in the last 28 (5+ minutes or 3+ questions)
    quizzes: list[Maths10Quiz]        # Sunday quizzes taken in the last 4 weeks, newest first
    last_active_at: datetime | None
    synced_at: datetime | None


class Maths10StudentDetail(Maths10StudentRow):
    lessons: dict[str, list[Maths10Lesson]]   # by chapter
    mistakes: list[Maths10Mistake]
    study_days: list[str]                     # the last 8 weeks
    all_quizzes: list[Maths10Quiz]

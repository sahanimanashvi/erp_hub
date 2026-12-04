"""Online Exams & Quizzes — schedule and track online assessments per section.

Effective status (scheduled → live → completed) is derived from ``scheduled_at``
+ ``duration_mins`` at read time; draft/cancelled are honored as-is.

A teacher works only inside the sections they teach (skolar_common.teacher_scope):
every staff route here — create, list, edit, delete, questions, results — checks
the exam's section. Only the principal's portal used these routes before the
teacher's AI Quiz Builder, and none of them checked, so any teacher could have
edited any class's quiz or read its answer key.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Query, status
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError
from skolar_common.notify import notify_users, recipients_of_section
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope, is_teacher, my_section_ids, my_staff_id
from sqlalchemy import String, cast, func, select
from sqlalchemy import false as sa_false
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.exam_papers import family_section_ids
from app.api.serialize import orm_to_dict as _ser
from app.models import ExamAttempt, ExamQuestion, OnlineExam, Student, TeachingAssignment, TimetableSlot
from app.repositories import (
    ExamAttemptRepository,
    ExamQuestionRepository,
    OnlineExamRepository,
    StudentRepository,
)
from app.schemas import (
    AttemptSubmit,
    ExamAttemptOut,
    ExamQuestionBulk,
    ExamQuestionCreate,
    ExamQuestionOut,
    ExamQuestionUpdate,
    ExamResultRow,
    ExamStatusCount,
    OnlineExamCreate,
    OnlineExamOut,
    OnlineExamSummary,
    OnlineExamUpdate,
    StudentExamRow,
    StudentQuestionOut,
    TakeExamOut,
)

router = APIRouter(prefix="/api/erp/online-exams", tags=["online-exams"])

_view = require(Permission.LMS_READ)
_edit = require(Permission.LMS_MANAGE)
# Students and parents hold LMS_READ, so anything that exposes other people's
# marks — or the answer key — has to sit behind a staff-only permission.
_marks = require(Permission.SUBMISSION_READ)

STATUSES = ["scheduled", "live", "completed", "draft", "cancelled"]

# Clock skew between the student's browser and the server shouldn't lose them a
# paper they submitted on time.
SUBMIT_GRACE = timedelta(seconds=60)


def _derive_status(stored: str, scheduled_at, duration_mins: int, now: datetime) -> str:
    if stored in ("draft", "cancelled", "completed"):
        return stored
    if scheduled_at is None:
        return stored
    end = scheduled_at + timedelta(minutes=duration_mins or 0)
    if now < scheduled_at:
        return "scheduled"
    if now <= end:
        return "live"
    return "completed"


async def _roster_size(db: AsyncSession, section_id) -> int:
    """How many students are actually enrolled in the section."""
    if section_id is None:
        return 0
    n = await db.scalar(
        select(func.count()).select_from(Student).where(Student.section_id == section_id)
    )
    return int(n or 0)


def _out(row: OnlineExam, now: datetime) -> OnlineExamOut:
    d = _ser(row)
    d["status"] = _derive_status(row.status, row.scheduled_at, row.duration_mins, now)
    return OnlineExamOut.model_validate(d)


async def _exam_in_scope(exam_id: str, principal: Principal, db: AsyncSession) -> OnlineExam:
    """The exam, if it exists and the caller may manage it; otherwise 404 / 403."""
    exam = await OnlineExamRepository(db).get(exam_id)
    if exam is None:
        raise NotFoundError("Exam not found")
    await assert_section_in_scope(exam.section_id, principal, db)
    return exam


async def _scoped(stmt, principal: Principal, db: AsyncSession):
    """Narrow a listing to what the caller may see.

    Staff: a teacher's own sections (a no-op for the office). Everyone else
    used to get the whole school's list, drafts included, because students and
    parents hold LMS_READ: now no drafts for anyone without SUBMISSION_READ,
    and a student or parent (no ERP_READ) sees only their own or their
    children's sections, as on /online-exams/mine.
    """
    if not principal.has(Permission.SUBMISSION_READ):
        stmt = stmt.where(OnlineExam.status != "draft")
        if principal.has(Permission.ERP_READ):
            return stmt
        family = await family_section_ids(db, principal)
        return stmt.where(OnlineExam.section_id.in_(family) if family else sa_false())
    mine = await my_section_ids(principal, db)
    if mine is None:
        return stmt
    return stmt.where(OnlineExam.section_id.in_(mine) if mine else sa_false())


async def subject_teacher_of(db: AsyncSession, section_id, subject_id) -> str | None:
    """Who teaches ``subject_id`` to ``section_id`` (Principal BUG-100).

    The section's current teaching assignment for the subject (the primary one,
    else any), and where the school has none, the teacher the timetable puts in
    front of that subject most often. None when neither says.
    """
    try:
        sec, subj = uuid.UUID(str(section_id)), uuid.UUID(str(subject_id))
    except ValueError:
        return None
    rows = (await db.execute(
        select(TeachingAssignment.staff_id, TeachingAssignment.role).where(
            TeachingAssignment.section_id == sec,
            TeachingAssignment.subject_id == subj,
            TeachingAssignment.to_date.is_(None),
        )
    )).all()
    if rows:
        best = next((r for r in rows if r.role == "primary"), rows[0])
        return str(best.staff_id)
    n = func.count().label("n")
    top = (await db.execute(
        select(TimetableSlot.teacher_id, n).where(
            TimetableSlot.section_id == sec,
            TimetableSlot.subject_id == subj,
            TimetableSlot.teacher_id.is_not(None),
        ).group_by(TimetableSlot.teacher_id).order_by(n.desc()).limit(1)
    )).first()
    return str(top.teacher_id) if top else None


async def _default_teacher(body: OnlineExamCreate, principal: Principal, db: AsyncSession) -> str | None:
    """The exam's teacher when the form names none.

    A teacher writing their own quiz is its teacher, so "my quizzes" lists it.
    For the office it is the subject's teacher in that section (Principal
    BUG-100: picking a subject brings its teacher), else the author's own staff
    row as before.
    """
    if body.teacher_id:
        return body.teacher_id
    if is_teacher(principal):
        return await my_staff_id(principal, db)
    return await subject_teacher_of(db, body.section_id, body.subject_id) or await my_staff_id(principal, db)


@router.post("", response_model=OnlineExamOut, status_code=status.HTTP_201_CREATED)
async def create_exam(
    body: OnlineExamCreate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineExamOut:
    await assert_section_in_scope(body.section_id, principal, db)
    # "12/40 attempted" is only meaningful if 40 is the real roster. Fall back to
    # counting the section rather than trusting a client-supplied 0.
    total_students = body.total_students or await _roster_size(db, body.section_id)
    row = await OnlineExamRepository(db).create(
        school_id=active_school_id(principal),
        section_id=body.section_id,
        subject_id=body.subject_id,
        # None named: the subject's teacher for the office, the author for a
        # teacher, so "my quizzes" works (_default_teacher).
        teacher_id=await _default_teacher(body, principal, db),
        title=body.title,
        exam_type=body.exam_type,
        scheduled_at=body.scheduled_at,
        duration_mins=body.duration_mins,
        total_marks=body.total_marks,
        pass_marks=body.pass_marks,
        num_questions=body.num_questions,
        total_students=total_students,
        instructions=body.instructions,
        status=body.status,
    )
    # Tell the class it exists. A draft isn't announced — it isn't visible to them
    # yet either (my_exams filters drafts out).
    if body.status != "draft":
        recipients = await recipients_of_section(db, body.section_id)
        when = f"{body.scheduled_at:%d %b, %I:%M %p}" if body.scheduled_at else "date to be announced"
        await notify_users(
            db, school_id=active_school_id(principal), user_ids=recipients, kind="exam",
            title=f"{'Quiz' if body.exam_type == 'quiz' else 'Online exam'} scheduled: {body.title}",
            body=f"{when} · {body.duration_mins} min", reference_id=row.id,
            exclude=principal.user_id,
        )
    await db.commit()
    # NB: no db.refresh() here. get_tenant_db yields the session inside a
    # transaction context, so commit() closes it and a following refresh raises
    # InvalidRequestError — the row is written but the request 500s. The session
    # factory uses expire_on_commit=False and the repository flushes on create,
    # so the object already carries its server-generated columns.
    return _out(row, datetime.now(UTC))


@router.get("/summary", response_model=OnlineExamSummary)
async def summary(
    section_id: str | None = Query(None),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineExamSummary:
    now = datetime.now(UTC)
    stmt = await _scoped(select(OnlineExam), principal, db)
    if section_id:
        stmt = stmt.where(OnlineExam.section_id == section_id)
    rows = list((await db.execute(stmt)).scalars())

    counts = dict.fromkeys(STATUSES, 0)
    exams = quizzes = 0
    for r in rows:
        counts[_derive_status(r.status, r.scheduled_at, r.duration_mins, now)] += 1
        if r.exam_type == "quiz":
            quizzes += 1
        else:
            exams += 1

    return OnlineExamSummary(
        total=len(rows),
        scheduled=counts["scheduled"],
        live=counts["live"],
        completed=counts["completed"],
        drafts=counts["draft"],
        exams=exams,
        quizzes=quizzes,
        statuses=[ExamStatusCount(status=s, value=counts[s]) for s in STATUSES],
    )


@router.get("", response_model=Page[OnlineExamOut])
async def list_exams(
    pg: PaginationParams = Depends(),
    section_id: str | None = Query(None),
    exam_type: str | None = Query(None),
    q: str | None = Query(None),
    mine_only: bool = Query(False),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[OnlineExamOut]:
    now = datetime.now(UTC)
    stmt = await _scoped(select(OnlineExam), principal, db)
    if mine_only:
        staff_id = await my_staff_id(principal, db)
        stmt = stmt.where(OnlineExam.teacher_id == staff_id) if staff_id else stmt.where(sa_false())
    if section_id:
        stmt = stmt.where(OnlineExam.section_id == section_id)
    if exam_type:
        stmt = stmt.where(OnlineExam.exam_type == exam_type)
    if q:
        stmt = stmt.where(func.lower(cast(OnlineExam.title, String)).like(f"%{q.lower()}%"))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = list((await db.execute(
        stmt.order_by(OnlineExam.scheduled_at.asc().nulls_last(), OnlineExam.id).limit(pg.limit).offset(pg.offset)
    )).scalars())
    return Page.create([_out(r, now) for r in rows], total=int(total or 0), params=pg)


@router.patch("/{exam_id}", response_model=OnlineExamOut)
async def update_exam(
    exam_id: str,
    body: OnlineExamUpdate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineExamOut:
    repo = OnlineExamRepository(db)
    row = await _exam_in_scope(exam_id, principal, db)
    changes = body.model_dump(exclude_unset=True)
    if changes.get("section_id"):
        await assert_section_in_scope(changes["section_id"], principal, db)
    was_draft = row.status == "draft"
    await repo.update(row, **changes)
    # Publishing a draft is when the class hears about it — the same rule as
    # creating a non-draft. A quiz built by the AI is saved as a draft first.
    if was_draft and row.status not in ("draft", "cancelled"):
        recipients = await recipients_of_section(db, row.section_id)
        when = f"{row.scheduled_at:%d %b, %I:%M %p}" if row.scheduled_at else "date to be announced"
        await notify_users(
            db, school_id=active_school_id(principal), user_ids=recipients, kind="exam",
            title=f"{'Quiz' if row.exam_type == 'quiz' else 'Online exam'} scheduled: {row.title}",
            body=f"{when} · {row.duration_mins} min", reference_id=row.id,
            exclude=principal.user_id,
        )
    await db.commit()
    return _out(row, datetime.now(UTC))


@router.delete("/{exam_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_exam(
    exam_id: str,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    row = await _exam_in_scope(exam_id, principal, db)
    await OnlineExamRepository(db).delete(row)
    await db.commit()


# ===========================================================================
# Quiz engine — MCQ questions, student attempts, auto-grading, results
# ===========================================================================

async def _recount_questions(db: AsyncSession, exam_id: str) -> None:
    """Keep online_exams.num_questions in sync with the real question count."""
    cnt = await db.scalar(
        select(func.count()).select_from(ExamQuestion).where(ExamQuestion.exam_id == exam_id)
    )
    exam = await OnlineExamRepository(db).get(exam_id)
    if exam is not None:
        exam.num_questions = int(cnt or 0)


async def _current_student(principal: Principal, db: AsyncSession) -> Student:
    rows, _total = await StudentRepository(db).list_paginated(limit=1, offset=0, user_id=principal.user_id)
    if not rows:
        raise ForbiddenError("No student record is linked to this account.")
    return rows[0]


def _assert_own_section(exam: OnlineExam, student: Student) -> None:
    """A student may only reach an exam set for their own class-section."""
    if str(exam.section_id) != str(student.section_id):
        raise ForbiddenError("This exam was not set for your class.")


def _deadline(exam: OnlineExam, attempt: ExamAttempt) -> datetime | None:
    """When this attempt stops being submittable.

    The earlier of the exam window closing and the student's own clock running
    out — starting late costs you time, it doesn't extend the paper.
    """
    dur = timedelta(minutes=exam.duration_mins or 0)
    ends = []
    if attempt.started_at is not None:
        ends.append(attempt.started_at + dur)
    if exam.scheduled_at is not None:
        ends.append(exam.scheduled_at + dur)
    return min(ends) if ends else None


# ---- Question authoring (teacher / principal) ----
@router.get("/{exam_id}/questions", response_model=list[ExamQuestionOut])
async def list_questions(
    exam_id: str,
    # LMS_MANAGE, not LMS_READ: ExamQuestionOut carries `correct_index`, and every
    # student holds LMS_READ — this route was handing out the answer key to anyone
    # who could log in. Students get the paper from /take, which uses
    # StudentQuestionOut and withholds the answer.
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ExamQuestionOut]:
    await _exam_in_scope(exam_id, principal, db)
    stmt = (
        select(ExamQuestion)
        .where(ExamQuestion.exam_id == exam_id)
        .order_by(ExamQuestion.position.asc(), ExamQuestion.created_at.asc())
    )
    rows = (await db.execute(stmt)).scalars().all()
    return [ExamQuestionOut.model_validate(_ser(r)) for r in rows]


@router.post("/{exam_id}/questions", response_model=ExamQuestionOut, status_code=status.HTTP_201_CREATED)
async def add_question(
    exam_id: str,
    body: ExamQuestionCreate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamQuestionOut:
    # Checked first: without it the foreign key raised an unhandled
    # IntegrityError — a 500 where the caller should have seen a 404.
    await _exam_in_scope(exam_id, principal, db)
    if body.correct_index >= len(body.options):
        raise AppError("correct_index is out of range for the given options.")
    if any(not o.strip() for o in body.options):
        raise AppError("Options cannot be blank.")
    row = await ExamQuestionRepository(db).create(
        school_id=active_school_id(principal),
        exam_id=exam_id,
        **body.model_dump(),
    )
    await _recount_questions(db, exam_id)
    await db.commit()
    return ExamQuestionOut.model_validate(_ser(row))


@router.post("/{exam_id}/questions/bulk", response_model=list[ExamQuestionOut],
             status_code=status.HTTP_201_CREATED)
async def add_questions_bulk(
    exam_id: str,
    body: ExamQuestionBulk,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ExamQuestionOut]:
    """Save a whole paper in one request — what the AI Quiz Builder sends.

    All or nothing: every question is validated before any is written, so a
    bad option list on question 17 does not leave a half-saved quiz behind.
    ``replace`` swaps the paper for this one (re-saving an edited draft).
    """
    await _exam_in_scope(exam_id, principal, db)
    for n, q in enumerate(body.questions, start=1):
        if q.correct_index >= len(q.options):
            raise AppError(f"Question {n}: the correct answer is not one of its options.")
        if any(not o.strip() for o in q.options):
            raise AppError(f"Question {n}: options cannot be blank.")
    repo = ExamQuestionRepository(db)
    if body.replace:
        for old in (await db.execute(
            select(ExamQuestion).where(ExamQuestion.exam_id == exam_id)
        )).scalars().all():
            await repo.delete(old)
    rows = []
    for n, q in enumerate(body.questions):
        data = q.model_dump()
        data["position"] = data.get("position") or n
        rows.append(await repo.create(
            school_id=active_school_id(principal), exam_id=exam_id, **data))
    await _recount_questions(db, exam_id)
    out = [ExamQuestionOut.model_validate(_ser(r)) for r in rows]
    await db.commit()
    return out


async def _question_in_scope(question_id: str, principal: Principal, db: AsyncSession):
    row = await ExamQuestionRepository(db).get(question_id)
    if row is None:
        raise NotFoundError("Question not found")
    await _exam_in_scope(str(row.exam_id), principal, db)
    return row


@router.patch("/questions/{question_id}", response_model=ExamQuestionOut)
async def update_question(
    question_id: str,
    body: ExamQuestionUpdate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamQuestionOut:
    repo = ExamQuestionRepository(db)
    row = await _question_in_scope(question_id, principal, db)
    changes = body.model_dump(exclude_unset=True)
    opts = changes.get("options", row.options)
    ci = changes.get("correct_index", row.correct_index)
    if ci >= len(opts):
        raise AppError("correct_index is out of range for the given options.")
    await repo.update(row, **changes)
    await db.commit()
    return ExamQuestionOut.model_validate(_ser(row))


@router.delete("/questions/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_question(
    question_id: str,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    repo = ExamQuestionRepository(db)
    row = await _question_in_scope(question_id, principal, db)
    exam_id = str(row.exam_id)
    await repo.delete(row)
    await _recount_questions(db, exam_id)
    await db.commit()


# ---- Results (teacher / principal) ----
@router.get("/{exam_id}/results", response_model=list[ExamResultRow])
async def exam_results(
    exam_id: str,
    # Staff-only: this is the whole class's scores with names and roll numbers.
    principal: Principal = Depends(_marks),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ExamResultRow]:
    # 404 when missing: falling back to pass_marks=0 used to mark every student
    # as passed.
    exam = await _exam_in_scope(exam_id, principal, db)
    pass_marks = exam.pass_marks
    stmt = (
        select(ExamAttempt, Student.first_name, Student.last_name, Student.roll_no)
        .join(Student, Student.id == ExamAttempt.student_id, isouter=True)
        .where(ExamAttempt.exam_id == exam_id)
        .order_by(ExamAttempt.score.desc(), ExamAttempt.submitted_at.asc().nulls_last())
    )
    out: list[ExamResultRow] = []
    for a, first, last, roll in (await db.execute(stmt)).all():
        name = (f"{first} {last or ''}".strip() or None) if first else None
        out.append(
            ExamResultRow(
                attempt_id=str(a.id),
                student_id=str(a.student_id),
                student_name=name,
                roll_no=roll,
                status=a.status,
                score=a.score,
                max_score=a.max_score,
                submitted_at=a.submitted_at,
                passed=a.status == "submitted" and a.score >= pass_marks,
            )
        )
    return out


# ---- Student: list, take, start, submit ----
@router.get("/mine", response_model=list[StudentExamRow])
async def my_exams(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentExamRow]:
    student = await _current_student(principal, db)
    now = datetime.now(UTC)
    exams = (await db.execute(
        select(OnlineExam)
        .where(OnlineExam.section_id == student.section_id)
        .order_by(OnlineExam.scheduled_at.asc().nulls_last())
    )).scalars().all()
    amap = {
        str(a.exam_id): a
        for a in (await db.execute(select(ExamAttempt).where(ExamAttempt.student_id == student.id))).scalars().all()
    }
    out: list[StudentExamRow] = []
    for ex in exams:
        st = _derive_status(ex.status, ex.scheduled_at, ex.duration_mins, now)
        if st in ("draft", "cancelled"):
            continue
        a = amap.get(str(ex.id))
        out.append(StudentExamRow(
            exam=_out(ex, now),
            attempt=ExamAttemptOut.model_validate(_ser(a)) if a else None,
        ))
    return out


@router.get("/{exam_id}/take", response_model=TakeExamOut)
async def take_exam(
    exam_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TakeExamOut:
    exam = await OnlineExamRepository(db).get(exam_id)
    if exam is None:
        raise NotFoundError("Exam not found")
    student = await _current_student(principal, db)
    _assert_own_section(exam, student)
    now = datetime.now(UTC)
    # The paper is not readable before the exam opens. Without this a student
    # could pull every question the moment it was authored — the route had no
    # status check at all.
    st = _derive_status(exam.status, exam.scheduled_at, exam.duration_mins, now)
    if st in ("draft", "cancelled"):
        raise ForbiddenError("This exam is not available.")
    if st == "scheduled":
        raise AppError("This exam hasn't started yet.")
    qs = (await db.execute(
        select(ExamQuestion).where(ExamQuestion.exam_id == exam_id)
        .order_by(ExamQuestion.position.asc(), ExamQuestion.created_at.asc())
    )).scalars().all()
    attempt = (await db.execute(
        select(ExamAttempt).where(ExamAttempt.exam_id == exam_id, ExamAttempt.student_id == student.id)
    )).scalar_one_or_none()
    return TakeExamOut(
        exam=_out(exam, now),
        questions=[
            StudentQuestionOut(id=str(q.id), text=q.text, options=list(q.options), marks=q.marks, position=q.position)
            for q in qs
        ],
        attempt=ExamAttemptOut.model_validate(_ser(attempt)) if attempt else None,
    )


@router.post("/{exam_id}/attempts", response_model=ExamAttemptOut, status_code=status.HTTP_201_CREATED)
async def start_attempt(
    exam_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamAttemptOut:
    exam = await OnlineExamRepository(db).get(exam_id)
    if exam is None:
        raise NotFoundError("Exam not found")
    now = datetime.now(UTC)
    if _derive_status(exam.status, exam.scheduled_at, exam.duration_mins, now) != "live":
        raise AppError("This exam is not live right now.")
    student = await _current_student(principal, db)
    _assert_own_section(exam, student)
    existing = (await db.execute(
        select(ExamAttempt).where(ExamAttempt.exam_id == exam_id, ExamAttempt.student_id == student.id)
    )).scalar_one_or_none()
    if existing is not None:
        if existing.status == "submitted":
            raise AppError("You have already submitted this exam.")
        return ExamAttemptOut.model_validate(_ser(existing))
    max_score = await db.scalar(
        select(func.coalesce(func.sum(ExamQuestion.marks), 0)).where(ExamQuestion.exam_id == exam_id)
    )
    row = await ExamAttemptRepository(db).create(
        school_id=active_school_id(principal),
        exam_id=exam_id,
        student_id=student.id,
        status="in_progress",
        score=0,
        max_score=int(max_score or 0),
        answers={},
    )
    await db.commit()
    return ExamAttemptOut.model_validate(_ser(row))


@router.patch("/attempts/{attempt_id}/answers", response_model=ExamAttemptOut)
async def save_attempt_answers(
    attempt_id: str,
    body: AttemptSubmit,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamAttemptOut:
    """Persist an in-progress attempt's answers so they survive leaving the page.

    Answers used to live only in browser state and reach the server on the final
    submit, so a refresh, a tab close, a dropped connection or simply tapping a
    sidebar link wiped everything the student had entered — while the exam clock
    kept running. The take view now writes through here as answers change, and
    ``/take`` hands the stored map back on the way in.

    Deliberately NOT scoring: this only records what has been selected so far.
    Grading stays in ``submit_attempt``, which is the single place an attempt
    becomes final.
    """
    repo = ExamAttemptRepository(db)
    attempt = await repo.get(attempt_id)
    if attempt is None:
        raise NotFoundError("Attempt not found")
    student = await _current_student(principal, db)
    if str(attempt.student_id) != str(student.id):
        raise ForbiddenError("This is not your attempt.")
    if attempt.status == "submitted":
        raise AppError("This attempt has already been submitted.")

    exam = await OnlineExamRepository(db).get(str(attempt.exam_id))
    if exam is None:
        raise NotFoundError("Exam not found")
    deadline = _deadline(exam, attempt)
    if deadline is not None and datetime.now(UTC) > deadline + SUBMIT_GRACE:
        raise AppError("Time is up — this attempt can no longer be changed.")

    # Only answers to THIS exam's questions are stored, so a crafted payload
    # cannot stuff unrelated keys into the attempt's JSONB.
    valid = {
        str(q_id)
        for (q_id,) in (
            await db.execute(
                select(ExamQuestion.id).where(ExamQuestion.exam_id == attempt.exam_id)
            )
        ).all()
    }
    attempt.answers = {str(k): int(v) for k, v in body.answers.items() if str(k) in valid}
    # Same refresh-before-serialise rule as submit_attempt — see the note there.
    await db.flush()
    await db.refresh(attempt)
    out = ExamAttemptOut.model_validate(_ser(attempt))
    await db.commit()
    return out


@router.post("/attempts/{attempt_id}/submit", response_model=ExamAttemptOut)
async def submit_attempt(
    attempt_id: str,
    body: AttemptSubmit,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamAttemptOut:
    repo = ExamAttemptRepository(db)
    attempt = await repo.get(attempt_id)
    if attempt is None:
        raise NotFoundError("Attempt not found")
    student = await _current_student(principal, db)
    if str(attempt.student_id) != str(student.id):
        raise ForbiddenError("This is not your attempt.")
    if attempt.status == "submitted":
        raise AppError("This attempt has already been submitted.")

    exam = await OnlineExamRepository(db).get(str(attempt.exam_id))
    if exam is None:
        raise NotFoundError("Exam not found")
    # Enforce the clock. Nothing checked it before, so `duration_mins` was
    # decoration: a student could start while the exam was live and submit hours
    # after it closed.
    deadline = _deadline(exam, attempt)
    if deadline is not None and datetime.now(UTC) > deadline + SUBMIT_GRACE:
        raise AppError("Time is up — this attempt can no longer be submitted.")

    # Auto-grade against the stored correct answers.
    qs = (await db.execute(
        select(ExamQuestion).where(ExamQuestion.exam_id == attempt.exam_id)
    )).scalars().all()
    score = 0
    max_score = 0
    for q in qs:
        max_score += q.marks
        sel = body.answers.get(str(q.id))
        if sel is not None and int(sel) == q.correct_index:
            score += q.marks
    attempt.answers = {str(k): int(v) for k, v in body.answers.items()}
    attempt.score = score
    attempt.max_score = max_score
    attempt.status = "submitted"
    attempt.submitted_at = datetime.now(UTC)
    # Refresh the exam's participant count (distinct submitted attempts).
    cnt = await db.scalar(
        select(func.count()).select_from(ExamAttempt)
        .where(ExamAttempt.exam_id == attempt.exam_id, ExamAttempt.status == "submitted")
    )
    exam.participants = int(cnt or 0)
    # Flush + refresh BEFORE serialising. `attempt` is mutated in place rather
    # than through BaseRepository.update(), so nothing reloaded the server-side
    # `onupdate` columns (updated_at). Those attributes stay expired after the
    # flush, and reading them from the synchronous `_ser()` fired a lazy SELECT
    # outside the async context — MissingGreenlet, surfaced to the student as a
    # 500 AFTER the submission had already been written. The score was correct
    # and stored, but the result screen never rendered and a retry answered
    # "already submitted". Refreshing here keeps every column loaded, so the
    # response is built from memory.
    await db.flush()
    await db.refresh(attempt)
    out = ExamAttemptOut.model_validate(_ser(attempt))
    await db.commit()
    return out

"""Homework & Assignments — per class-section tasks with submission tracking.

Task status is derived from the due date and submission counts, not stored.
"""

from __future__ import annotations

import uuid
from datetime import date as date_cls
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, Query, status
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notification_templates import render_event
from skolar_common.notify import notify_users, recipients_of_section
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import (
    assert_section_in_scope,
    assert_student_in_scope,
    is_teacher,
    my_section_ids,
    my_staff_id,
)
from sqlalchemy import String, cast, func, nullslast, or_, select, union
from sqlalchemy import false as sa_false
from sqlalchemy.ext.asyncio import AsyncSession

from app import homework_marks as qm
from app.ai_grading import check_task, grade_submission, notify_mark
from app.api.deps import (
    active_school_id,
    current_principal,
    get_tenant_db,
    require,
    session_factory,
)
from app.api.routes.exam_papers import family_section_ids
from app.api.serialize import orm_to_dict as _ser
from app.models import (
    HomeworkSubmission,
    HomeworkTask,
    Section,
    Staff,
    Student,
    Subject,
    TeachingAssignment,
    TimetableSlot,
)
from app.repositories import HomeworkRepository, HomeworkSubmissionRepository
from app.schemas import (
    HomeworkAiCheckOut,
    HomeworkCreate,
    HomeworkMarksIn,
    HomeworkOut,
    HomeworkStatusCount,
    HomeworkSubmissionCreate,
    HomeworkSubmissionOut,
    HomeworkSubmissionRecord,
    HomeworkSubmissionReview,
    HomeworkSummary,
    HomeworkUpdate,
)
from app.school_clock import school_now
from app.settings import get_settings

router = APIRouter(prefix="/api/erp/homework", tags=["homework"])

_view = require(Permission.LMS_READ)
_edit = require(Permission.LMS_MANAGE)
_submit = require(Permission.SUBMISSION_WRITE)
_grade = require(Permission.GRADE_WRITE)
# Staff only: students and parents hold LMS_READ too, and must not read another
# child's work. SUBMISSION_READ is what lets staff see hand-ins.
_staff_view = require(Permission.SUBMISSION_READ)

STATUSES = ["active", "due_soon", "overdue", "completed"]


async def _recount(db: AsyncSession, task: HomeworkTask) -> None:
    """Refresh a task's cached counters from the submission rows.

    The counters used to be typed in by hand; they are now derived. Called after
    every submit/review so list and summary reads stay a single cheap query.
    """
    row = (await db.execute(
        select(
            func.count(HomeworkSubmission.id),
            func.count(HomeworkSubmission.id).filter(HomeworkSubmission.is_late.is_(True)),
            func.count(HomeworkSubmission.id).filter(HomeworkSubmission.status == "reviewed"),
        ).where(HomeworkSubmission.task_id == task.id)
    )).one()
    task.submissions_count, task.late_count, task.reviewed_count = int(row[0]), int(row[1]), int(row[2])


async def _student_of(db: AsyncSession, principal: Principal) -> Student | None:
    """The Student record behind the logged-in user, if this is a student login."""
    if principal.user_id is None:
        return None
    return (await db.execute(
        select(Student).where(Student.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none()


def _derive_status(due, submissions: int, total: int, today: date_cls) -> str:
    if total > 0 and submissions >= total:
        return "completed"
    if due is not None:
        delta = (due - today).days
        if delta < 0:
            return "overdue"
        if delta <= 2:
            return "due_soon"
    return "active"


def _out(
    row: HomeworkTask, today: date_cls, *, staff: bool = True, looked_after_by: str | None = None,
) -> HomeworkOut:
    d = _ser(row)
    d["status"] = _derive_status(row.due_date, row.submissions_count, row.total_students, today)
    d["looked_after_by"] = looked_after_by
    if not staff:
        # The answers. This list is readable with LMS_READ, which students hold.
        d["marking_guide"] = None
        d["questions"] = qm.for_student(row.questions or [])
    return HomeworkOut.model_validate(d)


def _looked_after(
    tasks: list[HomeworkTask], class_teachers: dict[str, str], teaches: set[tuple[str, str]],
) -> dict[str, str]:
    """Which tasks the class teacher looks after, as task id -> their staff id.

    The principal or the office can set homework for a class they do not teach
    (XP-021). The class teacher's Assignments page showed only tasks they set
    themselves, so nobody on the staff side could find that one to mark it, and
    a hand-in told only whoever set it - nobody at all when no one was named.
    Such a task - no owner, or an owner who does not teach the section - is the
    section's class teacher's to look after. A task its own teacher set stays
    theirs alone. ``teaches`` holds the (staff id, section id) pairs that count
    as teaching, the same sources ``my_section_ids`` reads.
    """
    out: dict[str, str] = {}
    for t in tasks:
        class_teacher = class_teachers.get(str(t.section_id))
        owner = str(t.teacher_id) if t.teacher_id is not None else None
        if class_teacher is None or owner == class_teacher:
            continue
        if owner is not None and (owner, str(t.section_id)) in teaches:
            continue
        out[str(t.id)] = class_teacher
    return out


async def _looked_after_by(db: AsyncSession, tasks: list[HomeworkTask]) -> dict[str, str]:
    """``_looked_after`` with its two lookups read from the database."""
    if not tasks:
        return {}
    class_teachers = {
        str(sec): str(ct) for sec, ct in (await db.execute(
            select(Section.id, Section.class_teacher_id).where(
                Section.id.in_({t.section_id for t in tasks}),
                Section.class_teacher_id.is_not(None),
            )
        )).all()
    }
    owners = {t.teacher_id for t in tasks if t.teacher_id is not None}
    teaches: set[tuple[str, str]] = set()
    if class_teachers and owners:
        teaches = {(str(a), str(b)) for a, b in (await db.execute(union(
            select(TeachingAssignment.staff_id, TeachingAssignment.section_id).where(
                TeachingAssignment.staff_id.in_(owners), TeachingAssignment.to_date.is_(None),
            ),
            select(TimetableSlot.teacher_id, TimetableSlot.section_id).where(
                TimetableSlot.teacher_id.in_(owners),
            ),
        ))).all()}
    return _looked_after(tasks, class_teachers, teaches)


def _student_name(student: Student | None) -> str | None:
    """Whose hand-in this is.

    first_name/last_name are real columns on Student; the profile JSON only
    sometimes repeats them. Reading profile alone left the name blank for every
    student whose record was created through the normal path, so the teacher's
    marking list showed "Student" for each row.
    """
    if student is None:
        return None
    first = (student.first_name or "").strip()
    last = (student.last_name or "").strip()
    name = f"{first} {last}".strip()
    if name:
        return name
    p = student.profile or {}
    return f"{p.get('first_name', '')} {p.get('last_name', '')}".strip() or None


def _staff_name(staff: Staff | None) -> str | None:
    """Who set a task.

    The same mistake as _student_name, in the other direction: first_name and
    last_name are real columns on Staff too, and the profile JSON only holds
    what the Add Teacher form captured on top of them. Reading profile alone
    left `teacher` null for every task set by a teacher whose record came
    through the normal path, so a student's assignment card named the subject
    and nobody else - there was no way to tell who had set the homework.
    """
    if staff is None:
        return None
    first = (staff.first_name or "").strip()
    last = (staff.last_name or "").strip()
    name = f"{first} {last}".strip()
    if name:
        return name
    p = staff.profile or {}
    return f"{p.get('first_name', '')} {p.get('last_name', '')}".strip() or None


def _sub_out(
    row: HomeworkSubmission, student: Student | None, task: HomeworkTask | None = None,
) -> HomeworkSubmissionOut:
    d = _ser(row)
    d["student_name"] = _student_name(student)
    d["admission_no"] = student.admission_no if student is not None else None
    d["answers"] = row.answers or []
    d["question_marks"] = row.question_marks or {}
    # Each question's mark as it stands, so the teacher's pile and the
    # student's row read the same numbers from the same rule.
    if task is not None and task.questions:
        d["question_results"] = qm.merged(task.questions, row.ai_breakdown, row.question_marks)
    return HomeworkSubmissionOut.model_validate(d)


def _has_work(row: HomeworkSubmission) -> bool:
    """Whether there is anything in a hand-in for the AI to read."""
    return bool(
        (row.content or "").strip() or (row.attachments or [])
        or any(qm.has_answer(a) for a in (row.answers or []))
    )


def _clear_ai_mark(row: HomeworkSubmission) -> None:
    """Wipe the AI's reading off a submission, in place.

    Assigned directly rather than through ``repo.update``: that helper skips
    any value that is None (``if v is not None``), which is exactly the value
    needed to clear a column. Routed through it, every one of these would be a
    silent no-op and a stale mark would survive the very events meant to
    invalidate it — a re-submission, or a re-run of the grader.
    """
    row.ai_status = None
    row.ai_marks = None
    row.ai_max_marks = None
    row.ai_feedback = None
    row.ai_confidence = None
    row.ai_model = None
    row.ai_graded_at = None
    row.ai_error = None
    row.ai_breakdown = None


async def _notify_section(db: AsyncSession, principal: Principal, task: HomeworkTask) -> None:
    """Ring the section's students + guardians about a newly published task.

    Worded by the school where it has reworded "Homework Assigned" in
    Setup → Notification Templates, and by us where it has not (master spec §31).
    """
    recipients = await recipients_of_section(db, task.section_id)
    label = "assignment" if task.task_type == "assignment" else "homework"
    title, body = await render_event(
        db, "homework_assigned",
        fallback_subject=f"New {label}: {task.title}",
        fallback_body=task.title,
        values={
            "task_title": task.title,
            "due_date": task.due_date.isoformat() if getattr(task, "due_date", None) else "",
            "subject_name": "",
            "student_name": "",
            "class_name": "",
        },
    )
    await notify_users(
        db, school_id=active_school_id(principal), user_ids=recipients, kind="assignment",
        title=title, body=body, reference_id=task.id,
        exclude=principal.user_id,
    )


async def _assert_mine(task: HomeworkTask, principal: Principal, db: AsyncSession) -> None:
    """A teacher may edit or delete only their own tasks.

    Ownership decides where the task names an owner; where it does not — tasks
    written before ``teacher_id`` was filled in — the section it was set for
    does. A principal is unscoped: running the school includes withdrawing a
    task somebody set by mistake.
    """
    if not is_teacher(principal):
        return
    staff_id = await my_staff_id(principal, db)
    if task.teacher_id is not None:
        if staff_id and str(task.teacher_id) == str(staff_id):
            return
        raise ForbiddenError("That assignment belongs to another teacher.")
    await assert_section_in_scope(task.section_id, principal, db)


def check_task_dates(assigned, due, today=None, *, last=None) -> None:
    """A task is due on or after the day it is set (Principal BUG-56): a due date
    before the assigned date made it overdue the moment it was given.

    With ``today`` (the school's date), none of its dates is in the past either
    (Teacher TEST 2 BUG-009): the form took a homework dated last week, due
    yesterday, which reached the class already overdue."""
    if assigned is not None and due is not None and due < assigned:
        raise ValidationError("The due date cannot be before the assigned date.")
    if today is None:
        return
    for label, d in (("date of homework", assigned), ("due date", due), ("last date of submission", last)):
        if d is not None and d < today:
            raise ValidationError(f"The {label} cannot be in the past. Pick today or a later date.")


def check_task_dates_on_edit(changes: dict, assigned, due, today=None, *, last=None) -> None:
    """``check_task_dates`` for an edit: only when it moves a date, and only the
    dates it moves are held to today. A homework set last week keeps its own
    date of homework through an edit, but cannot be moved to another past day
    (Teacher TEST 2 BUG-009)."""
    new_assigned, new_due = changes.get("assigned_date", assigned), changes.get("due_date", due)
    # The form keeps one deadline in both columns, and an older task has only a
    # due date, so its cutoff "moves" only when it differs from both.
    new_last = changes.get("last_submission_date", last)
    last_moved = new_last != last and new_last != due
    if new_assigned != assigned or new_due != due or last_moved:
        check_task_dates(new_assigned, new_due)
        if today is not None:
            check_task_dates(
                new_assigned if new_assigned != assigned else None,
                new_due if new_due != due else None,
                today,
                last=new_last if last_moved else None,
            )


@router.post("", response_model=HomeworkOut, status_code=status.HTTP_201_CREATED)
async def create_homework(
    body: HomeworkCreate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkOut:
    # The school's date, not the server's: at 02:00 in India the server's UTC
    # date is still yesterday.
    today = school_now().date()
    check_task_dates(body.assigned_date or today, body.due_date, today, last=body.last_submission_date)
    await assert_section_in_scope(body.section_id, principal, db)
    questions = qm.normalise_questions([q.model_dump() for q in body.questions])
    row = await HomeworkRepository(db).create(
        school_id=active_school_id(principal),
        section_id=body.section_id,
        academic_year_id=body.academic_year_id,
        subject_id=body.subject_id,
        # Falls back to the caller's own staff row. Left null, the task has no
        # owner, and an unowned task is one the ownership check below cannot
        # protect — which is how another teacher's assignment came to be
        # deletable.
        teacher_id=body.teacher_id or await my_staff_id(principal, db),
        title=body.title,
        # Was simply not passed through: the column existed, the form collected
        # it, the schema carried it, and the create dropped it on the floor — so
        # every assignment in the school stored max_marks NULL and the edit form
        # had nothing to pre-fill.
        # Set question by question, the work is out of the questions' sum —
        # a separate total could only ever disagree with it.
        max_marks=qm.total_marks(questions) if questions else body.max_marks,
        description=body.description,
        task_type=body.task_type,
        publish_status=body.publish_status,
        allow_upload=body.allow_upload,
        notify=body.notify,
        assigned_date=body.assigned_date or today,
        due_date=body.due_date,
        last_submission_date=body.last_submission_date,
        total_students=body.total_students,
        submissions_count=body.submissions_count,
        attachments=[a.model_dump() for a in body.attachments],
        marking_guide=(body.marking_guide or "").strip() or None,
        questions=questions,
    )
    # Fan out to the section's students + guardians so it hits their bell — but only
    # for a task that is actually published, and only if the author asked for it. A
    # draft that rang every parent's bell would defeat the point of drafting.
    if body.publish_status == "published" and body.notify:
        await _notify_section(db, principal, row)
    await db.commit()
    # NB: no db.refresh() here. get_tenant_db yields the session inside a
    # transaction context, so commit() closes it and a following refresh raises
    # InvalidRequestError — the row is written but the request 500s. The session
    # factory uses expire_on_commit=False and the repository flushes on create,
    # so the object already carries its server-generated columns.
    return _out(row, today)


@router.get("/summary", response_model=HomeworkSummary)
async def summary(
    section_id: str | None = Query(None),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkSummary:
    today = date_cls.today()
    stmt = select(HomeworkTask)
    if section_id:
        stmt = stmt.where(HomeworkTask.section_id == section_id)
    rows = list((await db.execute(stmt)).scalars())

    counts = {s: 0 for s in STATUSES}
    active_hw = active_as = pending = submitted = late = reviewed = overdue = 0
    for r in rows:
        st = _derive_status(r.due_date, r.submissions_count, r.total_students, today)
        counts[st] += 1
        submitted += r.submissions_count
        pending += max(r.total_students - r.submissions_count, 0)
        late += r.late_count
        reviewed += r.reviewed_count
        if st == "overdue":
            overdue += 1
        if st != "completed":
            if r.task_type == "assignment":
                active_as += 1
            else:
                active_hw += 1

    return HomeworkSummary(
        active_homework=active_hw,
        active_assignments=active_as,
        pending_submissions=pending,
        overdue_tasks=overdue,
        submitted=submitted,
        pending=pending,
        late=late,
        reviewed=reviewed,
        total=len(rows),
        statuses=[HomeworkStatusCount(status=s, value=counts[s]) for s in STATUSES],
    )


@router.get("/mine")
async def my_homework(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The logged-in student's OWN assignments/homework (self-service): every task
    for their class-section, soonest due first, enriched with subject & teacher names and
    with the student's own submission, if they have handed one in."""
    student = await _student_of(db, principal)
    if student is None or student.section_id is None:
        return []
    today = date_cls.today()
    rows = list((await db.execute(
        select(HomeworkTask)
        .where(HomeworkTask.section_id == student.section_id)
        # Drafts are the teacher's private workspace — a student must not see one.
        .where(HomeworkTask.publish_status != "draft")
        # By DUE date, soonest first — this list is read to answer "what is due
        # next". It was ordered by assigned_date desc, i.e. by when the teacher
        # set the work, so the due dates on screen ran 30 Aug, 28 Aug, 24 Aug,
        # 25 Aug, 10 Sept… in no order a student could follow. Undated tasks
        # sort last (ASC is NULLS LAST in Postgres; stated explicitly so it does
        # not depend on the dialect default), and created_at breaks ties.
        .order_by(nullslast(HomeworkTask.due_date.asc()), HomeworkTask.created_at.asc())
    )).scalars())
    mine = {
        s.task_id: s
        for s in (await db.execute(
            select(HomeworkSubmission).where(HomeworkSubmission.student_id == student.id)
        )).scalars()
    }
    subj_ids = {r.subject_id for r in rows if r.subject_id}
    teacher_ids = {r.teacher_id for r in rows if r.teacher_id}
    subs = {s.id: s.name for s in (await db.execute(select(Subject).where(Subject.id.in_(subj_ids)))).scalars()} if subj_ids else {}
    teachers: dict = {}
    if teacher_ids:
        for st in (await db.execute(select(Staff).where(Staff.id.in_(teacher_ids)))).scalars():
            teachers[st.id] = _staff_name(st)
    out = []
    for r in rows:
        sub = mine.get(r.id)
        # For the student the honest status is about THEIR work, not the class's
        # aggregate: once they have handed in, the task is done for them.
        st = "completed" if sub is not None else _derive_status(r.due_date, 0, 0, today)
        out.append({
            "id": str(r.id),
            "title": r.title,
            "description": r.description or "",
            "task_type": r.task_type,
            "subject": subs.get(r.subject_id),
            "teacher": teachers.get(r.teacher_id),
            # What the work is out of. Sent so the student's row can print
            # "16 / 20" rather than a bare "16" whose scale only the teacher
            # knows — and so an unmarked task can still say what it is worth.
            "max_marks": float(r.max_marks) if r.max_marks is not None else None,
            "assigned_date": r.assigned_date.isoformat() if r.assigned_date else None,
            "due_date": r.due_date.isoformat() if r.due_date else None,
            "last_submission_date": r.last_submission_date.isoformat() if r.last_submission_date else None,
            "status": st,
            "attachments": r.attachments or [],
            # The questions to answer one by one — without their expected
            # answers. Empty for a task set as one piece of work.
            "questions": qm.for_student(r.questions or []),
            # Whether the student may hand work in: the teacher allowed uploads, the
            # task is still open, and the final cutoff has not passed.
            "can_submit": bool(
                r.allow_upload
                and r.publish_status == "published"
                and (r.last_submission_date is None or r.last_submission_date >= today)
                and change_locked(sub, r, today) is None
            ),
            # Why a hand-in can no longer be changed ("checked" | "due_passed"),
            # so the card says the reason rather than just hiding the button.
            "locked_reason": change_locked(sub, r, today),
            "my_submission": None if sub is None else {
                "id": str(sub.id),
                "content": sub.content or "",
                "attachments": sub.attachments or [],
                "submitted_at": sub.submitted_at.isoformat() if sub.submitted_at else None,
                "is_late": sub.is_late,
                "status": sub.status,
                "grade": sub.grade,
                "feedback": sub.feedback,
                # The AI's reading, so the student's row can say whether a mark
                # came from the machine or from their teacher — once the teacher
                # has approved it (_ai_mark_visible). This dict is hand-built
                # rather than serialised from the model, so new columns have to
                # be added here too — they are not inherited.
                "ai_status": sub.ai_status if _ai_mark_visible(sub) else None,
                "ai_marks": float(sub.ai_marks) if _ai_mark_visible(sub) and sub.ai_marks is not None else None,
                "ai_max_marks": (
                    float(sub.ai_max_marks) if _ai_mark_visible(sub) and sub.ai_max_marks is not None else None
                ),
                "ai_feedback": sub.ai_feedback if _ai_mark_visible(sub) else None,
                "ai_confidence": sub.ai_confidence if _ai_mark_visible(sub) else None,
                "ai_graded_at": (
                    sub.ai_graded_at.isoformat() if _ai_mark_visible(sub) and sub.ai_graded_at else None
                ),
                "answers": sub.answers or [],
                # Each question's mark and note as it stands — the teacher's
                # where they gave one, the AI's where the teacher approved it.
                "question_results": (
                    qm.merged(r.questions, sub.ai_breakdown if _ai_mark_visible(sub) else None,
                              sub.question_marks)
                    if r.questions else []
                ),
            },
        })
    return out


@router.get("/by-student/{student_id}")
async def homework_for_student(
    student_id: str,
    principal: Principal = Depends(_staff_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Every assignment set for one student's class, with THAT student's hand-in —
    what a teacher sees on a student's page. Every teacher's tasks for the class,
    not only the caller's: a class teacher is answering "what has this child been
    given, and have they done it". Drafts are left out; the child never saw them.

    The teacher's own students only (assert_student_in_scope); a principal sees any.
    """
    await assert_student_in_scope(student_id, principal, db)
    student = (await db.execute(select(Student).where(Student.id == student_id).limit(1))).scalar_one_or_none()
    if student is None or student.section_id is None:
        return []
    today = date_cls.today()
    rows = list((await db.execute(
        select(HomeworkTask)
        .where(HomeworkTask.section_id == student.section_id)
        .where(HomeworkTask.publish_status != "draft")
        .order_by(nullslast(HomeworkTask.due_date.desc()), HomeworkTask.created_at.desc())
    )).scalars())
    subs_by_task = {
        s.task_id: s
        for s in (await db.execute(
            select(HomeworkSubmission).where(HomeworkSubmission.student_id == student.id)
        )).scalars()
    }
    subj_ids = {r.subject_id for r in rows if r.subject_id}
    teacher_ids = {r.teacher_id for r in rows if r.teacher_id}
    subjects = {x.id: x.name for x in (await db.execute(select(Subject).where(Subject.id.in_(subj_ids)))).scalars()} if subj_ids else {}
    teachers: dict = {}
    if teacher_ids:
        for st in (await db.execute(select(Staff).where(Staff.id.in_(teacher_ids)))).scalars():
            teachers[st.id] = _staff_name(st)
    out = []
    for r in rows:
        sub = subs_by_task.get(r.id)
        out.append({
            "id": str(r.id),
            "title": r.title,
            "task_type": r.task_type,
            "subject": subjects.get(r.subject_id),
            "teacher": teachers.get(r.teacher_id),
            "assigned_date": r.assigned_date.isoformat() if r.assigned_date else None,
            "due_date": r.due_date.isoformat() if r.due_date else None,
            "max_marks": float(r.max_marks) if r.max_marks is not None else None,
            # This child's standing on it, as on their own list.
            "status": "completed" if sub is not None else _derive_status(r.due_date, 0, 0, today),
            "submitted_at": sub.submitted_at.isoformat() if sub and sub.submitted_at else None,
            "is_late": bool(sub.is_late) if sub else False,
            "grade": sub.grade if sub else None,
            "feedback": sub.feedback if sub else None,
        })
    return out


@router.get("", response_model=Page[HomeworkOut])
async def list_homework(
    pg: PaginationParams = Depends(),
    section_id: str | None = Query(None),
    task_type: str | None = Query(None),
    subject_id: str | None = Query(None),
    publish_status: str | None = Query(None),
    academic_year_id: str | None = Query(None),
    q: str | None = Query(None),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[HomeworkOut]:
    """Tasks, narrowed to the sections the caller teaches.

    The Assignments screen filtered this list client-side against a class
    dropdown that offered all 20 classes in the school, so a teacher could read
    — and, before the ownership checks above, edit — every assignment set by
    anyone. Scoping it here means the dropdown no longer has to be trusted.

    Students and parents reach this too (LMS_READ), and it gave them every
    section's homework, drafts and attachments included. Without
    SUBMISSION_READ a caller never sees a draft, and a student or parent (no
    ERP_READ) sees only their own or their children's sections, as on
    /homework/mine.
    """
    today = date_cls.today()
    stmt = select(HomeworkTask)
    mine = await my_section_ids(principal, db)
    if mine is not None:
        stmt = stmt.where(HomeworkTask.section_id.in_(mine) if mine else sa_false())
    if not principal.has(Permission.SUBMISSION_READ):
        stmt = stmt.where(HomeworkTask.publish_status != "draft")
        if not principal.has(Permission.ERP_READ):
            family = await family_section_ids(db, principal)
            stmt = stmt.where(HomeworkTask.section_id.in_(family) if family else sa_false())
    if section_id:
        stmt = stmt.where(HomeworkTask.section_id == section_id)
    if task_type:
        stmt = stmt.where(HomeworkTask.task_type == task_type)
    if subject_id:
        stmt = stmt.where(HomeworkTask.subject_id == subject_id)
    if publish_status:
        stmt = stmt.where(HomeworkTask.publish_status == publish_status)
    if academic_year_id:
        # Homework filed with no session belongs to whichever session is asked
        # for, as a class with none does. Picking a session hid it, so the same
        # homework came and went from the report as the Session filter changed
        # (Principal sheet round 9, BUG-31).
        stmt = stmt.where(or_(HomeworkTask.academic_year_id == academic_year_id, HomeworkTask.academic_year_id.is_(None)))
    if q:
        stmt = stmt.where(func.lower(cast(HomeworkTask.title, String)).like(f"%{q.lower()}%"))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = list((await db.execute(
        stmt.order_by(HomeworkTask.assigned_date.desc(), HomeworkTask.created_at.desc())
        .limit(pg.limit).offset(pg.offset)
    )).scalars())
    staff = principal.has(Permission.SUBMISSION_READ)
    looked_after = await _looked_after_by(db, rows) if staff else {}
    return Page.create(
        [_out(r, today, staff=staff, looked_after_by=looked_after.get(str(r.id))) for r in rows],
        total=int(total or 0), params=pg,
    )


@router.patch("/{task_id}", response_model=HomeworkOut)
async def update_homework(
    task_id: str,
    body: HomeworkUpdate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkOut:
    repo = HomeworkRepository(db)
    row = await repo.get(task_id)
    if row is None:
        raise NotFoundError("Task not found")
    await _assert_mine(row, principal, db)
    # exclude_unset, not exclude_none: an explicit null clears a field (e.g.
    # removing a due date), while an omitted one is left untouched. The schema is
    # typed rather than a bare dict because the date columns need real `date`
    # objects — asyncpg rejects the wire string with "'str' object has no
    # attribute 'toordinal'".
    #
    # The counters stay writable: a class collected on paper has no submission
    # rows, so a teacher can record the tally by hand. Any real hand-in
    # overwrites them via _recount().
    changes = body.model_dump(exclude_unset=True)
    # These columns are NOT NULL, so a null would be an IntegrityError rather
    # than a clear; treat it as "leave it alone". Attachments are still
    # clearable — by sending [], which is not None.
    for not_nullable in (
        "title", "description", "task_type", "publish_status", "allow_upload",
        "notify", "assigned_date", "attachments", "total_students",
        "submissions_count", "late_count", "reviewed_count",
    ):
        if changes.get(not_nullable) is None:
            changes.pop(not_nullable, None)
    if changes.get("questions") is not None:
        changes["questions"] = qm.normalise_questions(changes["questions"])
        if changes["questions"]:
            changes["max_marks"] = qm.total_marks(changes["questions"])
    else:
        changes.pop("questions", None)
    # Judged on the dates as they will be stored, when the edit moves either one:
    # a task saved before the rule keeps taking edits to its title.
    check_task_dates_on_edit(
        changes, row.assigned_date, row.due_date, school_now().date(), last=row.last_submission_date,
    )
    was_draft = row.publish_status == "draft"
    await repo.update(row, **changes)
    # Publishing a draft is the moment the class learns about it — that's when the
    # bell rings, not when it was first saved.
    if was_draft and row.publish_status == "published" and row.notify:
        await _notify_section(db, principal, row)
    # Serialised before the commit: the tenant session runs inside
    # session.begin(), so committing expires these attributes and
    # reading them afterwards re-queries a closed transaction.
    payload = _out(row, date_cls.today())
    await db.commit()
    return payload


# ---------------------------------------------------------------------------
# Submissions — the loop that was missing: a student hands work in, staff read it
# and mark it reviewed, and the task's counters follow from those rows.
# ---------------------------------------------------------------------------
def _ai_mark_visible(sub) -> bool:
    """May the student see the AI's mark on this hand-in?

    The AI's mark is a suggestion for the teacher (app/ai_grading.py): it is
    shown to the student once a teacher has reviewed the work. Hand-ins marked
    before that rule carry the AI's mark copied into ``grade`` and the family
    has already seen it, so those keep showing it, labelled as the AI's.
    """
    return sub.status == "reviewed" or bool((sub.grade or "").strip())


def teacher_checked(sub) -> bool:
    """Whether a teacher has checked this hand-in.

    Every way a teacher marks work (review, question marks, recording it for the
    student) sets ``status='reviewed'``. A grade without that status counts too,
    unless it is the AI's suggestion copied into ``grade`` by the marking of
    old (it no longer copies it): that mark is not a teacher's check, and
    re-submitting is how the student gets it re-read.
    """
    if sub is None:
        return False
    if sub.status == "reviewed":
        return True
    return bool((sub.grade or "").strip()) and sub.ai_status != "graded"


# Why a student can no longer change what they handed in, as sent to the card.
LOCK_MESSAGES = {
    "checked": "Checked by your teacher. It can no longer be changed.",
    "due_passed": "The due date has passed.",
}


def change_locked(sub, task, today) -> str | None:
    """Why the student may not change this hand-in any more, or None (Student BUG-007).

    * ``checked`` - a teacher has checked it. It is settled whatever the due
      date says: before, on or after it, or with no due date at all. A change
      would also wipe the teacher's grade and feedback.
    * ``due_passed`` - unchecked, but the due date has passed. The late window
      is the task's final submission date: while one later than the due date is
      still open, the work can still be changed (and is flagged late); with no
      such window, the due date is where changes stop.

    Only about changing a hand-in. A first hand-in after the due date stays
    governed by the final submission date, as before.
    """
    if sub is None:
        return None
    if teacher_checked(sub):
        return "checked"
    due = task.due_date
    if due is not None and today > due:
        last = task.last_submission_date
        if last is None or last <= due or today > last:
            return "due_passed"
    return None


@router.post("/{task_id}/submissions", response_model=HomeworkSubmissionOut, status_code=status.HTTP_201_CREATED)
async def submit_homework(
    task_id: str,
    body: HomeworkSubmissionCreate,
    background: BackgroundTasks,
    principal: Principal = Depends(_submit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkSubmissionOut:
    """The logged-in student hands in their own work. Re-submitting replaces the
    previous attempt, until a teacher has checked it or the due date has passed
    (see ``change_locked``)."""
    student = await _student_of(db, principal)
    if student is None:
        raise AppError("Only a student can submit homework")
    task = await HomeworkRepository(db).get(task_id)
    if task is None:
        raise NotFoundError("Task not found")
    if str(task.section_id) != str(student.section_id):
        raise AppError("This task was not assigned to your class")
    if task.publish_status != "published":
        raise AppError("This task is not open for submissions")
    if not task.allow_upload:
        raise AppError("The teacher has not allowed uploads for this task")

    today = date_cls.today()
    if task.last_submission_date is not None and today > task.last_submission_date:
        raise AppError("The final submission date for this task has passed")

    # A task set question by question is handed in as one answer per question,
    # all at once. The typed part is also kept as one text in `content`, so
    # screens that predate questions still show what the student wrote.
    answers: list[dict] = []
    content = body.content
    attachments = [a.model_dump() for a in body.attachments]
    if task.questions:
        answers = qm.normalise_answers(task.questions, [a.model_dump() for a in body.answers])
        if not any(qm.has_answer(a) for a in answers):
            raise AppError("Answer at least one question before submitting")
        content = qm.answers_as_text(task.questions, answers)
        attachments = []
    elif not body.content.strip() and not body.attachments:
        raise AppError("Attach a file or write an answer before submitting")

    is_late = task.due_date is not None and today > task.due_date
    repo = HomeworkSubmissionRepository(db)
    existing = (await db.execute(
        select(HomeworkSubmission)
        .where(HomeworkSubmission.task_id == task.id, HomeworkSubmission.student_id == student.id)
        .limit(1)
    )).scalar_one_or_none()
    locked = change_locked(existing, task, today)
    if locked is not None:
        raise AppError(LOCK_MESSAGES[locked])
    if existing is not None:
        # A re-submission is a fresh attempt: it drops any earlier review so the
        # teacher is not left with a grade attached to work that has been replaced.
        row = existing
        row.content = content
        row.attachments = attachments
        row.answers = answers
        row.is_late = is_late
        row.submitted_at = datetime.now(tz=timezone.utc)
        row.status = "submitted"
        # Cleared by assignment for the same reason as _clear_ai_mark: passing
        # None to repo.update does nothing, so a replaced piece of work would
        # keep the grade and review that belonged to the previous attempt.
        row.grade = None
        row.feedback = None
        row.reviewed_at = None
        row.reviewed_by = None
        row.question_marks = {}
        # New work, so the previous reading of it no longer applies.
        _clear_ai_mark(row)
        await db.flush()
    else:
        row = await repo.create(
            school_id=active_school_id(principal), task_id=task.id, student_id=student.id,
            content=content, attachments=attachments, answers=answers, is_late=is_late,
        )

    await _recount(db, task)

    # Who set this task, as a *user*. task.teacher_id is a staff row id, and the
    # two are not interchangeable: the notification below needs the user id to
    # reach an inbox, and the grading call mints a token whose subject must
    # name a real user. Read once and used for both.
    teacher = (
        (await db.execute(select(Staff).where(Staff.id == task.teacher_id).limit(1))).scalar_one_or_none()
        if task.teacher_id is not None else None
    )
    teacher_user_id = teacher.user_id if teacher is not None else None
    # And, for a task set from outside the class, the class teacher who looks
    # after it - otherwise a hand-in on the principal's homework rang no
    # teacher's bell (XP-021).
    class_teacher_id = (await _looked_after_by(db, [task])).get(str(task.id))
    class_teacher_user_id = (
        (await db.execute(select(Staff.user_id).where(Staff.id == class_teacher_id))).scalar_one_or_none()
        if class_teacher_id is not None else None
    )

    # Hand it to the AI to read and mark. Queued as pending *before* the
    # response goes out and run afterwards: marking a photographed page takes
    # tens of seconds, and the student should not be held on the Submit button
    # for it. A row left pending is a grading run that never finished — visible
    # to the teacher, and re-runnable — rather than one that quietly looks
    # ungraded.
    settings = get_settings()
    if settings.ai_grading_enabled:
        row.ai_status = "pending"
        await db.flush()
        background.add_task(
            grade_submission, settings, session_factory(),
            submission_id=str(row.id),
            school_id=str(active_school_id(principal)),
            # Marked as the teacher who set the task, so the AI service applies
            # that permission rather than the student's. Falls back to the
            # submitting student only when the task has no teacher on it —
            # the token carries the teacher role either way.
            actor_user_id=str(teacher_user_id or principal.user_id),
        )

    # Load every column while we are still in async context, then serialise.
    #
    # orm_to_dict getattrs each column in turn, and it is synchronous — so a
    # single expired attribute makes SQLAlchemy attempt IO from a sync frame and
    # raise MissingGreenlet, which surfaces as a bare 500 on Submit. Anything
    # that commits during this request (the notify fan-out, the recount) expires
    # these objects, so refresh rather than reason about which one did.
    await db.refresh(row)
    await db.refresh(student)
    payload = _sub_out(row, student, task)

    # Tell the teacher who set it, and the class teacher looking after it —
    # otherwise nobody knows work is waiting.
    told = list(dict.fromkeys(str(u) for u in (teacher_user_id, class_teacher_user_id) if u is not None))
    if told:
        name = _student_name(student)
        await notify_users(
            db, school_id=active_school_id(principal), user_ids=told, kind="assignment",
            title=f"Submission: {task.title}", body=f"{name or 'A student'} handed in their work",
            reference_id=task.id, exclude=principal.user_id,
        )
    await db.commit()
    return payload


@router.get("/{task_id}/submissions", response_model=list[HomeworkSubmissionOut])
async def list_submissions(
    task_id: str,
    principal: Principal = Depends(_staff_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[HomeworkSubmissionOut]:
    """Who has handed this task in, newest first — the teacher's marking pile.

    Every child's answers, so staff only (students and parents hold LMS_READ
    too), and a teacher only for a class they teach.
    """
    task = await HomeworkRepository(db).get(task_id)
    if task is None:
        raise NotFoundError("Task not found")
    await assert_section_in_scope(task.section_id, principal, db)
    rows = list((await db.execute(
        select(HomeworkSubmission)
        .where(HomeworkSubmission.task_id == task_id)
        .order_by(HomeworkSubmission.submitted_at.desc())
    )).scalars())
    if not rows:
        return []
    students = {
        s.id: s for s in (await db.execute(
            select(Student).where(Student.id.in_({r.student_id for r in rows}))
        )).scalars()
    }
    return [_sub_out(r, students.get(r.student_id), task) for r in rows]


@router.post("/{task_id}/submissions/{student_id}", response_model=HomeworkSubmissionOut)
async def record_submission(
    task_id: str,
    student_id: str,
    body: HomeworkSubmissionRecord,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkSubmissionOut:
    """Staff records a hand-in on a student's behalf.

    Most homework is still collected on paper. Without this the marking sheet could
    only ever describe work uploaded through the portal, so a teacher's register
    would disagree with the counters. Upserts the same row a student submission
    would write, flagged as reviewed when a grade or remark is given.
    """
    task = await HomeworkRepository(db).get(task_id)
    if task is None:
        raise NotFoundError("Task not found")
    await assert_section_in_scope(task.section_id, principal, db)
    student = (await db.execute(select(Student).where(Student.id == student_id).limit(1))).scalar_one_or_none()
    if student is None:
        raise NotFoundError("Student not found")

    repo = HomeworkSubmissionRepository(db)
    existing = (await db.execute(
        select(HomeworkSubmission)
        .where(HomeworkSubmission.task_id == task.id, HomeworkSubmission.student_id == student.id)
        .limit(1)
    )).scalar_one_or_none()

    # "Not submitted" is the absence of a row, so clearing the status deletes it —
    # otherwise a mis-click would leave the class permanently over-counted.
    if not body.submitted:
        if existing is not None:
            await repo.delete(existing)
            await _recount(db, task)
            await db.commit()
        # Nothing is stored for this student now, so echo back the cleared state
        # rather than the row we just deleted.
        return HomeworkSubmissionOut(
            id="", task_id=str(task.id), student_id=str(student.id),
            student_name=_student_name(student),
            admission_no=student.admission_no, status="submitted",
        )

    reviewed = bool(body.grade or body.feedback)
    fields = dict(
        is_late=body.is_late,
        status="reviewed" if reviewed else "submitted",
        grade=body.grade, feedback=body.feedback,
        reviewed_at=datetime.now(tz=timezone.utc) if reviewed else None,
    )
    if body.content is not None:
        fields["content"] = body.content
    if body.attachments is not None:
        fields["attachments"] = [a.model_dump() for a in body.attachments]
    if existing is not None:
        await repo.update(existing, **fields)
        row = existing
    else:
        row = await repo.create(
            school_id=active_school_id(principal), task_id=task.id, student_id=student.id,
            attachments=fields.pop("attachments", []), content=fields.pop("content", ""), **fields,
        )
    await _recount(db, task)
    # Serialised before the commit: the tenant session runs inside
    # session.begin(), so committing expires these attributes and
    # reading them afterwards re-queries a closed transaction.
    payload = _sub_out(row, student, task)
    await db.commit()
    return payload


@router.post("/submissions/{submission_id}/review", response_model=HomeworkSubmissionOut)
async def review_submission(
    submission_id: str,
    body: HomeworkSubmissionReview,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkSubmissionOut:
    """Mark a hand-in as reviewed, with an optional grade and feedback."""
    repo = HomeworkSubmissionRepository(db)
    row = await repo.get(submission_id)
    if row is None:
        raise NotFoundError("Submission not found")
    task = await HomeworkRepository(db).get(str(row.task_id))
    if task is not None:
        await assert_section_in_scope(task.section_id, principal, db)
    await repo.update(
        row, status="reviewed", grade=body.grade, feedback=body.feedback,
        reviewed_at=datetime.now(tz=timezone.utc),
    )
    if task is not None:
        await _recount(db, task)
    student = (await db.execute(select(Student).where(Student.id == row.student_id).limit(1))).scalar_one_or_none()
    if student is not None and task is not None:
        # The student, and their guardians when there is a mark: the AI's
        # marking tells nobody, so this approval is when a family hears of it.
        await notify_mark(
            db, school_id=active_school_id(principal), task=task, student=student,
            grade=body.grade, feedback=body.feedback, actor_user_id=principal.user_id,
        )
    # Serialised before the commit: the tenant session runs inside
    # session.begin(), so committing expires these attributes and
    # reading them afterwards re-queries a closed transaction.
    payload = _sub_out(row, student, task)
    await db.commit()
    return payload


@router.post("/submissions/{submission_id}/marks", response_model=HomeworkSubmissionOut)
async def set_question_marks(
    submission_id: str,
    body: HomeworkMarksIn,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkSubmissionOut:
    """The teacher's own marks for a hand-in set question by question.

    Each mark sent replaces what the AI gave that question — the AI's reading
    stays on the row beside it, so the teacher can still see what it thought.
    The total is recomputed from every question and saved as the grade, the
    hand-in is marked reviewed, and the student is told the updated score.
    A later re-run of the AI never overwrites these.
    """
    repo = HomeworkSubmissionRepository(db)
    row = await repo.get(submission_id)
    if row is None:
        raise NotFoundError("Submission not found")
    task = await HomeworkRepository(db).get(str(row.task_id))
    if task is None:
        raise NotFoundError("Task not found")
    await assert_section_in_scope(task.section_id, principal, db)
    if not task.questions:
        raise AppError("This assignment is not set question by question — give it one overall grade.")

    ceiling = {q["id"]: float(q.get("marks") or 0) for q in task.questions}
    marks = dict(row.question_marks or {})
    for m in body.questions:
        if m.question_id not in ceiling:
            raise AppError("One of those questions is no longer on this assignment — reload and try again.")
        if m.marks > ceiling[m.question_id]:
            n = list(ceiling).index(m.question_id) + 1
            raise AppError(f"Question {n} is out of {qm.fmt_marks(ceiling[m.question_id])} — the mark can't be higher.")
        marks[m.question_id] = {"marks": m.marks, "feedback": (m.feedback or "").strip() or None}

    results = qm.merged(task.questions, row.ai_breakdown, marks)
    grade = qm.grade_of(results)
    if grade is None:
        raise AppError("Give every question a mark before saving.")

    # Assigned rather than routed through repo.update, which skips None — the
    # value a teacher clearing the overall remark needs to store.
    row.question_marks = marks
    row.grade = grade
    row.feedback = (body.feedback or "").strip() or None
    row.status = "reviewed"
    row.reviewed_at = datetime.now(tz=timezone.utc)
    row.reviewed_by = uuid.UUID(str(principal.user_id)) if principal.user_id else None
    await db.flush()
    await _recount(db, task)

    student = (await db.execute(select(Student).where(Student.id == row.student_id).limit(1))).scalar_one_or_none()
    if student is not None:
        # The student and their guardians: see review_submission.
        await notify_mark(
            db, school_id=active_school_id(principal), task=task, student=student,
            grade=grade, feedback=row.feedback, actor_user_id=principal.user_id,
        )
    await db.refresh(row)
    payload = _sub_out(row, student, task)
    await db.commit()
    return payload


@router.post("/{task_id}/ai-check", response_model=HomeworkAiCheckOut)
async def ai_check_task(
    task_id: str,
    background: BackgroundTasks,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkAiCheckOut:
    """Check the whole task: read every hand-in, mark it, and report the result.

    The per-submission route marks one row on demand. This is the teacher's
    "Check" button on the assignment itself — it takes the entire pile in one
    go, and when the pile is done it tells the principal one line about the
    class. The marks are suggestions for the teacher: students and guardians
    hear of a mark when the teacher approves it (review_submission,
    set_question_marks).

    Answers with how many were queued, not with marks. Reading a photographed
    page takes tens of seconds each, so holding the request open until a class
    of thirty is marked would time out long before it finished; the portal polls
    the submissions and the rows fill in.
    """
    settings = get_settings()
    if not settings.ai_grading_enabled:
        raise AppError("AI marking is switched off for this school.")

    task = await HomeworkRepository(db).get(task_id)
    if task is None:
        raise NotFoundError("Task not found")
    # Marking a class's work is for whoever teaches it (review_submission's
    # rule): this queued AI marks, and told every family, for any task.
    await assert_section_in_scope(task.section_id, principal, db)

    rows = list((await db.execute(
        select(HomeworkSubmission).where(HomeworkSubmission.task_id == task.id)
    )).scalars())
    # Work with nothing in it cannot be marked, and a submission that is only a
    # blank row would come back "unreadable" — a wrong answer to a question
    # nobody asked. Skipped rather than queued.
    gradable = [r for r in rows if _has_work(r)]
    if not gradable:
        raise AppError(
            "Nobody has handed anything in yet." if not rows
            else "None of the hand-ins have any work in them to mark."
        )

    for row in gradable:
        _clear_ai_mark(row)
        row.ai_status = "pending"
    await db.flush()

    background.add_task(
        check_task, settings, session_factory(),
        task_id=str(task.id),
        school_id=str(active_school_id(principal)),
        actor_user_id=str(principal.user_id),
    )
    await db.commit()
    return HomeworkAiCheckOut(queued=len(gradable), task_id=str(task.id))


@router.post("/submissions/{submission_id}/ai-grade", response_model=HomeworkSubmissionOut)
async def rerun_ai_grading(
    submission_id: str,
    background: BackgroundTasks,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HomeworkSubmissionOut:
    """Put a hand-in back in front of the AI marker.

    Marking is queued when the student submits, but that run can end without a
    mark: the AI service was down, the request timed out, the process died
    mid-read and left the row ``pending``. This is how a teacher asks for
    another attempt instead of being stuck with whatever the first one did.

    It is also the way to mark work that was never queued — a task the teacher
    recorded from a paper register, or anything submitted while AI grading was
    switched off for the school.

    Returns immediately with ``ai_status='pending'``; the mark lands on the row
    when the run finishes, exactly as it does on submit. The teacher's own
    ``grade`` is left alone throughout — a re-run replaces the machine's reading,
    never a person's.
    """
    settings = get_settings()
    if not settings.ai_grading_enabled:
        raise AppError("AI marking is switched off for this school.")

    repo = HomeworkSubmissionRepository(db)
    row = await repo.get(submission_id)
    if row is None:
        raise NotFoundError("Submission not found")
    # The task's section decides, as for a review (review_submission).
    task = await HomeworkRepository(db).get(str(row.task_id))
    if task is not None:
        await assert_section_in_scope(task.section_id, principal, db)
    if not _has_work(row):
        raise AppError("There is nothing to mark — this hand-in has no text and no files.")

    # Read before the commit, not after. The RLS variables this session runs
    # under are SET LOCAL, so they live only as long as the transaction —
    # querying past a commit starts a fresh one with no school context, and the
    # row comes back invisible rather than missing.
    student = (await db.execute(
        select(Student).where(Student.id == row.student_id).limit(1)
    )).scalar_one_or_none()

    # Clear the last attempt's result as well as its error: leaving the old
    # marks on screen beside a "reading…" spinner would show a stale mark as if
    # it were the one being produced.
    _clear_ai_mark(row)
    # The clears above ride along with this flush. Routed through repo.update
    # for its refresh: the UPDATE expires server-side onupdate columns, and
    # serialising the row further down would otherwise fire a lazy SELECT on a
    # transaction the commit has already closed.
    await repo.update(row, ai_status="pending")

    # Queued before the commit but run after the response, so the background
    # session opens on a row that is already committed as pending.
    background.add_task(
        grade_submission, settings, session_factory(),
        submission_id=str(row.id),
        school_id=str(active_school_id(principal)),
        actor_user_id=str(principal.user_id),
    )
    # Serialised before the commit: the tenant session runs inside
    # session.begin(), so committing expires these attributes and
    # reading them afterwards re-queries a closed transaction.
    payload = _sub_out(row, student)
    await db.commit()
    return payload


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_homework(
    task_id: str,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Remove a task — the caller's own only.

    This verb had no ownership check whatsoever: a DELETE with one teacher's
    token removed a different teacher's assignment, 204, gone, along with every
    submission filed against it. Of everything the staff-portal run turned up,
    this was the only defect that destroyed another person's data.
    """
    repo = HomeworkRepository(db)
    row = await repo.get(task_id)
    if row is None:
        raise NotFoundError("Task not found")
    await _assert_mine(row, principal, db)
    await repo.delete(row)
    await db.commit()

"""Send a submission to the AI service for marking, and record what comes back.

Runs after the student's request has already returned. Marking a photographed
page takes tens of seconds, and a student pressing Submit should not sit and
watch that — so the row is written first with ``ai_status='pending'`` and the
grading happens behind it. If the process dies mid-mark the row stays pending
rather than silently looking ungraded, and the teacher can re-run it.

The mark it writes is the AI's, held in the ``ai_*`` columns. It is copied into
the student-visible ``grade`` only while no teacher has reviewed the work — the
moment a teacher marks it, theirs wins and is never overwritten from here.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import httpx
from skolar_common.logging import get_logger
from skolar_common.notify import guardians_of_student, members_of_school, notify_users
from skolar_common.security import create_token
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from skolar_common.database import tenant_session
from app import homework_marks as qm
from app.models import HomeworkSubmission, HomeworkTask, SchoolClass, Section, Student, Subject
from app.settings import ErpSettings

log = get_logger("erp.ai_grading")

# Reading a scanned page is slow; this is generous rather than optimistic.
TIMEOUT_SECONDS = 180


def _token(settings: ErpSettings, *, user_id: str, school_id: str) -> str:
    """A short-lived token for the grading call.

    Minted for the teacher who set the task, carrying their role — so the AI
    service applies the same permission check it would for a live request, and
    the call is not a privileged back channel.
    """
    return create_token(
        subject=user_id, secret=settings.jwt_secret_key, algorithm=settings.jwt_algorithm,
        expires_delta=timedelta(minutes=10), token_type="access",
        extra_claims={"role": "teacher", "sch": school_id},
    )


@dataclass(frozen=True)
class Outcome:
    """What one grading run produced, for a caller that has to report on it."""

    submission_id: str
    student_id: str | None
    status: str                 # graded | unreadable | failed
    marks: float | None
    max_marks: float | None
    feedback: str | None


async def grade_submission(
    settings: ErpSettings,
    session_factory: async_sessionmaker[AsyncSession],
    *,
    submission_id: str,
    school_id: str,
    actor_user_id: str,
) -> Outcome | None:
    """Mark one submission. Never raises — a failure is recorded on the row.

    Returns what happened, for callers that report on a whole batch. The submit
    path ignores it: there, the row itself is the record.
    """
    async with tenant_session(session_factory, school_id=school_id, bypass_rls=True) as db:
        sub = (await db.execute(
            select(HomeworkSubmission).where(HomeworkSubmission.id == submission_id)
        )).scalar_one_or_none()
        if sub is None:
            return None
        student_id = str(sub.student_id)
        task = (await db.execute(
            select(HomeworkTask).where(HomeworkTask.id == sub.task_id)
        )).scalar_one_or_none()
        if task is None:
            return None
        # The subject name, not just its id: the grader marks Physics working
        # differently from an English essay, and "not stated" in the prompt gives
        # it nothing to go on. One extra read, once per submission.
        subject = None
        if task.subject_id is not None:
            subject = (await db.execute(
                select(Subject.name).where(Subject.id == task.subject_id).limit(1)
            )).scalar_one_or_none()

        payload = {
            "task": {
                "title": task.title, "description": task.description or "",
                "subject": subject, "max_marks": task.max_marks,
                "marking_guide": task.marking_guide or "",
                # Set question by question: each is marked on its own, against
                # its own expected answer, and comes back with its own mark.
                "questions": task.questions or [],
            },
            "submission": {
                "content": sub.content or "", "attachments": sub.attachments or [],
                "answers": (sub.answers or []) if task.questions else [],
            },
        }
        questions = list(task.questions or [])

    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            res = await client.post(
                f"{settings.ai_service_url}/api/ai/grade-homework",
                json=payload,
                headers={"Authorization": f"Bearer {_token(settings, user_id=actor_user_id, school_id=school_id)}"},
            )
        if res.is_error:
            raise RuntimeError(_reason(res))
        data = res.json()
    except Exception as exc:  # noqa: BLE001 — a marking failure must not escape into nothing
        # log.exception, not log.error: this runs in a background task, so the
        # traceback has nowhere else to surface. The row keeps the short message
        # for the teacher; the log keeps the stack for whoever has to fix it.
        log.exception("ai_grade_failed", extra={"submission": submission_id, "error": str(exc)[:300]})
        await _record_failure(session_factory, school_id, submission_id, str(exc)[:500])
        return Outcome(submission_id, student_id, "failed", None, None, None)

    now = datetime.now(tz=timezone.utc)
    async with tenant_session(session_factory, school_id=school_id, bypass_rls=True) as db:
        sub = (await db.execute(
            select(HomeworkSubmission).where(HomeworkSubmission.id == submission_id)
        )).scalar_one_or_none()
        if sub is None:
            return None
        readable = bool(data.get("readable"))
        sub.ai_status = "graded" if readable else "unreadable"
        sub.ai_marks = data.get("marks")
        sub.ai_max_marks = data.get("max_marks")
        sub.ai_feedback = data.get("feedback")
        sub.ai_confidence = data.get("confidence")
        sub.ai_model = data.get("model")
        sub.ai_graded_at = now
        sub.ai_error = None
        sub.ai_breakdown = (data.get("questions") or None) if questions else None

        # Show it to the student only when the AI could actually read the work
        # and no teacher has already marked it. Unreadable means the upload
        # failed, not that the student scored zero — that is the teacher's to
        # look at, and publishing a 0 for it would be a false record.
        if readable and sub.status != "reviewed":
            # Question by question, the total is read through the same rule as
            # every other screen — a teacher's mark on any question still counts.
            grade = qm.grade_of(qm.merged(questions, sub.ai_breakdown, sub.question_marks)) if questions else None
            sub.grade = grade or f"{_trim(data.get('marks'))}/{_trim(data.get('max_marks'))}"
            sub.feedback = data.get("feedback")

        return Outcome(
            submission_id, student_id, sub.ai_status or "failed",
            data.get("marks") if readable else None,
            data.get("max_marks") if readable else None,
            data.get("feedback"),
        )


# How many submissions are read at once when a teacher checks a whole task.
# Each one is a slow vision call, so this is the difference between a class of
# thirty taking a minute and taking fifteen — but left unbounded it would open
# thirty concurrent model calls and rate-limit itself.
CHECK_CONCURRENCY = 4


async def check_task(
    settings: ErpSettings,
    session_factory: async_sessionmaker[AsyncSession],
    *,
    task_id: str,
    school_id: str,
    actor_user_id: str,
) -> None:
    """Read and mark every hand-in for one task, then report it to everyone owed one.

    This is the teacher's "Check" button. It marks the whole pile rather than a
    row at a time, and when the pile is done it tells three different audiences
    three different things: each student their own mark, each guardian their own
    child's, and the principal one line about the class.

    The reports are deliberately sent at the end rather than per-student as each
    finishes. A guardian's phone buzzing while the teacher is still half way
    through the class is the same event reported as if it were thirty; and a
    principal's summary is not a summary until every mark is in.

    Never raises — it runs detached from any request, so a failure here has no
    caller to return to. Whatever could not be marked is left recorded on its
    own row for the teacher to see and re-run.
    """
    async with tenant_session(session_factory, school_id=school_id, bypass_rls=True) as db:
        # Only rows with something in them, matching what the route queued. An
        # empty hand-in sent to the grader comes back "unreadable", which reads
        # as a failed upload rather than as the nothing it actually is.
        rows = [
            str(r.id) for r in (await db.execute(
                select(HomeworkSubmission).where(HomeworkSubmission.task_id == task_id)
            )).scalars()
            if (r.content or "").strip() or (r.attachments or [])
            or any(qm.has_answer(a) for a in (r.answers or []))
        ]
    if not rows:
        log.info("ai_check_nothing_to_do", extra={"task": task_id})
        return

    # Bounded rather than sequential: the wall-clock a teacher waits is what
    # makes this button usable, and these calls are almost entirely spent
    # waiting on the model rather than on this process.
    limit = asyncio.Semaphore(CHECK_CONCURRENCY)

    async def one(submission_id: str) -> Outcome | None:
        async with limit:
            return await grade_submission(
                settings, session_factory,
                submission_id=str(submission_id), school_id=school_id,
                actor_user_id=actor_user_id,
            )

    outcomes = [o for o in await asyncio.gather(*(one(r) for r in rows)) if o is not None]
    log.info("ai_check_finished", extra={
        "task": task_id, "total": len(rows),
        "graded": sum(1 for o in outcomes if o.status == "graded"),
    })
    await _report(session_factory, school_id=school_id, task_id=task_id,
                  outcomes=outcomes, actor_user_id=actor_user_id)


async def _report(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    school_id: str,
    task_id: str,
    outcomes: list[Outcome],
    actor_user_id: str,
) -> None:
    """Tell the student, their guardians and the principal what the check found.

    One session for the whole fan-out. ``notify_users`` swallows its own
    failures by design, so a family that cannot be reached never costs anyone
    else their notification.
    """
    async with tenant_session(session_factory, school_id=school_id, bypass_rls=True) as db:
        task = (await db.execute(
            select(HomeworkTask).where(HomeworkTask.id == task_id)
        )).scalar_one_or_none()
        if task is None:
            return
        label = task.title
        klass = await _section_label(db, task.section_id)

        students = {
            str(s.id): s for s in (await db.execute(
                select(Student).where(Student.id.in_({o.student_id for o in outcomes if o.student_id}))
            )).scalars()
        }

        for o in outcomes:
            student = students.get(o.student_id or "")
            if student is None:
                continue
            name = _student_name(student) or "Your child"

            if o.status == "graded":
                score = f"{_trim(o.marks)}/{_trim(o.max_marks)}"
                # The feedback itself, not a pointer to it. A notification that
                # only says "a mark is ready" makes the reader go and find it.
                detail = (o.feedback or "").strip()
                await notify_users(
                    db, school_id=school_id, user_ids=[student.user_id], kind="assignment",
                    title=f"{label} checked — you scored {score}",
                    body=detail or f"Your work has been marked: {score}.",
                    reference_id=task_id, exclude=actor_user_id,
                )
                await notify_users(
                    db, school_id=school_id,
                    user_ids=await guardians_of_student(db, student.id), kind="assignment",
                    title=f"{label}: {name} scored {score}",
                    body=detail or f"{name}'s work has been marked: {score}.",
                    reference_id=task_id, exclude=actor_user_id,
                )
            elif o.status == "unreadable":
                # Told to the student, not the guardian: this is "your upload did
                # not come through", which is the student's to fix and not a
                # result worth alarming a parent with.
                await notify_users(
                    db, school_id=school_id, user_ids=[student.user_id], kind="assignment",
                    title=f"{label}: your submission couldn't be read",
                    body="The file may not have uploaded properly. Check with your teacher.",
                    reference_id=task_id, exclude=actor_user_id,
                )

        # The principal gets the class, not the children — one line they can act
        # on, rather than one notification per student.
        await notify_users(
            db, school_id=school_id,
            user_ids=await members_of_school(db, school_id, role="principal"), kind="assignment",
            title=f"AI check complete: {label}" + (f" ({klass})" if klass else ""),
            body=summary_line(outcomes), reference_id=task_id, exclude=actor_user_id,
        )


def summary_line(outcomes: list[Outcome]) -> str:
    """The principal's one line: "3 of 4 marked · average 14/20 · 1 unreadable".

    The average is over the marked work only. Counting an unreadable upload as a
    zero would drag a class average down over a failed file transfer, and that
    number is one a principal may act on.
    """
    graded = [o for o in outcomes if o.status == "graded" and o.marks is not None]
    parts = [f"{len(graded)} of {len(outcomes)} marked"]
    if graded:
        average = sum(o.marks or 0 for o in graded) / len(graded)
        # Out of the ceiling the work was actually marked against, not a guess.
        out_of = next((o.max_marks for o in graded if o.max_marks), None)
        parts.append(f"average {_trim(average)}" + (f"/{_trim(out_of)}" if out_of else ""))
    unread = sum(1 for o in outcomes if o.status == "unreadable")
    failed = sum(1 for o in outcomes if o.status == "failed")
    if unread:
        parts.append(f"{unread} unreadable")
    if failed:
        parts.append(f"{failed} could not be checked")
    return " · ".join(parts)


async def _section_label(db: AsyncSession, section_id) -> str:
    """"Grade 5 A", for the one line the principal reads. Empty if unresolvable."""
    if section_id is None:
        return ""
    row = (await db.execute(
        select(SchoolClass.name, Section.name)
        .join(Section, Section.class_id == SchoolClass.id)
        .where(Section.id == section_id).limit(1)
    )).first()
    return f"{row[0]} {row[1]}".strip() if row else ""


def _student_name(student: Student) -> str:
    p = student.profile or {}
    return f"{p.get('first_name', '')} {p.get('last_name', '')}".strip()


def _reason(res: httpx.Response) -> str:
    """The AI service's own explanation of a refusal, not just its status code.

    ``raise_for_status`` yields "Client error '400 Bad Request'", which is the
    one thing about the failure nobody needed to be told. Every 400 from the
    grader is a specific, fixable sentence — the deployment has no Anthropic key
    and cannot read files, the model declined — and that sentence is what lands
    on the row for the teacher to read.
    """
    try:
        body = res.json()
        message = (body.get("error") or {}).get("message") or body.get("detail")
        if message:
            return f"AI service ({res.status_code}): {message}"
    except (ValueError, AttributeError):
        pass
    return f"AI service returned {res.status_code}: {res.text[:200] or 'no detail given'}"


def _trim(value: object) -> str:
    """40.0 -> "40", 37.5 -> "37.5" — a mark should not read like a float."""
    try:
        f = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return "0"
    return str(int(f)) if f.is_integer() else str(f)


async def _record_failure(session_factory, school_id: str, submission_id: str, message: str) -> None:
    async with tenant_session(session_factory, school_id=school_id, bypass_rls=True) as db:
        sub = (await db.execute(
            select(HomeworkSubmission).where(HomeworkSubmission.id == submission_id)
        )).scalar_one_or_none()
        if sub is not None:
            sub.ai_status = "failed"
            sub.ai_error = message
            sub.ai_graded_at = datetime.now(tz=timezone.utc)

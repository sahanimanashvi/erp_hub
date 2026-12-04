"""Exams & Results — formal exam scheduling, marks entry, and result publishing."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

from fastapi import APIRouter, Depends, HTTPException, Query, status
from skolar_common import system_sms
from skolar_common.audit import record_audit
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError
from skolar_common.notify import notify_users, recipients_of_section
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope
from sqlalchemy import String, cast, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.exam_papers import _cohort_exams as cohort_exams
from app.api.routes.exam_papers import assert_class_in_scope as _assert_class_in_scope
from app.api.routes.exam_papers import assert_exam_in_scope, family_exam_filter
from app.api.routes.exam_papers import check_in_session, check_paper_days, has_marks
from app.api.routes.exam_papers import stamp_published, stamp_schedule_published
from app.school_clock import school_now
from app.api.serialize import orm_to_dict as _ser
from app.models import AcademicYear, ClassYearDetail, Exam, ExamPaper, Section, Staff, Student
from app.repositories import ExamPaperRepository, ExamRepository
from app.schemas import (
    ExamCreate,
    ExamOut,
    ExamResultCount,
    ExamsSummary,
    ExamUpdate,
)

router = APIRouter(prefix="/api/erp/exams", tags=["exams"])

_view = require(Permission.LMS_READ)
_edit = require(Permission.LMS_MANAGE)
# Releasing (or withdrawing) results is the school's decision, not one
# teacher's: it tells every family in the cohort and locks the marks. Both ways
# in were LMS_MANAGE, which every teacher holds, with no scope at all, so any
# teacher could publish or pull back every result in the school. The principal
# and the exam office (ERP_MANAGE) do it; marks lock is the same (exam_papers).
_publish = require(Permission.ERP_MANAGE)

RESULT_STATES = ["upcoming", "draft", "not_published", "published"]

# The two states a result can be held in before it goes out.
HELD_BACK = ("draft", "not_published")


def _range(row: Exam) -> str:
    if row.start_date and row.end_date and row.start_date != row.end_date:
        return f"{row.start_date:%d %b} – {row.end_date:%d %b}"
    d = row.start_date or row.end_date
    return f"{d:%d %b %Y}" if d else "dates to be announced"


async def _announce(db: AsyncSession, principal: Principal, row: Exam, *, kind: str) -> None:
    """Ring the section's students and guardians about an exam.

    Scheduling an exam and publishing its results are the two things the class
    most needs to hear about, and neither used to notify anybody — the schedule
    just quietly appeared on the parent portal for whoever thought to look.
    """
    if row.section_id is not None:
        recipients = await recipients_of_section(db, row.section_id)
    else:
        # A class-year exam is sat by every section of the class.
        recipients = []
        for (sid,) in (await db.execute(
            select(Section.id).where(Section.class_id == row.class_id)
        )).all() if row.class_id else []:
            recipients.extend(await recipients_of_section(db, sid))
    if kind == "published":
        title, body = f"Results published: {row.name}", "Your results are now available."
    else:
        title, body = f"Exam scheduled: {row.name}", _range(row)
    await notify_users(
        # "result", not "exam", for results: every portal's bell opens Grades for a
        # result and Exams for an exam, so a results notice used to land on the
        # timetable of exams rather than the marks it announced (PP-012).
        db, school_id=active_school_id(principal), user_ids=recipients,
        kind="result" if kind == "published" else "exam",
        title=title, body=body, reference_id=row.id, exclude=principal.user_id,
        # Setup > System SMS Template "Result Publish" (sheet round 10, BUG-43).
        sms_event=system_sms.RESULT_PUBLISH if kind == "published" else None,
        sms_values={"exam_name": row.name},
    )


# Exam types the "[Max N Internal Exam Allowed]" cap applies to — the internal
# assessments, as opposed to the terminal exams a school runs once. "internal" is
# the Manage Exam screen's own name for them; the rest are the equivalents from
# the longer type list the other exam screens use.
INTERNAL_TYPES = ("internal", "unit_test", "mid_term", "practical")


async def _cohort_size(db: AsyncSession, body: ExamCreate) -> int:
    """How many students the exam is for — one section, or a whole class."""
    stmt = select(func.count()).select_from(Student)
    if body.section_id:
        return int(await db.scalar(stmt.where(Student.section_id == body.section_id)) or 0)
    if body.class_id:
        sections = select(Section.id).where(Section.class_id == body.class_id)
        return int(await db.scalar(stmt.where(Student.section_id.in_(sections))) or 0)
    return 0


async def _enforce_internal_cap(db: AsyncSession, body: ExamCreate) -> None:
    """Honour `class_year_details.max_internal_exam`.

    The column existed and was never read; it is the "[Max 6 Internal Exam
    Allowed]" rule the Manage Exam screen states but could not enforce.
    """
    if body.exam_type not in INTERNAL_TYPES or not body.class_year_detail_id:
        return
    cyd = (await db.execute(
        select(ClassYearDetail).where(ClassYearDetail.id == body.class_year_detail_id).limit(1)
    )).scalar_one_or_none()
    cap = cyd.max_internal_exam if cyd else None
    if not cap:
        return
    used = int(await db.scalar(
        select(func.count()).select_from(Exam).where(
            Exam.class_year_detail_id == body.class_year_detail_id,
            Exam.exam_type.in_(INTERNAL_TYPES),
        )
    ) or 0)
    if used >= cap:
        raise AppError(f"This class-year already has its {cap} internal exams. Remove one first.")


async def check_exam_dates(
    db: AsyncSession, *, start, end, section_id, class_id, exclude_id=None, check_past: bool = True,
) -> None:
    """An exam starts today or later, and does not share a day with another exam
    the same students sit (Principal BUG-79): the Manage Exam form took a past
    start and a second exam on the same days for the same class."""
    if start is None:
        return
    if check_past and start < school_now().date():
        raise AppError("An exam cannot start in the past. Pick today or a later date.")
    last = end or start
    probe = SimpleNamespace(id=exclude_id or uuid.uuid4(), section_id=section_id, class_id=class_id)
    for other in await cohort_exams(db, probe):
        o_start = other.start_date or other.end_date
        if o_start is None:
            continue
        o_end = other.end_date or o_start
        if start <= o_end and o_start <= last:
            when = f"{o_start:%d %b}" if o_start == o_end else f"{o_start:%d %b} – {o_end:%d %b}"
            raise AppError(f"{other.name} is already on {when} for this class. Two exams of the same class can't share a day.")


def exam_dates_moved(sent: dict, row) -> bool:
    """Whether an edit changes the exam's start or end date."""
    return any(k in sent and sent[k] != getattr(row, k) for k in ("start_date", "end_date"))


async def check_session_open(db: AsyncSession, academic_year_id) -> None:
    """A new exam is not filed under a session that has ended (Principal BUG-90):
    the forms offered last year's session beside this one, and an exam added
    under it went missing from this year's lists."""
    if not academic_year_id:
        return
    try:
        year = await db.get(AcademicYear, uuid.UUID(str(academic_year_id)))
    except ValueError:
        year = None
    if year is None:
        raise AppError("That session does not exist.")
    if not year.is_current and year.end_date and year.end_date < school_now().date():
        raise AppError(f"{year.name} has ended. Add the exam under the current session.")


@router.post("", response_model=ExamOut, status_code=status.HTTP_201_CREATED)
async def create_exam(
    body: ExamCreate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamOut:
    if not body.section_id and not body.class_id:
        raise AppError("An exam needs either a section or a class.")
    # A POST for section QA-C with a teacher's token was answered 422 — a
    # validation error on a bad date, not a refusal. Authorisation had already
    # passed, so a well-formed request would have scheduled an exam for another
    # teacher's class.
    await assert_section_in_scope(body.section_id, principal, db)
    await _assert_class_in_scope(db, body.class_id, principal)
    await _enforce_internal_cap(db, body)
    paper_dates = [pp.paper_date for pp in body.papers if pp.paper_date]
    await check_exam_dates(
        db, start=min(paper_dates) if paper_dates else body.start_date,
        end=max(paper_dates) if paper_dates else body.end_date,
        section_id=body.section_id, class_id=body.class_id,
    )
    await check_paper_days(db, [pp for pp in body.papers if pp.paper_date])
    await check_session_open(db, body.academic_year_id)
    # Every date of the exam inside the session it is filed under (Principal
    # TEST 2 BUG-044): Start / End and each paper.
    await check_in_session(
        db,
        [("Start date", body.start_date), ("End date", body.end_date)]
        + [(pp.subject_name or "A paper", pp.paper_date) for pp in body.papers],
        academic_year_id=body.academic_year_id, class_id=body.class_id, section_id=body.section_id,
    )
    # The cohort size backs every "x of y" on the results screens, so count the
    # roster rather than trusting a client-supplied 0.
    total_students = body.total_students or await _cohort_size(db, body)
    row = await ExamRepository(db).create(
        school_id=active_school_id(principal),
        section_id=body.section_id,
        academic_year_id=body.academic_year_id,
        class_id=body.class_id,
        class_year_detail_id=body.class_year_detail_id,
        exam_term=body.exam_term,
        description=body.description,
        hall_plan=body.hall_plan,
        marks_include=body.marks_include,
        is_enabled=body.is_enabled,
        name=body.name,
        exam_type=body.exam_type,
        subject_scope=body.subject_scope,
        coordinator_id=body.coordinator_id,
        start_date=body.start_date,
        end_date=body.end_date,
        total_students=total_students,
        grading_scheme_id=body.grading_scheme_id,
        instructions=body.instructions,
        marks_status="scheduled",
        result_status="upcoming",
    )
    # The datesheet can arrive with the exam. Its papers are what give the exam
    # real dates, so they override the range the caller sent.
    if body.papers:
        papers = ExamPaperRepository(db)
        for i, pp in enumerate(body.papers):
            await papers.create(
                school_id=active_school_id(principal), exam_id=row.id,
                subject_id=pp.subject_id, subject_name=pp.subject_name,
                paper_date=pp.paper_date, start_time=pp.start_time, end_time=pp.end_time,
                room=pp.room, max_marks=pp.max_marks, pass_marks=pp.pass_marks,
                position=pp.position or i,
            )
        dates = [pp.paper_date for pp in body.papers if pp.paper_date]
        if dates:
            row.start_date, row.end_date = min(dates), max(dates)
    # No announcement here: the exam is a draft families cannot see until its
    # schedule is published, and that is where they are told (publish_schedule).
    # Reload BEFORE committing, and never after. Taking the date range from the
    # datesheet above leaves the row dirty, so its server-side `updated_at`
    # (onupdate) is expired once that UPDATE flushes — and `_ser` reads every
    # column. get_tenant_db yields the session inside a transaction context, so
    # commit() closes it: refreshing after would raise InvalidRequestError, and
    # letting the sync serializer trigger the reload itself would raise
    # MissingGreenlet. Both surface as a bare 500 with the exam already written.
    # Doing it here, inside the async context, leaves every column loaded, and
    # expire_on_commit=False keeps them readable past the commit.
    await db.flush()
    await db.refresh(row)
    await db.commit()
    return ExamOut.model_validate(_ser(row))


@router.get("/summary", response_model=ExamsSummary)
async def summary(
    section_id: str | None = Query(None),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamsSummary:
    stmt = select(Exam)
    # A student or parent counts only their own published exams (list_exams).
    family = await family_exam_filter(db, principal)
    if family is not None:
        stmt = stmt.where(family)
    if section_id:
        stmt = stmt.where(Exam.section_id == section_id)
    rows = list((await db.execute(stmt)).scalars())

    results = {s: 0 for s in RESULT_STATES}
    pending_marks = ongoing = scheduled = 0
    pass_vals: list[float] = []
    for r in rows:
        results[r.result_status] = results.get(r.result_status, 0) + 1
        if r.marks_status != "completed":
            pending_marks += 1
        if r.marks_status == "in_progress":
            ongoing += 1
        if r.marks_status == "scheduled":
            scheduled += 1
        if r.pass_pct is not None:
            pass_vals.append(float(r.pass_pct))

    return ExamsSummary(
        total=len(rows),
        results_published=results["published"],
        pending_marks=pending_marks,
        avg_pass_rate=round(sum(pass_vals) / len(pass_vals), 1) if pass_vals else None,
        # Was `len(rows)` — the "Scheduled" tile showed the total exam count no
        # matter how many had actually been sat.
        scheduled=scheduled,
        ongoing=ongoing,
        published=results["published"],
        pending_review=results["draft"],
        results=[ExamResultCount(status=s, value=results[s]) for s in RESULT_STATES],
    )


@router.get("/mine")
async def my_exams(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The logged-in student's own exam schedule.

    There was no student-facing view of the formal exam calendar at all: the
    principal scheduled exams into ``erp_exams``, and only the parent portal read
    them — so the people actually sitting the papers could not see the dates.
    """
    if principal.user_id is None:
        return []
    student = (await db.execute(
        select(Student).where(Student.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none()
    if student is None or student.section_id is None:
        return []
    # Their section's own exams, plus the class-year exams every section sits.
    section = (await db.execute(
        select(Section).where(Section.id == student.section_id).limit(1)
    )).scalar_one_or_none()
    clause = Exam.section_id == student.section_id
    if section is not None:
        clause = clause | ((Exam.section_id.is_(None)) & (Exam.class_id == section.class_id))
    rows = list((await db.execute(
        select(Exam)
        .where(
            clause, Exam.is_enabled.is_(True),
            # Drafts stay in the office until Publish Exam Schedule releases
            # them; a published result implies the schedule is out.
            (Exam.schedule_published_at.is_not(None)) | (Exam.result_status == "published"),
        )
        .order_by(Exam.start_date.asc().nulls_last(), Exam.created_at.desc())
    )).scalars())
    # The datesheet is the point of this screen — one query for all of them.
    papers_by_exam: dict = {}
    if rows:
        for pp in (await db.execute(
            select(ExamPaper).where(ExamPaper.exam_id.in_([r.id for r in rows]))
            .order_by(
                ExamPaper.paper_date.asc().nulls_last(),
                ExamPaper.start_time.asc().nulls_last(),
                ExamPaper.position.asc(),
            )
        )).scalars():
            papers_by_exam.setdefault(str(pp.exam_id), []).append({
                "id": str(pp.id),
                "subject": pp.subject_name or "—",
                "paper_date": pp.paper_date.isoformat() if pp.paper_date else None,
                "start_time": pp.start_time.isoformat() if pp.start_time else None,
                "end_time": pp.end_time.isoformat() if pp.end_time else None,
                "room": pp.room,
                "max_marks": float(pp.max_marks or 0),
            })
    coordinators: dict = {}
    ids = {r.coordinator_id for r in rows if r.coordinator_id}
    if ids:
        for st in (await db.execute(select(Staff).where(Staff.id.in_(ids)))).scalars():
            coordinators[st.id] = f"{st.first_name} {st.last_name or ''}".strip() or None
    return [
        {
            "id": str(r.id),
            "name": r.name,
            "exam_type": r.exam_type,
            "subject_scope": r.subject_scope,
            "coordinator": coordinators.get(r.coordinator_id),
            "start_date": r.start_date.isoformat() if r.start_date else None,
            "end_date": r.end_date.isoformat() if r.end_date else None,
            "result_status": r.result_status,
            # The student cares about one thing here: are my results out yet?
            "results_published": r.result_status == "published",
            "instructions": r.instructions or "",
            "papers": papers_by_exam.get(str(r.id), []),
        }
        for r in rows
    ]


@router.get("", response_model=Page[ExamOut])
async def list_exams(
    pg: PaginationParams = Depends(),
    section_id: str | None = Query(None),
    class_id: str | None = Query(None),
    class_year_detail_id: str | None = Query(None),
    academic_year_id: str | None = Query(None),
    exam_type: str | None = Query(None),
    exam_term: str | None = Query(None),
    result_status: str | None = Query(None),
    q: str | None = Query(None),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ExamOut]:
    stmt = select(Exam)
    # Students and parents reach this with LMS_READ, and it listed every exam
    # in the school, drafts included. They get their own sections' exams, once
    # the schedule is out (exam_papers.family_exam_filter). Staff are unchanged.
    family = await family_exam_filter(db, principal)
    if family is not None:
        stmt = stmt.where(family)
    if section_id:
        # A class-year exam applies to every section of its class, so it belongs
        # in a section's list too.
        section = (await db.execute(
            select(Section).where(Section.id == section_id).limit(1)
        )).scalar_one_or_none()
        clause = Exam.section_id == section_id
        if section is not None:
            clause = clause | ((Exam.section_id.is_(None)) & (Exam.class_id == section.class_id))
        stmt = stmt.where(clause)
    if class_id:
        stmt = stmt.where(Exam.class_id == class_id)
    if class_year_detail_id:
        stmt = stmt.where(Exam.class_year_detail_id == class_year_detail_id)
    if academic_year_id:
        # Exams created before the session field existed carry NULL. Excluding
        # them would empty the screen for every school with existing data, so a
        # chosen session matches its own exams plus the unassigned ones.
        stmt = stmt.where(
            (Exam.academic_year_id == academic_year_id) | (Exam.academic_year_id.is_(None))
        )
    if exam_type:
        stmt = stmt.where(Exam.exam_type == exam_type)
    if exam_term:
        stmt = stmt.where(Exam.exam_term == exam_term)
    if result_status:
        stmt = stmt.where(Exam.result_status == result_status)
    if q:
        stmt = stmt.where(func.lower(cast(Exam.name, String)).like(f"%{q.lower()}%"))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = list((await db.execute(
        stmt.order_by(Exam.start_date.asc().nulls_last(), Exam.created_at.desc())
        .limit(pg.limit).offset(pg.offset)
    )).scalars())
    counts: dict = {}
    if rows:
        for exam_id, n in (await db.execute(
            select(ExamPaper.exam_id, func.count())
            .where(ExamPaper.exam_id.in_([r.id for r in rows]))
            .group_by(ExamPaper.exam_id)
        )).all():
            counts[str(exam_id)] = int(n)
    out = []
    for r in rows:
        d = _ser(r)
        d["paper_count"] = counts.get(str(r.id), 0)
        out.append(ExamOut.model_validate(d))
    return Page.create(out, total=int(total or 0), params=pg)


@router.post("/publish", response_model=dict)
async def publish_results(
    section_id: str | None = Query(None),
    principal: Principal = Depends(_publish),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Publish held-back results (optionally scoped to a section).

    Both non-published states count. Previously only ``draft`` did, while
    ``not_published`` — the other half of the pair the UI can set — was skipped,
    so the button silently did nothing for those rows. ``upcoming`` is
    deliberately excluded: that exam has not been sat yet.
    """
    stmt = select(Exam).where(Exam.result_status.in_(HELD_BACK))
    if section_id:
        stmt = stmt.where(Exam.section_id == section_id)
    rows = list((await db.execute(stmt)).scalars())
    published: list[Exam] = []
    skipped: list[str] = []
    for row in rows:
        # An exam nobody has marked has no result to release. Publishing one used
        # to hand every candidate a blank sheet the portal rendered as 0% and a
        # fail, so these are passed over and named back to the caller instead.
        if not await has_marks(db, row):
            skipped.append(row.name)
            continue
        stamp_published(row)
        await _announce(db, principal, row, kind="published")
        published.append(row)
    await db.commit()
    return {"published": len(published), "skipped": len(skipped), "skipped_names": skipped[:10]}


@router.post("/{exam_id}/schedule/publish", response_model=ExamOut)
async def publish_schedule(
    exam_id: str,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamOut:
    """Release the datesheet to students and parents.

    Until now the "Publish Exam Schedule" screen had nothing to set: every
    enabled exam was visible to families the moment it was saved. Publishing is
    the point at which the section is told the dates, so the notification
    moves here from create_exam.
    """
    repo = ExamRepository(db)
    row = await repo.get(exam_id)
    if row is None:
        raise NotFoundError("Exam not found")
    # A teacher publishes the datesheets of their own classes only — it
    # notifies every family of the section.
    await assert_section_in_scope(row.section_id, principal, db)
    await _assert_class_in_scope(db, row.class_id if row.section_id is None else None, principal)
    if not await db.scalar(select(func.count()).select_from(ExamPaper).where(ExamPaper.exam_id == row.id)):
        raise AppError(
            f"“{row.name}” has no papers on its datesheet yet, so there is no schedule to publish. "
            "Add them under Manage Exam Schedule first."
        )
    if row.schedule_published_at is None:
        stamp_schedule_published(row)
        await _announce(db, principal, row, kind="scheduled")
        await db.flush()
        await db.refresh(row)
    await db.commit()
    return ExamOut.model_validate(_ser(row))


@router.post("/{exam_id}/schedule/unpublish", response_model=ExamOut)
async def unpublish_schedule(
    exam_id: str,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamOut:
    """Take the datesheet back into draft. Not possible once results are out —
    a published result implies a public schedule."""
    repo = ExamRepository(db)
    row = await repo.get(exam_id)
    if row is None:
        raise NotFoundError("Exam not found")
    # Publishing is held to the teacher's own classes; withdrawing was not, so
    # any teacher could hide another class's datesheet from its families.
    await assert_exam_in_scope(db, row, principal)
    if row.result_status == "published":
        raise AppError("Results for this exam are published, so its schedule can't be withdrawn.")
    if row.schedule_published_at is not None:
        row.schedule_published_at = None
        await db.flush()
        await db.refresh(row)
    await db.commit()
    return ExamOut.model_validate(_ser(row))


@router.patch("/{exam_id}", response_model=ExamOut)
async def update_exam(
    exam_id: str,
    body: ExamUpdate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamOut:
    repo = ExamRepository(db)
    row = await repo.get(exam_id)
    if row is None:
        raise NotFoundError("Exam not found")
    sent = body.model_dump(exclude_unset=True)
    # A teacher edits the exams of their own classes only (delete_exam's rule),
    # and cannot move one onto a section they do not teach. This route took
    # dates, is_enabled and section_id for any exam in the school.
    await assert_exam_in_scope(db, row, principal)
    if sent.get("section_id"):
        await assert_section_in_scope(sent["section_id"], principal, db)
    # A change of result_status is publishing or withdrawing results, which is
    # ERP_MANAGE's (``_publish``), however it arrives.
    if (
        "result_status" in sent and sent["result_status"] != row.result_status
        and not principal.has(Permission.ERP_MANAGE)
    ):
        raise ForbiddenError("Only the principal or the exam office can publish or withdraw results.")
    was_published = row.result_status == "published"
    if not was_published and body.result_status == "published" and not await has_marks(db, row):
        raise AppError(
            f"“{row.name}” has no marks entered yet, so there is no result to publish. "
            "Enter marks under Result Management → Add Exam Result first."
        )
    # Only dates the edit moves: the form sends both on every save, and an exam
    # that already overlapped another must still take a corrected name.
    if exam_dates_moved(sent, row):
        new_start = sent.get("start_date", row.start_date)
        await check_exam_dates(
            db, start=new_start, end=sent.get("end_date", row.end_date),
            section_id=row.section_id, class_id=row.class_id, exclude_id=row.id,
            # Only a start that moves is held to "not in the past": an exam already
            # under way keeps its start while its end is corrected.
            check_past=new_start != row.start_date,
        )
        # A moved date stays inside the exam's session (Principal TEST 2 BUG-044).
        await check_in_session(
            db,
            [(label, sent[k]) for k, label in (("start_date", "Start date"), ("end_date", "End date"))
             if k in sent and sent[k] != getattr(row, k)],
            academic_year_id=row.academic_year_id, class_id=row.class_id, section_id=row.section_id,
        )
    await repo.update(row, **sent)
    # The principal's row-level "publish" action is a PATCH, not /publish, so the
    # announcement has to hang off the transition rather than off one endpoint.
    if not was_published and row.result_status == "published":
        stamp_published(row)
        await _announce(db, principal, row, kind="published")
        # stamp_published dirties the row again, after repo.update() already did
        # its refresh, so `updated_at` (server-side onupdate) is expired once that
        # write flushes. Reload here, inside the transaction: serializing after
        # the commit would reload on a closed one and 500 — with the row already
        # published, which is exactly the half-applied state to avoid.
        await db.flush()
        await db.refresh(row)
    elif was_published and row.result_status != "published":
        # Families have already seen these results; taking them back must leave
        # a trace of who did it and when.
        await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                           action="exam.results_unpublished", entity_type="exam", entity_id=exam_id,
                           summary=f"Results withdrawn for {row.name}")
    await db.commit()
    return ExamOut.model_validate(_ser(row))


@router.delete("/{exam_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_exam(
    exam_id: str,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Delete an exam with its datesheet and marks (they cascade).

    Refused once its results are published or its marks locked: those are what
    report cards and families have already seen. A teacher deletes only exams of
    their own sections, as they publish only those.
    """
    repo = ExamRepository(db)
    row = await repo.get(exam_id)
    if row is None:
        raise NotFoundError("Exam not found")
    await assert_section_in_scope(row.section_id, principal, db)
    await _assert_class_in_scope(db, row.class_id if row.section_id is None else None, principal)
    if row.result_status == "published" or row.marks_locked_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"“{row.name}” has published results or locked marks, so it can't be deleted.",
        )
    try:
        await repo.delete(row)
        await db.commit()
    except IntegrityError:
        # Defensive only. Marks are not stored against erp_exams — they live in
        # lms_service's exams/exam_results, which reference a different table —
        # so nothing currently points here for the FK to complain about.
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This exam is still referenced elsewhere — remove those records first.",
        )

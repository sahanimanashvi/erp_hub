"""Exam datesheet, marks, grading schemes, results and hall tickets.

The exam itself lives in ``exams.py``; this is everything hanging off it that the
schema could not express before: the per-subject papers, the marks against each
paper, the bands that turn a percentage into a grade, and the two documents built
from all three — the hall ticket and the result sheet.

Publishing means something here. ``result_status`` gates every student- and
parent-facing read in this module, so marks entered by staff stay invisible until
the school releases them.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, status
from skolar_common.audit import record_audit
from skolar_common.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope, is_teacher, my_section_ids, my_staff_id
from sqlalchemy import and_, case, func, or_, select, text
from sqlalchemy import false as sa_false
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.holidays import holiday_names_by_day
from app.api.serialize import orm_to_dict as _ser
from app.school_clock import school_now
from app.models import (
    AcademicYear,
    Exam,
    ExamMark,
    ExamPaper,
    GradingScheme,
    Guardian,
    SchoolClass,
    Section,
    Student,
    StudentGuardian,
    Subject,
)
from app.repositories import (
    ExamMarkRepository,
    ExamPaperRepository,
    ExamRepository,
    GradingSchemeRepository,
)
from app.schemas import (
    ExamAttendanceRow,
    ExamAttendanceSave,
    ExamAttendanceSheet,
    ExamMarkIn,
    ExamMarkRow,
    ExamMarksSave,
    ExamPaperIn,
    ExamPaperMarks,
    ExamPaperOut,
    ExamPerformance,
    GradingSchemeIn,
    GradingSchemeOut,
    GradingSchemeUpdate,
    HallTicket,
    HallTicketPaper,
    StudentResult,
    SubjectResult,
)

router = APIRouter(prefix="/api/erp/exams", tags=["exams"])


# ---------------------------------------------------------------------------
# Marks lock and who may mark (ARCHITECTURE F7 steps 3-4)
# ---------------------------------------------------------------------------
def assert_marks_open(exam: Exam) -> None:
    """Refuse a marks write once the exam's marks are locked.

    Published results are locked too: a mark changed after the families have
    seen it is a different result from the one they were told. The principal
    unlocks deliberately (and it is audited) when a correction is needed.
    """
    if exam.marks_locked_at is not None or exam.result_status == "published":
        why = "results are published" if exam.result_status == "published" else "marks are locked"
        raise ConflictError(f"{exam.name}: {why}, so marks can't be changed. Ask the principal to unlock them first.")


async def marking_sections(db: AsyncSession, principal: Principal, subject_id) -> set[str] | None:
    """The sections in which a teacher may enter marks for this subject, or None
    when the caller is not limited (principal, exam cell).

    A subject teacher marks their own subject: the sections where they are
    assigned to it (teaching_assignments) or hold its periods, plus the
    sections they are class teacher of, who compile their class's marks.
    """
    if not is_teacher(principal):
        return None
    staff_id = await my_staff_id(principal, db)
    if staff_id is None:
        return set()
    rows = await db.execute(text(
        "SELECT section_id FROM teaching_assignments WHERE staff_id = :s AND subject_id = :sub AND to_date IS NULL "
        "UNION SELECT section_id FROM timetable_slots WHERE teacher_id = :s AND subject_id = :sub "
        "UNION SELECT id FROM sections WHERE class_teacher_id = :s"
    ), {"s": staff_id, "sub": str(subject_id) if subject_id else None})
    return {str(r[0]) for r in rows if r[0] is not None}


async def assert_class_in_scope(db: AsyncSession, class_id, principal: Principal) -> None:
    """A class-wide exam needs the caller to teach at least one of its sections.

    The section-level check does not cover this shape: an exam scoped to a
    class-year carries ``class_id`` and no ``section_id``, so it would sail past
    a section check while covering every section of a class. (Moved here from
    exams.py so the datesheet routes below can hold to it too.)
    """
    if class_id is None:
        return
    mine = await my_section_ids(principal, db)
    if mine is None:
        return
    sections = {
        str(s) for s in (await db.execute(
            select(Section.id).where(Section.class_id == class_id)
        )).scalars()
    }
    if not sections & mine:
        raise ForbiddenError("You don't teach that class.")


async def assert_exam_in_scope(db: AsyncSession, exam: Exam, principal: Principal) -> None:
    """The rule ``delete_exam`` and ``publish_schedule`` apply: a teacher touches
    only the exams of sections they teach (for a class-year exam, a class they
    teach a section of). The principal and office are not narrowed."""
    await assert_section_in_scope(exam.section_id, principal, db)
    await assert_class_in_scope(db, exam.class_id if exam.section_id is None else None, principal)


async def family_section_ids(db: AsyncSession, principal: Principal) -> set[str]:
    """The sections a student or parent belongs to: a student's own, and a
    parent's children's. Empty for a login that is neither."""
    if principal.user_id is None:
        return set()
    rows = await db.execute(text(
        "SELECT section_id FROM students WHERE user_id = :u AND section_id IS NOT NULL "
        "UNION SELECT st.section_id FROM students st "
        "JOIN student_guardians sg ON sg.student_id = st.id "
        "JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE g.user_id = :u AND st.section_id IS NOT NULL"
    ), {"u": str(principal.user_id)})
    return {str(r[0]) for r in rows if r[0] is not None}


async def family_exam_filter(db: AsyncSession, principal: Principal):
    """The WHERE clause that limits exams to what a student or parent may see,
    or None for school staff (anyone holding ERP_READ).

    Students and parents hold LMS_READ, which is all the exam lists asked for,
    so a family could list every exam in the school, drafts included, and with
    the ids open every datesheet and admit card. A family sees the exams of its
    own sections (and the class-year exams those sections sit), enabled, and
    only once the schedule is published: the rule ``/exams/mine`` already used.
    """
    if principal.has(Permission.ERP_READ):
        return None
    mine = [uuid.UUID(s) for s in await family_section_ids(db, principal)]
    if not mine:
        return sa_false()
    classes = select(Section.class_id).where(Section.id.in_(mine))
    return and_(
        or_(Exam.section_id.in_(mine), and_(Exam.section_id.is_(None), Exam.class_id.in_(classes))),
        Exam.is_enabled.is_(True),
        or_(Exam.schedule_published_at.is_not(None), Exam.result_status == "published"),
    )


_view = require(Permission.LMS_READ)
_edit = require(Permission.LMS_MANAGE)
# Marks are staff-only until published — students and parents hold LMS_READ.
_marks = require(Permission.SUBMISSION_READ)
_grade = require(Permission.GRADE_WRITE)
# Admit cards print every candidate's name, photo, father's name, roll and
# admission number, so they are for school staff (the office prints them).
# Families fetch their own card from /hall-ticket/mine.
_staff_students = require(Permission.STUDENT_READ)

# Used when a school hasn't defined a scheme of its own. Ordered high → low, which
# is the order `_grade_for` relies on.
DEFAULT_BANDS = [
    {"grade": "A+", "min_pct": 91, "max_pct": 100, "points": 10, "remark": "Outstanding"},
    {"grade": "A", "min_pct": 81, "max_pct": 90, "points": 9, "remark": "Excellent"},
    {"grade": "B+", "min_pct": 71, "max_pct": 80, "points": 8, "remark": "Very good"},
    {"grade": "B", "min_pct": 61, "max_pct": 70, "points": 7, "remark": "Good"},
    {"grade": "C+", "min_pct": 51, "max_pct": 60, "points": 6, "remark": "Fair"},
    {"grade": "C", "min_pct": 41, "max_pct": 50, "points": 5, "remark": "Satisfactory"},
    {"grade": "D", "min_pct": 33, "max_pct": 40, "points": 4, "remark": "Needs improvement"},
    {"grade": "E", "min_pct": 0, "max_pct": 32, "points": 0, "remark": "Unsatisfactory"},
]


def _grade_for(pct: float | None, bands: list[dict]) -> str | None:
    """The band a percentage falls in. None when there is nothing to grade.

    Bands are a ladder, ordered high -> low, and _check_bands only forbids them
    from overlapping - it allows gaps. The standard ladder has them: A is 81-90
    and A+ is 91-100, so 90.5% sat in the hole between the two and a mark that
    was plainly an A came back with no grade at all. Any percentage carrying a
    fraction, and every scheme written in whole numbers, hit this.

    So a band is matched two ways: the percentage inside its range, as before,
    and failing that the first band on the way down whose minimum it reaches -
    which is what a descending ladder means, and closes every gap above the
    lowest band. Below the lowest minimum there is still no grade: a scheme
    that defines nothing for 10% has nothing to say about it.
    """
    if pct is None:
        return None
    ladder = bands or []
    for b in ladder:
        lo, hi = float(b.get("min_pct", 0)), float(b.get("max_pct", 100))
        if lo <= pct <= hi:
            return str(b.get("grade")) or None
    for b in sorted(ladder, key=lambda x: -float(x.get("min_pct", 0))):
        if pct >= float(b.get("min_pct", 0)):
            return str(b.get("grade")) or None
    return None


def _remarks_after(row: ExamMarkIn, current: ExamMark | None) -> str | None:
    """What a saved mark's remark should say once this request is applied.

    The all-subjects sheet marks a whole exam at once and has no remarks column,
    so it saves marks without one — and a remark a teacher typed on the
    single-paper screen is not its to throw away. A request that leaves the field
    out keeps what is stored; only one that carries it may change or clear it.
    """
    if "remarks" in row.model_fields_set:
        return row.remarks
    return current.remarks if current is not None else None


async def _bands_for(db: AsyncSession, exam: Exam) -> list[dict]:
    """The exam's own scheme, else the school default, else the built-in ladder."""
    scheme = None
    if exam.grading_scheme_id is not None:
        scheme = await GradingSchemeRepository(db).get(str(exam.grading_scheme_id))
    if scheme is None:
        scheme = (await db.execute(
            select(GradingScheme)
            .where(GradingScheme.is_default.is_(True), GradingScheme.is_enabled.is_(True))
            .limit(1)
        )).scalar_one_or_none()
    return list(scheme.bands) if scheme is not None and scheme.bands else DEFAULT_BANDS


async def _exam_or_404(db: AsyncSession, exam_id: str) -> Exam:
    exam = await ExamRepository(db).get(exam_id)
    if exam is None:
        raise NotFoundError("Exam not found")
    return exam


async def _papers(db: AsyncSession, exam_id) -> list[ExamPaper]:
    """The datesheet in the order it is sat: by date, then start time.

    It used to come back in ``position`` order — the order the office typed the
    subjects in — so a sheet entered "Maths, English, Science" printed that way
    on the hall ticket even when English was the first paper sat.
    """
    return list((await db.execute(
        select(ExamPaper).where(ExamPaper.exam_id == exam_id)
        .order_by(
            ExamPaper.paper_date.asc().nulls_last(),
            ExamPaper.start_time.asc().nulls_last(),
            ExamPaper.position.asc(),
        )
    )).scalars())


def schedule_visible(exam: Exam) -> bool:
    """Whether families may see this exam at all.

    The datesheet goes out when the office publishes it; a published result
    implies it (marks cannot be out for an exam nobody was told about).
    """
    return exam.schedule_published_at is not None or exam.result_status == "published"


def _overlaps(a: ExamPaper | ExamPaperIn, b: ExamPaper | ExamPaperIn) -> bool:
    """Two papers on the same day whose sittings share a minute."""
    if a.paper_date is None or b.paper_date is None or a.paper_date != b.paper_date:
        return False
    if None in (a.start_time, a.end_time, b.start_time, b.end_time):
        # Undated/untimed papers can't be said to clash — the office fills the
        # times in later and the check runs again then.
        return False
    return a.start_time < b.end_time and b.start_time < a.end_time


def _slot(p: ExamPaper | ExamPaperIn) -> str:
    return f"{p.paper_date:%d %b} {p.start_time:%H:%M}–{p.end_time:%H:%M}"


async def _cohort_exams(db: AsyncSession, exam: Exam) -> list[Exam]:
    """Other enabled exams the same students sit — the ones a paper can clash with.

    A section exam shares its candidates with the section's other exams and
    with every class-year exam of its class; a class-year exam shares them with
    every exam of every section in the class.
    """
    if exam.section_id is not None:
        section = (await db.execute(
            select(Section).where(Section.id == exam.section_id).limit(1)
        )).scalar_one_or_none()
        clause = Exam.section_id == exam.section_id
        if section is not None:
            clause = clause | ((Exam.section_id.is_(None)) & (Exam.class_id == section.class_id))
    elif exam.class_id is not None:
        section_ids = select(Section.id).where(Section.class_id == exam.class_id)
        clause = (Exam.class_id == exam.class_id) | (Exam.section_id.in_(section_ids))
    else:
        return []
    return list((await db.execute(
        select(Exam).where(clause, Exam.id != exam.id, Exam.is_enabled.is_(True))
    )).scalars())


async def check_paper_days(db: AsyncSession, papers: list[ExamPaperIn]) -> None:
    """A paper is sat on a school day still to come (Principal BUG-80): not in the
    past (school clock), not on a Sunday, not on a holiday in the Academic Calendar.
    Each saved fine before, and a datesheet could send a class in on Sunday."""
    if not papers:
        return
    today = school_now().date()
    closed = await holiday_names_by_day(db)
    for p in papers:
        label = p.subject_name or "A paper"
        d = p.paper_date
        if d < today:
            raise AppError(f"{label}: {d:%d %b %Y} has passed. Pick today or a later date.")
        if d.weekday() == 6:
            raise AppError(f"{label}: {d:%d %b %Y} is a Sunday. Pick a school day.")
        if d in closed:
            raise AppError(f"{label}: {d:%d %b %Y} is a holiday ({closed[d]}). Pick a school day.")


async def _check_datesheet(db: AsyncSession, exam: Exam, body: list[ExamPaperIn]) -> None:
    """Reject a sheet that cannot be sat: a paper ending before it starts, or
    two papers the same students would have to sit at once.

    Nothing checked this before, so "09:00–08:00" saved fine and two subjects
    could be timetabled into the same room-hour for the same class.
    """
    for p in body:
        label = p.subject_name or "A paper"
        if p.pass_marks > p.max_marks:
            raise AppError(f"{label}: pass marks can't exceed max marks.")
        if p.start_time is not None and p.end_time is not None and p.end_time <= p.start_time:
            raise AppError(f"{label}: the end time must be after the start time.")
    for i, a in enumerate(body):
        for b in body[i + 1:]:
            if _overlaps(a, b):
                raise AppError(
                    f"{a.subject_name or 'A paper'} ({_slot(a)}) overlaps "
                    f"{b.subject_name or 'another paper'} ({_slot(b)}) — the same class can't sit both. "
                    "Give them different dates or times."
                )
    others = await _cohort_exams(db, exam)
    for other in others:
        for existing in await _papers(db, other.id):
            for p in body:
                if _overlaps(p, existing):
                    raise AppError(
                        f"{p.subject_name or 'A paper'} ({_slot(p)}) clashes with {other.name} · "
                        f"{existing.subject_name or 'a paper'} ({_slot(existing)}) — the same class sits both."
                    )


async def _roster(db: AsyncSession, exam: Exam) -> list[Student]:
    """Who sits this exam.

    An exam scoped to one section is that section's roster; one defined for a
    class-year (the Manage Exam screen's shape) covers every section of the class.
    """
    stmt = select(Student).order_by(Student.roll_no.asc().nulls_last(), Student.first_name.asc())
    if exam.section_id is not None:
        stmt = stmt.where(Student.section_id == exam.section_id)
    elif exam.class_id is not None:
        section_ids = select(Section.id).where(Section.class_id == exam.class_id)
        stmt = stmt.where(Student.section_id.in_(section_ids))
    else:
        return []
    return list((await db.execute(stmt)).scalars())


async def sits_exam(db: AsyncSession, exam: Exam, student: Student) -> bool:
    """Whether this student is in the cohort the exam was set for."""
    if exam.section_id is not None:
        return str(exam.section_id) == str(student.section_id)
    if exam.class_id is None or student.section_id is None:
        return False
    section = (await db.execute(
        select(Section).where(Section.id == student.section_id).limit(1)
    )).scalar_one_or_none()
    return section is not None and str(section.class_id) == str(exam.class_id)


def _name(s: Student) -> str | None:
    return f"{s.first_name} {s.last_name or ''}".strip() or None


def _is_marked(m: ExamMark) -> bool:
    """Whether a mark row carries a result, as opposed to only attendance.

    Taking attendance writes a row per candidate before anyone has marked
    anything, so the row's existence no longer means the paper was marked —
    ``marks_status`` and ``pass_pct`` would otherwise read "completed" the moment
    the hall was called. An absentee needs no mark to be final.
    """
    return bool(m.is_absent) or m.marks_obtained is not None


async def _recompute(db: AsyncSession, exam: Exam) -> None:
    """Derive ``marks_status`` and ``pass_pct`` from the marks actually entered.

    Both used to be free-typed fields nothing ever computed. A student passes the
    exam by passing every paper they sat; being absent counts as not passing.
    """
    papers = await _papers(db, exam.id)
    roster = await _roster(db, exam)
    exam.total_students = len(roster)
    if not papers or not roster:
        exam.marks_status = "scheduled"
        exam.pass_pct = None
        return

    marks = [m for m in (await db.execute(
        select(ExamMark).where(ExamMark.paper_id.in_([p.id for p in papers]))
    )).scalars() if _is_marked(m)]
    expected = len(papers) * len(roster)
    if not marks:
        exam.marks_status = "scheduled"
        exam.pass_pct = None
        return
    exam.marks_status = "completed" if len(marks) >= expected else "in_progress"

    by_student: dict = {}
    for m in marks:
        by_student.setdefault(str(m.student_id), []).append(m)
    pass_marks = {p.id: float(p.pass_marks or 0) for p in papers}
    passed = 0
    for s in roster:
        rows = by_student.get(str(s.id), [])
        if len(rows) < len(papers):
            continue  # incomplete — can't be called a pass yet
        if all(
            (not m.is_absent) and m.marks_obtained is not None
            and float(m.marks_obtained) >= pass_marks.get(m.paper_id, 0)
            for m in rows
        ):
            passed += 1
    exam.pass_pct = round(passed / len(roster) * 100, 2)


# ---------------------------------------------------------------------------
# Datesheet
# ---------------------------------------------------------------------------
def _paper_key(subject_id, subject_name) -> str:
    return f"id:{subject_id}" if subject_id else f"name:{(subject_name or '').strip().lower()}"


def _match_papers(saved: list[ExamPaper], body: list[ExamPaperIn]) -> list[tuple[ExamPaper | None, ExamPaperIn]]:
    """Pair each incoming row with the saved paper it edits, or None for a new one.

    By ``id`` first; then by subject, in saved order, so two rows of one subject
    (theory and practical) pair with the two saved papers rather than both
    with the first.
    """
    by_id = {str(p.id): p for p in saved}
    taken: set[int] = set()
    pairs: list[list] = []
    for row in body:
        old = by_id.get(str(row.id)) if row.id else None
        if old is not None and id(old) not in taken:
            taken.add(id(old))
            pairs.append([old, row])
        else:
            pairs.append([None, row])
    queues: dict[str, list[ExamPaper]] = {}
    for p in saved:
        if id(p) not in taken:
            queues.setdefault(_paper_key(p.subject_id, p.subject_name), []).append(p)
    for pair in pairs:
        if pair[0] is None:
            q = queues.get(_paper_key(pair[1].subject_id, pair[1].subject_name))
            if q:
                pair[0] = q.pop(0)
    return [(a, b) for a, b in pairs]


def _norm(name: str | None) -> str:
    return " ".join((name or "").split()).lower()


def session_window_problem(year, dated: list[tuple[str, date]]) -> str | None:
    """Why a date falls outside the exam's session, or None (Principal TEST 2 BUG-044).

    An exam is filed under a session (2026-2027), and the datesheet and the
    exam's own Start / End took any date at all: a paper a year after the session
    had ended saved, and the exam then sat in a session it was never part of.
    ``year`` is the session (its ``name``, ``start_date``, ``end_date``); a
    session with no dates set, or none at all, holds nothing back.
    """
    if year is None:
        return None
    start, end = year.start_date, year.end_date
    for label, d in dated:
        if d is None:
            continue
        if start and d < start:
            return (
                f"{label}: {d:%d %b %Y} is before the {year.name} session starts "
                f"({start:%d %b %Y}). Pick a date inside the session."
            )
        if end and d > end:
            return (
                f"{label}: {d:%d %b %Y} is after the {year.name} session ends "
                f"({end:%d %b %Y}). Pick a date inside the session."
            )
    return None


async def exam_session(db: AsyncSession, academic_year_id, class_id=None, section_id=None):
    """The session an exam belongs to: its own, else its class's (an older exam
    may carry only a class or a section). None when neither names one."""
    year_id = academic_year_id
    if year_id is None and class_id is None and section_id is not None:
        class_id = await db.scalar(select(Section.class_id).where(Section.id == section_id))
    if year_id is None and class_id is not None:
        year_id = await db.scalar(select(SchoolClass.academic_year_id).where(SchoolClass.id == class_id))
    if year_id is None:
        return None
    try:
        return await db.get(AcademicYear, uuid.UUID(str(year_id)))
    except ValueError:
        return None


async def check_in_session(
    db: AsyncSession, dated: list[tuple[str, date]], *, academic_year_id, class_id=None, section_id=None,
) -> None:
    """Refuse a date outside the exam's session (see session_window_problem)."""
    if not any(d for _, d in dated):
        return
    year = await exam_session(db, academic_year_id, class_id, section_id)
    problem = session_window_problem(year, dated)
    if problem:
        raise AppError(problem)


def class_subject_problem(
    pairs: list[tuple[ExamPaper | None, ExamPaperIn]],
    all_subjects: list,
    class_id,
    class_name: str | None,
) -> str | None:
    """Why a datesheet carries subjects its class does not have, or None.

    Principal TEST 2 BUG-044: the sheet took any subject of the school, the
    same subject twice, and so more papers than the class has subjects. A
    paper is one of the class's own subjects (its own rows, plus any kept
    school-wide, one per name: the same list the picker offers since BUG-80),
    each subject once, so the sheet holds at most as many papers as the class
    has subjects. A saved paper whose subject is unchanged is not re-judged,
    so an older sheet can still have its rooms and marks edited.
    An exam that cannot be placed in a class is only held to "once each".
    """
    label = (class_name or "this class").strip()
    by_name: dict[str, object] = {}
    offered_ids: set[str] = set()
    if class_id is not None:
        own = [s for s in all_subjects if s.class_id is None or str(s.class_id) == str(class_id)]
        for s in sorted(own, key=lambda s: s.class_id is None):
            by_name.setdefault(_norm(s.name), s)
        offered_ids = {str(s.id) for s in by_name.values()}
    names_by_id = {str(s.id): s.name for s in all_subjects}
    seen: set[str] = set()
    for old, p in pairs:
        name = (p.subject_name or names_by_id.get(str(p.subject_id), "")).strip() or "A paper"
        key = _norm(name)
        if key in seen:
            return f"{name} is on the datesheet twice. Each subject is sat once in an exam."
        seen.add(key)
        if class_id is None:
            continue
        unchanged = old is not None and _paper_key(old.subject_id, old.subject_name) == _paper_key(p.subject_id, p.subject_name)
        if unchanged:
            continue
        if not by_name:
            return f"{label} has no subjects yet. Add its subjects under Academics first."
        known = str(p.subject_id) in offered_ids if p.subject_id else key in by_name
        if not known:
            return f"{name} is not a subject of {label}. Pick one of the class's own subjects."
    if class_id is not None and by_name and len(pairs) > len(by_name):
        return (
            f"{label} has {len(by_name)} subject{'' if len(by_name) == 1 else 's'}, "
            f"so the datesheet can't carry {len(pairs)} papers."
        )
    return None


async def _exam_class(db: AsyncSession, exam: Exam) -> tuple:
    """The class an exam is sat by, as (id, name); (None, None) when it has none."""
    class_id = exam.class_id
    if class_id is None and exam.section_id is not None:
        class_id = await db.scalar(select(Section.class_id).where(Section.id == exam.section_id))
    if class_id is None:
        return None, None
    return class_id, await db.scalar(select(SchoolClass.name).where(SchoolClass.id == class_id))


async def _marked_paper_ids(db: AsyncSession, paper_ids: list) -> set:
    if not paper_ids:
        return set()
    marks = (await db.execute(select(ExamMark).where(ExamMark.paper_id.in_(paper_ids)))).scalars()
    return {m.paper_id for m in marks if _is_marked(m)}


async def _highest_marks(db: AsyncSession, paper_ids: list) -> dict:
    if not paper_ids:
        return {}
    rows = (await db.execute(
        select(ExamMark.paper_id, func.max(ExamMark.marks_obtained))
        .where(ExamMark.paper_id.in_(paper_ids)).group_by(ExamMark.paper_id)
    )).all()
    return {pid: float(top) for pid, top in rows if top is not None}


@router.get("/{exam_id}/papers", response_model=list[ExamPaperOut])
async def list_papers(
    exam_id: str,
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ExamPaperOut]:
    # A family reads the datesheet of its own published exams only.
    family = await family_exam_filter(db, principal)
    if family is not None and not await db.scalar(
        select(func.count()).select_from(Exam).where(Exam.id == uuid.UUID(exam_id), family)
    ):
        raise NotFoundError("Exam not found")
    return [ExamPaperOut.model_validate(_ser(p)) for p in await _papers(db, uuid.UUID(exam_id))]


def exam_window(start, end, old_dates, new_dates):
    """The exam's dates after its datesheet is saved.

    Where the papers set the dates (the window was exactly their first to last
    day), the window follows them: a datesheet moved from 09-11 Nov to 16-18 Nov
    reads 16-18 Nov, not 09-18 Nov, as the drawer's "The exam's dates follow
    these papers" says (E2E-016). Where the school chose a window of its own, it
    only widens to fit: saving one paper on 21 Oct used to turn an exam set to
    run 20-24 Oct into "21 Oct to 21 Oct" while the rest were still to be entered.
    No dated paper leaves the window as it was.
    """
    if not new_dates:
        return start, end
    first, last = min(new_dates), max(new_dates)
    if start is None or end is None:
        return start or first, end or last
    if old_dates and (start, end) == (min(old_dates), max(old_dates)):
        return first, last
    return min(first, start), max(last, end)


@router.put("/{exam_id}/papers", response_model=list[ExamPaperOut])
async def save_papers(
    exam_id: str,
    body: list[ExamPaperIn],
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ExamPaperOut]:
    """Save the whole datesheet in one call — the way the screen edits it.

    Each row edits the saved paper it names (``id``), else the saved paper of
    the same subject, in place; marks hang off the paper (ON DELETE CASCADE),
    so deleting and recreating every paper — what this used to do — erased
    every mark of the exam on each save. A row with no match is a new paper.
    A saved paper left off the sheet is removed only if nothing has been
    marked on it; one with marks is refused by name.
    """
    exam = await _exam_or_404(db, exam_id)
    # A teacher edits the datesheet of their own classes only, as they publish
    # and delete only those. Without it any teacher could move, re-time or
    # drop the papers of a class they have nothing to do with.
    await assert_exam_in_scope(db, exam, principal)
    all_subjects = list((await db.execute(select(Subject))).scalars())
    subjects = {str(s.id): s.name for s in all_subjects}
    # Names the checks can quote — a row picked from the catalogue arrives with
    # only its id when the client didn't echo the name back.
    for p in body:
        if not p.subject_name and p.subject_id:
            p.subject_name = subjects.get(str(p.subject_id), "")
    await _check_datesheet(db, exam, body)
    repo = ExamPaperRepository(db)
    saved = await _papers(db, exam.id)
    # Read before the loop below edits the saved papers in place.
    old_dates = [p.paper_date for p in saved if p.paper_date]
    pairs = _match_papers(saved, body)
    class_id, class_name = await _exam_class(db, exam)
    problem = class_subject_problem(pairs, all_subjects, class_id, class_name)
    if problem:
        raise AppError(problem)
    # A paper's day is checked when it is new or moved, so an old datesheet can
    # still be edited (marks, rooms) after its exam has been sat.
    moved = [p for old, p in pairs if p.paper_date and (old is None or old.paper_date != p.paper_date)]
    await check_paper_days(db, moved)
    # Inside the exam's session too (Principal TEST 2 BUG-044), held, like the
    # day rules above, only to a paper that is new or moved.
    await check_in_session(
        db, [(p.subject_name or "A paper", p.paper_date) for p in moved],
        academic_year_id=exam.academic_year_id, class_id=exam.class_id, section_id=exam.section_id,
    )
    kept = {id(old) for old, _ in pairs if old is not None}
    dropped = [old for old in saved if id(old) not in kept]

    marked = await _marked_paper_ids(db, [p.id for p in saved])
    for old in dropped:
        if old.id in marked:
            raise AppError(
                f"{old.subject_name or 'A paper'} already has marks entered, so it can't be "
                "removed from the datesheet. Clear its marks first."
            )
    top = await _highest_marks(db, [old.id for old, _ in pairs if old is not None])
    for old, p in pairs:
        if old is not None and top.get(old.id, 0) > p.max_marks:
            raise AppError(
                f"{p.subject_name or old.subject_name or 'A paper'}: a student already scored "
                f"{top[old.id]:g}, so max marks can't go below that."
            )

    for old in dropped:
        await repo.delete(old)
    out: list[ExamPaper] = []
    for i, (old, p) in enumerate(pairs):
        fields = dict(
            subject_id=p.subject_id,
            subject_name=p.subject_name or (subjects.get(str(p.subject_id)) or ""),
            paper_date=p.paper_date,
            start_time=p.start_time,
            end_time=p.end_time,
            room=p.room,
            max_marks=p.max_marks,
            pass_marks=p.pass_marks,
            position=p.position or i,
        )
        if old is not None:
            # Set, not repo.update: that skips None, and clearing a room or a
            # time is an edit too.
            for k, v in fields.items():
                setattr(old, k, v)
            out.append(old)
        else:
            out.append(await repo.create(
                school_id=active_school_id(principal), exam_id=exam.id, **fields,
            ))
    exam.start_date, exam.end_date = exam_window(
        exam.start_date, exam.end_date, old_dates, [p.paper_date for p in body if p.paper_date],
    )
    if body:
        exam.subject_scope = ", ".join(
            p.subject_name or subjects.get(str(p.subject_id), "") for p in body
        )[:256]
    await db.flush()
    for row in out:
        await db.refresh(row)
    await _recompute(db, exam)
    payload = [ExamPaperOut.model_validate(_ser(p)) for p in out]
    await db.commit()
    return payload


# ---------------------------------------------------------------------------
# Marks
# ---------------------------------------------------------------------------
@router.get("/papers/{paper_id}/marks", response_model=ExamPaperMarks)
async def paper_marks(
    paper_id: str,
    principal: Principal = Depends(_marks),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamPaperMarks:
    """The full mark sheet for one paper: every student on the roster, marked or
    not — for a teacher, the students of the sections they mark it for."""
    paper = await ExamPaperRepository(db).get(paper_id)
    if paper is None:
        raise NotFoundError("Paper not found")
    exam = await _exam_or_404(db, str(paper.exam_id))
    roster = await _roster(db, exam)
    scope = await marking_sections(db, principal, paper.subject_id)
    if scope is not None:
        roster = [s for s in roster if str(s.section_id) in scope]
    existing = {
        str(m.student_id): m
        for m in (await db.execute(select(ExamMark).where(ExamMark.paper_id == paper.id))).scalars()
    }
    rows = []
    for s in roster:
        m = existing.get(str(s.id))
        rows.append(ExamMarkRow(
            student_id=str(s.id), student_name=_name(s), roll_no=s.roll_no,
            admission_no=s.admission_no,
            marks_obtained=float(m.marks_obtained) if m and m.marks_obtained is not None else None,
            is_absent=bool(m.is_absent) if m else False,
            grade_letter=m.grade_letter if m else None,
            remarks=m.remarks if m else None,
        ))
    return ExamPaperMarks(paper=ExamPaperOut.model_validate(_ser(paper)), rows=rows)


@router.put("/papers/{paper_id}/marks", response_model=ExamPaperMarks)
async def save_marks(
    paper_id: str,
    body: ExamMarksSave,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamPaperMarks:
    """Save a paper's mark sheet. Grades are computed from the scheme, not typed."""
    paper = await ExamPaperRepository(db).get(paper_id)
    if paper is None:
        raise NotFoundError("Paper not found")
    exam = await _exam_or_404(db, str(paper.exam_id))
    assert_marks_open(exam)
    scope = await marking_sections(db, principal, paper.subject_id)
    if scope is not None and body.marks:
        sections = {
            str(sid): str(sec) for sid, sec in (await db.execute(
                select(Student.id, Student.section_id).where(Student.id.in_([uuid.UUID(r.student_id) for r in body.marks]))
            )).all()
        }
        outside = [r.student_id for r in body.marks if sections.get(r.student_id) not in scope]
        if outside:
            raise ForbiddenError(
                f"You can enter {paper.subject_name or 'this subject'} marks only for the sections you teach it in."
            )
    bands = await _bands_for(db, exam)
    max_marks = float(paper.max_marks or 0)

    repo = ExamMarkRepository(db)
    existing = {
        str(m.student_id): m
        for m in (await db.execute(select(ExamMark).where(ExamMark.paper_id == paper.id))).scalars()
    }
    for row in body.marks:
        if row.marks_obtained is not None and row.marks_obtained > max_marks:
            raise AppError(f"A mark of {row.marks_obtained} is above this paper's maximum of {max_marks:g}.")
        obtained = None if row.is_absent else row.marks_obtained
        pct = (obtained / max_marks * 100) if (obtained is not None and max_marks) else None
        current = existing.get(row.student_id)
        remarks = _remarks_after(row, current)
        fields = dict(
            marks_obtained=obtained,
            is_absent=row.is_absent,
            grade_letter=_grade_for(pct, bands),
            remarks=remarks,
        )
        if current is not None:
            # A blank mark clears the row rather than storing a zero — "not marked
            # yet" and "scored nothing" are different facts.
            if obtained is None and not row.is_absent:
                await repo.delete(current)
            else:
                await repo.update(current, **fields)
                current.grade_letter = fields["grade_letter"]
                current.marks_obtained = obtained
                current.is_absent = row.is_absent
                current.remarks = remarks
        elif obtained is not None or row.is_absent:
            await repo.create(
                school_id=active_school_id(principal), paper_id=paper.id,
                student_id=row.student_id, **fields,
            )

    await _recompute(db, exam)
    # Marks exist now, so the result is ready to be released but is not out yet.
    if exam.result_status == "upcoming":
        exam.result_status = "not_published"
    # Read the sheet back before committing — the tenant session runs inside
    # `session.begin()`, so committing closes the transaction and the reload
    # raised instead of returning the saved sheet.
    sheet = await paper_marks(paper_id, principal, db)
    await db.commit()
    return sheet


_lock = require(Permission.ERP_MANAGE)


@router.post("/{exam_id}/marks-lock")
async def lock_marks(
    exam_id: str,
    principal: Principal = Depends(_lock),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Lock an exam's marks before processing and publishing its results."""
    exam = await _exam_or_404(db, exam_id)
    # Locking freezes marks for checking; with none entered there is nothing to
    # check, and a locked empty sheet only stops the teachers starting
    # (Principal BUG-112).
    if exam.marks_locked_at is None and not await has_marks(db, exam):
        raise AppError(f"No marks have been entered for {exam.name} yet, so there is nothing to lock.")
    if exam.marks_locked_at is None:
        exam.marks_locked_at = datetime.now(timezone.utc)
        exam.marks_locked_by = uuid.UUID(str(principal.user_id)) if principal.user_id else None
        await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                           action="exam.marks_locked", entity_type="exam", entity_id=exam_id,
                           summary=f"Marks locked for {exam.name}")
    return {"id": exam_id, "marks_locked_at": exam.marks_locked_at.isoformat()}


@router.delete("/{exam_id}/marks-lock")
async def unlock_marks(
    exam_id: str,
    principal: Principal = Depends(_lock),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Unlock an exam's marks for a correction. Refused while results are
    published: unpublish first, so families are not shown a moving result."""
    exam = await _exam_or_404(db, exam_id)
    if exam.result_status == "published":
        raise ConflictError(f"{exam.name}'s results are published. Unpublish them before unlocking the marks.")
    if exam.marks_locked_at is not None:
        exam.marks_locked_at = None
        exam.marks_locked_by = None
        await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                           action="exam.marks_unlocked", entity_type="exam", entity_id=exam_id,
                           summary=f"Marks unlocked for {exam.name}")
    return {"id": exam_id, "marks_locked_at": None}


# ---------------------------------------------------------------------------
# Attendance
# ---------------------------------------------------------------------------
async def _attendance(db: AsyncSession, exam: Exam) -> ExamAttendanceSheet:
    papers = await _papers(db, exam.id)
    roster = await _roster(db, exam)
    by_pair = {
        (str(m.paper_id), str(m.student_id)): m
        for m in ((await db.execute(
            select(ExamMark).where(ExamMark.paper_id.in_([p.id for p in papers]))
        )).scalars() if papers else [])
    }
    rows: list[ExamAttendanceRow] = []
    for s in roster:
        att: dict[str, str] = {}
        for p in papers:
            m = by_pair.get((str(p.id), str(s.id)))
            if m is not None:
                att[str(p.id)] = "absent" if m.is_absent else "present"
        rows.append(ExamAttendanceRow(
            student_id=str(s.id), student_name=_name(s), roll_no=s.roll_no,
            admission_no=s.admission_no, attendance=att,
            present=sum(1 for v in att.values() if v == "present"),
            absent=sum(1 for v in att.values() if v == "absent"),
        ))
    return ExamAttendanceSheet(
        exam_id=str(exam.id), exam=exam.name,
        papers=[ExamPaperOut.model_validate(_ser(p)) for p in papers],
        rows=rows,
    )


@router.get("/{exam_id}/attendance", response_model=ExamAttendanceSheet)
async def exam_attendance(
    exam_id: str,
    _: Principal = Depends(_marks),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamAttendanceSheet:
    """Who sat which paper: the roster crossed with the datesheet.

    Staff-only, like marks — an absentee list says as much about a student as a
    score does.
    """
    return await _attendance(db, await _exam_or_404(db, exam_id))


@router.put("/{exam_id}/attendance", response_model=ExamAttendanceSheet)
async def save_exam_attendance(
    exam_id: str,
    body: ExamAttendanceSave,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamAttendanceSheet:
    """Record presence for any subset of the hall.

    Only the entries sent are touched, so a hall marked paper by paper never
    disturbs the papers already taken.
    """
    exam = await _exam_or_404(db, exam_id)
    assert_marks_open(exam)
    papers = {str(p.id): p for p in await _papers(db, exam.id)}
    roster = {str(s.id): str(s.section_id) for s in await _roster(db, exam)}
    # Absent clears the pupil's mark on that paper, so marking attendance is
    # held to who may mark the paper (save_marks): a teacher only for the
    # sections they mark its subject in. Any teacher used to be able to mark
    # any candidate absent on any paper and wipe the score. Checked for every
    # entry before anything is written.
    scopes: dict[str, set[str] | None] = {}
    for e in body.entries:
        paper = papers.get(e.paper_id)
        if paper is None or e.student_id not in roster:
            continue  # refused with its own message below
        key = str(paper.subject_id)
        if key not in scopes:
            scopes[key] = await marking_sections(db, principal, paper.subject_id)
        scope = scopes[key]
        if scope is not None and roster[e.student_id] not in scope:
            raise ForbiddenError(
                f"You can mark {paper.subject_name or 'this subject'} attendance only for the sections you teach it in."
            )
    existing = {
        (str(m.paper_id), str(m.student_id)): m
        for m in ((await db.execute(
            select(ExamMark).where(ExamMark.paper_id.in_([p.id for p in papers.values()]))
        )).scalars() if papers else [])
    }

    repo = ExamMarkRepository(db)
    for e in body.entries:
        if e.paper_id not in papers:
            raise AppError("That paper is not on this exam's datesheet.")
        if e.student_id not in roster:
            raise AppError("That student does not sit this exam.")
        absent = e.status == "absent"
        current = existing.get((e.paper_id, e.student_id))
        if current is None:
            await repo.create(
                school_id=active_school_id(principal),
                paper_id=uuid.UUID(e.paper_id),
                student_id=uuid.UUID(e.student_id),
                is_absent=absent,
            )
            continue
        current.is_absent = absent
        if absent:
            # Absent is a state, not a zero — and not a score anyone kept. Marking
            # someone absent after the fact clears what was entered against them.
            current.marks_obtained = None
            current.grade_letter = None

    await _recompute(db, exam)
    # Read the register back before committing: the tenant session runs inside
    # `session.begin()`, so the commit closes the transaction and any query after
    # it raises rather than returning rows.
    sheet = await _attendance(db, exam)
    await db.commit()
    return sheet


# ---------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------
async def _results(db: AsyncSession, exam: Exam) -> list[StudentResult]:
    papers = await _papers(db, exam.id)
    roster = await _roster(db, exam)
    bands = await _bands_for(db, exam)
    marks = list((await db.execute(
        select(ExamMark).where(ExamMark.paper_id.in_([p.id for p in papers]))
    )).scalars()) if papers else []
    by_pair = {(str(m.paper_id), str(m.student_id)): m for m in marks}

    out: list[StudentResult] = []
    for s in roster:
        subjects: list[SubjectResult] = []
        total = total_max = 0.0
        # Only papers that have actually been marked count towards the aggregate.
        # Adding an unmarked paper's max to the denominator (and nothing to the
        # numerator) made "not marked yet" arithmetically identical to a zero, so
        # an exam nobody had marked reported 0%, an E and a fail to the student.
        scored = 0
        complete = bool(papers)
        for p in papers:
            m = by_pair.get((str(p.id), str(s.id)))
            obtained = float(m.marks_obtained) if m and m.marks_obtained is not None else None
            absent = bool(m.is_absent) if m else False
            if m is None or not _is_marked(m):
                complete = False
            if obtained is not None or absent:
                # An absentee scores nothing out of the paper's maximum — that IS
                # a result, unlike a paper still waiting to be marked.
                scored += 1
                total_max += float(p.max_marks or 0)
                total += obtained or 0
            subjects.append(SubjectResult(
                paper_id=str(p.id), subject=p.subject_name or "—",
                max_marks=float(p.max_marks or 0), pass_marks=float(p.pass_marks or 0),
                marks_obtained=obtained, is_absent=absent,
                grade_letter=m.grade_letter if m else None,
                passed=(not absent) and obtained is not None and obtained >= float(p.pass_marks or 0),
            ))
        # Nothing marked means there is no percentage to state, no grade to award
        # and nothing to rank — not a zero.
        pct = round(total / total_max * 100, 2) if (scored and total_max) else None
        out.append(StudentResult(
            student_id=str(s.id), student_name=_name(s), roll_no=s.roll_no,
            admission_no=s.admission_no, subjects=subjects,
            total_marks=round(total, 2), total_max=round(total_max, 2), percentage=pct,
            grade_letter=_grade_for(pct, bands),
            passed=complete and all(x.passed for x in subjects),
            result=("pass" if all(x.passed for x in subjects) else "fail") if complete else "pending",
        ))

    # Rank by aggregate, ties sharing a place — only meaningful once marked.
    ranked = sorted([r for r in out if r.percentage is not None], key=lambda r: -r.percentage)
    last_pct = None
    last_rank = 0
    for i, r in enumerate(ranked, start=1):
        if r.percentage != last_pct:
            last_rank, last_pct = i, r.percentage
        r.rank = last_rank
    return out


@router.get("/performance", response_model=list[ExamPerformance])
async def exam_performance(
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ExamPerformance]:
    """Each released formal exam and how the cohort did in it, as a percentage.

    The analytics overview builds the dashboard's Exam Avg from the assessments
    it can see, and it could only see the teacher gradebook — a school that
    marks through Result Management had every one of its exams missing from the
    tile, so the number never agreed with the results it had just published.
    Only published exams count: an average of marks the families have not been
    given yet does not belong on a dashboard.
    """
    exams = list((await db.execute(
        select(Exam).where(Exam.result_status == "published").order_by(Exam.start_date.desc())
    )).scalars())
    return await _cohort_averages(db, exams)


async def _cohort_averages(db: AsyncSession, exams: list[Exam]) -> list[ExamPerformance]:
    """Each exam's cohort average — the figure ``_results`` arrives at — in ONE query.

    This used to build every exam's full result sheet (papers, roster, grade
    bands, marks and a row per student per subject) only to average one column:
    four to six queries an exam, so ~450 for a school with 90 published exams,
    and 1.6-2.5s of the single backend worker on every principal dashboard.

    The arithmetic is ``_results``'s, kept exactly: a student's percentage is
    the marks over the maximum of the papers they sat or were absent from (an
    absence scores nothing out of the paper's maximum; a paper not yet marked
    counts for nothing), rounded to 2 places; a student with nothing scored has
    no percentage and is left out. Only the exam's roster counts — its section,
    or every section of its class — so a mark left behind by a student who has
    since moved section is ignored here just as it is on the result sheet.
    """
    if not exams:
        return []
    sat = or_(ExamMark.marks_obtained.is_not(None), ExamMark.is_absent.is_(True))
    on_roster = or_(
        and_(Exam.section_id.is_not(None), Student.section_id == Exam.section_id),
        and_(Exam.section_id.is_(None), Section.class_id == Exam.class_id),
    )
    per_student = (
        select(
            ExamPaper.exam_id,
            func.sum(case((sat, func.coalesce(ExamMark.marks_obtained, 0)), else_=0)),
            func.sum(case((sat, func.coalesce(ExamPaper.max_marks, 0)), else_=0)),
            func.count().filter(sat),
        )
        .select_from(ExamMark)
        .join(ExamPaper, ExamPaper.id == ExamMark.paper_id)
        .join(Exam, Exam.id == ExamPaper.exam_id)
        .join(Student, Student.id == ExamMark.student_id)
        .join(Section, Section.id == Student.section_id)
        .where(ExamPaper.exam_id.in_([e.id for e in exams]), on_roster)
        .group_by(ExamPaper.exam_id, ExamMark.student_id)
    )
    pcts: dict = defaultdict(list)
    for exam_id, total, total_max, scored in (await db.execute(per_student)).all():
        if scored and total_max:
            pcts[exam_id].append(round(float(total) / float(total_max) * 100, 2))
    out: list[ExamPerformance] = []
    for exam in exams:
        rows = pcts.get(exam.id)
        if rows:
            out.append(ExamPerformance(
                title=exam.name, avg_pct=round(sum(rows) / len(rows), 1), results=len(rows),
            ))
    return out


@router.get("/{exam_id}/results", response_model=list[StudentResult])
async def exam_results(
    exam_id: str,
    _: Principal = Depends(_marks),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentResult]:
    """Staff view of the whole section's result — the report-card source."""
    return await _results(db, await _exam_or_404(db, exam_id))


@router.get("/{exam_id}/results/mine", response_model=StudentResult | None)
async def my_result(
    exam_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentResult | None:
    """The logged-in student's own result — only once the school publishes it."""
    exam = await _exam_or_404(db, exam_id)
    student = (await db.execute(
        select(Student).where(Student.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none() if principal.user_id else None
    if student is None:
        raise ForbiddenError("No student record is linked to this account.")
    if not await sits_exam(db, exam, student):
        raise ForbiddenError("This exam was not set for your class.")
    if exam.result_status != "published":
        raise AppError("Results for this exam haven't been published yet.")
    rows = await _results(db, exam)
    return next((r for r in rows if r.student_id == str(student.id)), None)


# ---------------------------------------------------------------------------
# Hall ticket
# ---------------------------------------------------------------------------
# Candidates are asked to be at the centre this many minutes before the paper
# starts; the admit card prints it as a separate "Reporting Time".
REPORTING_LEAD_MINS = 30


def _reporting(start: time | None) -> time | None:
    if start is None:
        return None
    # Combined with an arbitrary mid-range date, never date.min — subtracting the
    # lead from an early-morning paper would underflow the minimum date.
    at = datetime.combine(date(2000, 1, 2), start) - timedelta(minutes=REPORTING_LEAD_MINS)
    return at.time()


def _photo(student: Student) -> str | None:
    """A usable photo URL, or None.

    `blob:` values are rejected: an object URL is scoped to the browser tab that
    created it, so a stored one is dead everywhere else and would render as a
    broken image on the card.
    """
    p = student.profile or {}
    url = str(p.get("photoUrl") or p.get("photo") or "").strip()
    if not url or url.startswith("blob:"):
        return None
    return url


async def _guardian_name(db: AsyncSession, student: Student) -> str | None:
    """The father/guardian printed on the card.

    Prefers a linked father, then any linked guardian. Students imported without
    a guardian record often still carry the name on their own profile, so that is
    the fallback rather than printing a blank line.
    """
    rows = list((await db.execute(
        select(Guardian, StudentGuardian.is_primary)
        .join(StudentGuardian, StudentGuardian.guardian_id == Guardian.id)
        .where(StudentGuardian.student_id == student.id)
    )).all())
    if not rows:
        p = student.profile or {}
        for k in ("fatherName", "guardianName", "motherName"):
            v = (p.get(k) or "").strip()
            if v:
                return v
        return None
    rows.sort(key=lambda r: (
        0 if (r[0].relation or "").lower() == "father" else 1,
        0 if r[1] else 1,
    ))
    g = rows[0][0]
    return f"{g.first_name} {g.last_name or ''}".strip() or None


async def _hall_ticket(db: AsyncSession, exam: Exam, student: Student) -> HallTicket:
    papers = await _papers(db, exam.id)
    # For a class-year exam the section comes from the student, not the exam.
    section_id = exam.section_id or student.section_id
    section = (await db.execute(
        select(Section).where(Section.id == section_id).limit(1)
    )).scalar_one_or_none() if section_id else None
    class_id = section.class_id if section else exam.class_id
    klass = (await db.execute(
        select(SchoolClass).where(SchoolClass.id == class_id).limit(1)
    )).scalar_one_or_none() if class_id else None
    return HallTicket(
        # Unique per (exam, student) and readable off the printed card.
        hall_ticket_no=f"{str(exam.id)[:8].upper()}-{student.admission_no}",
        exam=exam.name,
        exam_type=exam.exam_type,
        student_name=_name(student),
        guardian_name=await _guardian_name(db, student),
        photo_url=_photo(student),
        roll_no=student.roll_no,
        admission_no=student.admission_no,
        class_name=klass.name if klass else None,
        section=section.name if section else None,
        semester=exam.exam_term or "",
        exam_center=exam.hall_plan,
        instructions=exam.instructions or "",
        papers=[
            HallTicketPaper(
                subject=p.subject_name or "—", paper_date=p.paper_date,
                start_time=p.start_time, reporting_time=_reporting(p.start_time),
                end_time=p.end_time, room=p.room,
                max_marks=float(p.max_marks or 0),
            )
            for p in papers
        ],
    )


@router.get("/{exam_id}/hall-tickets", response_model=list[HallTicket])
async def hall_tickets(
    exam_id: str,
    principal: Principal = Depends(_staff_students),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[HallTicket]:
    """Admit cards for the whole section, for the office to print in one run.

    Staff only (``_staff_students``): this was LMS_READ, so any parent or
    student could download the whole cohort's cards. A teacher gets the
    candidates of the sections they teach, as on a mark sheet.
    """
    exam = await _exam_or_404(db, exam_id)
    roster = await _roster(db, exam)
    mine = await my_section_ids(principal, db)
    if mine is not None:
        roster = [s for s in roster if str(s.section_id) in mine]
    return [await _hall_ticket(db, exam, s) for s in roster]


@router.get("/{exam_id}/hall-ticket/mine", response_model=HallTicket)
async def my_hall_ticket(
    exam_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HallTicket:
    exam = await _exam_or_404(db, exam_id)
    student = (await db.execute(
        select(Student).where(Student.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none() if principal.user_id else None
    if student is None or not await sits_exam(db, exam, student):
        raise ForbiddenError("This exam was not set for your class.")
    if not schedule_visible(exam):
        raise AppError("The schedule for this exam hasn't been published yet.")
    return await _hall_ticket(db, exam, student)


# ---------------------------------------------------------------------------
# Grading schemes
# ---------------------------------------------------------------------------
scheme_router = APIRouter(prefix="/api/erp/grading-schemes", tags=["exams"])

# A grading scheme decides every grade the school prints, on every exam that
# uses it or falls back to the default. Writing one is the principal's (or the
# exam office's) set-up, not a teacher's: it was LMS_MANAGE, so any teacher
# could redraw the bands, or make their own scheme the school default.
_scheme_edit = require(Permission.ERP_MANAGE)


@scheme_router.get("", response_model=list[GradingSchemeOut])
async def list_schemes(
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[GradingSchemeOut]:
    rows = list((await db.execute(
        select(GradingScheme).order_by(GradingScheme.is_default.desc(), GradingScheme.name.asc())
    )).scalars())
    return [GradingSchemeOut.model_validate(_ser(r)) for r in rows]


def _check_bands(bands) -> list[dict]:
    """Bands must be sane: within 0-100, min ≤ max, and non-overlapping."""
    out = [b.model_dump() for b in bands]
    for b in out:
        if b["min_pct"] > b["max_pct"]:
            raise AppError(f"Grade {b['grade']}: the lower bound is above the upper bound.")
    ordered = sorted(out, key=lambda b: b["min_pct"])
    for a, b in zip(ordered, ordered[1:]):
        if b["min_pct"] <= a["max_pct"]:
            raise AppError(f"Grades {a['grade']} and {b['grade']} overlap.")
    return sorted(out, key=lambda b: -b["min_pct"])


async def _clear_default(db: AsyncSession, keep: str | None = None) -> None:
    for row in (await db.execute(
        select(GradingScheme).where(GradingScheme.is_default.is_(True))
    )).scalars():
        if keep is None or str(row.id) != keep:
            row.is_default = False


@scheme_router.post("", response_model=GradingSchemeOut, status_code=status.HTTP_201_CREATED)
async def create_scheme(
    body: GradingSchemeIn,
    principal: Principal = Depends(_scheme_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> GradingSchemeOut:
    bands = _check_bands(body.bands)
    # A school's FIRST scheme is its default, whether or not the toggle was
    # ticked. The box is off when the form opens, so a school that set up one
    # scheme and moved on had no default at all: every exam then fell back to
    # the built-in ladder, and the school's own bands graded nothing.
    is_default = body.is_default
    if not is_default:
        existing = (await db.execute(select(GradingScheme.id).limit(1))).scalar_one_or_none()
        is_default = existing is None
    if is_default:
        await _clear_default(db)
    row = await GradingSchemeRepository(db).create(
        school_id=active_school_id(principal), name=body.name,
        description=body.description, bands=bands,
        is_default=is_default, is_enabled=body.is_enabled,
    )
    await db.commit()
    return GradingSchemeOut.model_validate(_ser(row))


@scheme_router.patch("/{scheme_id}", response_model=GradingSchemeOut)
async def update_scheme(
    scheme_id: str,
    body: GradingSchemeUpdate,
    _: Principal = Depends(_scheme_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> GradingSchemeOut:
    repo = GradingSchemeRepository(db)
    row = await repo.get(scheme_id)
    if row is None:
        raise NotFoundError("Grading scheme not found")
    changes = body.model_dump(exclude_unset=True)
    if body.bands is not None:
        changes["bands"] = _check_bands(body.bands)
    if changes.get("is_default"):
        await _clear_default(db, keep=scheme_id)
    await repo.update(row, **changes)
    # BaseRepository.update skips None, so a false flag has to be set directly.
    if body.is_default is False:
        row.is_default = False
    if body.is_enabled is False:
        row.is_enabled = False
    await db.commit()
    return GradingSchemeOut.model_validate(_ser(row))


@scheme_router.delete("/{scheme_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_scheme(
    scheme_id: str,
    _: Principal = Depends(_scheme_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    repo = GradingSchemeRepository(db)
    row = await repo.get(scheme_id)
    if row is None:
        raise NotFoundError("Grading scheme not found")
    in_use = await db.scalar(
        select(func.count()).select_from(Exam).where(Exam.grading_scheme_id == row.id)
    )
    if in_use:
        raise AppError("This scheme is attached to an exam — detach it first.")
    await repo.delete(row)
    await db.commit()


@scheme_router.get("/default", response_model=GradingSchemeOut | None)
async def default_scheme(
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> GradingSchemeOut | None:
    row = (await db.execute(
        select(GradingScheme).where(GradingScheme.is_default.is_(True)).limit(1)
    )).scalar_one_or_none()
    return GradingSchemeOut.model_validate(_ser(row)) if row else None


__all__ = ["router", "scheme_router", "DEFAULT_BANDS", "_grade_for", "_check_bands", "_recompute", "schedule_visible"]

# Kept for callers that want the moment of publication stamped alongside the flag.
async def has_marks(db: AsyncSession, exam: Exam) -> bool:
    """Whether anything has actually been marked for this exam.

    Attendance alone does not count: taking the register writes a mark row per
    candidate before a single paper is scored, so the row's existence says the
    hall was called, not that there is a result. Publishing and the result sheet
    both hang off this distinction.
    """
    papers = await _papers(db, exam.id)
    if not papers:
        return False
    rows = (await db.execute(
        select(ExamMark).where(ExamMark.paper_id.in_([p.id for p in papers]))
    )).scalars()
    return any(_is_marked(m) for m in rows)


def stamp_published(exam: Exam) -> None:
    exam.result_status = "published"
    exam.published_at = datetime.now(timezone.utc)
    # Published results are final: the marks behind them lock with them.
    if exam.marks_locked_at is None:
        exam.marks_locked_at = exam.published_at
    # Marks out means the exam is public — a schedule still in draft would hide
    # the very result the family was just told about.
    if exam.schedule_published_at is None:
        exam.schedule_published_at = exam.published_at


def stamp_schedule_published(exam: Exam) -> None:
    exam.schedule_published_at = datetime.now(timezone.utc)

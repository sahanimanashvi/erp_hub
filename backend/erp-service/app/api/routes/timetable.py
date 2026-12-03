"""Timetable: period slots for a section, plus an auto-generator."""

from __future__ import annotations

import re
import uuid
from datetime import datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from skolar_common.exceptions import ConflictError, NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.models import SchoolClass, Section, Staff, Student, Subject, TimetableSlot
from app.repositories import TimetableRepository
from app.schemas import (
    TimetableGenerate,
    TimetableGenerateResult,
    TimetableSlotCreate,
    TimetableSlotOut,
    TimetableSlotUpdate,
    _period_runs_forwards,
)

router = APIRouter(prefix="/api/erp/timetable", tags=["timetable"])

_write = require(Permission.TIMETABLE_WRITE)
_read = require(Permission.ERP_READ)

# Grade-appropriate subject sets (matched by name against the school's subjects).
_PRIMARY = ["english", "hindi", "mathematics", "environmental studies", "general knowledge", "art education", "physical education", "computer science"]
_MIDDLE = ["english", "hindi", "mathematics", "science", "social science", "sanskrit", "computer science", "physical education", "art education"]
_SECONDARY = ["english", "hindi", "mathematics", "science", "social science", "computer science", "physical education"]
_SENIOR = ["english", "physics", "chemistry", "mathematics", "biology", "computer science", "physical education"]


def _grade_level(name: str, fallback: int) -> int:
    m = re.search(r"\d+", name or "")
    return int(m.group()) if m else fallback


def _subjects_for_level(level: int) -> list[str]:
    if 1 <= level <= 5:
        return _PRIMARY
    if 6 <= level <= 8:
        return _MIDDLE
    if 9 <= level <= 10:
        return _SECONDARY
    if 11 <= level <= 12:
        return _SENIOR
    return _MIDDLE


_DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def _uuid(value) -> uuid.UUID | None:
    if value is None or isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except ValueError:
        return None


async def _section_label(db: AsyncSession, section_id) -> str:
    section = await db.get(Section, section_id)
    cls = await db.get(SchoolClass, section.class_id) if section and section.class_id else None
    return f"{cls.name if cls else 'Class'} – Section {section.name if section else '?'}"


def _hhmm(t: time | None) -> str:
    return t.strftime("%H:%M") if t else "?"


#: One slot's position in a day: when it starts, when it ends, and its number.
Placed = tuple[time | None, time | None, int]


def _slot_clashes(a: Placed, b: Placed) -> bool:
    """Do two slots on the same day want the same moment?

    Compared on the clock whenever both sides carry one, because **a period
    number is not a time**. It is counted per section, and two sections number
    their day differently the moment they start at a different hour, run
    different period lengths, or break for lunch after a different period — in
    this school's own data period 2 starts at 10:00 in one section while period
    3 starts at 09:30 in another.

    Keying on the number therefore got it wrong in both directions at once: it
    called two unrelated periods a clash and refused a booking that was fine,
    and it waved through a teacher genuinely standing in two rooms at the same
    minute. Only the clock can answer the question being asked.

    Touching ends are not an overlap — a period ending at 10:00 and one
    starting at 10:00 are back-to-back, not simultaneous.

    The number is kept as the fallback for rows saved without times (the Add
    Slot form leaves both blank), where it is the only handle there is.
    """
    a_start, a_end, a_period = a
    b_start, b_end, b_period = b
    if a_start is None or a_end is None or b_start is None or b_end is None:
        return a_period == b_period
    return a_start < b_end and b_start < a_end


async def _assert_no_clash(
    db: AsyncSession, *, section_id, teacher_id, day_of_week: int, period_no: int,
    start_time: time | None = None, end_time: time | None = None, exclude_id=None,
) -> None:
    """Refuse a slot that would double-book a teacher, or fill a period this section
    already has.

    Two different questions, which is why there are two checks below:

    * Within ONE section, period numbers are the grid, and the unique
      constraint already covers (section, day, period) — so filling the same
      period twice is caught by the number.
    * ACROSS sections the number means nothing (see ``_slot_clashes``), so a
      teacher's double-booking is caught on the clock.

    The constraint never covered the second case, so a teacher booked in two
    sections at once slipped through and both classes were "taught" by someone
    who can only be in one room. Checked here for both create and update so the
    error names the other section and the time, which is what the person fixing
    the clash needs to know.
    """
    sec = _uuid(section_id)
    day = _DAY_NAMES[day_of_week] if 0 <= day_of_week < len(_DAY_NAMES) else f"day {day_of_week}"
    stmt = select(TimetableSlot).where(
        TimetableSlot.section_id == sec,
        TimetableSlot.day_of_week == day_of_week,
        TimetableSlot.period_no == period_no,
    )
    if exclude_id is not None:
        stmt = stmt.where(TimetableSlot.id != exclude_id)
    dup = (await db.execute(stmt.limit(1))).scalar_one_or_none()
    if dup is not None:
        raise ConflictError(
            f"{day} period {period_no} is already scheduled for this section — remove or edit that slot first",
            details={"conflict": "period", "slot_id": str(dup.id)},
        )
    tid = _uuid(teacher_id)
    if tid is None:
        return
    # Every period this teacher already has that day, in the school's other
    # sections. One teacher, one day: a handful of rows, which are compared in
    # Python because the overlap test falls back to the period number and that
    # is not one SQL predicate.
    stmt = select(TimetableSlot).where(
        TimetableSlot.teacher_id == tid,
        TimetableSlot.day_of_week == day_of_week,
        TimetableSlot.section_id != sec,
        # A break is not a lesson: no one is double-booked by two lunch rows.
        TimetableSlot.is_break.is_(False),
    )
    if exclude_id is not None:
        stmt = stmt.where(TimetableSlot.id != exclude_id)
    mine: Placed = (start_time, end_time, period_no)
    clash = next(
        (
            r
            for r in (await db.execute(stmt)).scalars()
            if _slot_clashes(mine, (r.start_time, r.end_time, r.period_no))
        ),
        None,
    )
    if clash is None:
        return
    teacher = await db.get(Staff, tid)
    name = f"{teacher.first_name} {teacher.last_name or ''}".strip() if teacher else "This teacher"
    other = await _section_label(db, clash.section_id)
    # Name the clock time when there is one: "period 3" is ambiguous across
    # sections, and the time is what makes the clash obvious to the office.
    when = (
        f"{_hhmm(clash.start_time)}-{_hhmm(clash.end_time)}"
        if clash.start_time and clash.end_time
        else f"period {clash.period_no}"
    )
    raise ConflictError(
        f"Teacher clash: {name} is already teaching {other} on {day} at {when}",
        details={
            "conflict": "teacher", "section_id": str(clash.section_id),
            "slot_id": str(clash.id), "section": other,
            "start_time": clash.start_time.isoformat() if clash.start_time else None,
            "end_time": clash.end_time.isoformat() if clash.end_time else None,
        },
    )


@router.post("", response_model=TimetableSlotOut, status_code=status.HTTP_201_CREATED)
async def create_slot(
    body: TimetableSlotCreate,
    principal: Principal = Depends(_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TimetableSlotOut:
    await _assert_no_clash(
        db, section_id=body.section_id, teacher_id=body.teacher_id,
        day_of_week=body.day_of_week, period_no=body.period_no,
        start_time=body.start_time, end_time=body.end_time,
    )
    row = await TimetableRepository(db).create(
        school_id=active_school_id(principal), **body.model_dump()
    )
    return TimetableSlotOut.model_validate(_ser(row))


@router.patch("/{slot_id}", response_model=TimetableSlotOut)
async def update_slot(
    slot_id: str,
    body: TimetableSlotUpdate,
    principal: Principal = Depends(_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TimetableSlotOut:
    repo = TimetableRepository(db)
    row = await repo.get(slot_id)
    if row is None:
        raise NotFoundError("Timetable slot not found")
    # Applied directly, not via repo.update(): the shared helper skips None, so a
    # nullable column could never be CLEARED — unassigning a slot's teacher or
    # removing its times kept the old value and the edit appeared to save while
    # changing nothing. `exclude_unset` limits this to keys the client sent, so an
    # explicit null means "clear it" and an omitted key means "leave it alone".
    patch = body.model_dump(exclude_unset=True)
    # The schema can only compare the two hours when an edit sends both. Moving
    # one of them alone has to be compared with the one already stored, or
    # dragging End back to 09:00 on a 10:00 period slips through.
    if "start_time" in patch or "end_time" in patch:
        try:
            _period_runs_forwards(
                patch.get("start_time", row.start_time),
                patch.get("end_time", row.end_time),
            )
        except ValueError as exc:  # the schemas' rule, in this layer's words
            raise ValidationError(str(exc)) from exc
    # Re-checked when anything that decides WHERE the slot sits moves, the
    # times included: dragging a period to 09:30 can land it on top of another
    # section without its teacher, day or number changing at all.
    if any(k in patch for k in ("teacher_id", "day_of_week", "period_no", "start_time", "end_time")):
        await _assert_no_clash(
            db, section_id=row.section_id,
            teacher_id=patch.get("teacher_id", row.teacher_id),
            day_of_week=patch.get("day_of_week", row.day_of_week),
            period_no=patch.get("period_no", row.period_no),
            start_time=patch.get("start_time", row.start_time),
            end_time=patch.get("end_time", row.end_time),
            exclude_id=row.id,
        )
    for field, value in patch.items():
        setattr(row, field, value)
    await db.flush()
    await db.refresh(row)
    return TimetableSlotOut.model_validate(_ser(row))


@router.delete("/{slot_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_slot(
    slot_id: str,
    principal: Principal = Depends(_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    repo = TimetableRepository(db)
    row = await repo.get(slot_id)
    if row is None:
        raise NotFoundError("Timetable slot not found")
    await repo.delete(row)


@router.post("/generate", response_model=TimetableGenerateResult, status_code=status.HTTP_201_CREATED)
async def generate_timetable(
    body: TimetableGenerate,
    principal: Principal = Depends(_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TimetableGenerateResult:
    """Auto-build a weekly timetable for a section from the school's subjects.

    Picks grade-appropriate subjects, distributes them evenly across the week
    (no back-to-back repeats), and assigns teachers round-robin while avoiding
    clashes with the same teacher's slots in other sections.
    """
    school_id = active_school_id(principal)

    section = await db.get(Section, body.section_id)
    if section is None:
        raise NotFoundError("Section not found")
    cls = await db.get(SchoolClass, section.class_id) if section.class_id else None
    level = _grade_level(cls.name, cls.level) if cls else 0

    all_subjects = list((await db.execute(select(Subject))).scalars())
    if not all_subjects:
        raise HTTPException(status_code=400, detail="Add subjects (Classes & Subjects) before generating a timetable")

    # What this class is actually taught.
    #
    # This used to read every Subject row in the school and keep the ones whose
    # NAME matched a hard-coded list for the grade. A subject belongs to one
    # class (subjects.class_id), so "English" exists once per class: the name
    # match kept all three of them and built a week of English, English,
    # English — while EVS, which the hard-coded list has never heard of, was
    # dropped although the school had filed it. The count the screen reported
    # ("6 subjects") was the duplicates, not the syllabus.
    #
    # The school's own filing wins. Only a class that has been given no
    # subjects of its own falls back — first to any the school left unscoped,
    # and last to the grade guess, so a school that never scoped anything
    # behaves as it did before.
    own = [s for s in all_subjects if cls and s.class_id and s.class_id == cls.id]
    unscoped = [s for s in all_subjects if s.class_id is None]
    if own:
        chosen = own
    elif unscoped:
        # School-wide subjects are every subject taught anywhere (Accountancy
        # alongside Class 3's EVS). When the school has assigned teachers to
        # this section, those subjects are the section's own; the rest of the
        # school-wide list would only fill the week with periods nobody teaches.
        assigned_here = {str(x) for x in (await db.execute(text(
            "SELECT DISTINCT subject_id FROM teaching_assignments WHERE section_id = :s AND to_date IS NULL"
        ), {"s": str(section.id)})).scalars()}
        chosen = [s for s in unscoped if str(s.id) in assigned_here] or unscoped
    else:
        wanted = set(_subjects_for_level(level))
        chosen = [s for s in all_subjects if s.name.strip().lower() in wanted] or all_subjects

    # One period of a subject is one subject, however many rows carry the name.
    seen: set[str] = set()
    chosen = [s for s in chosen if not (s.name.strip().lower() in seen or seen.add(s.name.strip().lower()))]
    chosen.sort(key=lambda s: (s.sort_order, s.name))

    teachers = list((await db.execute(select(Staff).where(Staff.status == "active"))).scalars())

    # When each teacher is already standing in another room.
    #
    # This was a set of (teacher, day, period_no), which cannot answer the
    # question: the period number belongs to the section that counted it, so a
    # section starting at 08:00 and one starting at 09:00 collide all morning
    # without ever sharing a number. Held per (teacher, day) as the actual
    # intervals, and tested on the clock by `_slot_clashes`.
    busy: dict[tuple[str, int], list[Placed]] = {}
    for other in (await db.execute(select(TimetableSlot).where(
        TimetableSlot.section_id != body.section_id,
        TimetableSlot.teacher_id.is_not(None),
        TimetableSlot.is_break.is_(False),
    ))).scalars():
        busy.setdefault((str(other.teacher_id), other.day_of_week), []).append(
            (other.start_time, other.end_time, other.period_no)
        )

    if body.overwrite:
        await db.execute(delete(TimetableSlot).where(TimetableSlot.section_id == body.section_id))

    # Data-driven teacher matching: use each teacher's own subject + class expertise
    # (captured on the staff profile by the Add Teacher form) so every subject is
    # taught by a teacher who actually teaches it — preferring one assigned to THIS
    # class. Only when no qualified teacher is free do we fall back to anyone.
    def _plist(staff: Staff, key: str) -> set[str]:
        v = (staff.profile or {}).get(key)
        return {str(x).strip().lower() for x in v} if isinstance(v, list) else set()

    class_lc = cls.name.strip().lower() if cls else ""
    section_lc = (section.name or "").strip().lower()

    # Teaching assignments: who the school has assigned to each subject of each
    # section (routes/teaching.py). The generator used to read the subject
    # mapping's class, section and subject NAMES and match them lower-cased, so
    # renaming a class or subject silently unplaced every teacher.
    here: dict[str, dict[str, str]] = {}      # subject_id -> {staff_id: role}, this section
    in_class: dict[str, set[str]] = {}        # subject_id -> staff assigned to it in sibling sections
    assigned_staff: set[str] = set()
    for row in (await db.execute(text(
        "SELECT ta.section_id, ta.subject_id, ta.staff_id, ta.role, sec.class_id "
        "  FROM teaching_assignments ta JOIN sections sec ON sec.id = ta.section_id "
        " WHERE ta.to_date IS NULL"
    ))).all():
        assigned_staff.add(str(row.staff_id))
        if str(row.section_id) == str(section.id):
            here.setdefault(str(row.subject_id), {})[str(row.staff_id)] = row.role
        elif cls is not None and str(row.class_id) == str(cls.id):
            in_class.setdefault(str(row.subject_id), set()).add(str(row.staff_id))

    # Has the school told us who teaches what, in either place?
    mapped_teachers = sum(
        1 for t in teachers if _plist(t, "subjects") or str(t.id) in assigned_staff
    )

    def _rank(t: Staff, subject: Subject) -> int | None:
        """How well this teacher fits this subject here. Lower is better.

        0 — the subject teacher assigned for THIS section
        1 — a co-teacher or lab teacher of it in this section
        2 — assigned to this subject in another section of the class
        3 — her own profile says she teaches this subject and this class
        4 — her profile says she teaches the subject, and nothing about the class
        None — nothing says she teaches it, so she is not a candidate
        """
        sid, tid = str(subject.id), str(t.id)
        role = here.get(sid, {}).get(tid)
        if role is not None:
            return 0 if role == "primary" else 1
        if tid in in_class.get(sid, ()):
            return 2
        sname = subject.name.strip().lower()
        if sname in _plist(t, "subjects"):
            return 3 if class_lc and class_lc in _plist(t, "classes") else 4
        return None

    # Ranked once per subject: the class and section do not change mid-run.
    experts: dict = {}
    _rank_of: dict = {}
    for s in chosen:
        ranked = [(r, t) for t in teachers if (r := _rank(t, s)) is not None]
        ranked.sort(key=lambda rt: rt[0])
        experts[s.id] = [t for _r, t in ranked]
        _rank_of[s.id] = {t.id: r for r, t in ranked}

    load: dict = {t.id: 0 for t in teachers}   # spread the teaching load evenly

    has_lunch = 0 < body.lunch_after < body.periods_per_day and body.lunch_minutes > 0

    created = 0
    matched = 0     # slots assigned to a teacher who actually teaches that subject
    unstaffed = 0   # teaching periods left with nobody, for the school to fill
    class_matched = 0   # …and of those, the teacher assigned to it in THIS section
    si = 0
    for day in range(body.days):
        last_subj = None
        period_no = 0          # sequential row index (teaching + lunch)
        clock = datetime(2000, 1, 1, body.start_hour, 0)
        for taught in range(1, body.periods_per_day + 1):
            subj = chosen[si % len(chosen)]
            si += 1
            if len(chosen) > 1 and subj.id == last_subj:
                subj = chosen[si % len(chosen)]
                si += 1
            last_subj = subj.id

            period_no += 1
            # The slot's own clock time, settled before anyone is chosen for
            # it: whether a teacher is free is a question about this time, and
            # it used to be asked about this period's number instead.
            st = clock.time()
            clock += timedelta(minutes=body.period_minutes)
            en = clock.time()
            mine: Placed = (st, en, period_no)

            teacher_id = None
            if teachers:
                skilled = experts.get(subj.id) or []
                skilled_ids = {t.id for t in skilled}
                # Who may take this period.
                #
                # It used to be "a teacher of this subject, else ANYONE free",
                # which staffs every period and quietly puts the maths teacher
                # in front of a Hindi class — and that booking is not cosmetic:
                # it becomes her own timetable, the period she is marked against
                # in attendance, and the subject she is offered for homework. A
                # school that has said who teaches what is owed the truth
                # instead, so nobody is placed where the school has not put
                # them, and the periods left over are counted and reported.
                #
                # A school that has mapped nobody is a different case: there is
                # nothing to be faithful to, and a week of empty periods helps
                # no one, so the load is spread as before and the result says so.
                pool = skilled if mapped_teachers else teachers
                fit = _rank_of.get(subj.id, {})
                # Best fit first — the school's own mapping for this class and
                # section, then this class, then her profile — and within a fit,
                # whoever has the fewest periods so far.
                for t in sorted(pool, key=lambda t: (fit.get(t.id, 9), load[t.id])):
                    if any(_slot_clashes(mine, b) for b in busy.get((str(t.id), day), ())):
                        continue
                    teacher_id = t.id
                    busy.setdefault((str(t.id), day), []).append(mine)
                    load[t.id] += 1
                    if t.id in skilled_ids:
                        matched += 1
                    if fit.get(t.id, 9) <= 1:
                        class_matched += 1
                    break
            if teacher_id is None:
                unstaffed += 1

            db.add(TimetableSlot(
                school_id=school_id, section_id=body.section_id, subject_id=subj.id,
                teacher_id=teacher_id, day_of_week=day, period_no=period_no,
                start_time=st, end_time=en,
            ))
            created += 1

            # Insert the lunch break after `lunch_after` teaching periods.
            if has_lunch and taught == body.lunch_after:
                period_no += 1
                st = clock.time()
                clock += timedelta(minutes=body.lunch_minutes)
                db.add(TimetableSlot(
                    school_id=school_id, section_id=body.section_id, subject_id=None,
                    teacher_id=None, day_of_week=day, period_no=period_no,
                    start_time=st, end_time=clock.time(), is_break=True, label="Lunch",
                ))

    await db.commit()
    return TimetableGenerateResult(
        created=created, days=body.days, periods_per_day=body.periods_per_day,
        subjects_used=len(chosen), teachers_used=len(teachers), expert_matched=matched,
        unstaffed=unstaffed, mapped_teachers=mapped_teachers,
        class_matched=class_matched,
    )


@router.get("/mine")
async def my_timetable(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The logged-in student's OWN class timetable — self-service (only ever their own
    section), enriched with subject + teacher names so the student portal can render it
    without broad academic-read access."""
    if principal.user_id is None:
        return []
    student = (await db.execute(
        select(Student).where(Student.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none()
    if student is None or student.section_id is None:
        return []
    slots = list((await db.execute(
        select(TimetableSlot).where(TimetableSlot.section_id == student.section_id)
        .order_by(TimetableSlot.day_of_week, TimetableSlot.period_no)
    )).scalars())
    subjects = {s.id: s.name for s in (await db.execute(select(Subject))).scalars()}
    teachers = {t.id: f"{t.first_name} {t.last_name or ''}".strip() for t in (await db.execute(select(Staff))).scalars()}
    section = await db.get(Section, student.section_id)
    cls = await db.get(SchoolClass, section.class_id) if section and section.class_id else None
    label = f"{cls.name if cls else ''} {section.name if section else ''}".strip()
    return [{
        "day_of_week": s.day_of_week, "period_no": s.period_no,
        "start_time": s.start_time.isoformat() if s.start_time else None,
        "end_time": s.end_time.isoformat() if s.end_time else None,
        "subject": subjects.get(s.subject_id) if s.subject_id else None,
        "teacher": teachers.get(s.teacher_id) if s.teacher_id else None,
        "is_break": s.is_break, "label": s.label, "section": label,
    } for s in slots]


@router.get("", response_model=Page[TimetableSlotOut])
async def list_slots(
    pg: PaginationParams = Depends(),
    section_id: str | None = None,
    teacher_id: str | None = None,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[TimetableSlotOut]:
    # Filter by section (a class's timetable) or by teacher (the Staff-portal
    # view: every period this teacher teaches, across all their sections).
    filters: dict = {}
    if section_id:
        filters["section_id"] = section_id
    if teacher_id:
        filters["teacher_id"] = teacher_id
    rows, total = await TimetableRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset,
        order_by=(TimetableSlot.day_of_week, TimetableSlot.period_no), **filters,
    )
    return Page.create([TimetableSlotOut.model_validate(_ser(r)) for r in rows],
                       total=total, params=pg)

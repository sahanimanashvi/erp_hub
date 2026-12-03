"""What of the shared content bank this school, and this caller, may see.

The bank (content-service, /api/content/library) is keyed on board, class and
subject — ``cbse.10.math``. A school's own records are keyed on none of those:
its subjects are free text per class ("Maths", "Mathematics", "गणित") and until
now nothing on a school said which board it teaches. Two columns close that gap
(``schools.board``, ``subjects.content_offering`` / ``content_subject``), and
this is where the portals read them.

Why it lives in the ERP and not in content-service: resolving *which* class the
caller is in is school data, and the bank deliberately holds none. So the ERP
answers "who is this and what do they study", and the portal then asks the bank
for the syllabus and the notes. The bank never learns who asked.

An unmapped subject is not an error. It simply has no ``offering``, the portal
shows nothing extra for it, and the school carries on exactly as before.

``GET ""`` is on the student's and the teacher's path and never calls the bank.
``GET /suggestions`` and the writes do, and degrade on their own (content_bank).
"""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal, Role
from skolar_common.teacher_scope import is_teacher, my_staff_id
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import content_bank
from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.teaching import class_subjects
from app.models import SchoolClass, Section, Student, Subject

router = APIRouter(prefix="/api/erp/content-context", tags=["content context"])

# Setting the board or a subject's mapping is a school-admin act, not a
# teacher's: it decides what every class in the school is shown.
_ADMIN = Depends(require(Permission.ERP_MANAGE))

_OFFERING = r"^([a-z0-9-]+\.[0-9]{1,2}\.[a-z0-9-]+)?$"

# The grade a class name states. SchoolClass.level is NOT the grade: it is a
# display sequence ("Class Sequence" in Academics), so a school with three
# pre-primary years has Class 1 at level 4 and Class 10 at level 13. Feeding
# that to the bank would hand Class 1 the Class 4 syllabus with no error
# anywhere, so the name is read first and `level` is only a fallback for a name
# that carries no number at all.
_GRADE = re.compile(r"^(?:class|grade|std\.?|standard)?\s*(\d{1,2})(?:st|nd|rd|th)?\s*$", re.I)
_ROMAN = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6,
          "vii": 7, "viii": 8, "ix": 9, "x": 10, "xi": 11, "xii": 12}
# Named classes below class 1. They carry no number, so without this the
# fallback below would read their place in the sequence as a grade and hand
# "Pre-Primary" (level 2) the Class 2 syllabus.
_PRE_PRIMARY = re.compile(
    r"nursery|lkg|ukg|\bkg\b|pre.?(?:primary|school|nursery)|play|prep|montessori|toddler|creche",
    re.I)


def class_level(cls: SchoolClass) -> int | None:
    """The academic grade 1-12 a class is, or None when it cannot be told.

    None is the right answer for Nursery, LKG, UKG and "B.Com Year 1": the bank
    starts at class 1, and a guess here is a wrong syllabus rather than a
    missing one.
    """
    name = (cls.name or "").strip()
    if _PRE_PRIMARY.search(name):
        return None
    found = _GRADE.match(name)
    if found:
        level = int(found.group(1))
        return level if 1 <= level <= 12 else None
    roman = _ROMAN.get(re.sub(r"^(?:class|grade|std\.?|standard)\s*", "", name, flags=re.I).lower())
    if roman:
        return roman
    # Only now fall back, and only for a name with no number of its own to
    # contradict it.
    if not re.search(r"\d", name) and cls.level and 1 <= cls.level <= 12:
        return cls.level
    return None


def offering_of(subject: Subject, *, board: str | None, level: int | None) -> str | None:
    """The bank offering a school subject is, for the class being asked about.

    A per-class subject carries the whole code. A school-wide one carries only
    the bank subject, because the one row is shared by every class that teaches
    it, and the class comes from the caller's question.
    """
    if subject.content_offering:
        return subject.content_offering
    if subject.content_subject and board and level:
        return f"{board}.{level}.{subject.content_subject}"
    return None


class BoardIn(BaseModel):
    # A content.boards code ("cbse", "cisce", "mh-sb"), or empty to unset.
    board: str = Field(default="", max_length=32, pattern=r"^[a-z0-9-]*$")


class OfferingIn(BaseModel):
    # "cbse.10.math", or empty to unmap the subject.
    offering: str = Field(default="", max_length=64, pattern=_OFFERING)
    # For a school-wide subject, the bank subject code alone ("math").
    subject: str = Field(default="", max_length=32, pattern=r"^[a-z0-9-]*$")


class BulkMapping(BaseModel):
    subject_id: str = Field(max_length=64)
    offering: str = Field(default="", max_length=64, pattern=_OFFERING)
    subject: str = Field(default="", max_length=32, pattern=r"^[a-z0-9-]*$")


class BulkOfferingIn(BaseModel):
    mappings: list[BulkMapping] = Field(min_length=1, max_length=400)


async def _board(db: AsyncSession, school_id: str) -> str | None:
    row = (await db.execute(
        text("SELECT board FROM schools WHERE id = CAST(:s AS uuid)"), {"s": school_id})).first()
    return (row.board or None) if row else None


async def _student_class(db: AsyncSession, principal: Principal) -> str | None:
    """The class id of the student behind this token, through their section."""
    student = (await db.execute(
        select(Student).where(Student.user_id == principal.user_id).limit(1))).scalar_one_or_none()
    if student is None or student.section_id is None:
        return None
    section = (await db.execute(
        select(Section).where(Section.id == student.section_id).limit(1))).scalar_one_or_none()
    return str(section.class_id) if section and section.class_id else None


# The subjects a teacher is recorded as teaching, and where. Assignments and
# timetable slots both carry a subject and schools fill in one or the other, so
# scoping to assignments alone would empty the library for any school that
# timetabled without filling the grid — what teacher_scope exists to avoid.
_MY_SUBJECTS = text("""
    SELECT src.section_id, src.subject_id, min(src.via) AS via
      FROM (
            SELECT section_id, subject_id, 'assignment' AS via
              FROM teaching_assignments
             WHERE staff_id = CAST(:s AS uuid) AND to_date IS NULL AND subject_id IS NOT NULL
            UNION ALL
            SELECT section_id, subject_id, 'timetable'
              FROM timetable_slots
             WHERE teacher_id = CAST(:s AS uuid) AND subject_id IS NOT NULL
           ) src
     GROUP BY src.section_id, src.subject_id
""")


async def _teacher_scope(db: AsyncSession, principal: Principal) -> dict | None:
    """Which (section, subject) pairs this teacher teaches, plus their form sections.

    None means no restriction (principal, office staff, superadmin). A teacher
    who teaches nothing gets empty sets, which is not the same thing.
    """
    if not is_teacher(principal):
        return None
    staff_id = await my_staff_id(principal, db)
    if not staff_id:
        return {"pairs": {}, "form_sections": set()}
    rows = (await db.execute(_MY_SUBJECTS, {"s": staff_id})).all()
    pairs: dict[str, dict[str, str]] = {}
    for r in rows:
        pairs.setdefault(str(r.section_id), {})[str(r.subject_id)] = r.via
    # A form tutor who holds no period in their own section would otherwise see
    # nothing for it. A fallback only where they have no subject of their own
    # there — a blanket union would hand a Science teacher who class-teaches 6A
    # every subject of 6A, which is the over-broad behaviour this replaces.
    form = (await db.execute(text(
        "SELECT id FROM sections WHERE class_teacher_id = CAST(:s AS uuid)"), {"s": staff_id})).all()
    return {"pairs": pairs, "form_sections": {str(r.id) for r in form} - set(pairs)}


@router.get("")
async def my_context(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """The board, the caller's classes, and which bank subject each subject is.

    A student gets the one class they are in; a teacher the subjects they are
    recorded as teaching, in the classes they teach them; a principal every
    class in the school with all of its subjects.
    """
    school_id = active_school_id(principal)
    board = await _board(db, school_id)
    scope = await _teacher_scope(db, principal)

    # Which classes are in view.
    limit_to: list[str] | None = None
    sections_of: dict[str, list] = {}
    if principal.role is Role.STUDENT:
        one = await _student_class(db, principal)
        limit_to = [one] if one else []
    elif scope is not None:
        sections = set(scope["pairs"]) | scope["form_sections"]
        if not sections:
            return {"board": board, "classes": []}
        rows = (await db.execute(select(Section.id, Section.class_id)
                                 .where(Section.id.in_(sections)))).all()
        for r in rows:
            if r.class_id:
                sections_of.setdefault(str(r.class_id), []).append(str(r.id))
        limit_to = list(sections_of)

    q = select(SchoolClass).order_by(SchoolClass.level, SchoolClass.name)
    if limit_to is not None:
        if not limit_to:
            return {"board": board, "classes": []}
        q = q.where(SchoolClass.id.in_(limit_to))
    classes = (await db.execute(q)).scalars().all()

    # Section names, for the "Class 6 · A · Science" a staff page shows.
    names = {str(r.id): r.name for r in (await db.execute(
        select(Section.id, Section.name).where(Section.class_id.in_([c.id for c in classes])))).all()
    } if classes else {}

    out = []
    for cls in classes:
        level = class_level(cls)
        # class_subjects is the school's own rule: a class's own subjects, else
        # the school-wide ones. Using it here is what finally shows a
        # school-wide subject to the portals at all.
        subjects = await class_subjects(db, cls)
        rows = []
        for subject in subjects:
            entry = {
                "id": str(subject.id), "name": subject.name, "code": subject.code,
                "offering": offering_of(subject, board=board, level=level),
            }
            if scope is not None:
                taught = [sid for sid in sections_of.get(str(cls.id), [])
                          if str(subject.id) in scope["pairs"].get(sid, {})]
                # A form tutor gets their section's subjects too, but only the
                # ones the bank actually has something for: this endpoint is
                # "what of the bank you may see", and listing a pre-primary
                # class's seventeen unmappable subjects is noise, not an answer.
                form = [sid for sid in sections_of.get(str(cls.id), [])
                        if sid in scope["form_sections"]] if entry["offering"] else []
                mine = taught or form
                if not mine:
                    continue
                entry["sections"] = [{"id": sid, "name": names.get(sid, "")} for sid in sorted(mine)]
                entry["via"] = next(
                    (scope["pairs"][sid][str(subject.id)] for sid in mine
                     if str(subject.id) in scope["pairs"].get(sid, {})), "class_teacher")
            rows.append(entry)
        # A class a teacher turned out to teach nothing in is noise, not a class.
        if scope is not None and not rows:
            continue
        out.append({"id": str(cls.id), "name": cls.name, "level": cls.level,
                    "class_level": level, "subjects": rows})

    return {"board": board, "classes": out}


@router.get("/suggestions", dependencies=[_ADMIN])
async def suggestions(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """Every subject in the school, with the bank offering it probably is.

    Separate from ``GET ""`` on purpose: that one is on the student's path and
    must never depend on the bank being reachable, and this one is the admin's.
    """
    school_id = active_school_id(principal)
    board = await _board(db, school_id)
    classes = (await db.execute(
        select(SchoolClass).order_by(SchoolClass.level, SchoolClass.name))).scalars().all()
    all_subjects = (await db.execute(select(Subject).order_by(
        Subject.sort_order, Subject.name))).scalars().all()
    by_id = {str(s.id): s for s in all_subjects}

    # One ask per (class level, subject name) across the whole school. The key
    # is the index into this list — never a subject id; the bank holds no
    # school data and is not to be handed any.
    asks: list[dict] = []
    where: list[tuple[str, str | None]] = []   # (subject id, class id or None for school-wide)
    levels: dict[str, int | None] = {}
    for cls in classes:
        levels[str(cls.id)] = class_level(cls)
    for subject in all_subjects:
        if subject.class_id is not None:
            level = levels.get(str(subject.class_id))
            if level:
                asks.append({"key": str(len(asks)), "class_level": level, "name": subject.name})
                where.append((str(subject.id), str(subject.class_id)))
        else:
            # A school-wide subject is matched once, at any class the school has,
            # because only its subject code is stored.
            level = next((v for v in levels.values() if v), None)
            if level:
                asks.append({"key": str(len(asks)), "class_level": level, "name": subject.name})
                where.append((str(subject.id), None))

    matched = await content_bank.match_subjects(board=board or "", items=asks) if board and asks else None
    available = matched is not None
    by_subject: dict[str, dict] = {}
    if matched:
        for ask, (subject_id, _), result in zip(asks, where, matched["matches"]):
            by_subject[subject_id] = result

    # The same call tells us whether what is already stored still exists.
    stored = [s.content_offering for s in all_subjects if s.content_offering]
    status: dict[str, str] = {}
    if stored:
        try:
            status = await content_bank.offerings_status(stored)
        except content_bank.BankUnavailable:
            status = {}

    def _row(subject: Subject, level: int | None) -> dict:
        found = by_subject.get(str(subject.id)) or {}
        current = offering_of(subject, board=board, level=level)
        # A school-wide subject stores the bank subject alone, so whether the
        # one class we sampled happens to teach it says nothing. Reporting
        # "not offered for this class" there would be answering a question the
        # row never asked.
        reason = found.get("reason")
        if subject.class_id is None and found.get("subject") and reason == "not_offered":
            reason = None
        return {
            "id": str(subject.id), "name": subject.name, "code": subject.code,
            "offering": subject.content_offering, "subject": subject.content_subject,
            "resolved": current,
            "stale": bool(subject.content_offering
                          and status.get(subject.content_offering, "ok") != "ok"),
            "suggested": ({"offering": found.get("offering"), "subject": found.get("subject"),
                           "title": found.get("title"), "chapters": found.get("chapters"),
                           "confidence": found.get("confidence")}
                          if found.get("offering") or found.get("subject") else None),
            "reason": reason,
        }

    out_classes = []
    for cls in classes:
        level = levels[str(cls.id)]
        rows = [_row(by_id[sid], level) for sid, cid in where if cid == str(cls.id) and sid in by_id]
        out_classes.append({"id": str(cls.id), "name": cls.name, "level": cls.level,
                            "class_level": level, "subjects": rows})

    school_wide = [_row(s, None) for s in all_subjects if s.class_id is None]
    mapped = sum(1 for s in all_subjects if s.content_offering or s.content_subject)
    return {
        "board": board,
        "bank": {"available": available,
                 "reason": None if available else ("no_board" if not board else "unreachable"),
                 "board_known": bool(matched and matched.get("board"))},
        "counts": {"subjects": len(all_subjects), "mapped": mapped,
                   "suggested": sum(1 for v in by_subject.values()
                                    if v.get("offering") or v.get("subject"))},
        "classes": out_classes,
        "school_wide": school_wide,
    }


@router.put("/board", dependencies=[_ADMIN])
async def set_board(
    body: BoardIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """Set the board this school teaches — what connects it to the bank."""
    school_id = active_school_id(principal)
    await db.execute(
        text("UPDATE schools SET board = :b WHERE id = CAST(:s AS uuid)"),
        {"b": body.board or None, "s": school_id})
    await record_audit(db, school_id=school_id, actor_user_id=principal.user_id,
                       action="content.set_board", summary=f"Board set to {body.board or 'none'}")
    await db.commit()
    return {"board": body.board or None}


async def _validate(db: AsyncSession, wanted: list[tuple[Subject, str, str]],
                    *, board: str | None) -> list[dict]:
    """Problems with a set of (subject, offering, subject code) mappings; [] when fine.

    Shared by the single and the bulk write so the two can never disagree about
    what is allowed. Clearing a mapping is always allowed and never reaches here.
    """
    rejected: list[dict] = []
    codes = [offering for _, offering, _ in wanted if offering]
    status = await content_bank.offerings_status(codes) if codes else {}
    classes = {str(c.id): c for c in (await db.execute(select(SchoolClass))).scalars().all()}
    for subject, offering, code in wanted:
        sid = str(subject.id)
        if subject.class_id is None:
            # A school-wide subject carries the subject code alone; an offering
            # would name one class out of the many that share the row.
            if offering:
                rejected.append({"subject_id": sid, "reason": "school_wide",
                                 "detail": f"{subject.name} is set up for the whole school"})
            continue
        if not offering:
            rejected.append({"subject_id": sid, "reason": "offering_required",
                             "detail": f"{subject.name} belongs to a class"})
            continue
        board_code, level, _ = offering.split(".", 2)
        if board and board_code != board:
            rejected.append({"subject_id": sid, "reason": "board_mismatch", "detail": offering})
            continue
        cls = classes.get(str(subject.class_id))
        want = class_level(cls) if cls else None
        # Only when the grade is known: SchoolClass.level is a display sequence
        # and checking against it would reject correct mappings.
        if want and int(level) != want:
            rejected.append({"subject_id": sid, "reason": "class_mismatch",
                             "detail": f"{offering} on {cls.name}"})
            continue
        state = status.get(offering, "unknown")
        if state != "ok":
            rejected.append({"subject_id": sid,
                             "reason": "not_in_bank" if state == "unknown" else "no_chapters",
                             "detail": offering})
    return rejected


def _apply(subject: Subject, offering: str, code: str) -> None:
    subject.content_offering = offering or None
    subject.content_subject = code or None


@router.put("/subjects", dependencies=[_ADMIN])
async def map_subjects(
    body: BulkOfferingIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """Map many subjects at once — what the principal's screen saves.

    All or nothing. The screen built its list from a /suggestions response that
    already marked everything unmappable, so a rejection means it is stale, and
    a partial apply would leave nobody able to say what was saved.
    """
    school_id = active_school_id(principal)
    seen: set[str] = set()
    rejected: list[dict] = []
    for m in body.mappings:
        if m.subject_id in seen:
            rejected.append({"subject_id": m.subject_id, "reason": "duplicate_subject",
                             "detail": "listed twice"})
        seen.add(m.subject_id)

    found = (await db.execute(select(Subject).where(Subject.id.in_(seen)))).scalars().all()
    by_id = {str(s.id): s for s in found}
    for m in body.mappings:
        if m.subject_id not in by_id:
            rejected.append({"subject_id": m.subject_id, "reason": "no_such_subject", "detail": ""})

    board = await _board(db, school_id)
    # Clearing needs nothing checked, and must keep working with the bank down.
    wanted = [(by_id[m.subject_id], m.offering, m.subject) for m in body.mappings
              if m.subject_id in by_id and (m.offering or m.subject)]
    if not rejected and wanted:
        rejected = await _validate(db, wanted, board=board)
    if rejected:
        raise ValidationError(
            f"{len(rejected)} of those {len(body.mappings)} subjects couldn't be matched. "
            "Nothing was changed.", details={"rejected": rejected})

    cleared = 0
    for m in body.mappings:
        subject = by_id[m.subject_id]
        _apply(subject, m.offering, m.subject)
        cleared += 0 if (m.offering or m.subject) else 1
    await record_audit(db, school_id=school_id, actor_user_id=principal.user_id,
                       action="content.map_subjects",
                       summary=f"{len(body.mappings) - cleared} subjects mapped to {board or 'the bank'}")
    await db.commit()
    return {"mapped": len(body.mappings) - cleared, "unmapped": cleared, "board": board}


@router.put("/subjects/{subject_id}", dependencies=[_ADMIN])
async def map_subject(
    subject_id: str,
    body: OfferingIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """Say which bank subject one of this school's subjects is."""
    subject = (await db.execute(
        select(Subject).where(Subject.id == subject_id).limit(1))).scalar_one_or_none()
    if subject is None:
        raise NotFoundError("No such subject")
    if body.offering or body.subject:
        rejected = await _validate(db, [(subject, body.offering, body.subject)],
                                   board=await _board(db, active_school_id(principal)))
        if rejected:
            raise ValidationError(rejected[0]["detail"] or "That subject can't be mapped",
                                  details={"rejected": rejected})
    _apply(subject, body.offering, body.subject)
    await db.commit()
    return {"id": str(subject.id), "name": subject.name,
            "offering": subject.content_offering, "subject": subject.content_subject}

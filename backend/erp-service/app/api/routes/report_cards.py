"""Report-card publication.

A report card is a different document from the marks behind it: a school enters
marks paper by paper, releases the *results* exam by exam, and only then — once
the remarks are written and the term is closed — hands out the card itself. So
the card has its own release, per section and term, and this is where it lives.

The flag is one JSON document in ``school_settings`` (key ``report_card_publications``)
rather than a new table: it is a handful of booleans per section, and the
Result Management screens already keep remarks and co-scholastic grades the same
way. Staff read and set it; a student reads only their own section's, and a
guardian only their children's — neither may read the school-wide document.

The card itself is worked out here (``compute_section``), not in a browser: the
term's released exams that count towards the result (``exam_term`` and
``marks_include`` from Manage Exam), graded on the school's grading scheme, with
the co-scholastic grades and the term's remarks the office entered, attendance
over the session, and the subject teachers from teaching assignments. The
office preview, the family's copy and the issued document all read this one
computation, so they cannot disagree.

``POST /issue`` is where a card becomes a document (master spec §22). Each card is
issued through ``app.doc_issue`` against the school's report-card template, so a
school that edits its report card in Settings → Document Templates prints the
edit, every card gets a number and a verification code (§51), and a reprint is
the stored copy (§26).
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, status
from skolar_common.audit import record_audit
from skolar_common.doc_render import combine_documents
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope
from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import doc_issue
from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.exam_papers import DEFAULT_BANDS, _grade_for, _is_marked, _papers
from app.api.routes.teaching import section_teachers
from app.models import (
    AcademicYear,
    AttendanceRecord,
    Exam,
    ExamMark,
    GradingScheme,
    IssuedDocument,
    SchoolClass,
    Section,
    Student,
)
from app.repositories import SchoolSettingRepository
from app.schemas import (
    ReportCard,
    ReportCardArea,
    ReportCardIssueIn,
    ReportCardIssueItem,
    ReportCardIssueOut,
    ReportCardPublication,
    ReportCardPublicationIn,
    ReportCardPublications,
    ReportCardSubject,
    ReportCardSubjectLine,
    SectionReportCards,
)

router = APIRouter(prefix="/api/erp/report-cards", tags=["report-cards"])

SETTING_KEY = "report_card_publications"
# Entered on Result Management's own screens, keyed "<sectionId>::<term>".
NONSUBJECT_KEY = "nonsubject_results"
REMARKS_KEY = "report_card_remarks"
# The order Manage Non-Subject Result lists its areas in (NonSubjectResult.tsx);
# a JSONB document does not keep key order, so the card restores it.
NONSUBJECT_AREAS = ["Work Education", "Art Education", "Health & Physical Education",
                    "Discipline", "Attitude & Values"]

# Staff-only: the school-wide document names every section. Students and parents
# hold LMS_READ, so it cannot gate this — SUBMISSION_READ is principal/teacher.
_staff = require(Permission.SUBMISSION_READ)
_publish = require(Permission.GRADE_WRITE)


def _key(section_id: str, term: str) -> str:
    return f"{section_id}::{term}"


async def _doc(db: AsyncSession, key: str = SETTING_KEY) -> dict:
    rows, _total = await SchoolSettingRepository(db).list_paginated(limit=1, offset=0, key=key)
    return dict(rows[0].value or {}) if rows else {}


def _published(doc: dict) -> dict:
    got = doc.get("published")
    return dict(got) if isinstance(got, dict) else {}


def _rows(published: dict, *, only_section: str | None = None) -> list[ReportCardPublication]:
    out: list[ReportCardPublication] = []
    for k, v in published.items():
        section_id, _, term = k.partition("::")
        if only_section is not None and section_id != only_section:
            continue
        if not isinstance(v, dict):
            continue
        out.append(ReportCardPublication(
            section_id=section_id, term=term,
            published_at=str(v.get("at") or "") or None,
        ))
    out.sort(key=lambda r: (r.section_id, r.term))
    return out


@router.get("", response_model=ReportCardPublications)
async def list_publications(
    section_id: str | None = None,
    _: Principal = Depends(_staff),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ReportCardPublications:
    """Which section/term report cards the school has released."""
    return ReportCardPublications(items=_rows(_published(await _doc(db)), only_section=section_id))


@router.put("/{section_id}", response_model=ReportCardPublications)
async def set_publication(
    section_id: str,
    body: ReportCardPublicationIn,
    principal: Principal = Depends(_publish),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ReportCardPublications:
    """Release (or withdraw) one section's report cards for one term.

    A teacher releases their own sections' cards only: any teacher could
    publish or pull back the cards of every class in the school.
    """
    await assert_section_in_scope(section_id, principal, db)
    section = (await db.execute(
        text("SELECT id FROM sections WHERE id = :s LIMIT 1"), {"s": section_id}
    )).first()
    if section is None:
        raise NotFoundError("Section not found")

    repo = SchoolSettingRepository(db)
    rows, _total = await repo.list_paginated(limit=1, offset=0, key=SETTING_KEY)
    doc = dict(rows[0].value or {}) if rows else {}
    published = _published(doc)
    k = _key(section_id, body.term)
    if body.published:
        published[k] = {"at": datetime.now(timezone.utc).isoformat(), "by": str(principal.user_id or "")}
    else:
        published.pop(k, None)
    doc["published"] = published

    if rows:
        await repo.update(rows[0], value=doc, updated_by=principal.user_id)
    else:
        await repo.create(school_id=active_school_id(principal), key=SETTING_KEY,
                          value=doc, updated_by=principal.user_id)
    await db.commit()
    return ReportCardPublications(items=_rows(published, only_section=section_id))


@router.get("/mine", response_model=ReportCardPublications)
async def my_publications(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ReportCardPublications:
    """The logged-in student's own released report cards — nothing else's."""
    if principal.user_id is None:
        raise ForbiddenError("No student record is linked to this account.")
    row = (await db.execute(
        text("SELECT section_id FROM students WHERE user_id = :u LIMIT 1"),
        {"u": str(principal.user_id)},
    )).first()
    if row is None:
        raise ForbiddenError("No student record is linked to this account.")
    return ReportCardPublications(
        items=_rows(_published(await _doc(db)), only_section=str(row.section_id or "")),
    )


@router.get("/child/{child_id}", response_model=ReportCardPublications)
async def child_publications(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ReportCardPublications:
    """One guarded child's released report cards. 404 for anybody else's child."""
    if principal.user_id is None:
        raise NotFoundError("Child not found")
    try:
        cid = uuid.UUID(str(child_id))
    except ValueError:
        raise NotFoundError("Child not found")
    row = (await db.execute(text(
        "SELECT st.section_id FROM students st "
        "JOIN student_guardians sg ON sg.student_id = st.id "
        "JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE g.user_id = :u AND st.id = :c LIMIT 1"
    ), {"u": str(principal.user_id), "c": str(cid)})).first()
    if row is None:
        raise NotFoundError("Child not found")
    return ReportCardPublications(
        items=_rows(_published(await _doc(db)), only_section=str(row.section_id or "")),
    )



# ---------------------------------------------------------------------------
# The card, worked out
# ---------------------------------------------------------------------------
def _r(n: float, places: int = 2) -> float:
    return round(n + 0.0, places)


def _full_name(s: Student) -> str:
    return f"{s.first_name} {s.last_name or ''}".strip()


async def _term_exams(db: AsyncSession, sec: Section, term: str) -> list[Exam]:
    """The term's exams that count towards the result, for this section.

    Set for the section itself or for its whole class; practice exams
    (``marks_include`` off) are recorded but never on a card.
    """
    return list((await db.execute(
        select(Exam).where(
            Exam.exam_term == term,
            Exam.is_enabled.is_(True),
            Exam.marks_include.is_(True),
            or_(Exam.section_id == sec.id, Exam.section_id.is_(None) & (Exam.class_id == sec.class_id)),
        ).order_by(Exam.start_date.asc().nulls_last(), Exam.name.asc())
    )).scalars())


async def _scheme(db: AsyncSession, exams: list[Exam]) -> tuple[str | None, list[dict]]:
    """The grading scheme a term's card is graded on.

    The exams' own scheme when they all share one, else the school's default,
    else the built-in ladder the marks screens fall back to as well.
    """
    ids = {e.grading_scheme_id for e in exams}
    scheme = None
    if len(ids) == 1 and None not in ids:
        scheme = (await db.execute(
            select(GradingScheme).where(GradingScheme.id == next(iter(ids)))
        )).scalar_one_or_none()
    if scheme is None:
        scheme = (await db.execute(
            select(GradingScheme)
            .where(GradingScheme.is_default.is_(True), GradingScheme.is_enabled.is_(True))
            .limit(1)
        )).scalar_one_or_none()
    if scheme is not None and scheme.bands:
        return scheme.name, list(scheme.bands)
    return None, DEFAULT_BANDS


async def _attendance(db: AsyncSession, cls: SchoolClass, student_ids: list) -> dict[str, tuple[int, int]]:
    """Days present (present or late) and days marked, over the class's session to today."""
    if not student_ids:
        return {}
    year = (await db.execute(
        select(AcademicYear).where(AcademicYear.id == cls.academic_year_id)
    )).scalar_one_or_none() if cls.academic_year_id else None
    stmt = select(AttendanceRecord.person_id, AttendanceRecord.status).where(
        AttendanceRecord.person_type == "student",
        AttendanceRecord.person_id.in_(student_ids),
        AttendanceRecord.date <= date.today(),
    )
    if year is not None and year.start_date:
        stmt = stmt.where(AttendanceRecord.date >= year.start_date)
    if year is not None and year.end_date:
        stmt = stmt.where(AttendanceRecord.date <= year.end_date)
    out: dict[str, list[int]] = {}
    for pid, st in (await db.execute(stmt)).all():
        acc = out.setdefault(str(pid), [0, 0])
        acc[1] += 1
        if st != "absent":
            acc[0] += 1
    return {k: (v[0], v[1]) for k, v in out.items()}


def _group(doc: dict, field: str, section_id: str, term: str) -> dict:
    """One section-and-term group of a Result Management settings document."""
    groups = doc.get(field)
    got = groups.get(f"{section_id}::{term}") if isinstance(groups, dict) else None
    return got if isinstance(got, dict) else {}


async def compute_section(
    db: AsyncSession, section_id: str, term: str, exam_types: set[str] | None = None,
) -> SectionReportCards:
    """Every student's card in one section for one term.

    Only exams whose results are published reach a card; the others are named in
    ``held_back`` so the office can see why a mark it entered is missing. Per
    subject, the marks of every counted exam are added up (a paper still waiting
    to be marked adds nothing, an absentee scores nothing out of its maximum), and
    the subject passes when it reaches the papers' combined pass marks.

    ``exam_types`` narrows that to the kinds of exam the office asked for -
    "Include exams" on the Report Cards page (EXM-104). None means every kind,
    which is what the family's own copy always uses.
    """
    try:
        sid = uuid.UUID(str(section_id))
    except ValueError:
        raise NotFoundError("Section not found")
    sec = (await db.execute(select(Section).where(Section.id == sid))).scalar_one_or_none()
    if sec is None:
        raise NotFoundError("Section not found")
    cls = (await db.execute(select(SchoolClass).where(SchoolClass.id == sec.class_id))).scalar_one_or_none()
    class_label = f"{cls.name} · {sec.name}" if cls else sec.name

    exams = await _term_exams(db, sec, term)
    # Exams with no term at all (older ones, or scheduled without one) are on no
    # card; they are named so the office can set their term in Manage Exam.
    no_term = [e.name for e in await _term_exams(db, sec, "") if e.result_status == "published"]
    released = [e for e in exams if e.result_status == "published"]
    # "Include exams": a kind the office left out is not on the card, and is not
    # listed as held back either - it was not meant to be there (EXM-104).
    if exam_types is not None:
        released = [e for e in released if (e.exam_type or "") in exam_types]
    held = [e for e in exams if e.result_status != "published"]
    scheme_name, bands = await _scheme(db, released or exams)

    roster = list((await db.execute(
        select(Student).where(Student.section_id == sec.id)
        .order_by(Student.roll_no.asc().nulls_last(), Student.first_name.asc())
    )).scalars())

    papers = [p for e in released for p in await _papers(db, e.id)]
    marks = list((await db.execute(
        select(ExamMark).where(ExamMark.paper_id.in_([p.id for p in papers]))
    )).scalars()) if papers else []
    by_pair = {(str(m.paper_id), str(m.student_id)): m for m in marks if _is_marked(m)}

    teachers = await section_teachers(db, sec.id)
    teacher_of = {
        t["subject_id"]: next((x["name"] for x in t["teachers"] if x["role"] == "primary"), None)
        for t in teachers["subjects"]
    }
    ct = teachers.get("class_teacher")

    nonsubject = _group(await _doc(db, NONSUBJECT_KEY), "byGroup", str(sec.id), term)
    remarks = _group(await _doc(db, REMARKS_KEY), "byTerm", str(sec.id), term)
    attendance = await _attendance(db, cls, [s.id for s in roster]) if cls else {}

    cards: list[ReportCard] = []
    for s in roster:
        lines: dict[str, dict] = {}
        for p in papers:
            m = by_pair.get((str(p.id), str(s.id)))
            if m is None:
                continue
            key = str(p.subject_id) if p.subject_id else (p.subject_name or "").strip().lower()
            acc = lines.setdefault(key, {
                "subject_id": str(p.subject_id) if p.subject_id else None,
                "subject": p.subject_name or "Subject", "obtained": 0.0, "max": 0.0,
                "pass": 0.0, "papers": 0, "position": p.position,
            })
            if not m.is_absent:
                acc["obtained"] += float(m.marks_obtained or 0)
            acc["max"] += float(p.max_marks or 0)
            acc["pass"] += float(p.pass_marks or 0)
            acc["papers"] += 1
        subjects: list[ReportCardSubject] = []
        for acc in sorted(lines.values(), key=lambda a: (a["position"], a["subject"])):
            pct = _r(acc["obtained"] / acc["max"] * 100) if acc["max"] else None
            subjects.append(ReportCardSubject(
                subject_id=acc["subject_id"], subject=acc["subject"],
                obtained=_r(acc["obtained"]), max=_r(acc["max"]), pct=pct,
                grade=_grade_for(pct, bands), passed=acc["obtained"] >= acc["pass"],
                papers=acc["papers"], teacher=teacher_of.get(acc["subject_id"] or ""),
            ))
        total = sum(x.obtained for x in subjects)
        total_max = sum(x.max for x in subjects)
        pct = _r(total / total_max * 100) if total_max else None
        att = attendance.get(str(s.id))
        areas = nonsubject.get(str(s.id))
        remark = remarks.get(str(s.id))
        cards.append(ReportCard(
            student_id=str(s.id), student_name=_full_name(s), roll_no=s.roll_no,
            admission_no=s.admission_no, subjects=subjects,
            total_obtained=_r(total), total_max=_r(total_max), percentage=pct,
            grade=_grade_for(pct, bands),
            result="" if not subjects else ("Pass" if all(x.passed for x in subjects) else "Fail"),
            attendance_present=att[0] if att else None,
            attendance_total=att[1] if att else None,
            attendance_pct=_r(att[0] / att[1] * 100, 1) if att and att[1] else None,
            co_scholastic=[ReportCardArea(area=str(a), grade=str(g)) for a, g in sorted(
                (areas.items() if isinstance(areas, dict) else []),
                key=lambda kv: (NONSUBJECT_AREAS.index(kv[0]) if kv[0] in NONSUBJECT_AREAS else 99, kv[0]),
            ) if g],
            remark=(remark.strip() or None) if isinstance(remark, str) else None,
        ))

    # Rank by percentage among those with results, ties sharing a place.
    ranked = sorted([c for c in cards if c.percentage is not None], key=lambda c: -(c.percentage or 0))
    last_pct, last_rank = None, 0
    for i, c in enumerate(ranked, start=1):
        if c.percentage != last_pct:
            last_rank, last_pct = i, c.percentage
        c.rank = last_rank
        c.class_size = len(ranked)

    pub = _published(await _doc(db)).get(_key(str(sec.id), term))
    return SectionReportCards(
        section_id=str(sec.id), class_label=class_label, term=term,
        class_teacher=ct["name"] if ct else None, scheme=scheme_name,
        exams=[e.name for e in released], held_back=[e.name for e in held], no_term=no_term,
        published_at=str(pub.get("at")) if isinstance(pub, dict) and pub.get("at") else None,
        cards=cards,
    )


@router.get("/section/{section_id}", response_model=SectionReportCards)
async def section_cards(
    section_id: str,
    term: str,
    exam_types: str | None = None,
    principal: Principal = Depends(_staff),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SectionReportCards:
    """A section's report cards for a term — what the office previews, prints and issues.

    ``exam_types`` is "Include exams": a comma-separated list of exam kinds
    (``final``, ``unit_test``, …). Left out, every kind of the term's released
    exams is on the card, as before.
    """
    await assert_section_in_scope(section_id, principal, db)
    wanted = {t.strip() for t in exam_types.split(",") if t.strip()} if exam_types else None
    return await compute_section(db, section_id, term, wanted)


async def _released_card(db: AsyncSession, student_id, section_id, term: str) -> SectionReportCards:
    """One student's card, only once the school has released the section's cards for the term."""
    if not section_id:
        raise NotFoundError("Not placed in a class yet")
    if _key(str(section_id), term) not in _published(await _doc(db)):
        raise AppError("Your school hasn't released this report card yet.")
    out = await compute_section(db, str(section_id), term)
    out.cards = [c for c in out.cards if c.student_id == str(student_id)]
    return out


@router.get("/mine/card", response_model=SectionReportCards)
async def my_card(
    term: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SectionReportCards:
    """The signed-in student's own released card for a term."""
    if principal.user_id is None:
        raise ForbiddenError("No student record is linked to this account.")
    row = (await db.execute(
        text("SELECT id, section_id FROM students WHERE user_id = :u LIMIT 1"),
        {"u": str(principal.user_id)},
    )).first()
    if row is None:
        raise ForbiddenError("No student record is linked to this account.")
    return await _released_card(db, row.id, row.section_id, term)


@router.get("/child/{child_id}/card", response_model=SectionReportCards)
async def child_card(
    child_id: str,
    term: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SectionReportCards:
    """One guarded child's released card for a term. 404 for anybody else's child."""
    if principal.user_id is None:
        raise NotFoundError("Child not found")
    try:
        cid = uuid.UUID(str(child_id))
    except ValueError:
        raise NotFoundError("Child not found")
    row = (await db.execute(text(
        "SELECT st.id, st.section_id FROM students st "
        "JOIN student_guardians sg ON sg.student_id = st.id "
        "JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE g.user_id = :u AND st.id = :c LIMIT 1"
    ), {"u": str(principal.user_id), "c": str(cid)})).first()
    if row is None:
        raise NotFoundError("Child not found")
    return await _released_card(db, row.id, row.section_id, term)


def issue_item(card: ReportCard) -> ReportCardIssueItem:
    """A computed card in the template's printed shape."""
    def fmt(n: float | None) -> str:
        if n is None:
            return ""
        return str(int(n)) if float(n).is_integer() else f"{n:.2f}".rstrip("0").rstrip(".")
    return ReportCardIssueItem(
        student_id=card.student_id,
        subjects=[ReportCardSubjectLine(subject=x.subject[:120], marks=fmt(x.obtained),
                                        max_marks=fmt(x.max), grade=(x.grade or "")[:8])
                  for x in card.subjects],
        total=fmt(card.total_obtained), max_total=fmt(card.total_max),
        percentage=fmt(card.percentage), grade=(card.grade or "")[:8], result=card.result or None,
        rank=card.rank, class_size=card.class_size, remarks=card.remark,
        attendance_present=card.attendance_present, attendance_total=card.attendance_total,
        attendance_percentage=None if card.attendance_pct is None else fmt(card.attendance_pct),
    )


def card_data(
    item: ReportCardIssueItem,
    *,
    term: str,
    exam_name: str | None,
    co_scholastic: list[ReportCardArea] | None = None,
    class_teacher: str | None = None,
) -> dict:
    """One card's values in the variable schema's shape (``doc_variables.RESULT``).

    Nothing is computed here beyond reshaping: the totals, grade and rank arrive
    finished from ``compute_section``.
    """
    rank = str(item.rank) if item.rank else ""
    if rank and item.class_size:
        rank = f"{item.rank} of {item.class_size}"
    data: dict = {
        "exam": {"name": exam_name or term},
        "result": {
            "subjects": [line.model_dump() for line in item.subjects],
            "total": item.total,
            "max_total": item.max_total,
            "percentage": item.percentage,
            "grade": item.grade,
            "rank": rank,
            "remarks": item.remarks or "",
            "outcome": item.result or "",
            "co_scholastic": [a.model_dump() for a in (co_scholastic or [])],
            "class_teacher": class_teacher or "",
        },
    }
    if item.attendance_percentage is not None:
        data["attendance"] = {
            "present": "" if item.attendance_present is None else str(item.attendance_present),
            "total": "" if item.attendance_total is None else str(item.attendance_total),
            "percentage": item.attendance_percentage,
        }
    return data


async def _issued_for_term(db: AsyncSession, section_id: str, term: str, student_ids: list[str]) -> dict:
    """The report cards already issued, and not revoked, for these students and this term."""
    if not student_ids:
        return {}
    rows = (await db.execute(
        select(IssuedDocument).where(
            IssuedDocument.doc_type == "report_card",
            IssuedDocument.subject_type == "student",
            IssuedDocument.subject_id.in_([uuid.UUID(x) for x in student_ids]),
            IssuedDocument.revoked_at.is_(None),
            IssuedDocument.data["report_card"]["section_id"].astext == section_id,
            IssuedDocument.data["report_card"]["term"].astext == term,
        ).order_by(IssuedDocument.created_at.desc())
    )).scalars()
    out: dict = {}
    for row in rows:
        out.setdefault(str(row.subject_id), row)
    return out


@router.post("/issue", response_model=ReportCardIssueOut, status_code=status.HTTP_201_CREATED)
async def issue_report_cards(
    body: ReportCardIssueIn,
    principal: Principal = Depends(_publish),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ReportCardIssueOut:
    """Issue a section's report cards for a term from the school's own template.

    The cards are the ones ``compute_section`` works out; only students with
    released results get one. A student who already holds an unrevoked card for
    this term gets that stored copy back rather than a second number. With
    ``reissue`` (and a reason), those earlier cards are revoked — kept, and the
    QR check then says so — and new ones are numbered from today's figures.

    All or nothing: the cards are numbered in one transaction, so a failure part
    way through a section leaves no half-numbered register behind.
    """
    await assert_section_in_scope(body.section_id, principal, db)
    section = await compute_section(db, body.section_id, body.term)
    wanted = set(body.student_ids or [])
    cards = [c for c in section.cards if c.subjects and (not wanted or c.student_id in wanted)]
    if not cards:
        raise AppError(f"No released results in {section.class_label} for {body.term} to put on a card.")
    already = await _issued_for_term(db, section.section_id, body.term, [c.student_id for c in cards])
    if body.reissue:
        reason = (body.reason or "").strip()
        if not reason:
            raise AppError("Say why the report cards are being reissued.")
        for row in already.values():
            row.revoked_at = datetime.now(timezone.utc)
            row.revoke_reason = f"Reissued: {reason}"
            await record_audit(
                db, school_id=row.school_id, actor_user_id=principal.user_id,
                action="document.revoke", entity_type="issued_document", entity_id=row.id,
                summary=f"{row.doc_type} {row.document_no} revoked to reissue: {reason}",
            )
        already = {}

    school_id = active_school_id(principal)
    documents = []
    pages: list[str] = []
    reprinted = 0
    for card in cards:
        held = already.get(card.student_id)
        if held is not None and held.rendered_html:
            documents.append(doc_issue.issued_out(held))
            pages.append(held.rendered_html)
            reprinted += 1
            continue
        data = card_data(issue_item(card), term=body.term, exam_name=None,
                         co_scholastic=card.co_scholastic, class_teacher=section.class_teacher)
        data["report_card"] = {"section_id": section.section_id, "term": body.term}
        row, html = await doc_issue.issue(
            db,
            principal=principal,
            school_id=school_id,
            doc_type="report_card",
            subject_type="student",
            subject_id=card.student_id,
            template_id=body.template_id,
            data=data,
            verify_base_url=body.verify_base_url,
        )
        documents.append(doc_issue.issued_out(row))
        pages.append(html)
    out = ReportCardIssueOut(documents=documents, html=combine_documents(pages), reprinted=reprinted)
    await db.commit()
    return out

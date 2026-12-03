"""Admissions — the enquiry → application → interview → offer → enrolled pipeline,
with per-source and funnel summaries for the Admissions dashboard.
"""

from __future__ import annotations

import re
import uuid
from datetime import date, datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, status
from skolar_common.ratelimit import RateLimiter
from pydantic import BaseModel, Field, field_validator
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import String, cast, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_public_db, get_tenant_db, require
from app import admission_numbers, enquiry_ack
from app.api.routes.enrollments import open_enrollment
from app.api.serialize import orm_to_dict as _ser
from app.models import (
    AcademicYear,
    AdmissionApplication,
    Guardian,
    ModuleRecord,
    SchoolClass,
    Section,
    Student,
    StudentGuardian,
)
from app.repositories import AdmissionRepository, StudentRepository
from app.schemas import (
    AdmissionCreate,
    AdmissionOut,
    AdmissionSummary,
    AdmissionUpdate,
    FunnelStage,
    PublicEnquiryCreate,
    SourceCount,
)

router = APIRouter(prefix="/api/erp/admissions", tags=["admissions"])

_view = require(Permission.STUDENT_READ)
_create = require(Permission.STUDENT_WRITE)
_edit = require(Permission.STUDENT_WRITE)

# Funnel ordering: an applicant at a later stage has also passed the earlier ones.
STAGE_RANK = {"enquiry": 0, "application": 1, "interview": 2, "offer": 3, "enrolled": 4}
SOURCES = ["website", "walk_in", "referral", "campaign", "other"]

# Following an enquiry up lives in the application's `extra` under "follow", beside the school's custom fields:
# where it has got to (new / contacted / follow_up / not_interested), the next thing to do and when.
_FOLLOW_KEYS = ("follow_status", "next_action", "next_action_on")


def _with_follow(extra: dict, values: dict) -> dict:
    """`extra` with `values` (any of _FOLLOW_KEYS, from a request) written into extra["follow"]."""
    if not values:
        return extra
    follow = dict(extra.get("follow") or {})
    if "follow_status" in values and values["follow_status"]:
        follow["status"] = values["follow_status"]
    if "next_action" in values:
        follow["next_action"] = (values["next_action"] or "").strip() or None
    if "next_action_on" in values:
        on = values["next_action_on"]
        follow["next_action_on"] = on.isoformat() if on else None
    return {**extra, "follow": follow}


# Who follows the enquiry up, how the family wants to be reached and the campaign it came from: extra["lead"].
_LEAD_KEYS = ("assigned_to", "contact_mode", "campaign_id")


def _with_lead(extra: dict, values: dict) -> dict:
    if not values:
        return extra
    lead = dict(extra.get("lead") or {})
    for k in _LEAD_KEYS:
        if k in values:
            lead[k] = (str(values[k]).strip() or None) if values[k] is not None else None
    return {**extra, "lead": lead}


# Where the family lives: extra["address"], read by the catchment map.
_ADDRESS_KEYS = ("locality", "city", "pincode")


def _with_address(extra: dict, values: dict) -> dict:
    if not values:
        return extra
    addr = dict(extra.get("address") or {})
    for k in _ADDRESS_KEYS:
        if k in values:
            addr[k] = (str(values[k]).strip() or None) if values[k] is not None else None
    return {**extra, "address": addr}


def _year_token(academic_year: str) -> str:
    """'2025-26' → '2025' for the application number prefix."""
    m = re.match(r"(\d{4})", academic_year or "")
    return m.group(1) if m else "0000"


async def _next_application_no(
    db: AsyncSession, academic_year: str, school_id: str | None = None
) -> str:
    """The next number in THIS school's series.

    `school_id` is for the public form, which writes on an RLS-bypassing
    session (`get_public_db`): without it this counts every school's
    applications on the server and hands out a number from a shared pool.
    Signed-in callers leave it None - RLS already limits the rows to theirs.
    """
    prefix = f"ADM-{_year_token(academic_year)}-"
    q = select(AdmissionApplication.application_no).where(
        AdmissionApplication.application_no.like(f"{prefix}%")
    )
    if school_id is not None:
        q = q.where(AdmissionApplication.school_id == school_id)
    existing = (await db.execute(q)).scalars()
    max_seq = 0
    for no in existing:
        m = re.search(r"(\d+)$", no or "")
        if m:
            max_seq = max(max_seq, int(m.group(1)))
    return f"{prefix}{max_seq + 1:03d}"


def _year_key(name: str | None) -> tuple[str, str] | None:
    """What a session name means, whatever it is spelled like.

    ('2026', '27') for "2026-27", "2026-2027", "2026/2027", "2026 – 27" and
    "2026". Schools write the year both ways and the import sample writes it the
    long way, so matching on the string alone filed a row under a session that
    was not the school's (ADM-115). A different year still has a different key,
    so nothing is quietly remapped.
    """
    m = re.match(r"\s*(\d{4})\s*(?:[-/\u2013]\s*(\d{2,4}))?\s*$", name or "")
    if m is None:
        return None
    start, end = m.group(1), m.group(2)
    return (start, end[-2:] if end else f"{(int(start) + 1) % 100:02d}")


def _sessions_of(school_id: str | None):
    """Every session that is the school's own - and nobody else's.

    The public admission form resolves a school itself and then writes on an
    RLS-bypassing session, so a query without this filter reads every school's
    sessions on the server. That is how a public enquiry came to be filed under
    another school's session name and vanished from its own pipeline (ADM-100).
    """
    q = select(AcademicYear)
    return q if school_id is None else q.where(AcademicYear.school_id == school_id)


async def _session_meaning(
    db: AsyncSession, name: str | None, school_id: str | None = None
) -> AcademicYear | None:
    """The school's own session that `name` means, exact spelling or not."""
    if not (name or "").strip():
        return None
    row = (await db.execute(
        _sessions_of(school_id).where(AcademicYear.name == name.strip()).limit(1)
    )).scalar_one_or_none()
    if row is not None:
        return row
    key = _year_key(name)
    if key is None:
        return None
    for row in (await db.execute(_sessions_of(school_id))).scalars():
        if _year_key(row.name) == key:
            return row
    return None


async def _session_named(
    db: AsyncSession, name: str | None, school_id: str | None = None
) -> AcademicYear | None:
    """The session an application names, else the school's current one.

    Applications carry the session as a name ("2026-27"). A blank one — the
    Log-an-enquiry form, a bulk-import row with the cell empty, the public form —
    means the session the school is in now, not a year written into the code.
    """
    named = await _session_meaning(db, name, school_id)
    if named is not None:
        return named
    today = date.today()
    return (await db.execute(
        _sessions_of(school_id).order_by(
            AcademicYear.is_current.desc(),
            # Else the session today falls in, else the latest.
            ((AcademicYear.start_date <= today) & (AcademicYear.end_date >= today)).desc().nulls_last(),
            AcademicYear.start_date.desc().nulls_last(),
        ).limit(1)
    )).scalar_one_or_none()


async def _year_name(
    db: AsyncSession, name: str | None, school_id: str | None = None
) -> str:
    """The session name to file an application under.

    A name the school already has a session for is stored the way the SCHOOL
    spells it, not the way the row was typed: an enquiry uploaded as "2026-2027"
    belongs in "2026-27" and has to be found there (ADM-115). A year the school
    has no session for is kept as given, so a genuinely new one still imports.

    "The SCHOOL" means the one named by `school_id` where it is given; see
    `_sessions_of`.
    """
    if (name or "").strip():
        matched = await _session_meaning(db, name, school_id)
        return matched.name if matched is not None else name.strip()
    year = await _session_named(db, None, school_id)
    return year.name if year is not None else f"{date.today().year}-{(date.today().year + 1) % 100:02d}"


@router.post("", response_model=AdmissionOut, status_code=status.HTTP_201_CREATED)
async def create_admission(
    body: AdmissionCreate,
    background: BackgroundTasks,
    request: Request,
    principal: Principal = Depends(_create),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AdmissionOut:
    # Read before the commit closes the session; sent after the response.
    ack_school = (
        await enquiry_ack.school_name(db, active_school_id(principal))
        if body.stage == "enquiry" and await enquiry_ack.is_on(db, active_school_id(principal)) else None
    )
    ack_sms = (
        await enquiry_ack.sms_message(
            db, active_school_id(principal), school=ack_school, parent=body.parent_name,
            child=body.applicant_name, class_applied=body.class_applied,
        ) if ack_school else None
    )
    year = await _year_name(db, body.academic_year)
    row = await AdmissionRepository(db).create(
        school_id=active_school_id(principal),
        application_no=await _next_application_no(db, year),
        academic_year=year,
        applicant_name=body.applicant_name,
        class_applied=body.class_applied,
        parent_name=body.parent_name,
        phone=body.phone,
        email=body.email,
        source=body.source,
        stage=body.stage,
        notes=body.notes,
        fee_status=body.fee_status,
        enrolled_student_id=body.enrolled_student_id,
        extra=_with_address(
            _with_lead(
                _with_follow({}, body.model_dump(include=set(_FOLLOW_KEYS), exclude_unset=True)),
                body.model_dump(include=set(_LEAD_KEYS), exclude_unset=True),
            ),
            body.model_dump(include=set(_ADDRESS_KEYS), exclude_unset=True),
        ),
    )
    await db.commit()
    # NB: no db.refresh() here. get_tenant_db yields the session inside a
    # transaction context, so commit() closes it and a following refresh raises
    # InvalidRequestError — the row is written but the request 500s. The session
    # factory uses expire_on_commit=False and the repository flushes on create,
    # so the object already carries its server-generated columns.
    if ack_school:
        phone, email = await enquiry_ack.gate(
            getattr(request.app.state, "redis", None), active_school_id(principal), phone=body.phone, email=body.email,
        )
        if phone or email:
            background.add_task(
                enquiry_ack.send, school=ack_school, parent=body.parent_name, child=body.applicant_name,
                class_applied=body.class_applied, phone=phone, email=email, contact_mode=body.contact_mode,
                sms=ack_sms,
            )
    return AdmissionOut.model_validate(_ser(row))


# The public form needs no sign-in, so it is limited per address: a person makes
# an enquiry or two, a script makes hundreds (and each one can send a message
# the school pays for, see enquiry_ack).
_public_burst = RateLimiter(
    times=5, seconds=600, scope="public_enquiry",
    message="Too many enquiries from this connection. Please wait a few minutes and try again.",
)
_public_daily = RateLimiter(
    times=20, seconds=86400, scope="public_enquiry_day",
    message="Too many enquiries from this connection today. Please call the school instead, or try again tomorrow.",
)


@router.post("/public/enquiry", status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(_public_burst), Depends(_public_daily)])
async def public_enquiry(
    body: PublicEnquiryCreate,
    background: BackgroundTasks,
    request: Request,
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> dict:
    """Public (no auth): a prospective parent submits an admission enquiry for a
    school identified by its subdomain slug. Lands in that school's pipeline at the
    ``enquiry`` stage, exactly like a staff-entered enquiry.

    A filled ``company`` field is the form's honeypot: hidden from people, filled
    in by bots. Such a submission is answered as if it were taken and dropped."""
    if (body.company or "").strip():
        return {"message": "Enquiry submitted", "school": ""}
    slug = body.school_slug.strip().lower()
    school = (await db.execute(
        text("SELECT id, name FROM schools WHERE lower(slug) = :slug AND status = 'active'"),
        {"slug": slug},
    )).first()
    if school is None:
        raise NotFoundError("We couldn't find that school — please check the link and try again.")
    source = body.source if body.source in SOURCES else "website"
    school_id = str(school[0])
    # This session bypasses RLS, so every lookup here says which school it means.
    year = await _year_name(db, body.academic_year, school_id)
    await AdmissionRepository(db).create(
        school_id=school_id,
        application_no=await _next_application_no(db, year, school_id),
        academic_year=year,
        applicant_name=body.applicant_name.strip(),
        class_applied=body.class_applied,
        parent_name=body.parent_name,
        phone=body.phone,
        email=body.email,
        source=source,
        stage="enquiry",
        notes="Submitted via the public admission form",
    )
    ack = await enquiry_ack.is_on(db, school_id)
    ack_sms = await enquiry_ack.sms_message(
        db, school_id, school=str(school[1]), parent=body.parent_name,
        child=body.applicant_name.strip(), class_applied=body.class_applied,
    ) if ack else None
    await db.commit()
    if ack:
        phone, email = await enquiry_ack.gate(
            getattr(request.app.state, "redis", None), school_id, phone=body.phone, email=body.email,
        )
        if phone or email:
            background.add_task(
                enquiry_ack.send, school=str(school[1]), parent=body.parent_name, child=body.applicant_name.strip(),
                class_applied=body.class_applied, phone=phone, email=email, contact_mode=None, sms=ack_sms,
            )
    return {"message": "Enquiry submitted", "school": school[1]}


@router.get("/summary", response_model=AdmissionSummary)
async def summary(
    academic_year: str | None = Query(None),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AdmissionSummary:
    base = select(AdmissionApplication.stage, func.count()).group_by(AdmissionApplication.stage)
    if academic_year:
        base = base.where(AdmissionApplication.academic_year == academic_year)
    stage_counts = {stage: n for stage, n in (await db.execute(base)).all()}

    def at_least(rank: int) -> int:
        return sum(n for s, n in stage_counts.items() if STAGE_RANK.get(s, 0) >= rank)

    total = sum(stage_counts.values())
    pipeline_enrolled = at_least(4)

    # Students actually on roll in the school (the real "admitted" count). These
    # may predate this admissions pipeline, so it's tracked separately from the
    # pipeline's enrolled stage.
    enrolled_students = await db.scalar(select(func.count()).select_from(Student)) or 0
    # Show the real on-roll count in the Enrolled KPI/funnel when the pipeline
    # itself has no enrolments yet.
    enrolled = pipeline_enrolled or enrolled_students

    src_q = select(AdmissionApplication.source, func.count()).group_by(AdmissionApplication.source)
    if academic_year:
        src_q = src_q.where(AdmissionApplication.academic_year == academic_year)
    src_counts = {s: n for s, n in (await db.execute(src_q)).all()}

    return AdmissionSummary(
        total_enquiries=total,
        applications_received=at_least(1),
        interviews=at_least(2),
        offers_sent=at_least(3),
        enrolled=enrolled,
        enrolled_students=int(enrolled_students),
        conversion_pct=round(100.0 * pipeline_enrolled / total, 1) if total else 0.0,
        funnel=[
            FunnelStage(label="Enquiries", value=total),
            FunnelStage(label="Applications", value=at_least(1)),
            FunnelStage(label="Interviews", value=at_least(2)),
            FunnelStage(label="Offers", value=at_least(3)),
            FunnelStage(label="Enrolled", value=enrolled),
        ],
        # Built-in sources first, then any school-defined Primary Source in use.
        sources=[SourceCount(source=s, value=src_counts.get(s, 0)) for s in SOURCES]
        + [SourceCount(source=s, value=n) for s, n in src_counts.items() if s not in SOURCES],
    )


@router.get("", response_model=Page[AdmissionOut])
async def list_admissions(
    pg: PaginationParams = Depends(),
    academic_year: str | None = Query(None),
    stage: str | None = Query(None),
    source: str | None = Query(None),
    class_applied: str | None = Query(None),
    q: str | None = Query(None),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[AdmissionOut]:
    stmt = select(AdmissionApplication)
    if academic_year:
        stmt = stmt.where(AdmissionApplication.academic_year == academic_year)
    if stage:
        stmt = stmt.where(AdmissionApplication.stage == stage)
    if source:
        stmt = stmt.where(AdmissionApplication.source == source)
    if class_applied:
        stmt = stmt.where(AdmissionApplication.class_applied == class_applied)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(
            func.lower(AdmissionApplication.applicant_name).like(like),
            func.lower(cast(AdmissionApplication.parent_name, String)).like(like),
            func.lower(cast(AdmissionApplication.phone, String)).like(like),
            func.lower(cast(AdmissionApplication.email, String)).like(like),
            func.lower(AdmissionApplication.application_no).like(like),
        ))

    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = list((await db.execute(
        stmt.order_by(AdmissionApplication.created_at.desc(), AdmissionApplication.id).limit(pg.limit).offset(pg.offset)
    )).scalars())
    return Page.create(
        [AdmissionOut.model_validate(_ser(r)) for r in rows],
        total=int(total or 0),
        params=pg,
    )


@router.post("/backfill-enrolled", response_model=dict, status_code=status.HTTP_201_CREATED)
async def backfill_enrolled(
    academic_year: str | None = Query(None),
    principal: Principal = Depends(_create),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Create an 'enrolled' admission record for every on-roll student that
    doesn't already have one. Idempotent — links via ``enrolled_student_id`` and
    skips students already backfilled. Lets pre-existing students appear in the
    admissions pipeline as enrolments.
    """
    school_id = active_school_id(principal)
    academic_year = await _year_name(db, academic_year)

    already = {
        str(sid) for (sid,) in (await db.execute(
            select(AdmissionApplication.enrolled_student_id)
            .where(AdmissionApplication.enrolled_student_id.isnot(None))
        )).all()
    }
    # section_id → class name
    sec_class = {
        str(sid): name for sid, name in (await db.execute(
            select(Section.id, SchoolClass.name).join(SchoolClass, SchoolClass.id == Section.class_id)
        )).all()
    }

    students = list((await db.execute(select(Student))).scalars())
    created = 0
    for s in students:
        if str(s.id) in already:
            continue
        p = s.profile or {}
        name = f"{s.first_name} {s.last_name or ''}".strip()
        db.add(AdmissionApplication(
            school_id=school_id,
            application_no=s.admission_no,
            academic_year=academic_year,
            applicant_name=name,
            class_applied=sec_class.get(str(s.section_id)),
            parent_name=p.get("parent"),
            phone=p.get("contact"),
            email=p.get("email"),
            source="other",
            stage="enrolled",
            doc_status="complete",
            fee_status="admission_paid",
            enrolled_student_id=s.id,
        ))
        created += 1
    await db.commit()
    return {"created": created, "skipped": len(students) - created}


@router.get("/{admission_id}", response_model=AdmissionOut)
async def get_admission(
    admission_id: str,
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AdmissionOut:
    """One enquiry / application — the Start Admission form pre-fills from it
    when converting an enquiry into an admission."""
    row = await AdmissionRepository(db).get(admission_id)
    if row is None:
        raise NotFoundError("Application not found")
    return AdmissionOut.model_validate(_ser(row))


@router.patch("/{admission_id}", response_model=AdmissionOut)
async def update_admission(
    admission_id: str,
    body: AdmissionUpdate,
    _: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AdmissionOut:
    repo = AdmissionRepository(db)
    row = await repo.get(admission_id)
    if row is None:
        raise NotFoundError("Application not found")
    values = body.model_dump(exclude_unset=True)
    follow = {k: values.pop(k) for k in _FOLLOW_KEYS if k in values}
    lead = {k: values.pop(k) for k in _LEAD_KEYS if k in values}
    addr = {k: values.pop(k) for k in _ADDRESS_KEYS if k in values}
    if follow or lead or addr:
        values["extra"] = _with_address(_with_lead(_with_follow(dict(row.extra or {}), follow), lead), addr)
    if "enrolled_student_id" in values and values["enrolled_student_id"]:
        # Linking to a student = converted: the pipeline treats it as enrolled.
        values["enrolled_student_id"] = uuid.UUID(str(values["enrolled_student_id"]))
        values.setdefault("stage", "enrolled")
    # "Enrolled" is not a label a stage button may simply set. The pipeline
    # walks enquiry → application → interview → offer with a PATCH per step, and
    # the last step used to be a PATCH too: the row read "Enrolled" and "On the
    # roll" while no Student existed, Convert and Admit disappeared with it, and
    # the applicant could never be admitted from the pipeline again.
    #
    # Enrolling is POST /{id}/enroll, which creates the Student and links it
    # back. Refusing the shortcut is what keeps "enrolled" meaning "there is a
    # student", which every screen downstream assumes.
    if values.get("stage") == "enrolled" and not (
        values.get("enrolled_student_id") or row.enrolled_student_id
    ):
        raise ValidationError(
            "Enrolling an applicant creates their student record — "
            "use Admit (POST /api/erp/admissions/{id}/enroll) rather than "
            "setting the stage."
        )
    await repo.update(row, **values)
    await db.commit()
    return AdmissionOut.model_validate(_ser(row))


@router.delete("/{admission_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_admission(
    admission_id: str,
    _: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Delete an enquiry / application. Any student already enrolled from it is kept —
    only the application record is removed."""
    repo = AdmissionRepository(db)
    row = await repo.get(admission_id)
    if row is None:
        raise NotFoundError("Application not found")
    await repo.delete(row)
    await db.commit()


class AdmissionEnrollIn(BaseModel):
    """What an enquiry cannot tell us, asked at the moment of admission.

    An enquiry carries a name, a phone and a class — no date of birth, no
    gender, no roll number. So the student it became had none either: blank
    fields on the profile and an ID card that printed an empty date of birth.
    Every field is optional, and a bodyless POST still enrols, because the
    pipeline's job is to get the child on the roll.
    """

    gender: str | None = Field(default=None, pattern=r"^(male|female|other)$")
    date_of_birth: date | None = None
    roll_no: str | None = Field(default=None, max_length=32)
    section_id: str | None = None

    @field_validator("date_of_birth")
    @classmethod
    def _dob(cls, v: date | None) -> date | None:
        if v is not None and v > date.today():
            raise ValueError("Date of birth cannot be in the future")
        return v


@router.post("/{admission_id}/enroll", status_code=status.HTTP_201_CREATED)
async def enroll_admission(
    admission_id: str,
    body: AdmissionEnrollIn = AdmissionEnrollIn(),
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Admit an applicant → create the real Student and link it back.

    This is the connective step that makes admissions flow into the rest of the
    system: once enrolled, the student exists in the ``students`` table, so it
    shows up in the Students roster, the attendance/exam pickers, the fees
    screens and the parent/guardian tools — all of which read that same table.
    Idempotent: re-enrolling an already-converted application is a no-op.
    """
    repo = AdmissionRepository(db)
    adm = await repo.get(admission_id)
    if adm is None:
        raise NotFoundError("Application not found")
    if adm.enrolled_student_id is not None:
        return {"student_id": str(adm.enrolled_student_id), "admission_id": str(adm.id),
                "stage": adm.stage, "already_enrolled": True}

    # The session the application is for. Classes are per session, so "Class 5"
    # is looked up in that session — by name alone it could be last year's.
    year = await _session_named(db, adm.academic_year)
    section_id = body.section_id
    year_id = year.id if year is not None else None
    if section_id is not None:
        placed = (await db.execute(
            select(Section.id, SchoolClass.academic_year_id).join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.id == section_id)
        )).first()
        if placed is None:
            raise NotFoundError("That section no longer exists")
        year_id = placed.academic_year_id or year_id
    elif adm.class_applied:
        # The class's first section, when the office did not choose one (nullable
        # if the school hasn't set that class up in the session yet).
        stmt = (select(Section.id).join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(SchoolClass.name == adm.class_applied).order_by(Section.name).limit(1))
        if year_id is not None:
            stmt = stmt.where(SchoolClass.academic_year_id == year_id)
        section_id = (await db.execute(stmt)).scalar_one_or_none()

    parts = (adm.applicant_name or "").strip().split()
    first = parts[0] if parts else (adm.applicant_name or "Student")
    last = " ".join(parts[1:]) or None
    # The school's admission series, like every other way a student is made —
    # not the application number, which is a different document's number.
    admission_no = await admission_numbers.next_admission_no(db, active_school_id(principal))
    student = await StudentRepository(db).create(
        school_id=active_school_id(principal),
        admission_no=admission_no,
        first_name=first,
        last_name=last,
        section_id=section_id,
        academic_year_id=year_id,
        gender=body.gender,
        date_of_birth=body.date_of_birth,
        roll_no=body.roll_no,
        status="active",
        # The keys the Start Admission / Edit Student forms read, not a private
        # set. A student admitted here used to carry `parent` and `contact`,
        # which those forms do not look at, so Edit Student showed an empty
        # Father Name over a record that did have the parent's name — and the
        # phone typed into Edit landed in a different key from the one admission
        # wrote. Writing both spellings of the phone keeps the two in step.
        profile={
            "parent": adm.parent_name,
            "fatherName": adm.parent_name,
            "guardianName": adm.parent_name,
            "contact": adm.phone,
            "phone": adm.phone,
            "fatherContact": adm.phone,
            "email": adm.email,
            "className": adm.class_applied,
            "session": adm.academic_year,
            "source": adm.source,
            "admitted_from": adm.application_no,
        },
    )
    adm.enrolled_student_id = student.id
    adm.stage = "enrolled"

    # A guardian record, not just a name in JSON. Parents is a relational
    # module: a name inside students.profile is invisible to it, so an applicant
    # admitted from the pipeline had no parent to contact and no one who could
    # be given a parent login. Best-effort — a missing guardian must not cost
    # the school the admission.
    if (adm.parent_name or "").strip():
        try:
            g_parts = adm.parent_name.strip().split()
            guardian = Guardian(
                school_id=active_school_id(principal),
                first_name=g_parts[0],
                last_name=" ".join(g_parts[1:]) or None,
                relation="guardian",
                phone=adm.phone,
                email=adm.email,
            )
            db.add(guardian)
            await db.flush()
            db.add(StudentGuardian(
                school_id=active_school_id(principal),
                student_id=student.id,
                guardian_id=guardian.id,
                is_primary=True,
            ))
        except Exception:  # noqa: BLE001 — a guardian must not block admission
            pass

    # The enrollment fee generation, promotion and class history read, as Add Student
    # opens one. Admitting from the pipeline made the student without it, so a child
    # admitted here was never billed by Generate Invoices nor offered for promotion.
    await open_enrollment(db, student, principal=principal, academic_year_id=year_id)

    # Log the initial class placement into the same 'promotion-history' ledger the
    # student profile reads, so a student's class history is complete from day one
    # (admission → each promotion). Best-effort: never block the admission on it.
    try:
        sec_name = None
        if section_id:
            sec_name = (await db.execute(
                select(Section.name).where(Section.id == section_id)
            )).scalar_one_or_none()
        to_label = adm.class_applied or "—"
        if sec_name:
            to_label = f"{to_label} - {sec_name}"
        db.add(ModuleRecord(
            school_id=active_school_id(principal),
            module="promotion-history",
            data={
                "student_id": str(student.id),
                "student_name": f"{first} {last or ''}".strip(),
                "admission_no": admission_no,
                "from_section_id": "",
                "from_label": "Admission",
                "to_section_id": str(section_id) if section_id else "",
                "to_label": to_label,
                "session": adm.academic_year or "",
                "promoted_at": datetime.now(timezone.utc).isoformat(),
            },
            created_by=principal.user_id,
        ))
    except Exception:  # noqa: BLE001 — enrollment log must never block admission
        pass

    await db.commit()
    return {
        "student_id": str(student.id), "admission_id": str(adm.id),
        "admission_no": admission_no,
        "section_id": str(section_id) if section_id else None,
        "student_name": f"{first} {last or ''}".strip(),
        "stage": "enrolled", "already_enrolled": False,
    }

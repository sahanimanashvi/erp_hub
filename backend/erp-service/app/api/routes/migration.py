"""Bulk Migration & Provisioning pipeline (Module 19).

Existing students enter via an import pipeline, not one-by-one. A batch flows
through: upload → validate → deduplicate → stage → commit. The commit is the
**Provisioning Engine**: for each staged row it provisions every ERP-owned module
in one per-row savepoint (student · parent/guardian · academic · attendance · ID
card), and records the cross-service steps (auth login, fees opening balance,
credentials comms) for dispatch. Batch tracking gives success/error counts,
rollback, and an audit trail.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import re
from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, Response, status
from skolar_common.exceptions import AppError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from skolar_common.storage import read_stored, store_upload
from sqlalchemy import delete, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import aadhaar_rule
from app.api.deps import active_school_id, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.api.routes.enrollments import _set_current
from app.models import MigrationRow, Student, StudentEnrollment
from app.name_rules import check_class_name, check_session_name, class_name_problem, session_name_problem
from app.repositories import (
    AcademicYearRepository,
    ClassRepository,
    GuardianRepository,
    IdCardRepository,
    MigrationBatchRepository,
    MigrationRowRepository,
    SectionRepository,
    StudentGuardianRepository,
    StudentRepository,
)
from app.schemas import (
    BatchCreate,
    BatchFileUpload,
    BatchUpdate,
    MigrationActivityOut,
    MigrationBatchImpact,
    MigrationBatchOut,
    MigrationRowOut,
    MigrationSummaryOut,
    RowFix,
    RowsUpload,
    normalise_gender,
)

router = APIRouter(prefix="/api/erp/migration", tags=["migration"])

# Bulk student import requires student-write (admins & principals hold it).
_manage = require(Permission.STUDENT_WRITE)


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def _parse_date(v) -> date | None:
    if not v:
        return None
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def _batch_out(row, names: dict[str, str] | None = None) -> MigrationBatchOut:
    d = _ser(row)
    d["uploaded_by"] = str(row.uploaded_by) if row.uploaded_by else None
    d["uploaded_by_name"] = (names or {}).get(d["uploaded_by"]) if d["uploaded_by"] else None
    d["has_file"] = row.file_size is not None
    return MigrationBatchOut.model_validate(d)


async def _user_names(db, ids) -> dict[str, str]:
    """Display name of each user: their name, else their e-mail."""
    ids = sorted({str(i) for i in ids if i})
    if not ids:
        return {}
    rows = (await db.execute(text(
        "SELECT id::text AS id, COALESCE(NULLIF(trim(full_name), ''), email) AS name "
        "FROM users WHERE id::text = ANY(:ids)"
    ), {"ids": ids})).all()
    return {r.id: r.name for r in rows}


def _norm(v) -> str:
    """A name as a person reads it: case and spacing do not make a new class."""
    return " ".join(str(v or "").split()).lower()


async def _classes_named(db, class_name) -> list[tuple[str, str | None]]:
    """(id, academic_year_id) of every class with this name, read case- and space-blind."""
    rows = (await db.execute(text(
        "SELECT id, academic_year_id FROM classes WHERE lower(regexp_replace(trim(name), '\\s+', ' ', 'g')) = :n"
    ), {"n": _norm(class_name)})).all()
    return [(str(r.id), str(r.academic_year_id) if r.academic_year_id else None) for r in rows]


async def _section_in(db, class_id: str, section_name) -> str | None:
    row = (await db.execute(text(
        "SELECT id FROM sections WHERE class_id = CAST(:c AS uuid) AND lower(trim(name)) = :n LIMIT 1"
    ), {"c": class_id, "n": _norm(section_name)})).first()
    return str(row.id) if row else None


def _by_preference(classes: list[tuple[str, str | None]], year_id, current_id=None) -> list[tuple[str, str | None]]:
    """The row's own session's class first, then one tied to no session, then the
    current session's, then any other."""
    want, cur = (str(year_id) if year_id else None), (str(current_id) if current_id else None)
    return sorted(classes, key=lambda c: (
        0 if want and c[1] == want else 1 if c[1] is None else 2 if cur and c[1] == cur else 3))


async def _resolve_section(db, class_name, section_name, year_id=None) -> tuple[str | None, str | None]:
    """Return (section_id, error). No class name → (None, None) = unassigned.

    Classes belong to a session, so a school has one "Class 7" per year (and can
    end up with two in one). Only the first class of the name was searched, so
    "Class 7-A" was refused while 7-A existed under the other one. Every class
    of the name is tried now: the row's own session's first (``year_id``, the
    current session when the row names none), then a class tied to no session,
    then any other. Names match without regard to case or spacing."""
    if not class_name:
        return None, None
    classes = await _classes_named(db, class_name)
    if not classes:
        return None, f"class not found: {class_name}"
    if not section_name:
        return None, None
    for cid, _y in _by_preference(classes, year_id):
        sid = await _section_in(db, cid, section_name)
        if sid:
            return sid, None
    return None, f"section not found: {class_name}-{section_name}"


async def _ensure_session(db, school_id: str, batch, name: str, created: dict) -> str:
    """The session a row names, made when the school has none for those years.
    Named in the school's own style (2024-25 or 2024-2025), April to March, never
    made the current session."""
    year_id, _e = await _resolve_session(db, name)
    if year_id:
        return year_id
    check_session_name(name)
    start = int(_session_year(name))
    long_style = (await db.execute(text(
        "SELECT count(*) FILTER (WHERE name ~ '^\\d{4}\\s*[-/]\\s*\\d{4}') > count(*) FILTER (WHERE name ~ '^\\d{4}\\s*[-/]\\s*\\d{2}$') "
        "FROM academic_years"
    ))).scalar_one()
    label = f"{start}-{start + 1}" if long_style else f"{start}-{str(start + 1)[-2:]}"
    clash = (await db.execute(text(
        "SELECT name FROM academic_years WHERE start_date IS NOT NULL AND end_date IS NOT NULL "
        "AND start_date <= :e AND end_date >= :s LIMIT 1"
    ), {"s": date(start, 4, 1), "e": date(start + 1, 3, 31)})).scalar_one_or_none()
    if clash:
        raise AppError(f"session {label} would overlap {clash}; add it under Academic Years with its own dates")
    ay = await AcademicYearRepository(db).create(
        school_id=school_id, name=label, start_date=date(start, 4, 1), end_date=date(start + 1, 3, 31),
        is_current=False, is_enabled=True, description=f"Added by bulk import ({batch.source_system})",
    )
    created.setdefault("academic_years", []).append(str(ay.id))
    created.setdefault("names", []).append(f"session {label}")
    return str(ay.id)


def _class_level(name: str) -> int:
    """As Academics > Classes derives it: the number in the name, else 0."""
    found = re.search(r"\d+", str(name or ""))
    return min(int(found.group()), 20) if found else 0


async def _ensure_section(db, school_id: str, class_name, section_name, year_id, current_id, created: dict) -> str | None:
    """The section a row names, made when it is not set up: into the existing
    class of that name that fits the row's session best, or into a new class
    for the row's session when the school has no class of that name at all."""
    section_id, _e = await _resolve_section(db, class_name, section_name, year_id)
    if section_id or not class_name or not section_name:
        return section_id
    # A class of another session is that year's setup and is left alone; the
    # section goes into this session's class, or one tied to no session.
    want = str(year_id or current_id) if (year_id or current_id) else None
    classes = [c for c in _by_preference(await _classes_named(db, class_name), year_id, current_id)
               if c[1] is None or c[1] == want]
    if classes:
        class_id = classes[0][0]
    else:
        check_class_name(class_name)
        cls = await ClassRepository(db).create(
            school_id=school_id, name=" ".join(str(class_name).split()), level=_class_level(class_name),
            academic_year_id=year_id or current_id, is_enabled=True,
        )
        class_id = str(cls.id)
        created.setdefault("classes", []).append(class_id)
        created.setdefault("names", []).append(f"class {cls.name}")
    name = " ".join(str(section_name).split())
    name = name.upper() if len(name) <= 2 else name
    sec = await SectionRepository(db).create(school_id=school_id, class_id=class_id, name=name, capacity=40)
    created.setdefault("sections", []).append(str(sec.id))
    created.setdefault("names", []).append(f"section {' '.join(str(class_name).split())}-{name}")
    return str(sec.id)


_YEAR = re.compile(r"(\d{4})")


def _session_year(name: str | None) -> str:
    """The year a session starts in, however it is written: 2024-25, 2024-2025, 2024/25."""
    m = _YEAR.search(name or "")
    return m.group(1) if m else ""


async def _resolve_session(db, name: str | None) -> tuple[str | None, str | None]:
    """Return (academic_year_id, error). A blank session means the current one,
    resolved at commit; a named one has to exist in the school already."""
    if not (name or "").strip():
        return None, None
    year = _session_year(name)
    if not year:
        return None, f"bad session: {name} (write it like 2024-25)"
    row = (await db.execute(text(
        "SELECT id FROM academic_years WHERE left(name, 4) = :y "
        "OR extract(year FROM start_date)::text = :y ORDER BY is_current DESC LIMIT 1"
    ), {"y": year})).first()
    if row is None:
        return None, f"session not found: {name}"
    return str(row.id), None


def _roll_key(raw: dict) -> tuple:
    """Rolls clash only inside one class-section of one session."""
    return (_session_year(raw.get("session")), raw.get("class_name"), raw.get("section_name"), raw.get("roll_no"))


_AADHAAR = re.compile(r"^[2-9][0-9]{11}$")
_SESSION_STATUSES = {"active", "promoted", "completed", "withdrawn", "transferred"}
_STATUS_WORDS = {"passed out": "completed", "passed": "completed", "left": "withdrawn", "tc issued": "transferred"}

# Template column -> the student-profile key the admission form writes, so an
# imported student reads the same on every screen as one admitted by hand.
_PROFILE_KEYS: dict[str, tuple[str, ...]] = {
    "blood_group": ("bloodGroup",), "category": ("category",), "religion": ("religion",),
    "nationality": ("nationality",), "aadhaar": ("aadhar", "aadhaar"), "pen": ("pen",),
    "apaar": ("apaar",), "smart_card": ("smartCard",), "reg_no": ("regNo",),
    "admission_type": ("admissionType",), "previous_school": ("previousSchool",),
    "email": ("email",), "phone": ("phone", "contact"), "address": ("address", "currentAddress"),
    "city": ("city",), "state": ("state",), "pincode": ("pincode",), "remarks": ("remarks",),
    "father_name": ("fatherName",), "father_occupation": ("fatherOccupation",),
    "father_aadhaar": ("fatherAadhar",), "mother_name": ("motherName",),
    "mother_occupation": ("motherOccupation",), "mother_aadhaar": ("motherAadhar",),
    # The rest of what the two Add Student forms save (Search Student's dialog
    # and Start Admission), so an imported student opens in either one filled in.
    "orig_admission_date": ("admissionDate", "joiningDate"),
    "father_phone": ("fatherContact",), "mother_phone": ("motherContact",),
    "guardian_name": ("guardianName",), "guardian_phone": ("guardianPhone",), "guardian_email": ("guardianEmail",),
    "height": ("height",), "weight": ("weight",),
    "father_qualification": ("fatherQualification",), "mother_qualification": ("motherQualification",),
    "permanent_address": ("permanentAddress",), "fee_plan": ("feePlan",),
    "hostel_required": ("hostelRequired",), "hostel_name": ("hostelName",), "hostel_room": ("hostelRoom",),
    "transport_required": ("transportRequired",), "transport_route": ("transportRoute",), "bus_no": ("busNo",),
}
_PHONE_COLS = frozenset({"phone", "father_phone", "mother_phone", "guardian_phone"})
# The previous school / class the Start Admission form keeps as Academic Information rows.
_ACADEMIC = (("prev_course", "course"), ("prev_passing_year", "passingYear"),
             ("prev_marks", "marks"), ("prev_institution", "institution"))
# The Start Admission form's radio choices, as it saves them.
_CHOICES = {
    "hostel_required": ("Hostel Required", ("No", "Yes")),
    "transport_required": ("Transport Required", ("No", "One Way", "Both Way")),
}
_CHOICE_WORDS = {"y": "Yes", "n": "No", "one-way": "One Way", "oneway": "One Way", "both": "Both Way",
                 "both-way": "Both Way", "bothway": "Both Way", "two way": "Both Way"}
# Default fee plans every school has (portals/principal/lib/fees.ts DEFAULT_FEE_PLANS).
_DEFAULT_FEE_PLANS = ("REGULAR", "CONCESSION")


def _digits(v) -> str:
    return re.sub(r"[\s-]", "", str(v or ""))


def _choice(col: str, v) -> str | None:
    """A Hostel / Transport Required answer as the form saves it; "" when blank,
    None when it is not one of the form's choices."""
    typed = " ".join(str(v or "").split())
    if not typed:
        return ""
    _label, options = _CHOICES[col]
    word = _CHOICE_WORDS.get(typed.lower(), typed)
    return next((o for o in options if o.lower() == word.lower()), None)


async def _fee_plan_names(db) -> list[str]:
    """The fee plans the admission form offers: the school's own (Setup > Fee
    Structure) and the two every school has."""
    value = (await db.execute(text(
        "SELECT value FROM school_settings WHERE key = 'fee_setup_config' LIMIT 1"
    ))).scalar_one_or_none() if db is not None else None
    own = [str(p.get("name") or "").strip() for p in ((value or {}).get("plans") or []) if isinstance(p, dict)] \
        if isinstance(value, dict) else []
    return list(dict.fromkeys([n for n in own if n] + list(_DEFAULT_FEE_PLANS)))


def _fee_plan(v, names: list[str]) -> str | None:
    """The school's fee plan the row names, matched regardless of case; "" when blank."""
    typed = " ".join(str(v or "").split())
    if not typed:
        return ""
    return next((n for n in names if n.lower() == typed.lower()), None)


def _fill_profile(raw: dict, profile: dict, fee_plans: list[str] | None = None) -> int:
    """Write a row's details onto a student's profile under the keys the Add
    Student forms write, filling only what the profile does not have yet (never
    overwriting what the school already recorded). Returns how many were filled."""
    filled = 0

    def put(key: str, value) -> None:
        nonlocal filled
        if value and not profile.get(key):
            profile[key] = value
            filled += 1

    for col, keys in _PROFILE_KEYS.items():
        value = (raw.get(col) or "").strip() if isinstance(raw.get(col), str) else raw.get(col)
        if not value:
            continue
        if col in ("aadhaar", "father_aadhaar", "mother_aadhaar", "apaar"):
            value = _digits(value)
        elif col in _PHONE_COLS:
            value = _mobile(value) or value
        elif col in _CHOICES:
            value = _choice(col, value) or value
        elif col == "fee_plan":
            value = _fee_plan(value, fee_plans or list(_DEFAULT_FEE_PLANS)) or value
        for key in keys:
            put(key, value)
    # As the Search Student form saves them: the contact number is the student's,
    # else the father's, else the mother's; the parent is the father, else the
    # guardian, else the mother; the parent email is the father's or mother's.
    contact = next((m for m in (_mobile(raw.get(c)) for c in ("phone", "father_phone", "mother_phone")) if m), None)
    put("phone", contact)
    put("contact", contact)
    put("parent", next((str(raw[c]).strip() for c in ("father_name", "guardian_name", "mother_name")
                        if str(raw.get(c) or "").strip()), None))
    put("parentEmail", next((str(raw[c]).strip() for c in ("father_email", "mother_email")
                             if str(raw.get(c) or "").strip()), None))
    # Start Admission's Academic Information: one previous class or course per row.
    academic = {key: str(raw.get(col) or "").strip() for col, key in _ACADEMIC}
    if any(academic.values()) and not profile.get("academic"):
        profile["academic"] = [academic]
        filled += 1
    return filled


_MOBILE = re.compile(r"^[6-9]\d{9}$")
_MOBILE_RULE = "a 10-digit mobile number starting with 6, 7, 8 or 9"
_PHONES = (("father_phone", "father"), ("mother_phone", "mother"), ("guardian_phone", "guardian"))
_PARENT_NAMES = ("father_name", "mother_name", "guardian_name")


def _mobile(v) -> str | None:
    """A mobile number as ten digits: spaces, dashes, brackets, +91 and a leading
    0 are what people type around it. Anything else -> None."""
    d = re.sub(r"[\s\-().]", "", str(v or ""))
    if d.startswith("+91"):
        d = d[3:]
    elif len(d) == 12 and d.startswith("91"):
        d = d[2:]
    elif len(d) == 11 and d.startswith("0"):
        d = d[1:]
    return d if _MOBILE.match(d) else None


def can_set_up(principal: Principal) -> bool:
    """Who may have a sheet add sessions, classes and sections it names: the
    same people who can add them under Academics."""
    return principal.has(Permission.ERP_MANAGE)


async def _log(db, principal: Principal, batch, action: str, summary: str) -> None:
    """One line of the batch's activity, which also shows in the school's Audit Log.
    By SQL: the AuditEvent model carries an updated_at the table does not have."""
    await db.execute(text(
        "INSERT INTO audit_events (school_id, actor_user_id, action, entity_type, entity_id, summary, created_at) "
        "VALUES (CAST(:school AS uuid), CAST(:actor AS uuid), :action, 'migration_batch', CAST(:batch AS uuid), "
        ":summary, clock_timestamp())"
    ), {"school": str(active_school_id(principal)), "actor": str(principal.user_id) if principal.user_id else None,
        "action": f"bulk_import.{action}", "batch": str(batch.id), "summary": summary[:2000]})


def _session_status(raw: dict) -> str | None:
    s = (raw.get("session_status") or "").strip().lower()
    return _STATUS_WORDS.get(s, s) or None


async def _get_batch(db, batch_id):
    batch = await MigrationBatchRepository(db).get(batch_id)
    if batch is None:
        raise NotFoundError("Migration batch not found")
    return batch


async def _rows(db, batch_id) -> list[MigrationRow]:
    # Every row: a sheet with each student once per session runs past a thousand
    # rows, and rows beyond the old limit of 1000 were silently never processed.
    rows, _ = await MigrationRowRepository(db).list_paginated(
        limit=50000, offset=0, order_by=MigrationRow.row_index, batch_id=batch_id
    )
    return rows


# --------------------------------------------------------------------------- #
# pipeline
# --------------------------------------------------------------------------- #
@router.post("/batches", response_model=MigrationBatchOut, status_code=status.HTTP_201_CREATED)
async def create_batch(
    body: BatchCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    batch = await MigrationBatchRepository(db).create(
        school_id=active_school_id(principal),
        source_system=body.source_system,
        file_name=body.file_name,
        uploaded_by=principal.user_id,
        status="uploaded",
    )
    return _batch_out(batch)


@router.post("/batches/{batch_id}/rows", response_model=MigrationBatchOut)
async def upload_rows(
    batch_id: str,
    body: RowsUpload,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    batch = await _get_batch(db, batch_id)
    if batch.status not in ("uploaded",):
        raise AppError(f"Rows can only be added while the batch is 'uploaded' (now '{batch.status}')")
    school_id = active_school_id(principal)
    existing = await _rows(db, batch_id)
    start = len(existing)
    repo = MigrationRowRepository(db)
    for i, r in enumerate(body.rows):
        await repo.create(
            school_id=school_id, batch_id=batch.id, row_index=start + i,
            raw=r.model_dump(), status="uploaded",
        )
    await MigrationBatchRepository(db).update(batch, total_rows=start + len(body.rows))
    await _log(db, principal, batch, "uploaded", f"Uploaded {batch.file_name or 'a sheet'}: {len(body.rows)} rows")
    return _batch_out(batch)


def _blank(v) -> bool:
    return not str(v or "").strip()


async def _validate_row(db, raw: dict, seen_roll: dict[tuple, int], row_index: int,
                        can_create: bool = False, require_aadhaar: bool = False,
                        fee_plans: list[str] | None = None) -> list[str]:
    """The validation rules for one mapped source row (shared by validate + retry).

    ``can_create``: a session, class or section the row names that the school
    has not set up is made at commit (see ``_ensure_section``), so it is not an
    error - for someone allowed to add them under Academics.

    ``require_aadhaar``: the school's "Require Aadhaar at admission" setting
    (aadhaar_rule.is_required), which the Add Student forms apply: the student's,
    father's and mother's numbers are then required on every row too.

    ``fee_plans``: the school's fee plan names; a Fee Plan the school does not
    have is refused, as the form only offers those."""
    errs: list[str] = []
    # What a student cannot be admitted without: what the Add Student form
    # insists on (a name, an admission number), and what a school moving its
    # records in was refused without (gender, date of birth, class, section).
    for col, label in (("admission_no", "admission_no"), ("first_name", "name"),
                       ("gender", "gender"), ("date_of_birth", "date_of_birth"),
                       ("class_name", "class"), ("section_name", "section")):
        if _blank(raw.get(col)):
            errs.append(f"missing {label}")
    if all(_blank(raw.get(c)) for c in _PARENT_NAMES):
        errs.append("missing parent: give father_name, mother_name or guardian_name")
    # The reason names the rule in full: "0000000166 (a 10-digit mobile number)"
    # refused a number that IS ten digits, so a sheet whose every row was
    # refused for it read as an import that silently lost its students
    # (sheet Pushkar BUG-170). An Indian mobile starts with 6, 7, 8 or 9.
    for col, who in _PHONES:
        if not _blank(raw.get(col)) and _mobile(raw[col]) is None:
            errs.append(f"bad {who} phone: {raw[col]} ({_MOBILE_RULE})")
    if not _blank(raw.get("phone")) and _mobile(raw["phone"]) is None:
        errs.append(f"bad phone: {raw['phone']} ({_MOBILE_RULE})")
    if all(_blank(raw.get(c)) for c in ("phone", *(c for c, _w in _PHONES))):
        errs.append("missing mobile number: give Contact No., father_phone, mother_phone or guardian_phone")
    if require_aadhaar:
        for col, who in (("aadhaar", "student"), ("father_aadhaar", "father"), ("mother_aadhaar", "mother")):
            if _blank(raw.get(col)):
                errs.append(f"missing {who} Aadhaar (this school requires Aadhaar at admission: Admission Settings)")
    for col, (label, options) in _CHOICES.items():
        if not _blank(raw.get(col)) and _choice(col, raw[col]) is None:
            errs.append(f"bad {label}: {raw[col]} (use {', '.join(options[:-1])} or {options[-1]})")
    if fee_plans is not None and not _blank(raw.get("fee_plan")) and _fee_plan(raw["fee_plan"], fee_plans) is None:
        errs.append(f"fee plan not found: {raw['fee_plan']} (the school's plans: {', '.join(fee_plans)})")
    if raw.get("date_of_birth") and _parse_date(raw["date_of_birth"]) is None:
        errs.append(f"bad date_of_birth: {raw['date_of_birth']}")
    # Gender is stored as one of three words, whatever the spreadsheet called
    # it. "M" and "boy" are understood and normalised; a word nobody can act on
    # is refused here rather than stored as typed, which is what left students
    # in the roster reading "M" and counted in no gender card (STU-073). Upload
    # Student has always refused the same values.
    if not _blank(raw.get("gender")) and not normalise_gender(raw.get("gender"))[1]:
        errs.append(f"bad gender: {raw['gender']} (use Male, Female or Other)")
    year_id = None
    if (raw.get("session") or "").strip():
        year_id, ses_err = await _resolve_session(db, raw.get("session"))
        if ses_err and ses_err.startswith("session not found") and can_create:
            why = session_name_problem(raw["session"].strip())
            if why:
                errs.append(f"bad session: {raw['session']} ({why})")
        elif ses_err:
            errs.append(ses_err if not ses_err.startswith("session not found")
                        else f"{ses_err} (add it under Academic Years, or ask the principal to upload)")
    section_id, sec_err = await _resolve_section(
        db, raw.get("class_name"), raw.get("section_name"),
        year_id or (await _current_year_id(db) if db is not None else None),
    )
    if sec_err and can_create:
        if sec_err.startswith("class not found"):
            why = class_name_problem(" ".join(str(raw["class_name"]).split()))
            if why:
                errs.append(f"bad class: {raw['class_name']} ({why})")
    elif sec_err:
        errs.append(f"{sec_err} (add it under Academics, or ask the principal to upload)")
    status = _session_status(raw)
    if status and status not in _SESSION_STATUSES:
        errs.append(f"bad session_status: {raw['session_status']} (use Promoted, Completed, Withdrawn or Transferred)")
    if raw.get("orig_admission_date") and _parse_date(raw["orig_admission_date"]) is None:
        errs.append(f"bad admission date: {raw['orig_admission_date']}")
    for col, who in (("aadhaar", "student"), ("father_aadhaar", "father"), ("mother_aadhaar", "mother")):
        if raw.get(col) and not _AADHAAR.match(_digits(raw[col])):
            errs.append(f"bad {who} Aadhaar: {raw[col]} (12 digits, not starting with 0 or 1)")
    if raw.get("apaar") and not re.fullmatch(r"\d{12}", _digits(raw["apaar"])):
        errs.append(f"bad APAAR: {raw['apaar']} (12 digits)")
    # The same student twice in one session: one of the two rows is a mistake.
    if raw.get("admission_no"):
        who = ("student", raw["admission_no"].strip().lower(), _session_year(raw.get("session")))
        if who in seen_roll:
            errs.append(f"{raw['admission_no']} is already in this session at row {seen_roll[who] + 1}")
        else:
            seen_roll[who] = row_index
    # duplicate roll within the same section, inside this batch. The row is
    # named the way the screen numbers it - `row_index` is 0-based, and the rows
    # table, the Fix button and its dialog all show `row_index + 1`, so the raw
    # index read as "(row 0)" and pointed at a row nobody could see (STU-064).
    # The session is part of the key: Roll 1 in Class 5-A this year and Roll 1
    # in Class 5-A last year are two different pupils.
    if raw.get("roll_no") and raw.get("section_name"):
        key = _roll_key(raw)
        if key in seen_roll:
            errs.append(
                f"duplicate roll {raw['roll_no']} in {key[1]}-{key[2]} "
                f"(row {seen_roll[key] + 1})"
            )
        else:
            seen_roll[key] = row_index
        # ...and a roll already held in the school by someone else in that session.
        if db is not None and section_id and not errs:
            taken = (await db.execute(text(
                "SELECT s.first_name || COALESCE(' ' || s.last_name, '') FROM student_enrollments e "
                "JOIN students s ON s.id = e.student_id "
                "WHERE e.section_id = CAST(:sec AS uuid) AND e.roll_no = :roll "
                "AND e.academic_year_id = COALESCE(CAST(:y AS uuid), "
                "    (SELECT id FROM academic_years WHERE is_current LIMIT 1)) "
                "AND lower(s.admission_no) <> lower(:adm) LIMIT 1"
            ), {"sec": section_id, "roll": str(raw["roll_no"]), "y": year_id,
                "adm": raw.get("admission_no") or ""})).scalar_one_or_none()
            if taken:
                errs.append(f"roll {raw['roll_no']} in {raw['class_name']}-{raw['section_name']} is already {taken}'s")
    return errs


@router.post("/batches/{batch_id}/validate", response_model=MigrationBatchOut)
async def validate_batch(
    batch_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    batch = await _get_batch(db, batch_id)
    rows = await _rows(db, batch_id)
    seen_roll: dict[tuple, int] = {}
    invalid = 0
    create = can_set_up(principal)
    aadhaar, plans = await aadhaar_rule.is_required(db), await _fee_plan_names(db)
    for row in rows:
        errs = await _validate_row(db, row.raw, seen_roll, row.row_index, create, aadhaar, plans)
        row.validation_errors = errs or None
        row.status = "invalid" if errs else "valid"
        if errs:
            invalid += 1
    await _log(db, principal, batch, "validated", f"Checked {len(rows)} rows of {batch.file_name or 'the sheet'}: "
         f"{len(rows) - invalid} ready, {invalid} with problems")
    await db.flush()
    await MigrationBatchRepository(db).update(batch, status="validated", error_count=invalid)
    return _batch_out(batch)


@router.patch("/batches/{batch_id}/rows/{row_id}", response_model=MigrationRowOut)
async def fix_row(
    batch_id: str,
    row_id: str,
    body: RowFix,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationRowOut:
    """Correct the source values of a row that failed — the prelude to a retry.
    Only rows that are not yet provisioned can be edited."""
    batch = await _get_batch(db, batch_id)
    row = await MigrationRowRepository(db).get(row_id)
    if row is None or str(row.batch_id) != batch_id:
        raise NotFoundError("Row not found")
    if row.status in ("committed", "rolled_back"):
        raise AppError(f"A {row.status} row cannot be edited")
    # Through the repository, which reloads what the UPDATE expired (updated_at):
    # reading that in _ser made the first save of every row a 500 (STU-065).
    row.validation_errors = None
    before = dict(row.raw or {})
    changed = {k: v for k, v in body.raw.items() if v is not None}
    await MigrationRowRepository(db).update(row, raw={**before, **changed})
    edits = [f"{k} {before.get(k) or '(blank)'} -> {v or '(blank)'}" for k, v in changed.items()
             if str(before.get(k) or "") != str(v or "")]
    if edits:
        await _log(db, principal, batch, "row_fixed",
             f"Row {row.row_index + 1} ({before.get('admission_no') or 'no admission no'}): " + "; ".join(edits))
    await db.commit()
    return MigrationRowOut.model_validate(_ser(row))


@router.post("/batches/{batch_id}/retry", response_model=MigrationBatchOut)
async def retry_failed_rows(
    batch_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    """Re-process the rows that did not make it: invalid rows are validated
    again (after a fix), and rows whose provisioning failed are provisioned
    again. Rows that already went through are untouched. Once the batch has been
    committed, a row that now validates is provisioned right away; before that it
    simply rejoins the pipeline at the batch's current step."""
    batch = await _get_batch(db, batch_id)
    if batch.status == "uploaded":
        raise AppError("Validate the batch first")
    school_id = active_school_id(principal)
    rows = await _rows(db, batch_id)
    seen_roll: dict[tuple, int] = {}
    for row in rows:  # rolls of the rows that are already fine, for the duplicate check
        if row.status not in ("invalid", "failed") and row.raw.get("roll_no") and row.raw.get("section_name"):
            seen_roll.setdefault(_roll_key(row.raw), row.row_index)
        if row.status not in ("invalid", "failed") and row.raw.get("admission_no"):
            seen_roll.setdefault(("student", row.raw["admission_no"].strip().lower(),
                                  _session_year(row.raw.get("session"))), row.row_index)

    committed_batch = batch.status in ("committed", "failed") and batch.completed_at is not None
    ay_id = None
    if committed_batch:
        ay_rows, _c = await AcademicYearRepository(db).list_paginated(limit=1, offset=0, is_current=True)
        ay_id = str(ay_rows[0].id) if ay_rows else None

    fixed = success = 0
    create = can_set_up(principal)
    aadhaar, plans = await aadhaar_rule.is_required(db), await _fee_plan_names(db)
    setup: list[str] = []
    for row in rows:
        if row.status not in ("invalid", "failed"):
            continue
        errs = await _validate_row(db, row.raw, seen_roll, row.row_index, create, aadhaar, plans)
        if errs:
            row.validation_errors = errs
            row.status = "invalid"
            continue
        row.validation_errors = None
        fixed += 1
        if not committed_batch:
            # Rejoin at the batch's step: validated → valid, deduped/staged → staged.
            if batch.status in ("deduped", "staged"):
                row.dedup_status = row.dedup_status or "new"
                row.status = "staged" if row.dedup_status == "new" else "valid"
            else:
                row.status = "valid"
            continue
        try:
            async with db.begin_nested():
                sid, prov = await _provision(db, school_id, batch, row.raw, ay_id, create)
            row.status = "committed"
            row.student_id = sid
            row.provisioning = prov
            setup += prov.get("setup", [])
            success += 1
        except Exception as exc:  # noqa: BLE001 — isolate a bad row, keep going
            row.status = "failed"
            row.validation_errors = [f"provision failed: {exc}"]
    await _log(db, principal, batch, "retried", f"Retried the rows with problems: {fixed} now pass"
         + (f", {success} imported" if committed_batch else "")
         + (f"; added {', '.join(setup)}" if setup else ""))
    await db.flush()
    remaining = sum(1 for r in rows if r.status in ("invalid", "failed"))
    changes: dict = {"error_count": remaining}
    if committed_batch:
        changes["success_count"] = batch.success_count + success
        changes["status"] = "committed" if (batch.success_count + success) > 0 else "failed"
    await MigrationBatchRepository(db).update(batch, **changes)
    return _batch_out(batch)


def _top_problem(rows) -> str | None:
    """The problem most of a batch's refused rows share, as "bad guardian phone
    (400 rows)": the reason before the row's own value, so 400 different
    numbers refused by one rule count as one problem."""
    counts: dict[str, int] = {}
    for r in rows:
        if r.status not in ("invalid", "failed"):
            continue
        for e in r.validation_errors or []:
            key = re.split(r"[:(]", str(e), maxsplit=1)[0].strip()
            if key:
                counts[key] = counts.get(key, 0) + 1
    if not counts:
        return None
    key, n = max(counts.items(), key=lambda kv: kv[1])
    return f"{key} ({n} row{'s' if n != 1 else ''})"


@router.post("/batches/{batch_id}/dedupe", response_model=MigrationBatchOut)
async def dedupe_batch(
    batch_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    batch = await _get_batch(db, batch_id)
    if batch.status not in ("validated", "deduped"):
        raise AppError("Validate the batch before de-duplicating")
    rows = await _rows(db, batch_id)
    # A batch with no row that passed validation has nothing to approve. It used
    # to move to "deduped" anyway - shown as Approved, counted under Approved in
    # the Pipeline Summary, Provision lit - and only the stage after it refused,
    # saying every valid row was a student already in the school. A sheet of
    # 400 refused rows read as 400 students approved that never arrived (sheet
    # Pushkar BUG-170). Refuse here, with the reason most of the rows share.
    if not any(r.status == "valid" for r in rows):
        raise AppError(f"Nothing to approve: none of the {len(rows)} rows passed validation"
                       + (f" (most common problem: {_top_problem(rows)})" if _top_problem(rows) else "")
                       + ". Fix the rows and Retry Failed Rows, or correct the sheet and upload it again.")
    students = StudentRepository(db)
    for row in rows:
        if row.status != "valid":
            continue
        raw = row.raw
        match = None
        if raw.get("legacy_id"):
            m, _c = await students.list_paginated(limit=1, offset=0, legacy_id=raw["legacy_id"])
            match = m[0] if m else None
        if match is None and raw.get("admission_no"):
            m, _c = await students.list_paginated(limit=1, offset=0, admission_no=raw["admission_no"])
            match = m[0] if m else None
        if match is not None:
            row.dedup_status = "matched"
            row.matched_student_id = match.id
        else:
            row.dedup_status = "new"
            row.matched_student_id = None
    await db.flush()
    await MigrationBatchRepository(db).update(batch, status="deduped")
    return _batch_out(batch)


@router.post("/batches/{batch_id}/stage", response_model=MigrationBatchOut)
async def stage_batch(
    batch_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    batch = await _get_batch(db, batch_id)
    if batch.status not in ("deduped", "staged"):
        raise AppError("De-duplicate the batch before staging")
    staged = 0
    for row in await _rows(db, batch_id):
        if row.status != "valid":
            continue
        if row.dedup_status == "new":
            row.status = "staged"
            staged += 1
        elif row.dedup_status == "matched" and row.matched_student_id:
            # A student already in the school still comes in for a session they
            # have no record of yet: that is how a past year's class is added.
            year_id, _e = await _resolve_session(db, row.raw.get("session"))
            if _e:  # a session the import adds at commit: no record of it yet, surely
                row.status = "staged"
                staged += 1
                continue
            year_id = year_id or await _current_year_id(db)
            has = (await db.execute(text(
                "SELECT 1 FROM student_enrollments WHERE student_id = :s AND academic_year_id = CAST(:y AS uuid)"
            ), {"s": str(row.matched_student_id), "y": year_id})).first() if year_id else True
            if not has:
                row.status = "staged"
                staged += 1
    await db.flush()
    await MigrationBatchRepository(db).update(batch, status="staged")
    if staged == 0:
        raise AppError("Nothing to stage — every valid row is a student already in the school for that session")
    return _batch_out(batch)


async def _current_year_id(db) -> str | None:
    ay_rows, _c = await AcademicYearRepository(db).list_paginated(limit=1, offset=0, is_current=True)
    return str(ay_rows[0].id) if ay_rows else None


def _enrolment_tag(batch) -> str:
    """Marks the class records a batch added, so rolling the batch back can take
    them off a student who was already in the school (and so is not deleted)."""
    return f"Bulk import {batch.id}"


async def _link_guardian(db, school_id: str, student_id, *, name, phone, email, relation, primary: bool) -> str | None:
    """Link one parent to the student: the parent already on file with that phone
    (a sibling's) is reused, else a new one is made. Nothing to link -> None."""
    if not (name or phone):
        return None
    grep = GuardianRepository(db)
    guardian = None
    if phone:
        g, _c = await grep.list_paginated(limit=1, offset=0, phone=phone)
        guardian = g[0] if g else None
    made = guardian is None
    if made:
        parts = (name or "Parent").split(" ", 1)
        guardian = await grep.create(
            school_id=school_id, first_name=parts[0], last_name=parts[1] if len(parts) > 1 else None,
            relation=relation, phone=phone, email=email,
        )
    linked = (await db.execute(text(
        "SELECT 1 FROM student_guardians WHERE student_id = :s AND guardian_id = :g"
    ), {"s": str(student_id), "g": str(guardian.id)})).first()
    if not linked:
        await StudentGuardianRepository(db).create(
            school_id=school_id, student_id=student_id, guardian_id=guardian.id, is_primary=primary
        )
    return "created" if made else "linked existing (sibling merge)"


async def _provision(db, school_id: str, batch, raw: dict, ay_id: str | None,
                     can_create: bool = False) -> tuple[str, dict]:
    """The single-transaction provisioning for one row (called inside a savepoint).

    One row is one student in one session (``ay_id`` is the current session,
    used when the row names none). The student is made the first time their
    admission number is seen - in the school or earlier in this batch - and each
    row adds that session's class record, so a student listed once per session
    arrives with their whole class history. Only a current-session row places
    the student in a class today; a student with past rows only (a pupil who has
    left) is kept inactive with no class.

    With ``can_create``, a session, class or section the row names that is not
    set up yet is added first (and found, not added again, by the next row that
    names it). What was added is kept in ``prov["created"]`` for a rollback."""
    created: dict = {}
    if can_create and not _blank(raw.get("session")):
        year_id = await _ensure_session(db, school_id, batch, raw["session"].strip(), created)
    else:
        year_id = (await _resolve_session(db, raw.get("session")))[0] or ay_id
    is_current = year_id is not None and year_id == ay_id
    if can_create:
        section_id = await _ensure_section(db, school_id, raw.get("class_name"), raw.get("section_name"),
                                           year_id, ay_id, created)
    else:
        section_id, _err = await _resolve_section(db, raw.get("class_name"), raw.get("section_name"), year_id)
    orig = _parse_date(raw.get("orig_admission_date"))
    prov: dict = {}
    if created:
        prov["setup"] = created.pop("names")
        prov["created"] = created

    found, _c = await StudentRepository(db).list_paginated(limit=1, offset=0, admission_no=raw["admission_no"])
    student = found[0] if found else None
    if student is None:
        # P1 Student  +  P6 Attendance start (no backfill)
        student = await StudentRepository(db).create(
            school_id=school_id,
            admission_no=raw["admission_no"],
            first_name=raw["first_name"],
            last_name=raw.get("last_name"),
            gender=normalise_gender(raw.get("gender"))[0],
            date_of_birth=_parse_date(raw.get("date_of_birth")),
            roll_no=raw.get("roll_no") if is_current else None,
            section_id=section_id if is_current else None,
            academic_year_id=year_id if is_current else None,
            status="active" if is_current else "inactive",
            legacy_id=raw.get("legacy_id"),
            source_system=batch.source_system,
            migration_batch_id=batch.id,
            orig_admission_date=orig,
            attendance_from=orig or datetime.now(UTC).date(),
        )
        prov["student"] = "created"
        # P8 ID card
        await IdCardRepository(db).create(
            school_id=school_id, student_id=student.id,
            qr_code=f"SKOLAR:{raw['admission_no']}", status="issued",
        )
        prov["id_card"] = "issued"
    else:
        prov["student"] = "already in the school"
        if is_current and student.status != "active":
            student.status = "active"
        if orig and (student.orig_admission_date is None or orig < student.orig_admission_date):
            student.orig_admission_date = orig

    # The admission form's details: fill what the profile does not have yet,
    # never overwrite what the school already recorded.
    profile = dict(student.profile or {})
    filled = _fill_profile(raw, profile, await _fee_plan_names(db) if raw.get("fee_plan") else None)
    if filled:
        student.profile = profile
        prov["profile"] = f"{filled} detail{'s' if filled != 1 else ''} filled"

    # P2 Parents / guardian - sibling merge by phone
    parents = []
    for who, rel, primary in (("father", "father", True), ("mother", "mother", False)):
        done = await _link_guardian(db, school_id, student.id, name=raw.get(f"{who}_name"),
                                    phone=_mobile(raw.get(f"{who}_phone")), email=raw.get(f"{who}_email"),
                                    relation=rel, primary=primary)
        if done:
            parents.append(f"{who} {done}")
    done = await _link_guardian(db, school_id, student.id, name=raw.get("guardian_name"),
                                phone=_mobile(raw.get("guardian_phone")), email=raw.get("guardian_email"),
                                relation=raw.get("guardian_relation") or "parent", primary=not parents)
    if done:
        parents.append(f"guardian {done}")
    if parents:
        prov["parent"] = "; ".join(parents)

    # P4 Academic: this session's class record (Class History).
    if year_id:
        has = (await db.execute(text(
            "SELECT 1 FROM student_enrollments WHERE student_id = :s AND academic_year_id = CAST(:y AS uuid)"
        ), {"s": str(student.id), "y": year_id})).first()
        if has:
            prov["academic"] = "already enrolled in that session"
        else:
            class_id = None
            if section_id:
                class_id = (await db.execute(text("SELECT class_id FROM sections WHERE id = CAST(:s AS uuid)"),
                                             {"s": section_id})).scalar_one_or_none()
            start = (await db.execute(text("SELECT start_date FROM academic_years WHERE id = CAST(:y AS uuid)"),
                                      {"y": year_id})).scalar_one_or_none()
            status = _session_status(raw) or ("active" if is_current else "promoted")
            row = StudentEnrollment(
                school_id=school_id, student_id=student.id, academic_year_id=year_id,
                class_id=class_id, section_id=section_id, roll_no=raw.get("roll_no"),
                admission_no=raw["admission_no"], enrolled_on=start or orig,
                status=status, is_current=False, notes=_enrolment_tag(batch),
            )
            db.add(row)
            await db.flush()
            if is_current and status == "active":
                await _set_current(db, row)
            placed = (await db.execute(text(
                "SELECT c.name || '-' || s.name FROM sections s JOIN classes c ON c.id = s.class_id "
                "WHERE s.id = CAST(:s AS uuid)"), {"s": section_id})).scalar_one_or_none() if section_id else None
            prov["academic"] = f"{'current' if is_current else 'past'} session: {placed or 'no class'} ({status})"
    else:
        prov["academic"] = "no current session set up"
    prov["attendance"] = "started (no backfill)"

    # P3 / P5 / P7 — cross-service, recorded for dispatch by the provisioning engine
    prov["auth"] = f"recorded → user '{raw['admission_no']}' (role student, temp password, must_reset)"
    prov["fees"] = f"recorded → opening balance {raw.get('prior_dues') or 0}"
    prov["comm"] = f"recorded → credentials to {raw.get('guardian_phone') or raw.get('father_phone') or raw.get('mother_phone') or raw.get('guardian_email') or 'parent'}"
    return str(student.id), prov


@router.post("/batches/{batch_id}/commit", response_model=MigrationBatchOut)
async def commit_batch(
    batch_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    batch = await _get_batch(db, batch_id)
    if batch.status not in ("staged", "committed"):
        raise AppError("Stage the batch before committing")
    school_id = active_school_id(principal)
    ay_rows, _c = await AcademicYearRepository(db).list_paginated(limit=1, offset=0, is_current=True)
    ay_id = str(ay_rows[0].id) if ay_rows else None

    success = errors = 0
    create = can_set_up(principal)
    setup: list[str] = []
    for row in await _rows(db, batch_id):
        if row.status != "staged":
            continue
        try:
            async with db.begin_nested():   # per-row savepoint
                sid, prov = await _provision(db, school_id, batch, row.raw, ay_id, create)
            row.status = "committed"
            row.student_id = sid
            row.provisioning = prov
            setup += prov.get("setup", [])
            success += 1
        except Exception as exc:  # noqa: BLE001 — isolate a bad row, keep the batch going
            row.status = "failed"
            row.validation_errors = (row.validation_errors or []) + [f"provision failed: {exc}"]
            errors += 1
    await _log(db, principal, batch, "committed", f"Imported {success} row{'s' if success != 1 else ''}"
         + (f", {errors} failed" if errors else "") + (f"; added {', '.join(setup)}" if setup else ""))
    await db.flush()
    await MigrationBatchRepository(db).update(
        batch,
        status="committed" if success else "failed",
        success_count=success,
        error_count=batch.error_count + errors,
        completed_at=datetime.now(UTC),
    )
    return _batch_out(batch)


async def _remove_setup(db, rows) -> list[str]:
    """Take away the sessions, classes and sections a batch added - once its
    students are gone - unless something else has come to use them since."""
    made: dict[str, list[str]] = {"sections": [], "classes": [], "academic_years": []}
    for row in rows:
        for kind, ids in ((row.provisioning or {}).get("created") or {}).items():
            made.setdefault(kind, []).extend(ids)
    removed: list[str] = []
    checks = (
        ("sections", "SELECT c.name || '-' || s.name FROM sections s JOIN classes c ON c.id = s.class_id WHERE s.id = :id",
         "NOT EXISTS (SELECT 1 FROM students WHERE section_id = :id) "
         "AND NOT EXISTS (SELECT 1 FROM student_enrollments WHERE section_id = :id)", "section"),
        ("classes", "SELECT name FROM classes WHERE id = :id",
         "NOT EXISTS (SELECT 1 FROM sections WHERE class_id = :id) "
         "AND NOT EXISTS (SELECT 1 FROM student_enrollments WHERE class_id = :id)", "class"),
        ("academic_years", "SELECT name FROM academic_years WHERE id = :id",
         "NOT EXISTS (SELECT 1 FROM classes WHERE academic_year_id = :id) "
         "AND NOT EXISTS (SELECT 1 FROM student_enrollments WHERE academic_year_id = :id) "
         "AND NOT EXISTS (SELECT 1 FROM students WHERE academic_year_id = :id)", "session"),
    )
    for kind, name_sql, unused, word in checks:
        table = {"sections": "sections", "classes": "classes", "academic_years": "academic_years"}[kind]
        for id_ in dict.fromkeys(made[kind]):
            name = (await db.execute(text(name_sql.replace(":id", "CAST(:id AS uuid)")), {"id": id_})).scalar_one_or_none()
            if name is None:
                continue
            try:  # anything else pointing at it (a timetable, a fee plan) keeps it
                async with db.begin_nested():
                    gone = (await db.execute(text(
                        f"DELETE FROM {table} WHERE id = CAST(:id AS uuid) AND "
                        + unused.replace(":id", "CAST(:id AS uuid)") + " RETURNING id"
                    ), {"id": id_})).first()
            except Exception:  # noqa: BLE001
                gone = None
            if gone:
                removed.append(f"{word} {name}")
    return removed


async def _undo_import(db, school_id: str, batch, rows) -> tuple[int, list[str]]:
    """Take out of the school what a batch brought in: the students it created,
    the class records it added to students already there, the parents left with
    no child, and the sessions, classes and sections nothing else uses. Its
    committed rows are marked rolled back. Shared by Rollback and Delete.
    Returns (rows undone, setup removed)."""
    # The guardians this batch's students are linked to, before the students go:
    # deleting a student cascades to the LINK, not to the guardian, so a rolled
    # back batch used to leave its parents behind - listed on the Parents screen
    # with no child and counted in Total Parents (STU-069).
    parents = (await db.execute(text(
        "SELECT DISTINCT sg.guardian_id FROM student_guardians sg "
        "JOIN students s ON s.id = sg.student_id "
        "WHERE s.school_id = :school AND s.migration_batch_id = :batch"
    ), {"school": str(school_id), "batch": str(batch.id)})).scalars().all()
    # Class records the batch added to students who were already in the school
    # (a past session imported for them). The students themselves stay, and so
    # do the profile details the batch filled in for them.
    await db.execute(text("DELETE FROM student_enrollments WHERE notes = :tag"), {"tag": _enrolment_tag(batch)})
    # Delete every student this batch created (cascades to guardian links, ID
    # cards and their class records).
    await db.execute(
        delete(Student).where(
            Student.school_id == school_id, Student.migration_batch_id == batch.id
        )
    )
    # Only the ones nobody is left to belong to: a guardian the batch linked to a
    # sibling already in the school keeps that child, and the school keeps them.
    for guardian_id in parents:
        await db.execute(text(
            "DELETE FROM guardians g WHERE g.id = :gid "
            "AND NOT EXISTS (SELECT 1 FROM student_guardians sg WHERE sg.guardian_id = g.id)"
        ), {"gid": str(guardian_id)})
    removed = await _remove_setup(db, rows)
    undone = 0
    for row in rows:
        if row.status == "committed":
            row.status = "rolled_back"
            row.student_id = None
            undone += 1
    return undone, removed


@router.post("/batches/{batch_id}/rollback", response_model=MigrationBatchOut)
async def rollback_batch(
    batch_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    batch = await _get_batch(db, batch_id)
    school_id = active_school_id(principal)
    rows = await _rows(db, batch_id)
    undone, removed = await _undo_import(db, school_id, batch, rows)
    await _log(db, principal, batch, "rolled_back", f"Rolled back {undone} imported row{'s' if undone != 1 else ''}"
         + (f"; removed {', '.join(removed)}" if removed else ""))
    await db.flush()
    await MigrationBatchRepository(db).update(
        batch, status="rolled_back", success_count=0, completed_at=datetime.now(UTC)
    )
    return _batch_out(batch)


# --------------------------------------------------------------------------- #
# edit and delete a batch (sheet Pushkar BUG-171)
# --------------------------------------------------------------------------- #
@router.patch("/batches/{batch_id}", response_model=MigrationBatchOut)
async def rename_batch(
    batch_id: str,
    body: BatchUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    """Edit a batch: its name. A batch is otherwise its rows, and those are
    corrected one by one (Fix row, then Retry Failed Rows) - the sheet's values
    are not edited wholesale once uploaded."""
    batch = await _get_batch(db, batch_id)
    before = batch.source_system
    if body.source_system != before:
        await MigrationBatchRepository(db).update(batch, source_system=body.source_system)
        await _log(db, principal, batch, "renamed", f"Renamed the batch {before} -> {body.source_system}")
    return _batch_out(batch, await _user_names(db, [batch.uploaded_by]))


async def _impact(db, school_id: str, batch) -> MigrationBatchImpact:
    """What deleting the batch would take out of the school, counted now."""
    params = {"school": str(school_id), "batch": str(batch.id)}
    students = (await db.execute(text(
        "SELECT count(*) FROM students WHERE school_id = CAST(:school AS uuid) "
        "AND migration_batch_id = CAST(:batch AS uuid)"
    ), params)).scalar_one()
    class_records = (await db.execute(text(
        "SELECT count(*) FROM student_enrollments WHERE notes = :tag"
    ), {"tag": _enrolment_tag(batch)})).scalar_one()
    # The parents _undo_import deletes: linked to this batch's students and to
    # no other child.
    parents = (await db.execute(text(
        "SELECT count(DISTINCT sg.guardian_id) FROM student_guardians sg "
        "JOIN students s ON s.id = sg.student_id "
        "WHERE s.school_id = CAST(:school AS uuid) AND s.migration_batch_id = CAST(:batch AS uuid) "
        "AND NOT EXISTS (SELECT 1 FROM student_guardians o JOIN students os ON os.id = o.student_id "
        "  WHERE o.guardian_id = sg.guardian_id "
        "  AND os.migration_batch_id IS DISTINCT FROM CAST(:batch AS uuid))"
    ), params)).scalar_one()
    return MigrationBatchImpact(rows=batch.total_rows or 0, students=int(students or 0),
                                class_records=int(class_records or 0), parents=int(parents or 0))


@router.get("/batches/{batch_id}/impact", response_model=MigrationBatchImpact)
async def batch_impact(
    batch_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchImpact:
    """For the Delete confirmation: exactly what would be removed."""
    batch = await _get_batch(db, batch_id)
    return await _impact(db, active_school_id(principal), batch)


@router.delete("/batches/{batch_id}", response_model=MigrationBatchImpact)
async def delete_batch(
    batch_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchImpact:
    """Delete a batch and its rows - only once nothing it brought in is still in
    the school. A batch whose students are there is refused with a pointer to
    Rollback: a Delete never takes students out (the school's choice, sheet
    Pushkar BUG-171), and a batch deleted with its students left behind could
    never be rolled back afterwards, nor say where they came from. The screen
    reads the same counts (GET .../impact) first. The activity lines stay in
    the Audit Log."""
    batch = await _get_batch(db, batch_id)
    impact = await _impact(db, active_school_id(principal), batch)
    if impact.students or impact.class_records:
        held = [f"{n} {w}{'s' if n != 1 else ''}" for n, w in (
            (impact.students, "student"), (impact.class_records, "past-session class record")) if n]
        raise AppError(f"This batch still has {' and '.join(held)} in the school. "
                       "Roll the batch back first, then delete it.")
    await _log(db, principal, batch, "deleted",
               f"Deleted the batch {batch.source_system} ({impact.rows} row{'s' if impact.rows != 1 else ''})")
    await db.execute(text("DELETE FROM migration_batches WHERE id = CAST(:id AS uuid)"), {"id": str(batch.id)})
    return impact


@router.get("/summary", response_model=MigrationSummaryOut)
async def import_summary(
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationSummaryOut:
    """The page's KPIs and Pipeline Summary, over every batch of the school and
    counted from the rows (sheet Pushkar BUG-170). The page counted batches by
    their status, from the first 100 only: a batch whose 400 rows were all
    refused and then "approved" read as Approved, with 0 Failed; one that
    provisioned 93 of 400 read as Provisioned; Rows Imported added up rows, not
    the students actually in the school."""
    school = {"school": str(active_school_id(principal))}
    batches = (await db.execute(text(
        "SELECT count(*) AS n, count(*) FILTER (WHERE status = 'committed') AS provisioned, "
        "count(*) FILTER (WHERE status = 'uploaded') AS pending FROM migration_batches "
        "WHERE school_id = CAST(:school AS uuid)"
    ), school)).one()
    counts = (await db.execute(text(
        "SELECT b.status AS batch_status, r.status, count(*) AS n FROM migration_rows r "
        "JOIN migration_batches b ON b.id = r.batch_id WHERE b.school_id = CAST(:school AS uuid) "
        "GROUP BY b.status, r.status"
    ), school)).all()
    students = (await db.execute(text(
        "SELECT count(*) FROM students WHERE school_id = CAST(:school AS uuid) AND migration_batch_id IS NOT NULL"
    ), school)).scalar_one()
    rows = _row_buckets((c.batch_status, c.status, c.n) for c in counts)
    return MigrationSummaryOut(
        batches=batches.n, batches_provisioned=batches.provisioned, batches_pending_validation=batches.pending,
        total_rows=sum(rows.values()), students=int(students or 0), rows=rows,
    )


def _row_buckets(counts) -> dict[str, int]:
    """(batch status, row status, n) -> rows by where they are in the pipeline.
    A row still "valid" after its batch went past Approve was not staged: it is
    a student already in the school for that session, so it was skipped."""
    out = dict.fromkeys(("uploaded", "validated", "approved", "provisioned", "failed", "skipped", "rolled_back"), 0)
    for batch_status, status, n in counts:
        if status == "valid":
            key = "validated" if batch_status in ("uploaded", "validated") else "skipped"
        else:
            key = {"uploaded": "uploaded", "staged": "approved", "committed": "provisioned",
                   "invalid": "failed", "failed": "failed", "rolled_back": "rolled_back"}.get(status)
        if key:
            out[key] += int(n)
    return out


# --------------------------------------------------------------------------- #
# read
# --------------------------------------------------------------------------- #
@router.get("/batches", response_model=Page[MigrationBatchOut])
async def list_batches(
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[MigrationBatchOut]:
    rows, total = await MigrationBatchRepository(db).list_paginated(limit=pg.limit, offset=pg.offset)
    names = await _user_names(db, [r.uploaded_by for r in rows])
    return Page.create([_batch_out(r, names) for r in rows], total=total, params=pg)


@router.get("/batches/{batch_id}", response_model=MigrationBatchOut)
async def get_batch(
    batch_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    batch = await _get_batch(db, batch_id)
    return _batch_out(batch, await _user_names(db, [batch.uploaded_by]))


@router.get("/batches/{batch_id}/rows", response_model=Page[MigrationRowOut])
async def list_rows(
    batch_id: str,
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[MigrationRowOut]:
    rows, total = await MigrationRowRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, order_by=MigrationRow.row_index, batch_id=batch_id
    )
    return Page.create([MigrationRowOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


# --------------------------------------------------------------------------- #
# the uploaded file, and who did what
# --------------------------------------------------------------------------- #
_FILE_TYPES = {
    ".csv": "text/csv",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xls": "application/vnd.ms-excel",
}


@router.put("/batches/{batch_id}/file", response_model=MigrationBatchOut)
async def keep_file(
    batch_id: str,
    body: BatchFileUpload,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MigrationBatchOut:
    """Keep the sheet a batch was read from, so it can be downloaded later."""
    batch = await _get_batch(db, batch_id)
    raw_b64 = body.data.split(",", 1)[1] if body.data.startswith("data:") else body.data
    try:
        size = len(base64.b64decode(raw_b64, validate=True))
    except (binascii.Error, ValueError):
        raise AppError("The file did not arrive whole; upload it again") from None
    if size > 10 * 1024 * 1024:
        raise AppError("A sheet of more than 10 MB is not kept")
    ext = ("." + body.file_name.rsplit(".", 1)[-1].lower()) if "." in body.file_name else ""
    content_type = body.content_type or _FILE_TYPES.get(ext) or "application/octet-stream"
    ref = await asyncio.to_thread(store_upload, raw_b64=raw_b64, filename=body.file_name,
                                  content_type=content_type, key_prefix="imports",
                                  school_id=str(batch.school_id))
    await db.execute(text(
        "UPDATE migration_batches SET file_ref = :ref, file_type = :t, file_size = :n WHERE id = CAST(:id AS uuid)"
    ), {"ref": ref, "t": content_type, "n": size, "id": str(batch.id)})
    await db.refresh(batch)
    await _log(db, principal, batch, "file_kept", f"Kept the uploaded file {body.file_name} ({_size(size)})")
    return _batch_out(batch, await _user_names(db, [batch.uploaded_by]))


def _size(n: int) -> str:
    return f"{n / 1024 / 1024:.1f} MB" if n >= 1024 * 1024 else f"{max(n // 1024, 1)} KB"


@router.get("/batches/{batch_id}/file")
async def download_file(
    batch_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Response:
    """The sheet exactly as it was uploaded."""
    batch = await _get_batch(db, batch_id)
    ref = (await db.execute(text("SELECT file_ref FROM migration_batches WHERE id = CAST(:id AS uuid)"),
                            {"id": str(batch.id)})).scalar_one_or_none()
    if not ref:
        raise NotFoundError("The file of this import was not kept (it was uploaded before files were kept)")
    try:
        data = await asyncio.to_thread(read_stored, ref)
    except ValueError:
        raise NotFoundError("The file of this import can no longer be found") from None
    name = (batch.file_name or "import.csv").replace('"', "")
    await _log(db, principal, batch, "file_downloaded", f"Downloaded the uploaded file {name}")
    await db.commit()
    return Response(content=data, media_type=batch.file_type or "application/octet-stream",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/batches/{batch_id}/activity", response_model=list[MigrationActivityOut])
async def batch_activity(
    batch_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[MigrationActivityOut]:
    """Everything done to one import, newest first, and by whom."""
    batch = await _get_batch(db, batch_id)
    rows = (await db.execute(text(
        "SELECT a.id::text AS id, a.action, a.summary, a.created_at, u.email, "
        "NULLIF(trim(u.full_name), '') AS name FROM audit_events a "
        "LEFT JOIN users u ON u.id = a.actor_user_id "
        "WHERE a.entity_type = 'migration_batch' AND a.entity_id = CAST(:id AS uuid) "
        "ORDER BY a.created_at DESC LIMIT 500"
    ), {"id": str(batch.id)})).all()
    return [MigrationActivityOut(
        id=r.id, action=r.action.removeprefix("bulk_import."), summary=r.summary,
        actor_name=r.name or r.email, actor_email=r.email, created_at=r.created_at,
    ) for r in rows]

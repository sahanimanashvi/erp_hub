"""People: students, staff, and guardians."""

from __future__ import annotations

import re
import uuid
from collections.abc import Sequence
from datetime import date as date_cls
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from skolar_common.database import enter_platform_scope
from skolar_common.exceptions import ConflictError, NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.module_access import (
    OFFICE_MODULES,
    OFFICE_ROLES,
    load_grants,
    office_modules,
    office_permissions,
)
from skolar_common.rbac import Permission, Principal, Role
from skolar_common.custom_fields import merge_into_bag, validate_values, values_of
from skolar_common.notify import notify_users
from skolar_common.results import formal_results, merge_results
from skolar_common.teacher_scope import assert_section_in_scope, my_section_ids
from sqlalchemy import false as sa_false
from sqlalchemy import func, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app import aadhaar_rule, admission_numbers
from app.api.deps import active_school_id, current_principal, get_tenant_db, require

# Imported at module level on purpose: backend/server.py loads every service
# under the same `app` package name and purges `app*` from sys.modules between
# them, so a function-local import of a sibling route module raises
# ModuleNotFoundError at request time.
from app.api.routes.certificates import _next_certificate_no, family_copy, shown_to_family
from app.api.routes.course_materials import _materials_for as materials_for_section
from app.api.routes.custom_fields import definitions_for
from app.api.routes.enrollments import open_enrollment, sync_enrollment
from app.api.routes.holidays import holiday_names_by_day
from app.api.routes.payroll_files import audit_detail_changes
from app.api.routes.salary_revisions import record_structure_change
from app.api.routes.student_ratings import rating_card
from app.api.routes.transport import bus_for_students
from app.api.routes.transport_driver import _alert_rule as transport_alert_rule
from app.api.self_link import resolve_my_staff
from app.api.serialize import orm_to_dict as _ser
from app.assignment_grades import assignment_grades
from app.attendance_days import month_span, register
from app.models import (
    AdmissionApplication,
    Certificate,
    Guardian,
    SchoolClass,
    Section,
    Staff,
    Student,
    StudentEnrollment,
    StudentGuardian,
)
from app.repositories import (
    GuardianRepository,
    StaffRepository,
    StudentGuardianRepository,
    StudentRepository,
)
from app.schemas import (
    GuardianCreate,
    GuardianOut,
    GuardianRow,
    GuardianStudentLink,
    GuardianUpdate,
    StaffCreate,
    StaffOut,
    StaffSelfUpdate,
    StaffUpdate,
    StudentCreate,
    StudentGuardianOut,
    StudentOut,
    StudentSelfProfileOut,
    StudentUpdate,
    staff_designation,
)
from app.school_clock import school_now
from app.school_logins import STAFF_ROLES, member_login
from app.staff_login_email import apply_login_move, move_login_email, plan_login_email_change
from app.student_access import sync_student_access

router = APIRouter(prefix="/api/erp", tags=["people"])

# Fine-grained, DB-backed guards (also gate the module by subscription + record scope).
# The broad directory reads (list/get students, guardians) are role-gated for real:
# only staff-facing roles that hold STUDENT_READ (principal, teacher, staff,
# accountant) may browse them. Student/parent self-service does NOT go through here —
# it has dedicated, user-scoped endpoints (/students/me, /guardians/me/children) that
# only ever return the caller's own row. Writes require STUDENT_WRITE (principal).
_student_read = require(Permission.STUDENT_READ)
_student_create = require(Permission.STUDENT_WRITE)
_student_edit = require(Permission.STUDENT_WRITE)
_staff_read = require(Permission.STAFF_READ)
_staff_create = require(Permission.STAFF_WRITE)
_staff_edit = require(Permission.STAFF_WRITE)


# ---------------------------------------------------------------------------
# Full-erase (purge) — remove a person and EVERY row of their data, in child →
# parent order so FK constraints never block the delete. Table lists are the
# authoritative set of student_id / staff_id tables (discovered from
# information_schema); attendance is keyed by (person_type, person_id) and the
# login lives in the shared auth/tenancy tables — both handled explicitly.
# UPDATE these lists if a new student_id / staff_id table is introduced.
# ---------------------------------------------------------------------------
_STUDENT_DATA_TABLES = [
    "fee_submissions", "invoices",                 # fees (payment-service)
    "exam_attempts", "exam_results",                # marks (lms-service)
    "submissions",                                  # homework submissions
    "library_loans", "transport_assignments", "tutor_bookings",
    "certificates", "id_cards", "ptm_meetings", "ai_reports",
    "student_records", "student_profiles",
    "event_log", "migration_rows",
]
_STAFF_DATA_TABLES = ["leave_requests", "payslips", "staff_loans"]


async def _bypass_rls(db: AsyncSession) -> None:
    """Let this privileged erase reach RLS-protected and cross-service rows
    (attendance, invoices, marks, the auth login), as the platform role.
    Transaction-local (SET LOCAL ROLE), so it ends with the request's
    transaction and never leaks to a pooled connection. Every purge DELETE is
    still explicitly scoped by id and school, so there is no cross-tenant
    exposure."""
    await enter_platform_scope(db)


async def _purge_logins(db: AsyncSession, *, school_id, user_id=None, roles: Sequence[str]) -> None:
    """Take this person's access to THIS school away, and delete their login only
    when nothing else uses it.

    A login is a platform-wide identity, and a record can point at someone
    else's. This used to delete every membership the login had, in every
    school, and then the login itself — so a school could erase any account on
    the platform, and removing a teacher here also locked them out of the other
    school they work at. It also found logins by any email on the record, which
    the office types: HR saving a staff row with the principal's email (or a
    pupil's profile carrying it) and then deleting that row took away the
    principal's every membership here and then the principal's login. Now:

    * only the record's own login is touched (``user_id``), never one found by
      email;
    * only the membership the record explains is removed (``roles``: a staff
      record's staff/teacher role, a pupil's student role), so a login that is
      also a parent here, say, keeps that;
    * a login holding the principal role here is never touched: no record
      speaks for the school's head;
    * the login itself (and its sessions) is deleted only when THIS school
      issued it (``users.managed_by_school_id``), it is not a platform admin, and
      no membership anywhere is left.

    Runs under the purge's RLS bypass, so "no membership left" sees every school.
    """
    if not user_id:
        return
    p = {"uid": str(user_id), "sch": str(school_id)}
    held = set((await db.execute(text(
        "SELECT role FROM memberships WHERE user_id = CAST(:uid AS uuid) "
        "AND school_id = CAST(:sch AS uuid)"
    ), p)).scalars().all())
    if Role.PRINCIPAL.value in held:
        return
    orphan_of_this_school = (
        "EXISTS (SELECT 1 FROM users u WHERE u.id = CAST(:uid AS uuid) "
        "        AND u.managed_by_school_id = CAST(:sch AS uuid) AND NOT u.is_superadmin) "
        "AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = CAST(:uid AS uuid))"
    )
    await db.execute(text(
        "DELETE FROM memberships WHERE user_id = CAST(:uid AS uuid) "
        "AND school_id = CAST(:sch AS uuid) AND role = ANY(CAST(:roles AS text[]))"
    ), {**p, "roles": list(roles)})
    await db.execute(text(
        "DELETE FROM refresh_tokens WHERE user_id = CAST(:uid AS uuid) "
        f"AND {orphan_of_this_school}"
    ), p)
    await db.execute(text(
        f"DELETE FROM users WHERE id = CAST(:uid AS uuid) AND {orphan_of_this_school}"
    ), p)


async def _purge_student(db: AsyncSession, student_id, user_id, *, school_id) -> None:
    await _bypass_rls(db)
    sid = {"sid": str(student_id)}
    # Preserve the admission/enquiry history — just unlink the (deleted) student.
    await db.execute(
        update(AdmissionApplication)
        .where(AdmissionApplication.enrolled_student_id == student_id)
        .values(enrolled_student_id=None)
    )
    await db.execute(text("UPDATE migration_rows SET matched_student_id = NULL WHERE matched_student_id = :sid"), sid)
    # Attendance is keyed by (person_type, person_id), not student_id.
    await db.execute(text("DELETE FROM attendance WHERE person_type = 'student' AND person_id = :sid"), sid)
    # Guardians this student is linked to — cleaned up below if they become orphaned.
    guardian_ids = (await db.execute(
        text("SELECT guardian_id FROM student_guardians WHERE student_id = :sid"), sid
    )).scalars().all()
    await db.execute(text("DELETE FROM student_guardians WHERE student_id = :sid"), sid)
    for tbl in _STUDENT_DATA_TABLES:
        await db.execute(text(f"DELETE FROM {tbl} WHERE student_id = :sid"), sid)
    await db.execute(text("DELETE FROM students WHERE id = :sid"), sid)
    # Guardians left with no children at all (a guardian may be shared by siblings).
    for gid in guardian_ids:
        await db.execute(text(
            "DELETE FROM guardians g WHERE g.id = :gid "
            "AND NOT EXISTS (SELECT 1 FROM student_guardians sg WHERE sg.guardian_id = g.id)"
        ), {"gid": str(gid)})
    await _purge_logins(db, school_id=school_id, user_id=user_id, roles=(Role.STUDENT.value,))


async def _purge_staff(db: AsyncSession, staff_id, user_id, *, school_id) -> None:
    await _bypass_rls(db)
    sid = {"sid": str(staff_id)}
    await db.execute(text("DELETE FROM attendance WHERE person_type = 'staff' AND person_id = :sid"), sid)
    for tbl in _STAFF_DATA_TABLES:
        await db.execute(text(f"DELETE FROM {tbl} WHERE staff_id = :sid"), sid)
    # Remaining staff_id references (sections.class_teacher_id, etc.) are ON DELETE
    # SET NULL, so deleting the row nulls them automatically.
    await db.execute(text("DELETE FROM staff WHERE id = :sid"), sid)
    await _purge_logins(db, school_id=school_id, user_id=user_id, roles=STAFF_ROLES)


async def _reject_duplicate_admission_no(
    db: AsyncSession, admission_no: str, *, exclude_id: str
) -> None:
    """Refuse an admission number another student of the school already holds.

    `uq_student_school_admno` enforces it; this names who holds it, instead of
    the generic conflict the IntegrityError would give.
    """
    clash = (await db.execute(
        select(Student.first_name, Student.last_name).where(
            func.lower(Student.admission_no) == admission_no.lower(),
            Student.id != uuid.UUID(exclude_id),
        ).limit(1)
    )).first()
    if clash is not None:
        who = f"{clash[0]} {clash[1] or ''}".strip()
        raise ConflictError(f'Admission number "{admission_no}" already belongs to {who}.')


# ---- Staff ----
_EMP_NO = re.compile(r"EMP-(\d{1,6})", re.IGNORECASE)


def next_employee_no(existing: list[str]) -> str:
    """The school's next EMP-<n>: one past the highest it uses.

    A form left blank used to send ``EMP-<milliseconds>``, so a roster read
    EMP-1, EMP-2, EMP-1762082300123 (Principal BUG-134). Numbers of more than six
    digits are those stamps, and are not counted."""
    top = 0
    for e in existing:
        m = _EMP_NO.fullmatch((e or "").strip())
        if m:
            top = max(top, int(m.group(1)))
    return f"EMP-{top + 1}"


async def _reject_duplicate_employee_no(
    db: AsyncSession, employee_no: str, *, exclude_id: str | None = None
) -> None:
    """Refuse an employee number the school already uses.

    `uq_staff_school_empno` enforces it, but nothing caught the IntegrityError:
    the request 500'd and the roster reported the generic "Could not save",
    which reads exactly like the edit having been ignored. Naming the clash
    tells the office which record already holds the number.
    """
    q = select(Staff.first_name, Staff.last_name).where(
        func.lower(Staff.employee_no) == employee_no.strip().lower()
    )
    if exclude_id:
        q = q.where(Staff.id != uuid.UUID(exclude_id))
    clash = (await db.execute(q.limit(1))).first()
    if clash is not None:
        who = f"{clash[0]} {clash[1] or ''}".strip()
        raise ConflictError(f'Employee ID "{employee_no}" already belongs to {who}.')



# ---- Custom fields (master spec §5) ----
async def custom_bag(
    db: AsyncSession,
    entity: str,
    *,
    submitted: dict | None,
    existing: dict | None = None,
    partial: bool = False,
) -> dict:
    """The bag to store, with this school's own fields validated into it.

    The form sends its custom answers inside the bag it already sends, under
    ``custom``. Validation is the shared pure engine, so the same rules apply to
    this form, a bulk import and the admission form, and the errors come back one
    per field in the shape §45 asks for — the frontend attaches each to its input
    rather than showing "something went wrong".

    A school with no custom fields defined pays nothing but one indexed read, and
    the bag passes through untouched.
    """
    defs = await definitions_for(db, entity)
    if not defs:
        return dict(submitted or {})
    cleaned, errors = validate_values(defs, values_of(submitted), partial=partial)
    if errors:
        raise ValidationError(
            errors[0].message,
            details={"errors": [{"field": e.field, "message": e.message} for e in errors]},
        )
    # On an edit the answers already on the record are merged with the ones sent,
    # so saving one screen does not erase a field another screen owns. On a create
    # the form speaks for every field, so it replaces.
    base = dict(submitted or {})
    if partial and existing:
        base.setdefault("custom", {})
        base["custom"] = {**(existing.get("custom") or {}), **(base.get("custom") or {})}
    return merge_into_bag(base, cleaned, replace=not partial)


_EARLIEST_JOINING = date_cls(1950, 1, 1)
_JOINING_AHEAD_DAYS = 90


def _iso_day(value: Any) -> date_cls | None:
    """A YYYY-MM-DD profile value as a date, or None when absent or unreadable."""
    try:
        return date_cls.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


# The Add / Edit Employee tick that lets a joining date be in the past: the
# employee is already working here, and the office is recording when they joined.
JOINED_EARLIER_KEY = "joinedEarlier"
JOINED_EARLIER_LABEL = "Already working here (joined before today)"


def check_joining_date(profile: dict | None, *, before: dict | None = None) -> None:
    """An employee's joining date (profile.joiningDate) must be plausible
    (Principal BUG-31): not before 1950, not more than 90 days ahead of today on
    the school's clock, and, when a date of birth (profile.dob) is recorded, not
    before their 18th birthday.

    And it is not back-dated by accident (BUG-31, round 2): a date before today
    is taken only for an employee marked as already working here
    (profile.joinedEarlier, the form's "Already working here" tick), and such
    an employee's joining date is not in the future. A new joiner joins today or
    later, as a transfer takes effect today or later (BUG-33).

    On an edit (`before` given) it is checked only when the joining date or the
    date of birth is being changed, so an old record is not refused for a date
    nobody touched."""
    p = profile or {}
    joined = _iso_day(p.get("joiningDate"))
    if joined is None:
        if p.get("joiningDate"):
            raise ValidationError("Enter the joining date as a date.")
        return
    dob = _iso_day(p.get("dob"))
    if before is not None:
        old = before or {}
        if _iso_day(old.get("joiningDate")) == joined and _iso_day(old.get("dob")) == dob:
            return
    if joined < _EARLIEST_JOINING:
        raise ValidationError("The joining date cannot be before 1 Jan 1950.")
    today = school_now().date()
    latest = today + timedelta(days=_JOINING_AHEAD_DAYS)
    if joined > latest:
        raise ValidationError(f"The joining date cannot be more than {_JOINING_AHEAD_DAYS} days from today.")
    if dob is not None:
        try:
            adult = dob.replace(year=dob.year + 18)
        except ValueError:  # 29 Feb
            adult = dob.replace(year=dob.year + 18, day=28)
        if joined < adult:
            raise ValidationError("The joining date must be on or after the employee's 18th birthday (from their date of birth).")
    # A date of birth corrected on a record whose joining date stays as it was
    # does not re-open whether that date may be in the past: it was taken then.
    if before is not None and _iso_day((before or {}).get("joiningDate")) == joined:
        return
    earlier = p.get(JOINED_EARLIER_KEY) is True
    if joined < today and not earlier:
        raise ValidationError(
            "A new employee's joining date cannot be in the past. If they already work here, tick "
            f"\"{JOINED_EARLIER_LABEL}\" and enter the date they joined."
        )
    if joined > today and earlier:
        raise ValidationError(
            "An employee who already works here joined on or before today. Untick "
            f"\"{JOINED_EARLIER_LABEL}\" for someone joining later."
        )


@router.post("/staff", response_model=StaffOut, status_code=status.HTTP_201_CREATED)
async def create_staff(
    body: StaffCreate,
    principal: Principal = Depends(_staff_create),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffOut:
    values = body.model_dump()
    values["user_id"] = await member_login(db, values.get("user_id"), active_school_id(principal))
    values["employee_no"] = str(values["employee_no"]).strip()
    # One staff create at a time per school, until this transaction commits:
    # two saves at once otherwise both read the same highest EMP-<n> and both
    # take the next one, and the second died on uq_staff_school_empno with a 500
    # (the duplicate check below read before either had written).
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtext(:k))"),
        {"k": f"staff-employee-no:{active_school_id(principal)}"},
    )
    if not values["employee_no"]:
        used = (await db.execute(select(Staff.employee_no))).scalars().all()
        values["employee_no"] = next_employee_no(list(used))
    check_joining_date(values.get("profile"))
    values["profile"] = await custom_bag(db, "staff", submitted=values.get("profile"))
    await _reject_duplicate_employee_no(db, values["employee_no"])
    row = await StaffRepository(db).create(school_id=active_school_id(principal), **values)
    # Bank or statutory details given with the new record are audited as
    # Employee Payroll Details would audit them (payroll_files).
    await audit_detail_changes(db, principal, row, {}, (row.profile or {}).get("payroll"))
    return StaffOut.model_validate(_ser(row))


@router.get("/staff/me", response_model=StaffOut)
async def my_staff_record(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffOut:
    """Resolve the logged-in user to their own staff record (teacher self-service).

    Declared before /staff/{staff_id} so "me" isn't captured as an id. A principal
    with no record gets one provisioned — they are an employee of the school like
    anyone else, and every self-service screen keys off this call.
    """
    row = await resolve_my_staff(db, principal, provision=True)
    if row is None:
        raise NotFoundError("No staff record linked to this account")
    return StaffOut.model_validate(_ser(row))


class StaffOfficeAccessOut(BaseModel):
    """The office modules (module_access.OFFICE_MODULES) open to the caller."""

    modules: list[str]
    # The ticked ids in force, or None for everything (a principal, or an Admin designation).
    grants: list[str] | None
    source: str
    # False when the grant changed after this token was minted: the portal renews
    # the token so the server's permissions catch up with the menu.
    token_current: bool


@router.get("/staff/me/office-access", response_model=StaffOfficeAccessOut)
async def my_office_access(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffOfficeAccessOut:
    """Which principal-portal (office) modules this employee may use.

    Employee -> Designation can grant Fees, Transport, Admission and the other
    modules that have no staff-portal page. The staff portal lists them, and the
    principal portal opens with just these in its menu. Read with the same rule
    the tenancy service uses to put their permissions in the token, so the menu
    and the server agree. Declared before ``/staff/{staff_id}``.
    """
    if principal.role in (Role.PRINCIPAL, Role.SUPERADMIN):
        return StaffOfficeAccessOut(modules=sorted(OFFICE_MODULES), grants=None,
                                    source="principal", token_current=True)
    if principal.role not in OFFICE_ROLES or not principal.school_id:
        return StaffOfficeAccessOut(modules=[], grants=[], source="none", token_current=True)
    resolved = await load_grants(db, school_id=str(principal.school_id),
                                 user_id=str(principal.user_id), email=principal.email)
    needed = office_permissions(resolved)
    return StaffOfficeAccessOut(
        modules=sorted(office_modules(resolved)),
        grants=None if resolved.grants is None else list(resolved.grants),
        source=resolved.source,
        token_current=needed <= principal.permissions,
    )


@router.patch("/staff/me", response_model=StaffOut)
async def update_my_staff_record(
    body: StaffSelfUpdate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffOut:
    """Let an employee keep their own contact details current.

    There was no such endpoint, which is why the profile screen's Save Changes
    fired zero requests and still displayed "Profile updated" — every edit was
    discarded and reported as saved. A teacher correcting their phone number
    would have believed the school could reach them on it.

    Gated on the caller's own record rather than on STAFF_WRITE: this is
    self-service, and a teacher does not hold that permission. The narrow shape
    of ``StaffSelfUpdate`` is what makes that safe — designation, employee
    number and status stay the office's to set.

    Declared before ``/staff/{staff_id}`` so "me" is not captured as an id.
    """
    row = await resolve_my_staff(db, principal, provision=True)
    if row is None:
        raise NotFoundError("No staff record linked to this account")

    data = body.model_dump(exclude_unset=True)
    if "phone" in data:
        row.phone = data["phone"]

    # The emergency pair lives in the JSONB profile the Add Teacher form writes.
    # Reassigned as a whole dict rather than mutated in place: SQLAlchemy tracks
    # JSONB by identity, so an in-place edit is not seen as a change and the
    # UPDATE is never issued — a silent no-op, which is the exact failure being
    # fixed here.
    keys = {"emergency_contact": "emergencyContact", "emergency_relation": "emergencyRelation"}
    touched = {k: v for k, v in data.items() if k in keys}
    if touched:
        profile = dict(row.profile or {})
        for field, profile_key in keys.items():
            if field in touched:
                profile[profile_key] = touched[field]
        row.profile = profile

    await db.flush()
    await db.refresh(row)
    return StaffOut.model_validate(_ser(row))


#: What counts as teaching, and what counts as an administrator, read from the
#: Role the roster shows. A principal is counted an administrator rather than a
#: teacher: HR-036's KPI set names the two apart, and a head's office work is
#: not a teaching post.
_TEACHING = r"teacher|faculty|hod"
_ADMIN = r"admin"

#: The Role column of the staff roster: what the Add Employee form recorded, and
#: the designation for the rows it was never asked about. The tiles have to
#: count THIS, or they contradict the list they sit above (HR-036): counting
#: `designation` alone put an employee whose profile role reads "Teacher" on the
#: non-teaching side, and the two tiles disagreed with the roster 8/8 against 9/7.
_ROLE_LABEL = func.coalesce(Staff.profile["role"].astext, Staff.designation)


@router.get("/staff/summary")
async def staff_summary(
    _: Principal = Depends(_staff_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Headcounts without the roster: {total, teaching, admins, active}.

    The app's dashboard calls this for its teacher tile. It was added on
    2026-09-17 (4986ab7c) and lost in a later merge, so the tile silently went
    missing. Declared before /staff/{staff_id}.

    `total` and `active` count the roster; `teaching` and `admins` count the
    ACTIVE staff only, which is what the KPI row says it is showing.
    """
    active_only = Staff.status == "active"
    total, teaching, admins, active = (await db.execute(
        select(
            func.count(),
            func.count().filter(active_only, _ROLE_LABEL.op("~*")(_TEACHING)),
            func.count().filter(active_only, _ROLE_LABEL.op("~*")(_ADMIN)),
            func.count().filter(active_only),
        ).select_from(Staff)
    )).one()
    return {"total": int(total), "teaching": int(teaching), "admins": int(admins), "active": int(active)}


class BulkDeleteIn(BaseModel):
    """Either the ticked rows, or every row matching the list's filter."""

    ids: list[uuid.UUID] = Field(default_factory=list, max_length=5000)
    all_matching: bool = False


class BulkDeleteOut(BaseModel):
    affected: int
    skipped: int = 0


class StaffFilter(BaseModel):
    """The staff roster's filters, shared by the list and by bulk delete."""

    q: str | None = None
    department: str | None = None
    designation: str | None = None
    # Teaching / Non-Teaching, as the Add Employee form records it.
    category: str | None = None
    status: str | None = None


def _staff_query(f: StaffFilter):
    stmt = select(Staff)
    # `q` searches every column the roster puts on screen (case-insensitive):
    # name, employee number, email, designation, department and phone. Department
    # and phone were missing, so a principal who typed a number read off the
    # Contact column, or a department shown in the Department column, was told
    # "No staff match your filters." about somebody they were looking at (HR-037).
    # Searching server-side matters because the page is capped at MAX_LIMIT:
    # filtering the loaded rows would only ever look at the first 100 employees
    # and report everyone after them as missing.
    if f.q and f.q.strip():
        term = f"%{f.q.strip()}%"
        stmt = stmt.where(or_(
            (Staff.first_name + " " + func.coalesce(Staff.last_name, "")).ilike(term),
            Staff.first_name.ilike(term),
            Staff.last_name.ilike(term),
            Staff.employee_no.ilike(term),
            Staff.email.ilike(term),
            Staff.designation.ilike(term),
            Staff.phone.ilike(term),
            Staff.profile["department"].astext.ilike(term),
        ))
    if f.department:
        stmt = stmt.where(Staff.profile["department"].astext == f.department)
    if f.designation:
        stmt = stmt.where(or_(Staff.designation == f.designation, Staff.profile["role"].astext == f.designation))
    if f.category:
        stmt = stmt.where(Staff.profile["staffCategory"].astext == f.category)
    if f.status:
        stmt = stmt.where(Staff.status == f.status)
    return stmt


def _staff_order(sort: str) -> list:
    """The roster's sort: name (default), joining date, employee number or
    department; a leading "-" reverses it. The id breaks ties so paging is stable.
    Joining date lives in the profile as YYYY-MM-DD text, which orders as dates;
    an employee without one sorts last either way."""
    desc = sort.startswith("-")
    key = sort.lstrip("-")
    col = {
        "name": func.lower(Staff.first_name + " " + func.coalesce(Staff.last_name, "")),
        "joined": Staff.profile["joiningDate"].astext,
        "employee_no": Staff.employee_no,
        "department": func.lower(Staff.profile["department"].astext),
    }[key]
    return [(col.desc() if desc else col.asc()).nulls_last(), Staff.id]


#: What a colleague's profile shows to someone who may read the staff directory
#: but not HR records: the keys the portals' directory screens read (department,
#: role and category for filters and counts, subjects / classes for the
#: responsibility column, campus, the photo). STAFF_READ comes with every
#: teacher's and Role.STAFF's grant, and the profile is where HR keeps
#: ``payroll`` (bank account, IFSC, PAN, UAN, ESIC, salary), aadhaar, address,
#: parents' names and documents, so the whole of it went to every teacher.
_DIRECTORY_PROFILE_KEYS = frozenset({
    "department", "role", "staffCategory", "subjects", "classes", "campus",
    "responsibility", "displayStatus", "photoUrl", "photo",
})


def _staff_out(row, principal: Principal) -> StaffOut:
    """A staff record as ``principal`` may read it: whole for HR and the office
    that edits staff (HR_READ or STAFF_WRITE), the directory part otherwise."""
    data = _ser(row)
    if not (principal.has(Permission.HR_READ) or principal.has(Permission.STAFF_WRITE)):
        profile = data.get("profile") or {}
        data["profile"] = {k: v for k, v in profile.items() if k in _DIRECTORY_PROFILE_KEYS}
    return StaffOut.model_validate(data)


@router.get("/staff", response_model=Page[StaffOut])
async def list_staff(
    pg: PaginationParams = Depends(),
    q: str | None = None,
    department: str | None = Query(default=None, max_length=120),
    designation: str | None = Query(default=None, max_length=120),
    category: str | None = Query(default=None, max_length=40),
    status_: str | None = Query(default=None, alias="status", max_length=16),
    sort: str = Query(default="name", pattern=r"^-?(name|joined|employee_no|department)$"),
    principal: Principal = Depends(_staff_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[StaffOut]:
    stmt = _staff_query(StaffFilter(q=q, department=department, designation=designation,
                                    category=category, status=status_))
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = list((await db.execute(
        stmt.order_by(*_staff_order(sort)).limit(pg.limit).offset(pg.offset)
    )).scalars())
    return Page.create([_staff_out(r, principal) for r in rows], total=total, params=pg)


@router.get("/staff/facets")
async def staff_facets(
    _: Principal = Depends(_staff_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The departments, designations and categories this school's staff actually
    have — the staff filters' choices, each with the designations under each
    department so the Designation filter can follow the Department picked."""
    rows = (await db.execute(select(
        Staff.profile["department"].astext,
        func.coalesce(Staff.profile["role"].astext, Staff.designation),
        Staff.profile["staffCategory"].astext,
    ))).all()
    by_dept: dict[str, set[str]] = {}
    designations: set[str] = set()
    categories: set[str] = set()
    for dept, desig, cat in rows:
        if desig:
            designations.add(desig)
            if dept:
                by_dept.setdefault(dept, set()).add(desig)
        elif dept:
            by_dept.setdefault(dept, set())
        if cat:
            categories.add(cat)
    return {
        "departments": [{"name": d, "designations": sorted(v)} for d, v in sorted(by_dept.items())],
        "designations": sorted(designations),
        "categories": sorted(categories),
    }


def _apply_update(row, body) -> None:
    """Copy the keys the client actually sent onto a student/staff row.

    Applied here rather than through repo.update(): the shared helper skips
    None, so a nullable column could never be CLEARED — removing an email or
    unassigning a section kept the old value and the edit appeared to save while
    changing nothing. `exclude_unset` narrows this to keys the client actually
    sent, so an explicit null means "clear it" and an omitted key means "leave
    it alone".

    `profile` is the exception, and is MERGED rather than replaced. It is a
    free-form JSONB bag whose keys are written by several different screens —
    transport route and bus, hostel and room, fee plan, login email, uploaded
    documents, PEN/APAAR — and no single form holds them all. Assigning the
    whole bag meant correcting a phone number on the students list silently
    deleted the student's route, hostel and documents; with two people editing
    at once, whoever saved last wiped keys the other had never even seen. Keys
    the client sent win (including one sent empty, which clears it); keys it
    omitted are kept.

    The merge is deep: a nested object is merged key by key too. The staff
    form sends ``payroll`` as {enabled, salaryType, basicSalary, payFrequency},
    while the salary structure and the statutory and bank details live in the
    same ``payroll`` object, written by the payroll screens; a one-level merge
    replaced the whole object, and the next payroll run fell back to invented
    percentages for an employee whose setup had just been erased.
    """
    for field, value in body.model_dump(exclude_unset=True).items():
        if field == "profile" and isinstance(value, dict):
            row.profile = _deep_merge(row.profile or {}, value)
        else:
            setattr(row, field, value)


def _deep_merge(base: dict, patch: dict) -> dict:
    """``patch`` over ``base``; where both hold an object, merge those too."""
    out = dict(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


@router.get("/staff/{staff_id}", response_model=StaffOut)
async def get_staff(
    staff_id: str,
    principal: Principal = Depends(_staff_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffOut:
    """One staff member, profile and attachments included — what the edit form
    opens on. Without it the form fell back to the list row and saved that back.
    Declared after /staff/me and /staff/summary so neither is read as an id."""
    try:
        uuid.UUID(staff_id)
    except ValueError:
        raise NotFoundError("Staff not found")
    row = await StaffRepository(db).get(staff_id)
    if row is None:
        raise NotFoundError("Staff not found")
    return _staff_out(row, principal)


def check_staff_edit(sent: dict, row) -> None:
    """An edit is checked on what it changes: a designation the edit leaves as
    it was is not refused, however it was stored before the rule."""
    if "designation" in sent and (sent["designation"] or "").lower() != " ".join(str(row.designation or "").split()).lower():
        try:
            staff_designation(sent["designation"])
        except ValueError as e:
            raise ValidationError(str(e)) from None


@router.patch("/staff/{staff_id}", response_model=StaffOut)
async def update_staff(
    staff_id: str,
    body: StaffUpdate,
    principal: Principal = Depends(_staff_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffOut:
    repo = StaffRepository(db)
    row = await repo.get(staff_id)
    if row is None:
        raise NotFoundError("Staff not found")
    sent = body.model_dump(exclude_unset=True)
    check_staff_edit(sent, row)
    # A changed email moves the employee's login with it (Principal TEST 2
    # BUG-045); planned before the edit, which overwrites the old address.
    # Moving the principal's login (their staff record is linked to it) is the
    # principal's alone: whoever sets its address can reset its password.
    login_move = (
        await plan_login_email_change(
            db, row, sent["email"], active_school_id(principal),
            by_principal=principal.role in (Role.PRINCIPAL, Role.SUPERADMIN),
        )
        if "email" in sent else None
    )
    if sent.get("employee_no"):
        await _reject_duplicate_employee_no(
            db, str(sent["employee_no"]).strip(), exclude_id=staff_id
        )
    if sent.get("profile") is not None:
        # The profile is merged, so judge the joining date as it will be stored.
        check_joining_date({**(row.profile or {}), **(sent["profile"] or {})}, before=row.profile or {})
        body.profile = await custom_bag(
            db, "staff", submitted=body.profile, existing=row.profile, partial=True
        )
    before_profile = dict(row.profile or {})
    _apply_update(row, body)
    if login_move is not None:
        apply_login_move(row, login_move)
    await db.flush()
    if sent.get("profile") is not None:
        # Assign Salary Structure changing an existing structure's pay is kept
        # in the salary revision history (Principal TEST 3 BUG-100).
        await record_structure_change(db, principal, row, before_profile)
        # The deep merge lets this edit write profile.payroll.bank and
        # .statutory too: audited as Employee Payroll Details audits them.
        await audit_detail_changes(
            db, principal, row, before_profile.get("payroll"), (row.profile or {}).get("payroll")
        )
    if login_move is not None:
        # Last, so every check above has passed; a refusal here rolls the edit back.
        await move_login_email(login_move)
    await db.refresh(row)
    return StaffOut.model_validate(_ser(row))


@router.delete("/staff/{staff_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_staff(
    staff_id: str,
    principal: Principal = Depends(_staff_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Erase a staff member: the record, their data and their login.

    This used to set ``status = 'inactive'`` and stop there, so "Delete
    employee" did exactly what "Mark inactive" in the same menu does — the row
    stayed on the roster, the toast said "Employee deleted", and the office
    deleted the same person again the next day. ``_purge_staff`` was written
    for this and never wired up.

    Deactivating is still available and is still the right move for someone who
    has left mid-year: it is the "Mark inactive" action, a PATCH of ``status``.
    Delete is for a record that should not exist — a duplicate, a typo, a
    candidate who never joined.

    Their leave, payslips and loans go with them. Everything that merely
    REFERS to them (a section's class teacher, a timetable slot, homework they
    set, a class they hosted) is ON DELETE SET NULL, so the school's own
    records survive with the teacher unassigned rather than disappearing.
    """
    repo = StaffRepository(db)
    row = await repo.get(staff_id)
    if row is None:
        raise NotFoundError("Staff not found")
    # Erasing your own record deletes the login you are using, mid-action.
    if principal.user_id and row.user_id and str(row.user_id) == str(principal.user_id):
        raise ValidationError("You can't delete your own record. Ask another administrator.")
    user_id, school_id = row.user_id, row.school_id
    # Drop the ORM's copy first: the purge deletes the row underneath the
    # session, and a stale instance left in the identity map is flushed back
    # out as an UPDATE against a row that no longer exists.
    db.expunge(row)
    await _purge_staff(db, staff_id, user_id, school_id=school_id)


class StaffBulkDeleteIn(BulkDeleteIn):
    filter: StaffFilter = Field(default_factory=StaffFilter)


@router.post("/staff/bulk-delete", response_model=BulkDeleteOut)
async def bulk_delete_staff(
    body: StaffBulkDeleteIn,
    principal: Principal = Depends(_staff_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> BulkDeleteOut:
    """Erase many staff at once — the ticked ones, or all matching a filter.

    Each is erased exactly as the single delete does it. The signed-in person's
    own record is always left alone: erasing it would delete the login they are
    using, mid-action.
    """
    stmt = _staff_query(body.filter)
    if not body.all_matching:
        if not body.ids:
            raise ValidationError("Pick at least one employee")
        stmt = stmt.where(Staff.id.in_(body.ids))
    rows = list((await db.execute(stmt)).scalars())
    me = str(principal.user_id) if principal.user_id else None
    done = skipped = 0
    for row in rows:
        if me and str(row.user_id or "") == me:
            skipped += 1
            continue
        staff_id, user_id, school_id = row.id, row.user_id, row.school_id
        db.expunge(row)
        await _purge_staff(db, staff_id, user_id, school_id=school_id)
        done += 1
    if not body.all_matching:
        skipped += max(0, len(body.ids) - len(rows))
    return BulkDeleteOut(affected=done, skipped=skipped)


# ---- Students ----
@router.get("/students/next-admission-no")
async def next_admission_no_preview(
    principal: Principal = Depends(_student_create),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The number the next admission will get, for the form's placeholder.
    Not reserved: two forms open at once may show the same one, and each
    admission is still issued its own when it is saved."""
    return {"admission_no": await admission_numbers.preview(db, active_school_id(principal))}


@router.post("/students", response_model=StudentOut, status_code=status.HTTP_201_CREATED)
async def create_student(
    body: StudentCreate,
    principal: Principal = Depends(_student_create),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    # "import" (a bulk import) or "platform" (the super-admin's roll): not
    # admitted from a form, so the school's Aadhaar rule does not apply.
    source: str | None = Query(default=None, max_length=16),
) -> StudentOut:
    values = body.model_dump()
    values["user_id"] = await member_login(db, values.get("user_id"), active_school_id(principal))
    # Require Aadhaar at admission (Admission Settings, on unless turned off):
    # the student's, father's and mother's numbers, refused per field.
    if source not in aadhaar_rule.EXEMPT_SOURCES and await aadhaar_rule.is_required(db):
        values["profile"] = aadhaar_rule.check_profile(values.get("profile") or {}, creating=True)
    values["admission_no"] = (values.get("admission_no") or "").strip() or await admission_numbers.next_admission_no(
        db, active_school_id(principal)
    )
    values["profile"] = await custom_bag(db, "student", submitted=values.get("profile"))
    row = await StudentRepository(db).create(school_id=active_school_id(principal), **values)
    # Enrollment is the student's session-specific record (master spec §14), and a
    # student admitted today should have one from day one — otherwise their history
    # starts at whichever promotion happens first, and this year is the gap.
    await open_enrollment(db, row, principal=principal)
    return StudentOut.model_validate(_ser(row))


class StudentFilter(BaseModel):
    """The roster filters, shared by the list and by bulk delete, so "delete all
    matching" removes exactly what the list shows."""

    section_id: uuid.UUID | None = None
    class_id: uuid.UUID | None = None
    # A past session is answered from enrollments (where each student was that
    # year); with none, from the student's current placement.
    academic_year_id: uuid.UUID | None = None
    status: str | None = None
    gender: str | None = None
    q: str | None = None


async def _student_query(principal: Principal, db: AsyncSession, f: StudentFilter):
    """The students the caller may see that match ``f``, as a select."""
    mine = await my_section_ids(principal, db)
    if f.section_id is not None:
        await assert_section_in_scope(f.section_id, principal, db)
    stmt = select(Student)
    if mine is not None:
        stmt = stmt.where(Student.section_id.in_(mine) if mine else sa_false())
    # Where the student is now: their section, its class, and that class's session.
    placed = select(Section.id).join(SchoolClass, SchoolClass.id == Section.class_id)
    if f.section_id is not None:
        placed = placed.where(Section.id == f.section_id)
    elif f.class_id is not None:
        placed = placed.where(Section.class_id == f.class_id)
    if f.academic_year_id is not None:
        placed = placed.where(SchoolClass.academic_year_id == f.academic_year_id)
    narrowed = f.section_id is not None or f.class_id is not None or f.academic_year_id is not None
    if f.academic_year_id is not None:
        # A past session is answered from enrollments too (where each student was
        # that year): promotion moves the current placement, not the history.
        enr = select(StudentEnrollment.student_id).where(
            StudentEnrollment.academic_year_id == f.academic_year_id
        )
        if f.section_id is not None:
            enr = enr.where(StudentEnrollment.section_id == f.section_id)
        elif f.class_id is not None:
            enr = enr.where(StudentEnrollment.class_id == f.class_id)
        stmt = stmt.where(or_(Student.id.in_(enr), Student.section_id.in_(placed)))
    elif narrowed:
        stmt = stmt.where(Student.section_id.in_(placed))
    if f.status:
        stmt = stmt.where(Student.status == f.status)
    if f.gender:
        stmt = stmt.where(func.lower(Student.gender) == f.gender.lower())
    # `q` searches first/last name, admission number and the smart-card number
    # (case-insensitive); the picker uses it so any student is findable, not just
    # a first page, and Smart Card Attendance resolves a swiped card through it.
    if f.q and f.q.strip():
        term = f"%{f.q.strip()}%"
        stmt = stmt.where(or_(
            (Student.first_name + " " + func.coalesce(Student.last_name, "")).ilike(term),
            Student.first_name.ilike(term),
            Student.last_name.ilike(term),
            Student.admission_no.ilike(term),
            Student.profile["smartCard"].astext.ilike(term),
        ))
    return stmt


@router.get("/students", response_model=Page[StudentOut])
async def list_students(
    pg: PaginationParams = Depends(),
    section_id: uuid.UUID | None = None,
    class_id: uuid.UUID | None = None,
    academic_year_id: uuid.UUID | None = None,
    status_: str | None = Query(default=None, alias="status", max_length=16),
    gender: str | None = Query(default=None, max_length=16),
    q: str | None = None,
    principal: Principal = Depends(_student_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[StudentOut]:
    """The roll, narrowed to what the caller is entitled to see, then filtered.

    A teacher gets their own sections and nothing else. This endpoint used to
    return the whole school to anyone holding STUDENT_READ, which is how the
    Reports page — whose section picker offered all 49 sections — could export
    the class list of a section the teacher does not teach as a CSV. Scoping it
    here means the picker is a convenience rather than the only control, and the
    scope applies to every filter, search included.
    """
    stmt = await _student_query(principal, db, StudentFilter(
        section_id=section_id, class_id=class_id, academic_year_id=academic_year_id,
        status=status_, gender=gender, q=q,
    ))
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = list((await db.execute(
        stmt.order_by(Student.first_name, Student.id).limit(pg.limit).offset(pg.offset)
    )).scalars())
    out = [StudentOut.model_validate(_ser(r)) for r in rows]
    return Page.create(
        _with_guardian(out, await _primary_guardians(db, [str(r.id) for r in rows])),
        total=total, params=pg,
    )


@router.get("/students/me", response_model=StudentOut)
async def my_student_record(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentOut:
    """Resolve the logged-in user to their own student record (portal self-service).

    No special permission: filtered to the caller's own row by user_id. Declared
    before /students/{student_id} so "me" isn't captured as an id.
    """
    rows, _total = await StudentRepository(db).list_paginated(
        limit=1, offset=0, user_id=principal.user_id
    )
    if not rows:
        raise NotFoundError("No student record linked to this account")
    return StudentOut.model_validate(_ser(rows[0]))


@router.get("/students/me/profile", response_model=StudentSelfProfileOut)
async def my_student_profile(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentSelfProfileOut:
    """The caller's own student record plus the labels that describe it.

    The Profile page needs a class name, a section, an academic year, a class
    teacher, an email and the parents' names. Each of those lives behind a
    staff-only route (``/classes``, ``/sections``, ``/staff``, ``/guardians``),
    which is why the page shipped with them hardcoded to a person who does not
    exist. This assembles the same answer from the caller's OWN row — no id is
    accepted from the client, so there is nothing to point at someone else.

    Declared before ``/students/{student_id}`` so "me" is not captured as an id.
    """
    rows, _total = await StudentRepository(db).list_paginated(
        limit=1, offset=0, user_id=principal.user_id
    )
    if not rows:
        raise NotFoundError("No student record linked to this account")
    student = rows[0]

    class_name = section_name = class_label = None
    class_teacher = academic_year = class_id = None

    if student.section_id is not None:
        row = (await db.execute(text(
            "SELECT sec.name AS section_name, c.id AS class_id, c.name AS class_name, "
            "       NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), '') AS teacher "
            "FROM sections sec "
            "JOIN classes c ON c.id = sec.class_id "
            "LEFT JOIN staff st ON st.id = sec.class_teacher_id "
            "WHERE sec.id = :sid"
        ), {"sid": str(student.section_id)})).first()
        if row is not None:
            class_id = row.class_id
            class_name, section_name, class_teacher = row.class_name, row.section_name, row.teacher
            class_label = f"{class_name} · {section_name}" if section_name else class_name

    # The class's subjects as the school set them up (Manage Subject), for this
    # session. A subject with no session applies to every session. Read here
    # because ``/subjects`` is staff-only; empty when none are set up.
    subjects: list[str] = []
    if class_id is not None:
        params = {"cid": str(class_id)}
        in_session = ""
        if student.academic_year_id is not None:
            params["ayid"] = str(student.academic_year_id)
            in_session = "AND (academic_year_id IS NULL OR academic_year_id = :ayid) "
        subjects = list((await db.execute(text(
            "SELECT name FROM subjects WHERE class_id = :cid AND is_enabled "
            + in_session + "ORDER BY sort_order, name"
        ), params)).scalars())

    if student.academic_year_id is not None:
        ay = (await db.execute(
            text("SELECT name FROM academic_years WHERE id = :id"),
            {"id": str(student.academic_year_id)},
        )).first()
        academic_year = ay.name if ay else None

    # Guardians, through the link table. Ordered so the primary contact leads.
    guardians = [
        StudentGuardianOut(
            name=g.name,
            relation=g.relation,
            phone=g.phone,
            email=g.email,
            is_primary=bool(g.is_primary),
        )
        for g in (await db.execute(text(
            "SELECT TRIM(CONCAT_WS(' ', g.first_name, g.last_name)) AS name, "
            "       g.relation, g.phone, g.email, sg.is_primary "
            "FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id "
            "WHERE sg.student_id = :sid "
            "ORDER BY sg.is_primary DESC, g.first_name"
        ), {"sid": str(student.id)})).all()
    ]

    # The login account's email is the address the student actually signs in
    # with — the one the page used to show as "dev@skolar.ai". `profile` is the
    # admission form's extra detail, so a phone typed there wins over none.
    profile = student.profile or {}
    email = profile.get("email")
    if not email and student.user_id is not None:
        acct = (await db.execute(
            text("SELECT email FROM users WHERE id = :uid"), {"uid": str(student.user_id)}
        )).first()
        email = acct.email if acct else None
    phone = profile.get("phone") or profile.get("contact_number")
    if not phone:
        phone = next((g.phone for g in guardians if g.phone), None)

    return StudentSelfProfileOut(
        student=StudentOut.model_validate(_ser(student)),
        class_name=class_name,
        section_name=section_name,
        class_label=class_label,
        academic_year=academic_year,
        class_teacher=class_teacher,
        subjects=subjects,
        email=email,
        phone=phone,
        guardians=guardians,
    )


@router.get("/students/{student_id}", response_model=StudentOut)
async def get_student(
    student_id: str,
    principal: Principal = Depends(_student_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentOut:
    row = await StudentRepository(db).get(student_id)
    if row is None:
        raise NotFoundError("Student not found")
    # Scoped for the same reason as the list: closing the list while leaving the
    # by-id read open just moves the enumeration one call along, and this route
    # returns the full record including date of birth.
    await assert_section_in_scope(row.section_id, principal, db, what="student's class")
    # The same guardian join the list does. Reading one student used to answer
    # guardian_name/guardian_phone as null even where GET
    # /students/{id}/guardians returned a linked parent, so a screen that opened
    # a child directly showed no parent while the roster it came from showed
    # one. One record, one answer.
    out = StudentOut.model_validate(_ser(row))
    return _with_guardian([out], await _primary_guardians(db, [str(row.id)]))[0]


@router.patch("/students/{student_id}", response_model=StudentOut)
async def update_student(
    student_id: str,
    body: StudentUpdate,
    principal: Principal = Depends(_student_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentOut:
    repo = StudentRepository(db)
    row = await repo.get(student_id)
    if row is None:
        raise NotFoundError("Student not found")
    if "admission_no" in body.model_fields_set:
        admission_no = (body.admission_no or "").strip()
        if not admission_no:
            raise ValidationError("Admission number cannot be empty.")
        body.admission_no = admission_no
        if admission_no != row.admission_no:
            await _reject_duplicate_admission_no(db, admission_no, exclude_id=str(row.id))
    if body.profile is not None:
        # While the school requires Aadhaar, an edit cannot clear one or save a
        # wrong one; numbers the edit leaves as they were are not re-judged.
        if aadhaar_rule.touches(body.profile) and await aadhaar_rule.is_required(db):
            body.profile = aadhaar_rule.check_profile(body.profile, creating=False, existing=row.profile)
        body.profile = await custom_bag(
            db, "student", submitted=body.profile, existing=row.profile, partial=True
        )
    _apply_update(row, body)
    await db.flush()
    sent = body.model_dump(exclude_unset=True).keys()
    if {"section_id", "status", "academic_year_id", "roll_no"} & sent:
        # Promotion and history read the enrollment, not this row (M10).
        await sync_enrollment(db, row, principal=principal)
    if "status" in sent:
        # Mark inactive ends the child's sign-in; Mark active gives it back (XP-079).
        await sync_student_access(
            db, school_id=active_school_id(principal), user_id=row.user_id, student_status=row.status
        )
    await db.refresh(row)
    return StudentOut.model_validate(_ser(row))


def _name_key(s: Student) -> str:
    """A student's name as the alphabetic roll system orders it."""
    return f"{s.first_name} {s.last_name or ''}".strip().lower()


@router.post("/students/sections/{section_id}/resequence-rolls")
async def resequence_section_rolls(
    section_id: uuid.UUID,
    principal: Principal = Depends(_student_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Renumber a section's roll numbers 1..N in alphabetical order of name.

    The alphabetic system means admitting one student moves everyone after them
    down a place, so this is a permutation of the numbers already in use — and a
    permutation cannot be written one row at a time. A roll number is unique
    within a section for a session (`uq_enrollment_roll`), the index is checked
    as each row is written, and the first student to take a number somebody else
    still holds is refused. Done from the browser one PATCH at a time, every one
    of them failed with a 409 and the section was left half-renumbered (STU-016).

    So the whole thing happens here, in one transaction and in two passes: every
    number is given up first (NULL collides with nothing — the index is partial),
    then the new ones are written. Both the student row and the enrollment for
    this section are moved, since the roster reads one and promotion the other.
    """
    await assert_section_in_scope(section_id, principal, db)
    students = list((await db.execute(
        select(Student).where(Student.section_id == section_id)
    )).scalars())
    if not students:
        return {"updated": 0}

    ordered = sorted(students, key=_name_key)
    wanted = {s.id: str(i) for i, s in enumerate(ordered, 1)}
    ids = [s.id for s in ordered]

    # Pass 1 — let every number go, so no new one lands on a held place.
    await db.execute(update(Student).where(Student.id.in_(ids)).values(roll_no=None))
    # Every enrollment in the section, not only those of the students on its roster:
    # a child who moved to another session keeps their old enrollment here, holding
    # their old number against the same index, and the renumber was refused the
    # moment the class reached it (STU-017).
    await db.execute(update(StudentEnrollment).where(
        StudentEnrollment.section_id == section_id
    ).values(roll_no=None))
    await db.flush()

    # Pass 2 — the places, in order.
    for sid, roll in wanted.items():
        await db.execute(update(Student).where(Student.id == sid).values(roll_no=roll))
        await db.execute(update(StudentEnrollment).where(
            StudentEnrollment.student_id == sid, StudentEnrollment.section_id == section_id
        ).values(roll_no=roll))
    await db.flush()
    return {"updated": len(ordered)}


@router.delete("/students/{student_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_student(
    student_id: str,
    principal: Principal = Depends(_student_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Deactivate a student and remove their login credential — the record and ALL
    their data (attendance, marks, fees, documents, guardians) are KEPT. They stay in
    the roster marked Inactive, can no longer sign in, and their email is freed."""
    repo = StudentRepository(db)
    row = await repo.get(student_id)
    if row is None:
        raise NotFoundError("Student not found")
    await _deactivate_student(db, row, principal)


async def _deactivate_student(db: AsyncSession, row: Student, principal: Principal) -> None:
    """What deleting a student means: inactive, login removed, data kept."""
    await _bypass_rls(db)
    user_id, school_id = row.user_id, row.school_id
    await db.execute(text("UPDATE students SET status = 'inactive', user_id = NULL WHERE id = :s"), {"s": str(row.id)})
    row.status, row.user_id = "inactive", None
    # Their enrollment closes too, so a promotion no longer carries them along (M10).
    await sync_enrollment(db, row, principal=principal)
    await _purge_logins(db, school_id=school_id, user_id=user_id, roles=(Role.STUDENT.value,))


class StudentBulkDeleteIn(BulkDeleteIn):
    filter: StudentFilter = Field(default_factory=StudentFilter)


@router.post("/students/bulk-delete", response_model=BulkDeleteOut)
async def bulk_delete_students(
    body: StudentBulkDeleteIn,
    principal: Principal = Depends(_student_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> BulkDeleteOut:
    """Delete many students at once — the ticked ones, or all matching a filter.

    Each one is deleted exactly as the single delete does it (inactive, login
    removed, records kept). "All matching" resolves the filter here, through the
    same query and the same teacher scope as the list, so it can never reach a
    student the list would not have shown.
    """
    stmt = await _student_query(principal, db, body.filter)
    if not body.all_matching:
        if not body.ids:
            raise ValidationError("Pick at least one student")
        stmt = stmt.where(Student.id.in_(body.ids))
    rows = list((await db.execute(stmt.where(Student.status != "inactive"))).scalars())
    for row in rows:
        await _deactivate_student(db, row, principal)
    asked = len(body.ids) if not body.all_matching else len(rows)
    return BulkDeleteOut(affected=len(rows), skipped=max(0, asked - len(rows)))


# ---- Guardians list (Parents page) ----
@router.get("/guardians", response_model=Page[GuardianRow])
async def list_guardians(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_student_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[GuardianRow]:
    """All guardians in the school, each with the students they're linked to.

    A teacher gets the families of the sections they teach, and only those
    children on each row, as the student list and record are scoped
    (``_student_query``, ``get_student``). This list was not, so every teacher
    could read every family's names, phone numbers and e-mail addresses.
    """
    mine = await my_section_ids(principal, db)
    scope = None
    if mine is not None:
        visible = select(Student.id).where(Student.section_id.in_(mine) if mine else sa_false())
        scope = Guardian.id.in_(
            select(StudentGuardian.guardian_id).where(StudentGuardian.student_id.in_(visible))
        )
    guardians, total = await GuardianRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, extra_where=scope,
    )
    links = await StudentGuardianRepository(db).list_all()
    students = await StudentRepository(db).list_all()
    if mine is not None:
        seen = {str(st.id) for st in students
                if st.section_id is not None and str(st.section_id) in mine}
        links = [link for link in links if str(link.student_id) in seen]
    name_of = {str(s.id): f"{s.first_name} {s.last_name or ''}".strip() for s in students}
    section_of = {str(s.id): (str(s.section_id) if s.section_id else None) for s in students}
    links_by_guardian: dict[str, list] = {}
    for link in links:
        links_by_guardian.setdefault(str(link.guardian_id), []).append(link)
    rows: list[GuardianRow] = []
    for g in guardians:
        gl = links_by_guardian.get(str(g.id), [])
        rows.append(
            GuardianRow(
                id=str(g.id),
                first_name=g.first_name,
                last_name=g.last_name,
                relation=g.relation,
                phone=g.phone,
                email=g.email,
                user_id=str(g.user_id) if g.user_id else None,
                students=[
                    GuardianStudentLink(
                        student_id=str(link.student_id),
                        student_name=name_of.get(str(link.student_id), "—"),
                        section_id=section_of.get(str(link.student_id)),
                        is_primary=link.is_primary,
                    )
                    for link in gl
                ],
            )
        )
    return Page.create(rows, total=total, params=pg)


# ---- Parent self-service: my children ----
def _profile_guardian(rows: list[Guardian]) -> Guardian:
    """The row a login's own Profile shows: the most complete, then the latest edited.

    Picking arbitrarily is how the profile and the children list came to disagree.
    A parent of two children usually has two equally complete rows, so without the
    second key the office's edit to one of them never reached the parent (XP-075).
    """
    return max(rows, key=lambda g: (sum(bool(v) for v in (g.phone, g.email, g.last_name)), g.updated_at))


@router.get("/guardians/me")
async def my_guardian_profile(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
):
    """The signed-in guardian's own record.

    The parent portal's Profile page had no way to read this, so it showed a
    hardcoded "Dev Parent / dev@skolar.ai" to every parent who opened it. Name
    and email come from the auth account when the guardian row omits them, so
    the page always has something true to print.
    """
    if principal.user_id is None:
        raise HTTPException(status_code=404, detail="No guardian record")
    rows = list((await db.execute(
        select(Guardian).where(Guardian.user_id == principal.user_id)
    )).scalars())
    if not rows:
        raise HTTPException(status_code=404, detail="No guardian record")
    # Same login, possibly several guardian rows, and list the children of all of them.
    row = _profile_guardian(rows)
    children = (await db.execute(text(
        "SELECT DISTINCT st.id, st.first_name, st.last_name, st.admission_no "
        "FROM students st JOIN student_guardians sg ON sg.student_id = st.id "
        "JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE g.user_id = :u ORDER BY st.first_name"
    ), {"u": str(principal.user_id)})).all()
    return {
        "id": str(row.id),
        "first_name": row.first_name,
        "last_name": row.last_name,
        "relation": row.relation,
        "phone": row.phone,
        "email": row.email,
        "children": [
            {"id": str(c.id), "name": f"{c.first_name} {c.last_name or ''}".strip(),
             "admission_no": c.admission_no}
            for c in children
        ],
    }


@router.get("/guardians/me/children", response_model=list[StudentOut])
async def my_children(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentOut]:
    """Resolve the logged-in parent to their linked children (portal self-service).

    parent user -> guardian(user_id=me) -> student_guardians -> students.
    No elevated permission: only the caller's own children are ever returned.
    """
    # A login can own more than one guardian row — the demo data has three for
    # one parent. Taking "the first" made the answer depend on row ordering, so
    # the same parent could see different children on different screens. Union
    # every row they own instead, de-duplicated by student.
    guardians, _ = await GuardianRepository(db).list_paginated(
        limit=100, offset=0, user_id=principal.user_id
    )
    if not guardians:
        return []
    students = StudentRepository(db)
    seen: set[str] = set()
    out: list[StudentOut] = []
    for g in guardians:
        for link in await StudentGuardianRepository(db).list_all(guardian_id=g.id):
            if str(link.student_id) in seen:
                continue
            seen.add(str(link.student_id))
            child = await students.get(link.student_id)
            if child is not None:
                row = StudentOut.model_validate(_ser(child))
                # A parent holds no ERP_READ, so /classes and /sections are
                # refused them — the label has to travel with the child or the
                # portal has no way to name their class, which is why their copy
                # of the report card printed a bare "—" where the school's copy
                # and the child's own both say "Class 10 · A".
                row.class_label = await _section_label(db, child.section_id)
                row.class_teacher, row.class_teacher_user_id = await _class_teacher(db, child.section_id)
                out.append(row)
    return out


async def _class_teacher(db: AsyncSession, section_id) -> tuple[str | None, str | None]:
    """The section's class teacher: (name, user id), or (None, None)."""
    if section_id is None:
        return None, None
    row = (await db.execute(text(
        "SELECT st.first_name, st.last_name, st.user_id::text AS user_id FROM sections sec "
        "JOIN staff st ON st.id = sec.class_teacher_id WHERE sec.id = :sid"
    ), {"sid": str(section_id)})).first()
    if row is None:
        return None, None
    return f"{row.first_name} {row.last_name or ''}".strip(), row.user_id


async def _section_label(db: AsyncSession, section_id) -> str | None:
    """"Class 10 · A" for a section, or None when it has none."""
    if section_id is None:
        return None
    row = (await db.execute(text(
        "SELECT c.name AS class_name, sec.name AS section_name "
        "FROM sections sec JOIN classes c ON c.id = sec.class_id WHERE sec.id = :sid"
    ), {"sid": str(section_id)})).first()
    if row is None:
        return None
    return f"{row.class_name} · {row.section_name}" if row.section_name else row.class_name


# ---------------------------------------------------------------------------
# Parent (guardian) self-service: a parent reads their OWN child's data.
# Every endpoint verifies the child belongs to the caller, so a parent can only
# ever see their own children's records — no elevated permission needed.
# ---------------------------------------------------------------------------
async def _owned_child(db: AsyncSession, principal: Principal, child_id: str):
    """Return the child's (id, section_id) IF the caller guards them, else 404."""
    if principal.user_id is None:
        raise HTTPException(status_code=404, detail="Child not found")
    try:
        cid = uuid.UUID(str(child_id))
    except ValueError:
        raise HTTPException(status_code=404, detail="Child not found")
    row = (await db.execute(text(
        "SELECT st.id, st.section_id FROM students st "
        "JOIN student_guardians sg ON sg.student_id = st.id "
        "JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE g.user_id = :u AND st.id = :c LIMIT 1"
    ), {"u": str(principal.user_id), "c": str(cid)})).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Child not found")
    return row


@router.get("/guardians/me/children/{child_id}/attendance")
async def child_attendance(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    c = await _owned_child(db, principal, child_id)
    rows = (await db.execute(text(
        "SELECT date, status FROM attendance WHERE person_type='student' AND person_id=:c ORDER BY date DESC"
    ), {"c": str(c.id)})).all()
    return [{"date": r.date.isoformat(), "status": r.status} for r in rows]


@router.get("/guardians/me/children/{child_id}/attendance/days")
async def child_attendance_days(
    child_id: str,
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A month of the child's school days: each marked, not marked, or a holiday,
    with the periods marked that day (Parent BUG-014 to BUG-018). See
    app/attendance_days.py for the rules."""

    c = await _owned_child(db, principal, child_id)
    today = school_now().date()
    try:
        start, end = month_span(month, today)
    except ValueError as exc:
        raise ValidationError(str(exc)) from None
    params = {"c": str(c.id), "f": start, "t": end}
    daily = {r.date: r.status for r in (await db.execute(text(
        "SELECT date, status FROM attendance WHERE person_type='student' AND person_id=:c "
        "AND date BETWEEN :f AND :t"), params)).all()}
    periods: dict = {}
    for r in (await db.execute(text(
        "SELECT date, period_no, subject_name, status FROM period_attendance "
        "WHERE student_id = CAST(:c AS uuid) AND date BETWEEN :f AND :t"), params)).all():
        periods.setdefault(r.date, []).append({"period_no": r.period_no, "subject": r.subject_name, "status": r.status})
    weekdays: set[int] = set()
    if c.section_id:
        weekdays = {int(r.day_of_week) for r in (await db.execute(text(
            "SELECT DISTINCT day_of_week FROM timetable_slots WHERE section_id = :s "
            "AND COALESCE(is_break, false) = false"), {"s": str(c.section_id)})).all()}
    closed = await holiday_names_by_day(db)
    return register(start, end, today=today, weekdays=weekdays, closed=closed, daily=daily, periods=periods)


def _child_task_status(r: Any, today: date_cls) -> str:
    """How a parent sees one task for their child.

    A task the school has **closed** takes no more hand-ins, so an unsubmitted
    one is "closed", not "To do": the parent was still told to get it done after
    the principal closed it (XP-022). A hand-in made before the close still
    reads as submitted.
    """
    if r.submitted_at is not None:
        return "completed"
    if getattr(r, "publish_status", None) == "closed":
        return "closed"
    if r.due_date and r.due_date < today:
        return "overdue"
    return "active"


@router.get("/guardians/me/children/{child_id}/homework")
async def child_homework(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    c = await _owned_child(db, principal, child_id)
    if not c.section_id:
        return []
    today = date_cls.today()
    # Drafts are the teacher's private workspace — a parent must not see one.
    # The submission join is what tells the parent whether their own child handed
    # the work in; without it every task reads the same to them.
    # h.attachments is what the teacher set the class; s.attachments is what the
    # child handed in. Neither was selected, so the endpoint had no attachment
    # field at all and a parent could not open the file their child was given.
    rows = (await db.execute(text(
        "SELECT h.id, h.title, h.task_type, h.due_date, h.description, sub.name AS subject, "
        "       h.attachments AS task_attachments, h.publish_status, "
        "       s.submitted_at, s.is_late, s.status AS sub_status, s.grade, s.feedback, "
        "       s.attachments AS submitted_attachments, s.answers AS submitted_answers "
        "FROM homework_tasks h "
        "LEFT JOIN subjects sub ON sub.id = h.subject_id "
        "LEFT JOIN homework_submissions s ON s.task_id = h.id AND s.student_id = :child "
        "WHERE h.section_id = :sec AND h.publish_status <> 'draft' "
        # Soonest due first, matching the student's own list — this was ordered
        # by assigned_date, so the due dates a parent saw were out of sequence.
        "ORDER BY h.due_date ASC NULLS LAST, h.created_at ASC"
    ), {"sec": str(c.section_id), "child": str(c.id)})).all()
    out = []
    for r in rows:
        status_ = _child_task_status(r, today)
        out.append({"id": str(r.id), "title": r.title, "task_type": r.task_type,
                    "subject": r.subject, "description": r.description or "",
                    "due_date": r.due_date.isoformat() if r.due_date else None,
                    "status": status_,
                    "submitted_at": r.submitted_at.isoformat() if r.submitted_at else None,
                    "is_late": bool(r.is_late) if r.submitted_at is not None else False,
                    "reviewed": r.sub_status == "reviewed",
                    "grade": r.grade, "feedback": r.feedback,
                    "attachments": r.task_attachments or [],
                    # A hand-in answered question by question keeps its pages
                    # on each answer rather than on the submission itself.
                    "submitted_attachments": (r.submitted_attachments or []) + [
                        f for ans in (r.submitted_answers or []) for f in (ans.get("attachments") or [])
                    ]})
    return out


@router.get("/guardians/me/children/{child_id}/assignment-grades")
async def child_assignment_grades(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Every marked assignment of this child, homework and LMS course work alike
    (Parent BUG-028), with a count and average kept apart from the exam Overall."""
    c = await _owned_child(db, principal, child_id)
    homework = (await db.execute(text(
        "SELECT s.id, h.title, h.task_type, h.max_marks, sub.name AS subject, s.submitted_at, s.is_late, "
        "       s.grade, s.feedback "
        "FROM homework_submissions s JOIN homework_tasks h ON h.id = s.task_id "
        "LEFT JOIN subjects sub ON sub.id = h.subject_id "
        "WHERE s.student_id = :child AND h.publish_status <> 'draft' "
        # A grade is a teacher's (the AI's mark waits in ai_* until a teacher
        # approves it: app/ai_grading.py), so an unapproved AI mark is not listed.
        "AND COALESCE(TRIM(s.grade), '') <> ''"
    ), {"child": str(c.id)})).all()
    # LMS submissions are filed under the ERP student id (lms scope.assert_own_student_id).
    course = (await db.execute(text(
        "SELECT s.id, a.title, a.max_points, co.title AS course, s.submitted_at, g.points, g.feedback "
        "FROM submissions s JOIN assignments a ON a.id = s.assignment_id "
        "JOIN grades g ON g.submission_id = s.id "
        "LEFT JOIN courses co ON co.id = a.course_id "
        "WHERE s.student_id = CAST(:child AS uuid) AND a.is_published"
    ), {"child": str(c.id)})).all()
    return assignment_grades(list(homework), list(course))


def fee_totals(rows) -> dict:
    """What a child was billed, has paid, and still owes.

    One rule, in one place, because two screens read it. A **cancelled** invoice
    is a bill the school withdrew:

    * **Billed** counts it: Billed is every invoice the school raised for the
      child (PP-109: Term 1 ₹5,000 + Bus ₹1,200 + a cancelled ₹100 late fee is
      ₹6,300 billed). The Dashboard card and the Fees page must quote the same
      figure (PP-036), so both count it.
    * **Paid** stays over every invoice. Money handed over before a bill was
      voided was still handed over, and a receipt exists for it; dropping it
      would make the family's payments disappear from their own history.
    * **Outstanding** counts only what is still payable, each invoice floored at
      zero, so neither a cancelled bill nor an overpayment can read as a debt.

    The parent's Fees page works to exactly these three rules in the browser
    (portals/parent/lib/fees.ts). Change one and change them together, or a
    family gets two numbers for one question.
    """
    billed = float(sum(float(r.amount) for r in rows) or 0)
    paid = float(sum(float(r.amount_paid) for r in rows) or 0)
    outstanding = float(sum(
        max(0.0, float(r.amount) - float(r.amount_paid))
        for r in rows
        if r.status not in ("paid", "cancelled")
    ) or 0)
    return {"billed": billed, "paid": paid, "outstanding": outstanding}


@router.get("/guardians/me/children/{child_id}/fees")
async def child_fees(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    c = await _owned_child(db, principal, child_id)
    rows = (await db.execute(text(
        "SELECT title, amount, amount_paid, status, due_date FROM invoices "
        "WHERE student_id = :c ORDER BY due_date DESC NULLS LAST"
    ), {"c": str(c.id)})).all()
    invoices = [{"title": r.title, "amount": float(r.amount), "amount_paid": float(r.amount_paid),
                 "status": r.status, "due_date": r.due_date.isoformat() if r.due_date else None} for r in rows]
    return {**fee_totals(rows), "invoices": invoices}


@router.get("/guardians/me/children/{child_id}/timetable")
async def child_timetable(
    child_id: str,
    breaks: bool = Query(default=False),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The child's week. ``breaks=true`` adds the break rows (Lunch, Recess) with
    ``is_break`` and their label as the subject, so the grid shows why period 4
    is missing (Parent BUG-040); without it, periods only, as other callers expect."""
    c = await _owned_child(db, principal, child_id)
    if not c.section_id:
        return []
    rows = (await db.execute(text(
        # The teacher of each period too — the child's own timetable shows it,
        # and a parent asking "who teaches maths" should not need the child.
        "SELECT t.day_of_week, t.period_no, t.start_time, t.end_time, "
        "       COALESCE(sub.name, CASE WHEN t.is_break THEN COALESCE(NULLIF(t.label, ''), 'Break') END) AS subject, "
        "       COALESCE(t.is_break, false) AS is_break, "
        "       NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), '') AS teacher "
        "FROM timetable_slots t LEFT JOIN subjects sub ON sub.id = t.subject_id "
        "LEFT JOIN staff st ON st.id = t.teacher_id "
        "WHERE t.section_id = :sec AND (CAST(:breaks AS boolean) OR COALESCE(t.is_break, false) = false) "
        "ORDER BY t.day_of_week, t.period_no"
    ), {"sec": str(c.section_id), "breaks": breaks})).all()
    out = []
    for r in rows:
        row = {"day_of_week": r.day_of_week, "period_no": r.period_no,
               "start_time": str(r.start_time)[:5] if r.start_time else None,
               "end_time": str(r.end_time)[:5] if r.end_time else None,
               "subject": r.subject, "teacher": None if r.is_break else r.teacher}
        if breaks:
            row["is_break"] = bool(r.is_break)
        out.append(row)
    return out


@router.get("/guardians/me/children/{child_id}/grades")
async def child_grades(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    c = await _owned_child(db, principal, child_id)
    rows = (await db.execute(text(
        "SELECT e.title, e.exam_type, e.exam_date, e.max_marks, "
        "r.marks_obtained, r.grade_letter, r.remarks, s.name AS subject "
        "FROM exam_results r JOIN exams e ON e.id = r.exam_id "
        "LEFT JOIN subjects s ON s.id = e.subject_id "
        "WHERE r.student_id = :sid ORDER BY e.exam_date DESC NULLS LAST"
    ), {"sid": str(c.id)})).all()
    gradebook = [{
        "exam": r.title, "exam_type": r.exam_type, "subject": r.subject,
        "exam_date": r.exam_date.isoformat() if r.exam_date else None,
        "marks_obtained": float(r.marks_obtained), "max_marks": r.max_marks,
        "grade_letter": r.grade_letter, "remarks": r.remarks,
    } for r in rows]
    # Same published-only gate the child's own exam result honours.
    formal = await formal_results(db, c.id)
    return merge_results(formal, gradebook, published_only=True)


@router.get("/guardians/me/children/{child_id}/materials")
async def child_materials(
    child_id: str,
    category: str | None = None,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
):
    """Study material shared with this child's class — lesson plans and resources.

    Teachers have been uploading these since the module shipped, but nothing
    outside the staff portals ever read them, so a parent could not open what
    their child was told to study.
    """
    c = await _owned_child(db, principal, child_id)
    return await materials_for_section(db, c.section_id, category)


@router.get("/guardians/me/children/{child_id}/ratings")
async def child_ratings(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
):
    """How this child's teachers rate them — academics, sports, activities, conduct.

    Remarks are included: a number without its reason invites the worst reading.
    """
    c = await _owned_child(db, principal, child_id)
    return await rating_card(db, c.id)


@router.get("/guardians/me/children/{child_id}/bus")
async def child_bus(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
):
    """Where this child's school bus is — the parent portal's Bus Tracker.

    Ownership-verified like every other child-scoped read; returns null when the
    child has no transport assignment rather than an empty shell, so the page can
    say "not using school transport" instead of showing a bus that isn't theirs.
    """
    c = await _owned_child(db, principal, child_id)
    rows = await bus_for_students(db, [c.id])
    if not rows:
        return None
    out = rows[0]
    out.alerts_on = bool((await transport_alert_rule(db)).get("enabled"))
    return out


@router.get("/guardians/me/children/{child_id}/certificates")
async def child_certificates(
    child_id: str,
    requests: bool = Query(default=False),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """A guardian's view of what the school has issued to their child.

    Ownership-verified like every other child-scoped read, and limited to
    issued/verified rows — a draft is staff working state. ``requests=true``
    adds the family's own requests still waiting or turned down (BUG-113).
    """
    c = await _owned_child(db, principal, child_id)
    shown = "('issued','verified','pending','rejected')" if requests else "('issued','verified')"
    rows = (await db.execute(text(
        "SELECT c.id, c.certificate_no, c.cert_type, c.status, c.request_date, c.issued_date, "
        "       c.student_name, c.adm_no, c.class_section, d.revoked_at, s.status AS student_status "
        "FROM certificates c LEFT JOIN issued_documents d ON d.id = c.issued_document_id "
        "LEFT JOIN students s ON s.id = c.student_id "
        f"WHERE c.student_id = :sid AND c.status IN {shown} "
        "ORDER BY c.issued_date DESC NULLS LAST, c.request_date DESC"
    ), {"sid": str(c.id)})).all()
    # A revoked certificate, or a TC for a child still studying here, is no
    # longer the family's to hold (Parent BUG-110). A request still waiting or
    # turned down is shown as before.
    rows = [r for r in rows if r.status not in ("issued", "verified")
            or shown_to_family(r.status, r.cert_type, r.student_status, r.revoked_at is not None)]
    return [{
        "id": str(r.id), "certificate_no": r.certificate_no, "cert_type": r.cert_type,
        # Which child it belongs to, so the portal can open the right document
        # when it lists several children's certificates together.
        "student_id": str(c.id),
        "status": r.status,
        "request_date": r.request_date.isoformat() if r.request_date else None,
        "issued_date": r.issued_date.isoformat() if r.issued_date else None,
        "student_name": r.student_name, "adm_no": r.adm_no, "class_section": r.class_section,
    } for r in rows]


#: What a family may ask the office for. A transfer or migration certificate is
#: a leaving decision made with the school, not a download request.
FAMILY_CERT_TYPES = {"bonafide", "character", "study", "fee", "attendance", "conduct"}


class CertificateRequestIn(BaseModel):
    cert_type: str
    purpose: str = Field(min_length=3, max_length=200)


@router.post("/guardians/me/children/{child_id}/certificates/request", status_code=status.HTTP_201_CREATED)
async def request_child_certificate(
    child_id: str,
    body: CertificateRequestIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A parent asks the office for a certificate for their child (Parent BUG-113).

    It is filed as a pending request in the school's certificate register, where
    the office approves (issues) or rejects it; the principal is told. One open
    request per kind per child.
    """
    if body.cert_type not in FAMILY_CERT_TYPES:
        raise ValidationError("That certificate is arranged with the school office, not requested here.")
    c = await _owned_child(db, principal, child_id)
    open_one = (await db.execute(text(
        "SELECT 1 FROM certificates WHERE student_id = :sid AND cert_type = :t AND status = 'pending' LIMIT 1"
    ), {"sid": str(c.id), "t": body.cert_type})).first()
    if open_one:
        raise ValidationError("You have already asked for this certificate; the office has not answered yet.")
    st = (await db.execute(text(
        "SELECT first_name, last_name, admission_no FROM students WHERE id = :sid"), {"sid": str(c.id)})).first()
    school_id = active_school_id(principal)
    row = Certificate(
        school_id=school_id, certificate_no=await _next_certificate_no(db, str(school_id), body.cert_type),
        student_id=c.id, student_name=f"{st.first_name} {st.last_name or ''}".strip(), adm_no=st.admission_no,
        class_section=(await _section_label(db, c.section_id) or None), cert_type=body.cert_type, status="pending",
    )
    db.add(row)
    await db.flush()
    office = [str(r.user_id) for r in (await db.execute(text(
        "SELECT user_id FROM memberships WHERE school_id = CAST(:s AS uuid) AND role = 'principal' AND status = 'active'"
    ), {"s": str(school_id)})).all() if r.user_id]
    if office:
        await notify_users(
            db, school_id=school_id, user_ids=office, kind="certificate",
            title=f"Certificate requested for {row.student_name}",
            body=f"{body.cert_type.title()} certificate. Purpose: {' '.join(body.purpose.split())}",
            reference_id=row.id, exclude=principal.user_id,
        )
    out = {"id": str(row.id), "certificate_no": row.certificate_no, "cert_type": row.cert_type, "status": row.status,
           "student_id": str(c.id), "request_date": date_cls.today().isoformat(), "issued_date": None,
           "student_name": row.student_name, "adm_no": row.adm_no, "class_section": row.class_section}
    await db.commit()
    return out


@router.get("/guardians/me/children/{child_id}/certificates/{certificate_id}/document")
async def child_certificate_document(
    child_id: str,
    certificate_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """One of the child's certificates, rendered from the school's own template —
    the same document the school printed (§22–26)."""
    c = await _owned_child(db, principal, child_id)
    try:
        cid = uuid.UUID(str(certificate_id))
    except ValueError:
        raise NotFoundError("Certificate not found")
    cert = (await db.execute(
        select(Certificate).where(Certificate.id == cid, Certificate.student_id == c.id)
    )).scalar_one_or_none()
    if cert is None:
        raise NotFoundError("Certificate not found")
    return await family_copy(db, cert)


@router.get("/guardians/me/children/{child_id}/exams")
async def child_exams(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    c = await _owned_child(db, principal, child_id)
    if not c.section_id:
        return []
    # Their section's own exams plus the class-year exams every section sits.
    rows = (await db.execute(text(
        "SELECT e.id, e.name, e.exam_type, e.start_date, e.end_date, e.result_status, e.instructions "
        "FROM erp_exams e "
        "WHERE e.is_enabled "
        # Drafts stay in the office until Publish Exam Schedule releases them;
        # a published result implies the schedule is out.
        "AND (e.schedule_published_at IS NOT NULL OR e.result_status = 'published') AND ("
        "  e.section_id = :sec "
        "  OR (e.section_id IS NULL AND e.class_id = "
        "        (SELECT class_id FROM sections WHERE id = :sec))"
        ") ORDER BY e.start_date DESC"
    ), {"sec": str(c.section_id)})).all()
    if not rows:
        return []
    # The datesheet — the parent's copy of what their child sits and when.
    papers: dict = {}
    for p in (await db.execute(text(
        "SELECT exam_id, subject_name, paper_date, start_time, end_time, room, max_marks "
        "FROM exam_papers WHERE exam_id = ANY(:ids) "
        "ORDER BY paper_date NULLS LAST, start_time NULLS LAST, position"
    ), {"ids": [str(r.id) for r in rows]})).all():
        papers.setdefault(str(p.exam_id), []).append({
            "subject": p.subject_name or "—",
            "paper_date": p.paper_date.isoformat() if p.paper_date else None,
            "start_time": p.start_time.isoformat() if p.start_time else None,
            "end_time": p.end_time.isoformat() if p.end_time else None,
            "room": p.room,
            "max_marks": float(p.max_marks or 0),
        })
    return [{"id": str(r.id), "name": r.name, "exam_type": r.exam_type,
             "start_date": r.start_date.isoformat() if r.start_date else None,
             "end_date": r.end_date.isoformat() if r.end_date else None,
             "result_status": r.result_status,
             "results_published": r.result_status == "published",
             "instructions": r.instructions or "",
             "papers": papers.get(str(r.id), [])} for r in rows]


@router.get("/guardians/me/children/{child_id}/exam-results/{exam_id}")
async def child_exam_result(
    child_id: str,
    exam_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """One child's marks for one exam — only once the school publishes them.

    The publish flag finally gates something: before this, a parent's Grades tab
    showed every mark the moment a teacher saved it.
    """
    c = await _owned_child(db, principal, child_id)
    # The exam is the child's when it is set for their section, or for their
    # whole class (section_id empty) — the shape Manage Exam creates. Comparing
    # section ids alone answered 404 for every class-wide exam.
    try:
        eid = uuid.UUID(str(exam_id))
    except ValueError:
        raise NotFoundError("Exam not found")
    exam = (await db.execute(text(
        "SELECT e.id, e.name, e.result_status, e.section_id, e.class_id FROM erp_exams e "
        "WHERE e.id = :e AND (e.section_id = :sec OR (e.section_id IS NULL AND e.class_id = "
        "  (SELECT class_id FROM sections WHERE id = :sec))) LIMIT 1"
    ), {"e": str(eid), "sec": str(c.section_id) if c.section_id else None})).first()
    if exam is None:
        raise NotFoundError("Exam not found")
    if exam.result_status != "published":
        return {"exam": exam.name, "published": False, "subjects": []}
    rows = (await db.execute(text(
        "SELECT p.subject_name, p.max_marks, p.pass_marks, "
        "       m.marks_obtained, m.is_absent, m.grade_letter, m.remarks "
        "FROM exam_papers p "
        "LEFT JOIN exam_marks m ON m.paper_id = p.id AND m.student_id = :sid "
        "WHERE p.exam_id = :e ORDER BY p.position, p.paper_date"
    ), {"e": exam_id, "sid": str(c.id)})).all()
    subjects = [{
        "subject": r.subject_name or "—",
        "max_marks": float(r.max_marks or 0),
        "pass_marks": float(r.pass_marks or 0),
        "marks_obtained": float(r.marks_obtained) if r.marks_obtained is not None else None,
        "is_absent": bool(r.is_absent),
        "grade_letter": r.grade_letter,
        "remarks": r.remarks,
    } for r in rows]
    # A paper only counts towards the total once it has actually been marked.
    #
    # This summed `marks_obtained or 0` over EVERY paper while dividing by every
    # paper's maximum, so an exam published before the marks were entered read
    # "Total 0/50" and "0%". Parents were shown 0% on every published exam their
    # child had sat. The per-paper cell already printed "—" for the missing
    # mark, so only the total mishandled it.
    #
    # An absence is different: the child sat no paper and scores 0 out of its
    # maximum, which is a real result and belongs in the total.
    scored = [s for s in subjects if s["marks_obtained"] is not None or s["is_absent"]]
    awaiting = len(subjects) - len(scored)
    total = sum(s["marks_obtained"] or 0 for s in scored)
    total_max = sum(s["max_marks"] for s in scored)
    return {
        "exam": exam.name, "published": True, "subjects": subjects,
        "total_marks": round(total, 2), "total_max": round(total_max, 2),
        "percentage": round(total / total_max * 100, 2) if total_max else None,
        # How many papers the school has still to mark. Lets the portal say
        # "3 papers not marked yet" instead of implying a zero score.
        "graded_papers": len(scored),
        "awaiting_papers": awaiting,
    }


# ---- Guardians (attached to a student) ----
@router.get("/students/{student_id}/guardians", response_model=list[GuardianOut])
async def student_guardians(
    student_id: str,
    principal: Principal = Depends(_student_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[GuardianOut]:
    """The guardians (parents) linked to one student — for the profile view.

    Ordered, because the first row is the one the profile labels "Primary" and
    the one the roster names as the child's parent: an unordered read let the
    same student's primary contact change between two screens (and between two
    loads of the same screen) when a family has more than one guardian on file.

    Scoped like ``get_student``: a teacher reads the families of the classes
    they teach. This read was left open while the student's own record was
    closed, so any teacher could still collect every family's names, phone
    numbers, e-mail and address one student id at a time.
    """
    student = await StudentRepository(db).get(student_id)
    if student is None:
        raise NotFoundError("Student not found")
    await assert_section_in_scope(student.section_id, principal, db, what="student's class")
    links = await StudentGuardianRepository(db).list_all(student_id=student_id)
    grepo = GuardianRepository(db)
    pairs: list[tuple[bool, object, GuardianOut]] = []
    for link in links:
        g = await grepo.get(link.guardian_id)
        if g is not None:
            pairs.append((bool(link.is_primary), g.created_at, GuardianOut.model_validate(_ser(g))))
    pairs.sort(key=lambda p: (not p[0], p[1]))
    return [p[2] for p in pairs]


async def _primary_guardians(db: AsyncSession, student_ids: list[str]) -> dict[str, tuple[str, str | None]]:
    """(name, phone) of each student's primary guardian, in one query.

    The roster used to print the parent typed on the admission form
    (``profile.parent`` / ``profile.contact``) while the student's own profile
    printed the linked guardian record — two stores, so editing a child's father
    in one place changed the list and not the profile, and the same student was
    shown with two different fathers and two different phone numbers. Both now
    lead with the guardian record and fall back to the admission form, which is
    what the profile already did.
    """
    if not student_ids:
        return {}
    rows = (await db.execute(text(
        "SELECT sg.student_id::text AS sid, "
        "       NULLIF(TRIM(CONCAT_WS(' ', g.first_name, g.last_name)), '') AS name, g.phone "
        "FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE sg.student_id = ANY(:ids) "
        "ORDER BY sg.is_primary DESC, g.created_at"
    ), {"ids": student_ids})).all()
    out: dict[str, tuple[str, str | None]] = {}
    for r in rows:
        if r.sid in out or not r.name:
            continue   # ORDER BY put the primary first; keep that one
        out[r.sid] = (r.name, r.phone)
    return out


def _with_guardian(rows: list[StudentOut], by_student: dict[str, tuple[str, str | None]]) -> list[StudentOut]:
    for row in rows:
        found = by_student.get(str(row.id))
        if found:
            row.guardian_name, row.guardian_phone = found
    return rows


def _one_name(first: str | None, last: str | None) -> str:
    """A guardian's full name, compared the way a person reads it."""
    return " ".join(f"{first or ''} {last or ''}".split()).casefold()


def _the_same_parent(candidates: Sequence[Any], first: str | None, last: str | None) -> Any | None:
    """The guardian among `candidates` who is the person being added, if any.

    `candidates` are the guardians already on file with this phone number, so
    the name is what decides. A household shares one mobile: Add Parent is the
    screen where a father and a mother are both given for one child, and
    matching on the phone alone would have linked the mother onto the father's
    record. The bulk import can merge on the phone alone (one guardian per row);
    this screen cannot.
    """
    wanted = _one_name(first, last)
    if not wanted:
        return None
    return next((c for c in candidates if _one_name(c.first_name, c.last_name) == wanted), None)


@router.post("/students/{student_id}/guardians", response_model=GuardianOut,
             status_code=status.HTTP_201_CREATED)
async def add_guardian(
    student_id: str,
    body: GuardianCreate,
    principal: Principal = Depends(_student_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> GuardianOut:
    student = await StudentRepository(db).get(student_id)
    if student is None:
        raise NotFoundError("Student not found")
    school_id = active_school_id(principal)
    data = body.model_dump()
    data["user_id"] = await member_login(db, data.get("user_id"), school_id)
    is_primary = data.pop("is_primary", True)
    guardians = GuardianRepository(db)
    # Siblings share a parent. Adding the same mother for a second child used to
    # mint a second guardian, so the Parents list showed her twice - one row per
    # child - and Total Parents counted one family as two (STU-097). The bulk
    # import has always linked the existing record instead ("sibling merge by
    # phone", migration.py); this is the same rule, with the name checked too.
    guardian = None
    phone = (data.get("phone") or "").strip()
    if phone:
        on_file, _count = await guardians.list_paginated(limit=50, offset=0, phone=phone)
        guardian = _the_same_parent(on_file, data.get("first_name"), data.get("last_name"))
    if guardian is None:
        guardian = await guardians.create(school_id=school_id, **data)
    links = StudentGuardianRepository(db)
    # Re-adding the same parent for the same child is a no-op rather than a
    # second link: the Parents list would otherwise show the child twice under
    # one parent, and `+N more` would count it.
    existing_link, _n = await links.list_paginated(
        limit=1, offset=0, student_id=student_id, guardian_id=guardian.id,
    )
    if not existing_link:
        await links.create(
            school_id=school_id, student_id=student_id, guardian_id=guardian.id,
            is_primary=is_primary,
        )
    return GuardianOut.model_validate(_ser(guardian))


@router.patch("/guardians/{guardian_id}", response_model=GuardianOut)
async def update_guardian(
    guardian_id: str,
    body: GuardianUpdate,
    principal: Principal = Depends(_student_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> GuardianOut:
    """Update guardian fields — notably link a `user_id` to grant Parent Portal access.

    The login linked must already be a member of this school (see
    ``app.school_logins.member_login``); clearing it is always allowed.
    """
    repo = GuardianRepository(db)
    row = await repo.get(guardian_id)
    if row is None:
        raise NotFoundError("Guardian not found")
    changes = body.model_dump(exclude_unset=True)
    if changes.get("user_id"):
        changes["user_id"] = await member_login(
            db, changes["user_id"], active_school_id(principal), record_id=row.id
        )
    await repo.update(row, **changes)
    return GuardianOut.model_validate(_ser(row))

"""Setup module (Configuration): school-scoped settings, houses, audit log.

Two persistence shapes:
  * Singleton config pages  -> one JSONB document per key (school_settings).
  * Collection pages        -> normalized tables (houses, …).

Sensitive changes append to setup_audit_log. All routes are tenant-scoped via
RLS (get_tenant_db) and gated by ERP permissions.
"""

from __future__ import annotations

import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy.ext.asyncio import AsyncSession

from app import house_members, setting_rules
from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.repositories import (
    HouseRepository,
    SchoolSettingRepository,
    SetupAuditLogRepository,
)
from app.models import UserPreference
from app.school_clock import school_now
from app.school_hours import school_hours
from app.models import House, SchoolClass, SchoolSetting, Staff, Student, StudentEnrollment
from app.schemas import (
    HouseCreate,
    HouseOut,
    HouseUpdate,
    MessageOut,
    SchoolSettingIn,
    SchoolSettingOut,
    SetupAuditOut,
    UserPreferenceIn,
    UserPreferenceOut,
)
from sqlalchemy import func, select

router = APIRouter(prefix="/api/erp", tags=["setup"])

_manage = require(Permission.ERP_MANAGE)
_read = require(Permission.ERP_READ)


async def _audit(
    db: AsyncSession,
    principal: Principal,
    *,
    resource: str,
    action: str,
    summary: str | None = None,
    detail: dict | None = None,
) -> None:
    """Record a sensitive Setup change (best-effort, same transaction)."""
    await SetupAuditLogRepository(db).create(
        school_id=active_school_id(principal),
        actor_id=principal.user_id,
        resource=resource,
        action=action,
        summary=summary,
        detail=detail,
    )


# ---------------------------------------------------------------------------
# School settings (singleton config documents keyed by name)
# ---------------------------------------------------------------------------
# Documents that hold credentials. Any staff login has ERP_READ, so these are
# readable only by someone who could also write them.
_PRIVATE_SETTINGS = frozenset({"payment_gateway_config", "online-class-integration"})

# Pay rules and every employee's leave allotment: the HR office's, not every
# colleague's. A teacher's own leave request is checked against their allotment
# server-side (hr.py), so no staff page needs to read these documents.
_HR_SETTINGS = frozenset({"payroll_rules", "leave_allotments"})

# Who may use which module (Employee -> Designation). An employee can hold
# ERP_MANAGE through an office module their designation gives them
# (skolar_common/module_access.py); if that let them rewrite these documents
# they could grant themselves every module. So these, and the credential
# documents above, belong to the principal's role, not to a permission.
_PRIVILEGE_SETTINGS = frozenset({"designation_privileges", "employee_privileges"})
_PRINCIPAL_ONLY_SETTINGS = _PRIVATE_SETTINGS | _PRIVILEGE_SETTINGS


def _is_head(principal: Principal) -> bool:
    return principal.role in (Role.PRINCIPAL, Role.SUPERADMIN)


@router.get("/settings/{key}", response_model=SchoolSettingOut)
async def get_setting(
    key: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolSettingOut:
    if key in _PRIVATE_SETTINGS and not (principal.has(Permission.ERP_MANAGE) and _is_head(principal)):
        raise ForbiddenError("This setting is visible to school administrators only.")
    if key in _HR_SETTINGS and not principal.has(Permission.HR_READ):
        raise ForbiddenError("This setting is visible to the HR office only.")
    rows, _total = await SchoolSettingRepository(db).list_paginated(limit=1, offset=0, key=key)
    if rows:
        return SchoolSettingOut.model_validate(_ser(rows[0]))
    # Not configured yet: return an empty document so the UI can seed defaults.
    return SchoolSettingOut(key=key, value={}, updated_at=None)


@router.put("/settings/{key}", response_model=SchoolSettingOut)
async def put_setting(
    key: str,
    body: SchoolSettingIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolSettingOut:
    if key in _PRINCIPAL_ONLY_SETTINGS and not _is_head(principal):
        raise ForbiddenError("Only the principal can change this setting.")
    # Pay rules and leave allotments decide every payslip and every leave
    # balance. Reading them needs HR_READ (above), and writing them took only
    # ERP_MANAGE, which any office module gives (a transport clerk could rewrite
    # the school's pay rules without being able to read them).
    if key in _HR_SETTINGS and not (principal.has(Permission.HR_READ) and principal.has(Permission.STAFF_WRITE)):
        raise ForbiddenError("Only the HR office can change this setting.")
    repo = SchoolSettingRepository(db)
    rows, _total = await repo.list_paginated(limit=1, offset=0, key=key)
    # Checked on what this save changes (app/setting_rules.py).
    before = (rows[0].value or {}) if rows else None
    setting_rules.check(key, body.value or {}, before=before)
    value = body.value or {}
    if key == "gst_settings" and value.get("enabled") and (
        not before or not before.get("enabled")
        or str(value.get("gstin") or "").strip().upper() != str(before.get("gstin") or "").strip().upper()
    ):
        # The GSTIN's state against the school's own address (Parent BUG-050).
        prof, _n = await repo.list_paginated(limit=1, offset=0, key="general")
        why = setting_rules.gst_state_problem(value, (prof[0].value or {}).get("state") if prof else None)
        if why:
            raise ValidationError(why)
    if rows:
        row = await repo.update(rows[0], value=body.value, updated_by=principal.user_id)
        action = "updated"
    else:
        row = await repo.create(
            school_id=active_school_id(principal),
            key=key,
            value=body.value,
            updated_by=principal.user_id,
        )
        action = "created"
    await _audit(db, principal, resource=f"settings:{key}", action=action)
    return SchoolSettingOut.model_validate(_ser(row))


@router.get("/school-hours")
async def get_school_hours(
    _: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The school day and the school's clock, for any signed-in member of the
    school (a parent's leave form and a teacher's meeting form both need it,
    and neither can read the whole profile document).

    ``today`` and ``now`` are the school's own (app.school_clock), so a form
    can set its earliest date without trusting the browser's zone. The rules
    themselves are enforced where the records are saved (app.school_hours)."""
    hours = await school_hours(db)
    now = school_now()
    return {
        "start": hours.start.strftime("%H:%M"),
        "end": hours.end.strftime("%H:%M"),
        "source": hours.source,
        "timezone": str(now.tzinfo),
        "today": now.date().isoformat(),
        "now": now.strftime("%H:%M"),
    }


@router.get("/school-branding")
async def get_school_branding(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The school's logo, for any signed-in member of the school.

    The principal portal shows the logo saved on Setup -> General (the ``general``
    document's ``logoUrl``); the staff, student and parent portals showed the
    Skolar mark instead (Principal sheet round 11, BUG-164). A student or parent
    holds no ERP_READ, so they cannot read that document - which also carries
    the school's GST, address and contact details - and this hands out the logo
    alone. ``logo_url`` is null when the school has none; the portal then keeps
    the Skolar mark."""
    general = (await db.execute(
        select(SchoolSetting.value).where(
            SchoolSetting.school_id == active_school_id(principal),
            SchoolSetting.key == "general",
        ).limit(1)
    )).scalar_one_or_none()
    value = general if isinstance(general, dict) else {}
    url = value.get("logoUrl")
    url = url.strip() if isinstance(url, str) and url.strip() else None
    name = value.get("logoName")
    return {"logo_url": url, "logo_name": name if isinstance(name, str) and url else None}


# ---------------------------------------------------------------------------
# User preferences (a person's OWN settings, not the school's)
# ---------------------------------------------------------------------------
# The table, the unique constraint and the schemas have been here since the
# Teacher/Student/Parent setup pages were built; the routes never were, so every
# getPreference/putPreference call 404s and those pages silently keep their
# state in the browser. That is why Account Settings rows — Notification
# Preferences, Language — were dead controls: clicking one fired no request
# because there was nothing to call. This is the missing half.
#
# Deliberately NOT gated on an ERP permission and NOT tenant-scoped: a parent
# holds no ERP permissions at all, and a preference belongs to the person rather
# than to the school. Every query filters by principal.user_id, which is what
# keeps one user out of another's document — see UserPreference in models.py.
# A preference follows the person across the schools they belong to.
@router.get("/preferences/{key}", response_model=UserPreferenceOut)
async def get_preference(
    key: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> UserPreferenceOut:
    row = (
        await db.execute(
            select(UserPreference).where(
                UserPreference.user_id == principal.user_id,
                UserPreference.key == key,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        # Never saved. That is "nothing configured", not an error — the client
        # seeds its defaults, exactly as the school-settings route allows.
        return UserPreferenceOut(key=key, value={}, updated_at=None)
    return UserPreferenceOut.model_validate(_ser(row))


@router.put("/preferences/{key}", response_model=UserPreferenceOut)
async def put_preference(
    key: str,
    body: UserPreferenceIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> UserPreferenceOut:
    row = (
        await db.execute(
            select(UserPreference).where(
                UserPreference.user_id == principal.user_id,
                UserPreference.key == key,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        row = UserPreference(user_id=principal.user_id, key=key, value=body.value)
        db.add(row)
    else:
        row.value = body.value
    # Refreshed before serialising so the server-side `updated_at` is loaded
    # inside the async context — reading it afterwards would fire a lazy SELECT
    # from sync code and raise MissingGreenlet. (Their fix; kept with our typed
    # UserPreferenceOut rather than reusing the school-settings schema, because
    # a user preference is not a school setting and should not borrow its type.)
    await db.flush()
    await db.refresh(row)
    out = UserPreferenceOut.model_validate(_ser(row))
    await db.commit()
    return out


# ---------------------------------------------------------------------------
# Library data (catalog + issued books) — a JSON document per key, gated by the
# library permission so a librarian (staff role) can run it from the Staff
# Portal. Stored in the settings table under a "library:" namespace.
# ---------------------------------------------------------------------------
_lib_read = require(Permission.LIBRARY_READ)
_lib_manage = require(Permission.LIBRARY_MANAGE)


@router.get("/library/{key}", response_model=SchoolSettingOut)
async def get_library(
    key: str,
    _: Principal = Depends(_lib_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolSettingOut:
    rows, _total = await SchoolSettingRepository(db).list_paginated(limit=1, offset=0, key=f"library:{key}")
    if rows:
        return SchoolSettingOut.model_validate(_ser(rows[0]))
    return SchoolSettingOut(key=key, value={}, updated_at=None)


@router.put("/library/{key}", response_model=SchoolSettingOut)
async def put_library(
    key: str,
    body: SchoolSettingIn,
    principal: Principal = Depends(_lib_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolSettingOut:
    skey = f"library:{key}"
    repo = SchoolSettingRepository(db)
    rows, _total = await repo.list_paginated(limit=1, offset=0, key=skey)
    if rows:
        row = await repo.update(rows[0], value=body.value, updated_by=principal.user_id)
        action = "updated"
    else:
        row = await repo.create(school_id=active_school_id(principal), key=skey, value=body.value, updated_by=principal.user_id)
        action = "created"
    await _audit(db, principal, resource=f"library:{key}", action=action)
    return SchoolSettingOut.model_validate(_ser(row))


# ---------------------------------------------------------------------------
# Houses (collection)
# ---------------------------------------------------------------------------
@router.get("/houses", response_model=Page[HouseOut])
async def list_houses(
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[HouseOut]:
    rows, total = await HouseRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, order_by=HouseRepository.model.created_at.asc()
    )
    # Members and their split are counted from the students placed in each
    # house, not read from the typed columns (BUG-309, BUG-310).
    counts = house_members.tally(await house_members.current_members(db))
    takes = await house_members.house_classes(db)
    return Page.create([_house_out(r, counts, takes) for r in rows], total=total, params=pg)


def _house_out(row, counts: dict, takes: dict | None = None) -> HouseOut:
    return HouseOut.model_validate({
        **_ser(row), **counts.get(str(row.id), dict.fromkeys(house_members.COUNTS, 0)),
        "classes": (takes or {}).get(str(row.id), []),
    })


async def _class_names(db: AsyncSession) -> dict[str, str]:
    """The school's class names, any session: {key: name as written}."""
    return {house_members.class_key(n): n for n in (await db.execute(select(SchoolClass.name))).scalars() if n}


async def _keep_house_classes(db: AsyncSession, principal: Principal, house_id: str, classes: list[str] | None) -> None:
    """Store one house's class list in the house_classes document (BUG-306)."""
    repo = SchoolSettingRepository(db)
    rows, _n = await repo.list_paginated(limit=1, offset=0, key=house_members.HOUSE_CLASSES_KEY)
    value = house_members.with_house_classes((rows[0].value or {}) if rows else {}, house_id, classes)
    if rows:
        await repo.update(rows[0], value=value, updated_by=principal.user_id)
    elif value:
        await repo.create(school_id=active_school_id(principal), key=house_members.HOUSE_CLASSES_KEY,
                          value=value, updated_by=principal.user_id)


def check_house_classes(classes: list[str] | None, known: dict[str, str]) -> list[str]:
    """The class list as the classes are named, or a refusal for one the school
    does not have."""
    out: list[str] = []
    for c in classes or []:
        name = known.get(house_members.class_key(c))
        if name is None:
            raise ValidationError(f"There is no class called {' '.join(str(c).split())}. Choose the classes from the list.")
        if name not in out:
            out.append(name)
    return out


class HouseMembersIn(BaseModel):
    add: list[str] = Field(default_factory=list, max_length=2000)
    remove: list[str] = Field(default_factory=list, max_length=2000)


@router.get("/houses/{house_id}/members")
async def list_house_members(
    house_id: str,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The students in a house now (their current enrollment's house)."""
    return [
        {"student_id": str(st.id), "name": f"{st.first_name} {st.last_name or ''}".strip(),
         "admission_no": st.admission_no, "gender": st.gender, "band": house_members.level_band(lv)}
        for hid, st, lv in await house_members.current_members(db) if hid == house_id
    ]


@router.put("/houses/{house_id}/members", response_model=MessageOut)
async def set_house_members(
    house_id: str,
    body: HouseMembersIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    """Put students in this house, or take them out. A student is in one house:
    adding moves them from any other. Kept on the current enrollment.

    A student with no current enrollment is not placed, and is named in the
    answer: an enrollment decides class and session for attendance, exams and
    fees, so a house picker never creates one as a side effect. The rest are
    saved."""

    house = await HouseRepository(db).get(house_id)
    if house is None:
        raise NotFoundError("House not found")
    takes = (await house_members.house_classes(db)).get(str(house.id))
    added = removed = 0
    not_enrolled: list[str] = []
    wrong_class: list[str] = []
    for sid in dict.fromkeys(body.add):
        student = (await db.execute(select(Student).where(Student.id == sid))).scalar_one_or_none()
        if student is None:
            continue
        enr = (await db.execute(select(StudentEnrollment).where(
            StudentEnrollment.student_id == student.id, StudentEnrollment.is_current.is_(True)))).scalar_one_or_none()
        if enr is None:
            not_enrolled.append(f"{student.first_name} {student.last_name or ''}".strip())
            continue
        # A house that takes only some classes takes no one from the others (BUG-306).
        if takes:
            cname = await db.scalar(select(SchoolClass.name).where(SchoolClass.id == enr.class_id)) if enr.class_id else None
            if not house_members.takes_class(takes, cname):
                wrong_class.append(f"{student.first_name} {student.last_name or ''}".strip())
                continue
        if str(enr.house_id or "") != str(house.id):
            enr.house_id = house.id
            added += 1
    for sid in dict.fromkeys(body.remove):
        enr = (await db.execute(select(StudentEnrollment).where(
            StudentEnrollment.student_id == sid, StudentEnrollment.is_current.is_(True),
            StudentEnrollment.house_id == house.id))).scalar_one_or_none()
        if enr is not None:
            enr.house_id = None
            removed += 1
    await db.flush()
    await _audit(db, principal, resource="houses", action="members", summary=f"{house.name}: +{added} -{removed}")
    return MessageOut(message=house_members_message(house.name, added, removed, not_enrolled, wrong_class))


def _names(who: list[str]) -> str:
    return ", ".join(who[:5]) + (f" and {len(who) - 5} more" if len(who) > 5 else "")


def house_members_message(house: str, added: int, removed: int, not_enrolled: list[str],
                          wrong_class: list[str] | None = None) -> str:
    msg = f"{added} added to {house}, {removed} taken out."
    if not_enrolled:
        isnt = "isn't" if len(not_enrolled) == 1 else "aren't"
        msg += f" {_names(not_enrolled)} {isnt} enrolled in the current session; enrol them first."
    if wrong_class:
        isnt = "is" if len(wrong_class) == 1 else "are"
        msg += f" {_names(wrong_class)} {isnt} in a class {house} does not take."
    return msg


@router.post("/houses/auto-assign", response_model=MessageOut)
async def auto_assign_houses(
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    """Place every enrolled student who is in no house yet (Principal BUG-310,
    BUG-311, round 2): each into a house that takes their class, the one with
    the fewest of their section, so sections and houses stay even. Students
    already in a house stay where they are."""
    houses = list((await db.execute(select(House).where(House.is_active.is_(True)).order_by(House.created_at))).scalars())
    if not houses:
        raise ValidationError("Add the houses first.")
    takes = await house_members.house_classes(db)
    order = {str(h.id): i for i, h in enumerate(houses)}
    names = {str(h.id): h.name for h in houses}
    rows = (await db.execute(
        select(StudentEnrollment, SchoolClass.name)
        .join(Student, Student.id == StudentEnrollment.student_id)
        .outerjoin(SchoolClass, SchoolClass.id == StudentEnrollment.class_id)
        .where(StudentEnrollment.is_current.is_(True), StudentEnrollment.status == "active", Student.status != "inactive")
    )).all()
    live = set(order)
    total: dict[str, int] = defaultdict(int)
    by_section: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for enr, _c in rows:
        if enr.house_id and str(enr.house_id) in live:
            total[str(enr.house_id)] += 1
            by_section[str(enr.section_id)][str(enr.house_id)] += 1
    placed: dict[str, int] = defaultdict(int)
    no_house: set[str] = set()
    for enr, cname in sorted(rows, key=lambda r: (str(r[0].section_id), str(r[0].roll_no or ""), str(r[0].id))):
        if enr.house_id and str(enr.house_id) in live:
            continue
        eligible = [hid for hid in order if house_members.takes_class(takes.get(hid), cname)]
        if not eligible:
            no_house.add(cname or "no class")
            continue
        hid = house_members.pick_house(eligible, by_section[str(enr.section_id)], total, order)
        enr.house_id = uuid.UUID(hid)
        total[hid] += 1
        by_section[str(enr.section_id)][hid] += 1
        placed[hid] += 1
    await db.flush()
    count = sum(placed.values())
    await _audit(db, principal, resource="houses", action="auto-assign", summary=f"{count} students placed")
    return MessageOut(message=auto_assign_message(placed, names, sorted(no_house)))


def auto_assign_message(placed: dict[str, int], names: dict[str, str], no_house: list[str]) -> str:
    count = sum(placed.values())
    if count:
        msg = f"{count} student{'s' if count != 1 else ''} placed: " + ", ".join(
            f"{names.get(h, h)} {n}" for h, n in sorted(placed.items(), key=lambda kv: names.get(kv[0], kv[0])) if n) + "."
    else:
        msg = "Every enrolled student is already in a house."
    if no_house:
        msg += f" No house takes {', '.join(no_house[:5])}{' and more' if len(no_house) > 5 else ''}: give a house those classes."
    return msg


class HousePointsIn(BaseModel):
    points: int = Field(ge=1, le=100_000)
    reason: str = Field(default="", max_length=120)


@router.post("/houses/{house_id}/points", response_model=HouseOut)
async def award_house_points(
    house_id: str,
    body: HousePointsIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HouseOut:
    """Award points to a house, with the reason kept in the setup audit trail.
    A house's points are what it has been awarded, never typed over (BUG-310)."""
    repo = HouseRepository(db)
    row = await repo.get(house_id)
    if row is None:
        raise NotFoundError("House not found")
    new_total = int(row.points or 0) + body.points
    if new_total > HOUSE_POINTS_MAX:
        raise ValidationError(f"A house can hold at most {HOUSE_POINTS_MAX:,} points.")
    await repo.update(row, points=new_total)
    reason = " ".join(body.reason.split())
    await _audit(db, principal, resource="houses", action="points",
                 summary=f"{row.name}: +{body.points}" + (f" ({reason})" if reason else ""))
    return _house_out(row, house_members.tally(await house_members.current_members(db)), await house_members.house_classes(db))


HOUSE_POINTS_MAX = 1_000_000
#: The six colours the Houses screen offers, as it draws them (houses/page.tsx).
HOUSE_PRESET_HEX = {"blue": "#3b82f6", "green": "#10b981", "red": "#ef4444", "amber": "#f59e0b",
                    "violet": "#0054f8", "rose": "#f43f5e"}


def house_hex(color) -> str:
    """A house colour as one comparable value: a preset's hex, or the hex picked."""
    c = str(color or "").strip().lower()
    c = HOUSE_PRESET_HEX.get(c, c)
    if len(c) == 4 and c.startswith("#"):
        c = "#" + "".join(ch * 2 for ch in c[1:])
    return c


def check_house(fields: dict, others: list, *, stored=None, staff_names: list[str] | None = None,
                students: int | None = None) -> None:
    """A house's name and colour are its own, its master is on the staff roll,
    and its counts are within reach (Principal BUG-303 to BUG-305). On an edit
    each is checked when it changes. ``others``: the school's other houses."""

    def moved(k: str) -> bool:
        return k in fields and (stored is None or str(fields[k] or "").strip().lower() != str(getattr(stored, k, "") or "").strip().lower())

    if moved("name"):
        name = " ".join(str(fields.get("name") or "").split())
        if any(" ".join(str(o.name or "").split()).lower() == name.lower() for o in others):
            raise ValidationError(f"There is already a house called {name}.")
    if moved("color"):
        # By the colour itself: "blue" and the #3b82f6 it is drawn in are one
        # colour, and hex is compared case-blind (BUG-305, round 2).
        color = house_hex(fields.get("color"))
        clash = next((o for o in others if house_hex(o.color) == color), None)
        if clash is not None:
            raise ValidationError(f"A house with this colour already exists ({clash.name}). Give each house its own colour.")
    if moved("master") and str(fields.get("master") or "").strip() and staff_names is not None:
        want = " ".join(str(fields["master"]).split()).lower()
        if want not in {" ".join(n.split()).lower() for n in staff_names}:
            raise ValidationError("Choose the house master from the staff list.")
    if "points" in fields and fields["points"] is not None and fields["points"] > HOUSE_POINTS_MAX and moved("points"):
        raise ValidationError(f"A house can hold at most {HOUSE_POINTS_MAX:,} points.")
    if "members" in fields and fields["members"] is not None and students is not None and moved("members") and fields["members"] > students:
        raise ValidationError(f"A house cannot have more members than the school's {students} students.")


async def _house_context(db: AsyncSession) -> tuple[list[str], int]:
    staff = [f"{s.first_name} {s.last_name or ''}".strip() for s in (await db.execute(select(Staff).where(Staff.status == "active"))).scalars()]
    students = int(await db.scalar(select(func.count()).select_from(Student).where(Student.status != "inactive")) or 0)
    return staff, students


@router.post("/houses", response_model=HouseOut, status_code=status.HTTP_201_CREATED)
async def create_house(
    body: HouseCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HouseOut:
    others, _total = await HouseRepository(db).list_paginated(limit=500, offset=0)
    staff, students = await _house_context(db)
    fields = body.model_dump(exclude={"classes"})
    check_house(fields, list(others), staff_names=staff, students=students)
    classes = check_house_classes(body.classes, await _class_names(db))
    row = await HouseRepository(db).create(school_id=active_school_id(principal), **fields)
    if classes:
        await _keep_house_classes(db, principal, str(row.id), classes)
    await _audit(db, principal, resource="houses", action="created", summary=body.name)
    return _house_out(row, {}, {str(row.id): classes})


@router.patch("/houses/{house_id}", response_model=HouseOut)
async def update_house(
    house_id: str,
    body: HouseUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HouseOut:
    repo = HouseRepository(db)
    row = await repo.get(house_id)
    if row is None:
        raise NotFoundError("House not found")
    sent = body.model_dump(exclude_unset=True)
    new_classes = sent.pop("classes", None) if "classes" in sent else None
    others, _total = await repo.list_paginated(limit=500, offset=0)
    staff, students = await _house_context(db)
    check_house(sent, [o for o in others if o.id != row.id], stored=row, staff_names=staff, students=students)
    if "classes" in body.model_fields_set:
        await _keep_house_classes(db, principal, str(row.id), check_house_classes(new_classes, await _class_names(db)))
    if sent:
        await repo.update(row, **sent)
    await _audit(db, principal, resource="houses", action="updated", summary=row.name)
    return _house_out(row, house_members.tally(await house_members.current_members(db)), await house_members.house_classes(db))


@router.delete("/houses/{house_id}", response_model=MessageOut)
async def delete_house(
    house_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    repo = HouseRepository(db)
    row = await repo.get(house_id)
    if row is None:
        raise NotFoundError("House not found")
    name = row.name
    # Its students are left in no house rather than pointing at one that is gone.
    from sqlalchemy import update as sa_update
    await db.execute(sa_update(StudentEnrollment).where(StudentEnrollment.house_id == row.id).values(house_id=None))
    await _keep_house_classes(db, principal, str(row.id), None)
    await repo.delete(row)
    await _audit(db, principal, resource="houses", action="deleted", summary=name)
    return MessageOut(message="House deleted")


# ---------------------------------------------------------------------------
# Audit log (read)
# ---------------------------------------------------------------------------
@router.get("/setup/audit", response_model=Page[SetupAuditOut])
async def list_audit(
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[SetupAuditOut]:
    rows, total = await SetupAuditLogRepository(db).list_paginated(limit=pg.limit, offset=pg.offset)
    return Page.create([SetupAuditOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)

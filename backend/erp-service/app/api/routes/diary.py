"""Daily Diary: what a class did today, written for its students and parents.

The diary rows live in the generic record store (``module_records``, module
``comm-daily-diary``), where the principal's Daily Diary screen has always kept
them, so every entry written before this module keeps showing. What this
module adds is the flow around them (sheet round 11, BUG-159..161):

* **Who writes.** The principal (ERP_MANAGE) for any section. A teacher for the
  sections they teach - the same rule every teacher write follows
  (``skolar_common.teacher_scope``) - and they may change or remove only the
  entries they wrote.
* **One diary per section per day** (BUG-160). A second entry for the same
  session, class, section and date is refused with the existing entry's id, so
  the screen can open it to update instead.
* **Who reads.** The students of that section and their parents, on their own
  portals (``/mine``), and the bell: each new or changed entry rings the
  section's students and guardians (kind ``diary``), unless the school switched
  "Daily Diary Create Notification" off. Each send is written to the
  communication log as the Daily Diary screen's sends always were.
* **Edit and delete** (BUG-161).
"""

from __future__ import annotations

import logging
import uuid
from datetime import date as date_cls

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import notify_users, recipients_of_section
from skolar_common.rbac import Permission, Principal, Role
from skolar_common.teacher_scope import is_teacher, my_section_ids
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.models import ModuleRecord, SchoolSetting
from app.school_clock import school_now

log = logging.getLogger("skolar.diary")

router = APIRouter(prefix="/api/erp/diary", tags=["diary"])

MODULE = "comm-daily-diary"
DIARY_MAX = 5000

# Configuration > Enable/Disable Auto Notification: the row that governs the
# diary's bell, and its App column (a diary is delivered in the app).
NOTIFY_SETTING = "Daily Diary Create Notification"

_staff_read = require(Permission.ERP_READ)


class DiaryIn(BaseModel):
    section_id: str = Field(min_length=1, max_length=64)
    date: date_cls
    diary: str = Field(min_length=1, max_length=DIARY_MAX)
    # Shown on the form; the stored session is the class's own (see _section).
    session: str | None = Field(default=None, max_length=32)


class DiaryPatch(BaseModel):
    date: date_cls | None = None
    diary: str | None = Field(default=None, min_length=1, max_length=DIARY_MAX)


class DiaryOut(BaseModel):
    id: str
    session: str
    class_name: str
    section_name: str
    section_id: str
    date: str
    diary: str
    delivered: int
    author: str | None = None
    created_at: str | None = None
    updated_at: str | None = None
    can_edit: bool = False
    # Parent view only: which child this entry is for.
    student_id: str | None = None
    student_name: str | None = None


# ---------------------------------------------------------------- who may write

def writer_kind(principal: Principal) -> str:
    """"admin" (any section), "teacher" (their own sections), or refused.

    ERP_MANAGE is what the record store has always asked of a diary write. A
    teacher holds LMS_MANAGE (authoring for their classes) but not ERP_MANAGE;
    the section scope below is what keeps them to their own classes.
    """
    if principal.has(Permission.ERP_MANAGE):
        return "admin"
    if is_teacher(principal) and principal.has(Permission.LMS_MANAGE):
        return "teacher"
    raise ForbiddenError("Only the principal and the class's teachers can write the daily diary.")


async def _assert_section_mine(db: AsyncSession, principal: Principal, kind: str, section_id: str) -> None:
    if kind != "teacher":
        return
    mine = await my_section_ids(principal, db)
    if mine is not None and section_id not in mine:
        raise ForbiddenError("You can write the diary only for the classes you teach.")


def _assert_may_change(principal: Principal, kind: str, row: ModuleRecord) -> None:
    """A teacher changes only the entries they wrote; the principal any."""
    if kind == "teacher" and str(row.created_by) != str(principal.user_id):
        raise ForbiddenError("You can only change diary entries you wrote.")


# ------------------------------------------------------------------- helpers

def _uuid(v: str, what: str = "class section") -> str:
    try:
        return str(uuid.UUID(str(v)))
    except ValueError:
        raise ValidationError(f"Pick a {what} from the list.")


async def _section(db: AsyncSession, section_id: str) -> dict:
    """The section's class, section and session names, from the school's own
    records rather than the form, so an entry always names its real class."""
    row = (await db.execute(text(
        "SELECT sec.id::text AS section_id, sec.name AS section_name, c.id::text AS class_id, "
        "c.name AS class_name, ay.name AS session "
        "FROM sections sec JOIN classes c ON c.id = sec.class_id "
        "LEFT JOIN academic_years ay ON ay.id = c.academic_year_id "
        "WHERE sec.id = CAST(:sid AS uuid)"
    ), {"sid": section_id})).mappings().first()
    if row is None:
        raise ValidationError("That class section is not one of the school's.")
    return dict(row)


def same_entry(a: dict, b: dict) -> bool:
    """Do two diary records name the same section on the same day?

    Section ids identify class and session together (a section belongs to one
    class, a class to one session). Entries saved without an id fall back to
    the class and section names they carry.
    """
    if str(a.get("date") or "")[:10] != str(b.get("date") or "")[:10] or not str(a.get("date") or ""):
        return False
    if a.get("sectionId") and b.get("sectionId"):
        return str(a["sectionId"]) == str(b["sectionId"])
    norm = lambda d: (" ".join(str(d.get("className") or "").split()).lower(),  # noqa: E731
                      " ".join(str(d.get("sectionName") or "").split()).lower())
    return norm(a) == norm(b) and all(norm(a))


async def _existing(db: AsyncSession, school_id, data: dict, exclude_id=None) -> ModuleRecord | None:
    stmt = select(ModuleRecord).where(
        ModuleRecord.school_id == school_id,
        ModuleRecord.module == MODULE,
        ModuleRecord.data["date"].astext == str(data.get("date"))[:10],
    )
    if exclude_id is not None:
        stmt = stmt.where(ModuleRecord.id != exclude_id)
    for row in (await db.execute(stmt)).scalars():
        if same_entry(row.data or {}, data):
            return row
    return None


def duplicate_error(row: ModuleRecord) -> ConflictError:
    d = row.data or {}
    where = f"{d.get('className') or 'This class'} - Section {d.get('sectionName') or ''}".strip()
    return ConflictError(
        f"There is already a daily diary for {where} on {str(d.get('date'))[:10]}. "
        "Open that entry to update it.",
        details={"existing_id": str(row.id)},
    )


async def _notify_allowed(db: AsyncSession, school_id) -> bool:
    """The school's switch for the diary's bell. Unset means on, as in comm-service."""
    row = (await db.execute(select(SchoolSetting).where(
        SchoolSetting.school_id == school_id, SchoolSetting.key == "notification-config",
    ))).scalar_one_or_none()
    value = row.value if row is not None else None
    if not isinstance(value, dict):
        return True
    for entry in value.get("notifications") or []:
        if isinstance(entry, dict) and entry.get("name") == NOTIFY_SETTING:
            return bool(entry.get("app", True))
    return True


_LOG_SEND = text(
    "INSERT INTO outbound_messages (school_id, sent_by, channel, audience_type, audience_value, "
    "audience_label, template, subject, body, recipient_count, delivered_count, provider_status, provider_detail) "
    "VALUES (:sid, :by, 'diary', 'section', :section, :label, NULL, :subject, :body, "
    ":recipients, :delivered, :status, :detail)"
)


async def _deliver(db: AsyncSession, principal: Principal, row: ModuleRecord, *, updated: bool) -> int:
    """Ring the section's students and guardians, and log the send. Never raises."""
    d = row.data or {}
    school_id = active_school_id(principal)
    day = str(d.get("date"))[:10]
    subject = f"Daily diary {'updated' if updated else ''} - {day}".replace("  ", " ")
    label = f"{d.get('className') or ''} - Section {d.get('sectionName') or ''}".strip()
    try:
        recipients = await recipients_of_section(db, d.get("sectionId"))
    except Exception:  # noqa: BLE001 - delivery must never lose the entry
        log.exception("diary recipients lookup failed")
        recipients = []
    if not await _notify_allowed(db, school_id):
        delivered, status_, detail = 0, "suppressed", (
            f"'{NOTIFY_SETTING}' is switched off in Notification Configuration, so nothing was sent.")
    else:
        delivered = await notify_users(
            db, school_id=school_id, user_ids=recipients, kind="diary",
            title=subject, body=str(d.get("diary") or "")[:280], reference_id=row.id,
            exclude=principal.user_id,
        )
        status_, detail = "sent", "Delivered to the in-app notification feed."
    try:
        async with db.begin_nested():
            await db.execute(_LOG_SEND, {
                "sid": str(school_id), "by": str(principal.user_id) if principal.user_id else None,
                "section": str(d.get("sectionId") or ""), "label": label, "subject": subject[:200],
                "body": str(d.get("diary") or ""), "recipients": len(recipients), "delivered": delivered,
                "status": status_, "detail": detail,
            })
    except Exception:  # noqa: BLE001 - the log must never lose the entry
        log.exception("diary send could not be written to the communication log")
    return delivered


async def _author_names(db: AsyncSession, rows: list[ModuleRecord]) -> dict[str, str]:
    ids = list({str(r.created_by) for r in rows if r.created_by})
    if not ids:
        return {}
    found = (await db.execute(text(
        "SELECT id::text AS id, full_name FROM users WHERE id = ANY(CAST(:ids AS uuid[]))"
    ), {"ids": ids})).all()
    return {r.id: r.full_name for r in found if r.full_name}


def _out(row: ModuleRecord, *, authors: dict[str, str], can_edit: bool = False, **extra) -> DiaryOut:
    d = row.data or {}
    return DiaryOut(
        id=str(row.id),
        session=str(d.get("session") or ""),
        class_name=str(d.get("className") or ""),
        section_name=str(d.get("sectionName") or ""),
        section_id=str(d.get("sectionId") or ""),
        date=str(d.get("date") or "")[:10],
        diary=str(d.get("diary") or ""),
        delivered=int(d.get("delivered") or 0),
        author=authors.get(str(row.created_by)) if row.created_by else None,
        created_at=row.created_at.isoformat() if row.created_at else None,
        updated_at=str(d.get("updatedAt")) if d.get("updatedAt") else None,
        can_edit=can_edit,
        **extra,
    )


def _sorted(rows: list[ModuleRecord]) -> list[ModuleRecord]:
    """Newest diary day first, then the latest written."""
    return sorted(
        rows,
        key=lambda r: (str((r.data or {}).get("date") or ""), r.created_at.isoformat() if r.created_at else ""),
        reverse=True,
    )


async def _get(db: AsyncSession, school_id, record_id: str) -> ModuleRecord:
    row = (await db.execute(select(ModuleRecord).where(
        ModuleRecord.id == _uuid(record_id, "diary entry"),
        ModuleRecord.school_id == school_id,
        ModuleRecord.module == MODULE,
    ))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That diary entry no longer exists.")
    return row


# -------------------------------------------------------------------- routes

@router.get("", response_model=list[DiaryOut])
async def list_diary(
    section_id: str | None = Query(None),
    principal: Principal = Depends(_staff_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[DiaryOut]:
    """The diary as the school writes it: every entry for the principal, the
    entries of their own sections for a teacher."""
    school_id = active_school_id(principal)
    stmt = select(ModuleRecord).where(ModuleRecord.school_id == school_id, ModuleRecord.module == MODULE)
    if section_id:
        stmt = stmt.where(ModuleRecord.data["sectionId"].astext == _uuid(section_id))
    rows = list((await db.execute(stmt)).scalars())
    mine = await my_section_ids(principal, db)
    if mine is not None:
        rows = [r for r in rows if str((r.data or {}).get("sectionId") or "") in mine]
    try:
        kind = writer_kind(principal)
    except ForbiddenError:
        kind = None
    authors = await _author_names(db, rows)

    def editable(r: ModuleRecord) -> bool:
        return kind == "admin" or (kind == "teacher" and str(r.created_by) == str(principal.user_id))

    return [_out(r, authors=authors, can_edit=editable(r)) for r in _sorted(rows)]


@router.get("/mine", response_model=list[DiaryOut])
async def my_diary(
    student_id: str | None = Query(None),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[DiaryOut]:
    """The diary of the caller's own class (a student) or their children's
    classes (a parent). Anyone else gets an empty list: this is self-service and
    names nobody's sections but the caller's family's."""
    if principal.user_id is None:
        return []
    uid = str(principal.user_id)
    if principal.role is Role.PARENT:
        kids = (await db.execute(text(
            "SELECT DISTINCT st.id::text AS id, st.section_id::text AS section_id, "
            "trim(st.first_name || ' ' || coalesce(st.last_name, '')) AS name "
            "FROM students st JOIN student_guardians sg ON sg.student_id = st.id "
            "JOIN guardians g ON g.id = sg.guardian_id WHERE g.user_id = CAST(:u AS uuid)"
        ), {"u": uid})).all()
    else:
        kids = (await db.execute(text(
            "SELECT st.id::text AS id, st.section_id::text AS section_id, "
            "trim(st.first_name || ' ' || coalesce(st.last_name, '')) AS name "
            "FROM students st WHERE st.user_id = CAST(:u AS uuid)"
        ), {"u": uid})).all()
    if student_id:
        kids = [k for k in kids if k.id == student_id]
    by_section: dict[str, list] = {}
    for k in kids:
        if k.section_id:
            by_section.setdefault(k.section_id, []).append(k)
    if not by_section:
        return []
    rows = list((await db.execute(select(ModuleRecord).where(
        ModuleRecord.school_id == active_school_id(principal),
        ModuleRecord.module == MODULE,
        ModuleRecord.data["sectionId"].astext.in_(list(by_section)),
    ))).scalars())
    authors = await _author_names(db, rows)
    out: list[DiaryOut] = []
    for r in _sorted(rows):
        for k in by_section.get(str((r.data or {}).get("sectionId")), []):
            out.append(_out(r, authors=authors, student_id=k.id, student_name=k.name))
    return out


@router.post("", response_model=DiaryOut, status_code=status.HTTP_201_CREATED)
async def create_diary(
    body: DiaryIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> DiaryOut:
    kind = writer_kind(principal)
    school_id = active_school_id(principal)
    section_id = _uuid(body.section_id)
    await _assert_section_mine(db, principal, kind, section_id)
    text_ = body.diary.strip()
    if not text_:
        raise ValidationError("Write the daily diary first.")
    sec = await _section(db, section_id)
    data = {
        "session": sec["session"] or (body.session or "").strip(),
        "className": sec["class_name"], "sectionName": sec["section_name"],
        "sectionId": sec["section_id"], "classId": sec["class_id"],
        "date": body.date.isoformat(), "diary": text_, "delivered": 0,
    }
    dup = await _existing(db, school_id, data)
    if dup is not None:
        raise duplicate_error(dup)
    row = ModuleRecord(school_id=school_id, module=MODULE, data=data, created_by=principal.user_id)
    db.add(row)
    await db.flush()
    delivered = await _deliver(db, principal, row, updated=False)
    row.data = {**data, "delivered": delivered}
    await db.flush()
    out = _out(row, authors=await _author_names(db, [row]), can_edit=True)
    await db.commit()
    return out


@router.patch("/{record_id}", response_model=DiaryOut)
async def update_diary(
    record_id: str,
    body: DiaryPatch,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> DiaryOut:
    kind = writer_kind(principal)
    school_id = active_school_id(principal)
    row = await _get(db, school_id, record_id)
    _assert_may_change(principal, kind, row)
    before = dict(row.data or {})
    if kind == "teacher" and before.get("sectionId"):
        await _assert_section_mine(db, principal, kind, str(before["sectionId"]))
    data = dict(before)
    if body.diary is not None:
        if not body.diary.strip():
            raise ValidationError("Write the daily diary first.")
        data["diary"] = body.diary.strip()
    if body.date is not None:
        data["date"] = body.date.isoformat()
    if data == before:
        return _out(row, authors=await _author_names(db, [row]), can_edit=True)
    if data.get("date") != before.get("date"):
        dup = await _existing(db, school_id, data, exclude_id=row.id)
        if dup is not None:
            raise duplicate_error(dup)
    data["updatedAt"] = school_now().isoformat()
    data["updatedBy"] = str(principal.user_id) if principal.user_id else None
    row.data = data
    await db.flush()
    # The families read the diary on their portals; a changed one rings again.
    delivered = await _deliver(db, principal, row, updated=True)
    row.data = {**data, "delivered": max(int(before.get("delivered") or 0), delivered)}
    await db.flush()
    out = _out(row, authors=await _author_names(db, [row]), can_edit=True)
    await db.commit()
    return out


@router.delete("/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_diary(
    record_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    kind = writer_kind(principal)
    row = await _get(db, active_school_id(principal), record_id)
    _assert_may_change(principal, kind, row)
    if kind == "teacher" and (row.data or {}).get("sectionId"):
        await _assert_section_mine(db, principal, kind, str(row.data["sectionId"]))
    await db.delete(row)
    await db.commit()

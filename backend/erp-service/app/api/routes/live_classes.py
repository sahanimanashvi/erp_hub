"""The live classroom — running an online class on the school's own LiveKit.

Scheduling lives in ``online_classes``; this is everything after: going live
(from a timetable period or on the spot), joining, moderating, recording, the
board, attendance, and the media server's callbacks.

Who someone is in a class decides everything they may do, and it is worked out
here, never taken from the browser:

  * teacher — the class's teacher, or whoever scheduled it: runs the room.
  * admin   — the principal / office (ERP_MANAGE): may join and run any class.
  * student — a student of the class's section.
  * parent  — a guardian of a student in that section: watches and listens.

The role is sealed into the LiveKit token, and the media server enforces it.
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import jwt
from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import FileResponse
from skolar_common.exceptions import (
    AppError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ValidationError,
)
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import class_notices
from app.api.deps import active_school_id, current_principal, get_public_db, get_tenant_db
from app.api.self_link import resolve_my_staff
from app.api.serialize import orm_to_dict as _ser
from app.models import (
    OnlineClass,
    OnlineClassAttendee,
    SchoolClass,
    Section,
    Staff,
    Student,
    Subject,
    TimetableSlot,
)
from app.schemas import (
    OnlineClassAttendeeOut,
    OnlineClassEnd,
    OnlineClassGoLive,
    OnlineClassJoin,
    OnlineClassModerate,
    OnlineClassOut,
)
from app.services import livekit
from app.settings import get_settings

log = logging.getLogger("skolar.live_classes")

router = APIRouter(prefix="/api/erp/online-classes", tags=["live-classroom"])

HOSTS = ("teacher", "admin")
# The board is kept for late joiners and the end-of-class save; a scene past
# this is almost certainly pasted images, which travel peer-to-peer instead.
MAX_BOARD_BYTES = 8 * 1024 * 1024


class ClassConflict(ConflictError):
    pass


class BoardTooLarge(AppError):
    status_code = 413
    code = "too_large"


def _uuid(v) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(v)) if v else None
    except ValueError:
        return None


def _out(row: OnlineClass) -> OnlineClassOut:
    return OnlineClassOut.model_validate(_ser(row))


async def _load(db: AsyncSession, class_id: str) -> OnlineClass:
    cid = _uuid(class_id)
    row = (
        (await db.execute(select(OnlineClass).where(OnlineClass.id == cid))).scalar_one_or_none()
        if cid
        else None
    )
    if row is None:
        raise NotFoundError("Online class not found")
    return row


async def _role(
    db: AsyncSession, principal: Principal, row: OnlineClass
) -> tuple[str | None, uuid.UUID | None]:
    """(role in this class, the student it is about) — or (None, None)."""
    if principal.has(Permission.LMS_MANAGE) or principal.has(Permission.ERP_MANAGE):
        if str(row.created_by) == str(principal.user_id):
            return "teacher", None
        staff = await resolve_my_staff(db, principal)
        if staff is not None and row.teacher_id == staff.id:
            return "teacher", None
        if principal.has(Permission.ERP_MANAGE):
            return "admin", None
        return None, None
    me = _uuid(principal.user_id)
    if row.section_id is None or me is None:
        return None, None
    student = (
        await db.execute(
            select(Student)
            .where(Student.user_id == me, Student.section_id == row.section_id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if student is not None:
        return "student", student.id
    child = (
        await db.execute(
            text(
                "SELECT s.id FROM students s JOIN student_guardians sg ON sg.student_id = s.id "
                "JOIN guardians g ON g.id = sg.guardian_id "
                "WHERE g.user_id = :me AND s.section_id = :sec LIMIT 1"
            ),
            {"me": str(me), "sec": str(row.section_id)},
        )
    ).first()
    if child is not None:
        return "parent", child[0]
    return None, None


async def _host(db: AsyncSession, principal: Principal, row: OnlineClass) -> str:
    role, _ = await _role(db, principal, row)
    if role not in HOSTS:
        raise ForbiddenError("Only the class's teacher can do that.")
    return role


def _need_classroom(row: OnlineClass) -> None:
    if row.platform != "classroom":
        raise ValidationError("This class runs on an outside link, not the live classroom.")
    if not livekit.configured():
        raise ValidationError(
            "The live classroom is not set up on this server yet. Ask your administrator."
        )


def _recorder_url() -> str:
    s = get_settings()
    return (
        s.livekit_recorder_url or f"{class_notices.portal_url('teacher')}/classroom-recorder"
    ).rstrip("/")


async def _start_recording(row: OnlineClass) -> None:
    """Best-effort: a recorder that will not start must not stop the class."""
    if not livekit.recording_configured():
        row.recording_status = "failed"
        row.recording_error = "Recording is not set up on this server."
        return
    s = get_settings()
    path = f"{s.livekit_egress_dir.rstrip('/')}/{row.school_id}/{row.id}_{{time}}.mp4"
    try:
        row.recording_egress_id = await livekit.start_recording(
            row.room_name or livekit.room_name(row.id), recorder_url=_recorder_url(), filepath=path
        )
        row.recording_status = "recording"
        row.recording_error = None
    except livekit.LiveKitError as e:
        row.recording_status = "failed"
        row.recording_error = str(e)[:500]


async def _begin(db: AsyncSession, row: OnlineClass, principal: Principal) -> None:
    """Open the room, mark the class live, tell the class, start recording."""
    _need_classroom(row)
    if row.status in ("ended", "cancelled"):
        raise ClassConflict("This class has already finished.")
    room = row.room_name or livekit.room_name(row.id)
    try:
        await livekit.create_room(room, metadata={"class_id": str(row.id), "title": row.title})
    except livekit.LiveKitError as e:
        raise AppError(str(e)) from e
    was_live = row.status == "live"
    row.room_name = room
    row.status = "live"
    row.started_at = row.started_at or datetime.now(UTC)
    if not was_live:
        await class_notices.send(db, row, "live", exclude=principal.user_id)
        if row.record and row.recording_status in ("none", "failed"):
            await _start_recording(row)


async def _labels(db: AsyncSession, section_id, subject_id, teacher_id) -> dict:
    sec = await db.get(Section, section_id) if section_id else None
    cls = await db.get(SchoolClass, sec.class_id) if sec else None
    sub = await db.get(Subject, subject_id) if subject_id else None
    st = await db.get(Staff, teacher_id) if teacher_id else None
    return {
        "class_id": cls.id if cls else None,
        "class_name": (cls.name if cls else "")[:64],
        "section_name": (sec.name if sec else "")[:64],
        "subject_name": (sub.name if sub else "")[:128],
        "teacher_name": (" ".join(p for p in (st.first_name, st.last_name) if p) if st else "")[
            :128
        ],
    }


@router.get("/classroom-config")
async def classroom_config(principal: Principal = Depends(current_principal)) -> dict:
    """Whether this server runs the live classroom, and records it."""
    return {
        "live": livekit.configured(),
        "recording": livekit.recording_configured(),
        "reminder_minutes": get_settings().class_reminder_minutes,
    }


@router.post("/go-live", response_model=OnlineClassOut, status_code=status.HTTP_201_CREATED)
async def go_live(
    body: OnlineClassGoLive,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineClassOut:
    """Start a live class now: from a timetable period, or a section and subject."""
    if not (principal.has(Permission.LMS_MANAGE) or principal.has(Permission.ERP_MANAGE)):
        raise ForbiddenError("Only teachers can start a class.")
    if not livekit.configured():
        raise ValidationError("The live classroom is not set up on this server yet.")
    staff = await resolve_my_staff(db, principal)
    now = datetime.now()
    slot = None
    if body.timetable_slot_id:
        slot = await db.get(TimetableSlot, _uuid(body.timetable_slot_id))
        if slot is None or slot.is_break:
            raise NotFoundError("That period was not found.")
        if not principal.has(Permission.ERP_MANAGE) and (
            staff is None or slot.teacher_id != staff.id
        ):
            raise ForbiddenError("That period is not yours.")
        section_id, subject_id = slot.section_id, slot.subject_id
        teacher_id = slot.teacher_id
    else:
        section_id, subject_id = _uuid(body.section_id), _uuid(body.subject_id)
        if section_id is None:
            raise ValidationError("Pick the class to teach.")
        teacher_id = staff.id if staff else None
    await assert_section_in_scope(section_id, principal, db)

    end = now + timedelta(minutes=body.minutes)
    if slot is not None and slot.end_time and slot.end_time > now.time():
        end = datetime.combine(now.date(), slot.end_time)
    if end.date() != now.date():
        end = datetime.combine(now.date(), datetime.max.time().replace(microsecond=0))
    labels = await _labels(db, section_id, subject_id, teacher_id)
    title = (body.title or "").strip() or labels["subject_name"] or "Live class"
    row = OnlineClass(
        school_id=active_school_id(principal),
        title=title[:256],
        section_id=section_id,
        subject_id=subject_id,
        teacher_id=teacher_id,
        class_date=now.date(),
        start_time=now.time().replace(second=0, microsecond=0),
        end_time=end.time().replace(second=0, microsecond=0),
        platform="classroom",
        record=body.record,
        timetable_slot_id=slot.id if slot else None,
        period_no=slot.period_no if slot else None,
        created_by=_uuid(principal.user_id),
        **labels,
    )
    db.add(row)
    await db.flush()
    await _begin(db, row, principal)
    await db.flush()
    await db.refresh(row)
    out = _out(row)
    await db.commit()
    return out


@router.get("/{class_id}/me")
async def my_place(
    class_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The class, and who the caller is in it — what the classroom screen opens with."""
    row = await _load(db, class_id)
    role, _ = await _role(db, principal, row)
    if role is None:
        raise ForbiddenError("This class is not one of yours.")
    return {
        "class": _out(row).model_dump(mode="json"),
        "role": role,
        "live_configured": livekit.configured(),
        "recording_configured": livekit.recording_configured(),
    }


@router.post("/{class_id}/start", response_model=OnlineClassOut)
async def start_class(
    class_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineClassOut:
    row = await _load(db, class_id)
    await _host(db, principal, row)
    await _begin(db, row, principal)
    await db.flush()
    await db.refresh(row)
    out = _out(row)
    await db.commit()
    return out


@router.post("/{class_id}/join", response_model=OnlineClassJoin)
async def join_class(
    class_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineClassJoin:
    row = await _load(db, class_id)
    role, student_id = await _role(db, principal, row)
    if role is None:
        raise ForbiddenError("This class is not one of yours.")
    _need_classroom(row)
    if row.status == "cancelled":
        raise ClassConflict("This class was cancelled.")
    if row.status == "ended":
        raise ClassConflict("This class has finished.")
    if row.status != "live":
        if role in HOSTS:
            raise ClassConflict("Start the class first.")
        raise ClassConflict("The class hasn't started yet. You'll be told when it goes live.")

    who = (
        await db.execute(
            text("SELECT full_name, email FROM users WHERE id = :u"), {"u": str(principal.user_id)}
        )
    ).first()
    name = (
        (who.full_name if who and who.full_name else None)
        or (who.email if who else None)
        or role.title()
    )
    if role == "parent" and student_id is not None:
        child = await db.get(Student, student_id)
        if child is not None:
            name = f"{name} (parent of {child.first_name})"

    uid = _uuid(principal.user_id)
    att = (
        await db.execute(
            select(OnlineClassAttendee).where(
                OnlineClassAttendee.online_class_id == row.id, OnlineClassAttendee.user_id == uid
            )
        )
    ).scalar_one_or_none()
    now = datetime.now(UTC)
    if att is None:
        att = OnlineClassAttendee(
            school_id=row.school_id,
            online_class_id=row.id,
            user_id=uid,
            role=role,
            student_id=student_id,
            name=name[:256],
            first_joined_at=now,
        )
        db.add(att)
    att.name = name[:256]

    token = livekit.access_token(
        room=row.room_name or livekit.room_name(row.id),
        role=role,
        user_id=principal.user_id,
        name=name,
        metadata={"role": role, "student_id": str(student_id) if student_id else None},
    )
    await db.commit()
    return OnlineClassJoin(
        url=get_settings().livekit_url or "",
        token=token,
        room=row.room_name or livekit.room_name(row.id),
        identity=livekit.identity(role, principal.user_id),
        role=role,
        name=name,
        can_record=role in HOSTS and livekit.recording_configured(),
    )


@router.post("/{class_id}/end", response_model=OnlineClassOut)
async def end_class(
    class_id: str,
    body: OnlineClassEnd,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineClassOut:
    row = await _load(db, class_id)
    await _host(db, principal, row)
    await close_class(db, row)
    if body.board_material_id:
        row.board_material_id = _uuid(body.board_material_id)
    await db.flush()
    await db.refresh(row)
    out = _out(row)
    await db.commit()
    return out


async def close_class(db: AsyncSession, row: OnlineClass) -> None:
    """End a live class: stop the recorder, close the room, settle attendance."""
    if row.recording_status == "recording" and row.recording_egress_id:
        try:
            await livekit.stop_recording(row.recording_egress_id)
            row.recording_status = "processing"
        except livekit.LiveKitError as e:
            row.recording_error = str(e)[:500]
    if row.room_name and livekit.configured():
        try:
            await livekit.delete_room(row.room_name)
        except livekit.LiveKitError:
            log.exception("closing room %s failed", row.room_name)
    now = datetime.now(UTC)
    for att in (
        await db.execute(
            select(OnlineClassAttendee).where(
                OnlineClassAttendee.online_class_id == row.id, OnlineClassAttendee.in_room.is_(True)
            )
        )
    ).scalars():
        _left(att, now)
    if row.status != "ended":
        row.status = "ended"
        row.ended_at = now


def _left(att: OnlineClassAttendee, at: datetime) -> None:
    if att.in_room and att.last_joined_at:
        att.seconds += max(0, int((at - att.last_joined_at).total_seconds()))
    att.in_room = False
    att.last_left_at = at


@router.post("/{class_id}/moderate", status_code=status.HTTP_204_NO_CONTENT)
async def moderate(
    class_id: str,
    body: OnlineClassModerate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Mute a microphone, remove someone, or lock/unlock students' mics and cameras."""
    row = await _load(db, class_id)
    await _host(db, principal, row)
    if row.status != "live" or not row.room_name:
        raise ClassConflict("The class is not live.")
    room = row.room_name
    try:
        if body.action in ("mute", "remove"):
            role, _ = livekit.parse_identity(body.identity or "")
            if role is None or role in HOSTS:
                raise ValidationError("Pick a student or parent.")
            if body.action == "remove":
                await livekit.remove_participant(room, body.identity)
            else:
                if not body.track_sid:
                    raise ValidationError("Which microphone?")
                await livekit.mute_track(room, body.identity, body.track_sid)
            return
        allowed = body.action == "unlock"
        targets = (
            [body.identity]
            if body.identity
            else [p.get("identity") for p in await livekit.list_participants(room)]
        )
        for ident in targets:
            role, _ = livekit.parse_identity(ident or "")
            if role == "student":
                await livekit.set_publish(room, ident, role, allowed)
    except livekit.LiveKitError as e:
        raise AppError(str(e)) from e


@router.post("/{class_id}/recording/{action}", response_model=OnlineClassOut)
async def recording(
    class_id: str,
    action: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineClassOut:
    row = await _load(db, class_id)
    await _host(db, principal, row)
    if action not in ("start", "stop"):
        raise NotFoundError("No such action")
    if row.status != "live":
        raise ClassConflict("The class is not live.")
    if action == "start":
        row.record = True
        if row.recording_status != "recording":
            await _start_recording(row)
            if row.recording_status == "failed":
                raise AppError(row.recording_error or "The recorder did not start.")
    elif row.recording_status == "recording" and row.recording_egress_id:
        try:
            await livekit.stop_recording(row.recording_egress_id)
        except livekit.LiveKitError as e:
            raise AppError(str(e)) from e
        row.recording_status = "processing"
    await db.flush()
    await db.refresh(row)
    out = _out(row)
    await db.commit()
    return out


@router.put("/{class_id}/board", status_code=status.HTTP_204_NO_CONTENT)
async def save_board(
    class_id: str,
    request: Request,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """The teacher's board, kept so a late joiner or a reload starts where the class is."""
    row = await _load(db, class_id)
    await _host(db, principal, row)
    raw = await request.body()
    if len(raw) > MAX_BOARD_BYTES:
        raise BoardTooLarge("The board is too large to keep; remove some pictures.")
    try:
        state = json.loads(raw or b"{}")
    except ValueError as e:
        raise ValidationError("That is not a board.") from e
    if not isinstance(state, dict):
        raise ValidationError("That is not a board.")
    row.board_state = state
    await db.commit()


@router.get("/{class_id}/board")
async def get_board(
    class_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    row = await _load(db, class_id)
    role, _ = await _role(db, principal, row)
    if role is None:
        raise ForbiddenError("This class is not one of yours.")
    return row.board_state or {}


@router.get("/{class_id}/attendance", response_model=list[OnlineClassAttendeeOut])
async def attendance(
    class_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[OnlineClassAttendeeOut]:
    """Every student of the section — who came, for how long — then any parents."""
    row = await _load(db, class_id)
    await _host(db, principal, row)
    rows = list(
        (
            await db.execute(
                select(OnlineClassAttendee).where(OnlineClassAttendee.online_class_id == row.id)
            )
        ).scalars()
    )
    # By the student's own row only: a parent's row carries their child's
    # student_id too, and must not stand in for the child's attendance.
    pupils = {a.student_id: a for a in rows if a.role == "student" and a.student_id}
    out: list[OnlineClassAttendeeOut] = []
    live_now = datetime.now(UTC)
    if row.section_id:
        for s in (
            await db.execute(
                select(Student)
                .where(Student.section_id == row.section_id, Student.status == "active")
                .order_by(Student.roll_no, Student.first_name)
            )
        ).scalars():
            a = pupils.get(s.id)
            secs = (a.seconds if a else 0) + (
                int((live_now - a.last_joined_at).total_seconds())
                if a and a.in_room and a.last_joined_at
                else 0
            )
            out.append(
                OnlineClassAttendeeOut(
                    user_id=str(s.user_id) if s.user_id else None,
                    student_id=str(s.id),
                    role="student",
                    name=" ".join(p for p in (s.first_name, s.last_name) if p),
                    roll_no=s.roll_no,
                    first_joined_at=a.first_joined_at if a else None,
                    last_left_at=a.last_left_at if a else None,
                    seconds=secs,
                    joins=a.joins if a else 0,
                    in_room=bool(a and a.in_room),
                    present=a is not None,
                )
            )
    for a in rows:
        if a.role == "student":
            continue
        out.append(
            OnlineClassAttendeeOut(
                user_id=str(a.user_id),
                student_id=str(a.student_id) if a.student_id else None,
                role=a.role,
                name=a.name,
                first_joined_at=a.first_joined_at,
                last_left_at=a.last_left_at,
                seconds=a.seconds,
                joins=a.joins,
                in_room=a.in_room,
                present=True,
            )
        )
    return out


def _recording_path(row: OnlineClass) -> Path | None:
    root = get_settings().livekit_recordings_dir
    if not root or not row.recording_file:
        return None
    base = Path(root).resolve()
    p = (base / row.recording_file).resolve()
    return p if p.is_file() and base in p.parents else None


# A video player cannot send the portal's bearer token, so the recording is
# fetched through a short-lived signed link instead: the signed-in person asks
# for the link, the player streams from it.
RECORDING_LINK_SECONDS = 3 * 3600


def _recording_token(row: OnlineClass) -> str:
    now = int(time.time())
    return jwt.encode(
        {
            "cid": str(row.id),
            "sid": str(row.school_id),
            "aud": "class-recording",
            "iat": now,
            "exp": now + RECORDING_LINK_SECONDS,
        },
        get_settings().jwt_secret_key,
        algorithm="HS256",
    )


@router.get("/{class_id}/recording-link")
async def recording_link(
    class_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A link the video player can stream the recording from, for three hours."""
    row = await _load(db, class_id)
    role, _ = await _role(db, principal, row)
    if role is None:
        raise ForbiddenError("This class is not one of yours.")
    if row.recording_status != "ready" or _recording_path(row) is None:
        raise NotFoundError("There is no recording of this class.")
    return {
        "url": f"/api/erp/online-classes/{row.id}/recording/file?t={_recording_token(row)}",
        "expires_in": RECORDING_LINK_SECONDS,
    }


@router.get("/{class_id}/recording/file", include_in_schema=False)
async def recording_file(
    class_id: str, t: str = "", db: AsyncSession = Depends(get_public_db, scope="function")
) -> FileResponse:
    """The recording, streamed with seeking — for whoever holds a valid link."""
    try:
        claims = jwt.decode(
            t, get_settings().jwt_secret_key, algorithms=["HS256"], audience="class-recording"
        )
    except jwt.PyJWTError as e:
        raise ForbiddenError("This link has expired. Open the recording again.") from e
    if claims.get("cid") != class_id:
        raise ForbiddenError("This link is for another class.")
    row = await db.get(OnlineClass, _uuid(class_id))
    if row is None or str(row.school_id) != claims.get("sid"):
        raise NotFoundError("There is no recording of this class.")
    path = _recording_path(row) if row.recording_status == "ready" else None
    if path is None:
        raise NotFoundError("There is no recording of this class.")
    name = f"{row.class_date:%Y-%m-%d} {row.title}".replace("/", "-")[:120]
    return FileResponse(
        path, media_type="video/mp4", filename=f"{name}.mp4", content_disposition_type="inline"
    )


# ---- The media server's callbacks ------------------------------------------------


@router.post("/livekit/webhook", status_code=status.HTTP_204_NO_CONTENT, include_in_schema=False)
async def livekit_webhook(request: Request, db: AsyncSession = Depends(get_public_db, scope="function")) -> None:
    """Joins and leaves (attendance) and finished recordings. Signed by our LiveKit."""
    body = await request.body()
    try:
        event = livekit.verify_webhook(body, request.headers.get("authorization"))
    except livekit.LiveKitError as e:
        raise ForbiddenError(str(e)) from e
    kind = event.get("event") or ""
    room = (event.get("room") or {}).get("name") or (event.get("egressInfo") or {}).get("roomName")
    cid = _uuid(livekit.class_id_of(room or ""))
    if cid is None:
        return
    row = await db.get(OnlineClass, cid)
    if row is None:
        return
    now = datetime.now(UTC)
    if kind in ("participant_joined", "participant_left"):
        part = event.get("participant") or {}
        role, uid = livekit.parse_identity(part.get("identity") or "")
        if role is None or role == "recorder" or _uuid(uid) is None:
            return
        att = (
            await db.execute(
                select(OnlineClassAttendee).where(
                    OnlineClassAttendee.online_class_id == row.id,
                    OnlineClassAttendee.user_id == _uuid(uid),
                )
            )
        ).scalar_one_or_none()
        if att is None:
            att = OnlineClassAttendee(
                school_id=row.school_id,
                online_class_id=row.id,
                user_id=_uuid(uid),
                role=role,
                name=(part.get("name") or role)[:256],
            )
            db.add(att)
        if kind == "participant_joined":
            att.first_joined_at = att.first_joined_at or now
            att.last_joined_at = now
            att.joins = (att.joins or 0) + 1
            att.in_room = True
        else:
            _left(att, now)
    elif kind.startswith("egress_"):
        info = event.get("egressInfo") or {}
        if info.get("egressId") and info.get("egressId") != row.recording_egress_id:
            return
        state = info.get("status") or ""
        if kind == "egress_ended" or state in (
            "EGRESS_COMPLETE",
            "EGRESS_FAILED",
            "EGRESS_ABORTED",
        ):
            files = info.get("fileResults") or ([info["file"]] if info.get("file") else [])
            f = files[0] if files else {}
            egress_dir = get_settings().livekit_egress_dir.rstrip("/") + "/"
            fname = f.get("filename") or ""
            if state == "EGRESS_COMPLETE" and fname:
                row.recording_status = "ready"
                row.recording_file = (
                    fname[len(egress_dir) :] if fname.startswith(egress_dir) else fname.lstrip("/")
                )
                row.recording_bytes = int(f.get("size") or 0) or None
                row.recording_seconds = int(int(f.get("duration") or 0) / 1_000_000_000) or None
                row.recording_error = None
            else:
                row.recording_status = "failed"
                row.recording_error = (info.get("error") or "The recording did not finish.")[:500]
    elif kind == "room_finished" and row.status == "live":
        # Everyone left and the room timed out: the class is over.
        await close_class(db, row)


__all__ = ["close_class", "router"]

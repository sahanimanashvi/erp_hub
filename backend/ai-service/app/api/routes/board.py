"""The smart board API on the ERP — /api/ai/board.

The Android board app and the teacher portal's Smart Board page both use it.
Sign-in is the ERP's own (login, then the school context switch); every route
is scoped to the teacher's own classes.

* ``GET  /config``                       — is AI available, which models, image cap
* ``POST /notes``                        — board snapshot -> structured notes
* ``POST /lookup``                       — lassoed region -> explanation
* ``POST /notes/save``                   — keep board notes in My Notes (optionally shared)
* ``GET  /classes``                      — the teacher's classes
* ``GET  /classes/{class_id}/students``  — a class's roster
* ``GET  /materials?class_id=``          — the teacher's notes and files for a class
* ``GET  /activity``                     — board use this month (principal: whole school)
"""

from __future__ import annotations

import base64
import uuid
from datetime import UTC, date, datetime

import httpx
from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from skolar_common.exceptions import AppError, NotFoundError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import ai_context, board
from app.api import ratelimit
from app.api.deps import (
    active_school_id,
    current_principal,
    get_governor,
    get_provider,
    get_tenant_db,
    require,
)
from app.governor import Governor
from app.llm import AnthropicProvider, LLMProvider, OpenAIProvider
from app.settings import get_settings

router = APIRouter(prefix="/api/ai/board", tags=["smart-board"])
_teacher = require(Permission.LMS_MANAGE)
_settings = get_settings()


class ImageIn(BaseModel):
    image: str = Field(description="The board snapshot as a data URL or bare base64")


# ─── helpers ─────────────────────────────────────────────────────────────────
async def _staff_id(db: AsyncSession, p: Principal) -> str | None:
    row = (
        await db.execute(
            text("SELECT id FROM staff WHERE user_id = CAST(:u AS uuid) LIMIT 1"),
            {"u": str(p.user_id)},
        )
    ).first()
    return str(row[0]) if row else None


async def _my_sections(db: AsyncSession, staff_id: str | None) -> list[str]:
    if not staff_id:
        return []
    rows = (
        await db.execute(
            text(
                # Same rule as skolar_common.teacher_scope.my_section_ids.
                "SELECT DISTINCT section_id FROM ("
                "  SELECT section_id FROM teaching_assignments WHERE staff_id = CAST(:s AS uuid) AND to_date IS NULL"
                "  UNION SELECT section_id FROM timetable_slots WHERE teacher_id = CAST(:s AS uuid)"
                "  UNION SELECT id AS section_id FROM sections"
                "  WHERE class_teacher_id = CAST(:s AS uuid)"
                ") m WHERE section_id IS NOT NULL"
            ),
            {"s": staff_id},
        )
    ).all()
    return [str(r[0]) for r in rows]


async def _in_scope(db: AsyncSession, p: Principal, section_id: str) -> None:
    """A teacher reaches only their own classes; the office reaches every class."""
    try:
        uuid.UUID(section_id)
    except ValueError as exc:
        raise NotFoundError("Class not found") from exc
    if (
        p.role
        and p.role.value == "teacher"
        and section_id not in await _my_sections(db, await _staff_id(db, p))
    ):
        raise NotFoundError("Class not found")


def _vision_ready(provider) -> bool:
    return isinstance(provider, (OpenAIProvider, AnthropicProvider))


async def _ask(
    governor: Governor,
    provider,
    p: Principal,
    *,
    feature: str,
    system: str,
    prompt: str,
    image: str,
    schema_name: str,
    schema: dict,
    max_tokens: int,
):
    if not _vision_ready(provider):
        raise AppError("AI is not set up for this school yet, so the board cannot read snapshots.")
    held: list = []

    async def _call(model: str):
        data, answered = await board.vision_json(
            provider,
            system=system,
            prompt=prompt,
            image=image,
            schema_name=schema_name,
            schema=schema,
            max_tokens=max_tokens,
        )
        held.append((data, answered))
        tin, tout = ai_context.last_usage()
        return "", tin, tout

    async def _fallback() -> str:
        raise AppError("The AI could not read the board. Try again in a moment.")

    await governor.run(
        feature=feature,
        school_id=active_school_id(p),
        payload={},
        call=_call,
        fallback=_fallback,
        cacheable=False,
        actor_id=p.user_id,
    )
    return held[0]


# ─── AI ──────────────────────────────────────────────────────────────────────
@router.get("/config")
async def board_config(
    _: Principal = Depends(current_principal), provider: LLMProvider = Depends(get_provider)
) -> dict:
    """What the device needs before offering the AI actions."""
    model = getattr(provider, "model", None)
    return {
        "ai_available": _vision_ready(provider),
        "notes_model": model,
        "lookup_model": model,
        "max_image_bytes": board.MAX_IMAGE_BYTES,
    }


@router.post("/notes", dependencies=[Depends(ratelimit.tools)])
async def board_notes(
    body: ImageIn,
    p: Principal = Depends(_teacher),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> dict:
    """Turn a board snapshot into structured lesson notes."""
    data, model = await _ask(
        governor,
        provider,
        p,
        feature=board.NOTES_FEATURE,
        system=board.NOTES_SYSTEM,
        prompt="Convert this classroom whiteboard into structured lesson notes.",
        image=board.image_data_url(body.image),
        schema_name="board_notes",
        schema=board.NOTES_SCHEMA,
        max_tokens=1500,
    )
    return board.notes_out(data, model)


@router.post("/lookup", dependencies=[Depends(ratelimit.tools)])
async def board_lookup(
    body: ImageIn,
    p: Principal = Depends(_teacher),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> dict:
    """Explain one region the teacher lassoed on the board."""
    data, model = await _ask(
        governor,
        provider,
        p,
        feature=board.LOOKUP_FEATURE,
        system=board.LOOKUP_SYSTEM,
        prompt="Explain the region of the whiteboard shown in this image.",
        image=board.image_data_url(body.image),
        schema_name="board_lookup",
        schema=board.LOOKUP_SCHEMA,
        max_tokens=700,
    )
    return board.lookup_out(data, model)


class SaveIn(BaseModel):
    class_id: str
    subject_id: str | None = None
    title: str | None = Field(default=None, max_length=200)
    notes: dict
    share: bool = False


@router.post("/notes/save")
async def save_notes(
    body: SaveIn,
    request: Request,
    p: Principal = Depends(_teacher),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """Keep board notes in My Notes, for that class — shared with it if asked.

    Saved through the ERP's own course-materials API with the teacher's own
    token, so every rule there (class scope, file checks, AI indexing) applies
    exactly as if the teacher had uploaded the note by hand.
    """
    await _in_scope(db, p, body.class_id)
    md = board.notes_markdown(body.notes)
    title = (body.title or body.notes.get("title") or "Board notes").strip()[:200]
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M")
    payload = {
        "section_id": body.class_id,
        "subject_id": body.subject_id,
        "title": title,
        "file_name": f"board-notes-{stamp}.md",
        "file_type": "text/markdown",
        "file_size": len(md.encode()),
        "file_data": base64.b64encode(md.encode()).decode(),
        "category": "note",
        "visible_to_students": body.share,
        "description": "From the smart board",
    }
    try:
        async with httpx.AsyncClient(timeout=30) as c:
            res = await c.post(
                f"{_settings.erp_service_url.rstrip('/')}/api/erp/course-materials",
                json=payload,
                headers={"Authorization": request.headers.get("authorization", "")},
            )
    except httpx.HTTPError as exc:
        raise AppError("Couldn't reach the notes store. Try again.") from exc
    if res.status_code >= 400:
        try:
            message = (res.json().get("error") or {}).get("message")
        except ValueError:
            message = None
        raise AppError(message or f"Couldn't save the notes ({res.status_code}).")
    return res.json()


# ─── the teacher's classes ───────────────────────────────────────────────────
@router.get("/classes")
async def board_classes(
    p: Principal = Depends(_teacher), db: AsyncSession = Depends(get_tenant_db)
) -> list[dict]:
    """The teacher's classes, in the shape the board app decodes."""
    staff_id = await _staff_id(db, p)
    sections = await _my_sections(db, staff_id)
    if not sections:
        return []
    rows = (
        await db.execute(
            text("""
        SELECT se.id, c.name AS class_name, se.name AS section_name,
               (SELECT count(*) FROM students st WHERE st.section_id = se.id) AS students,
               (SELECT string_agg(DISTINCT sub.name, ', ')
                  FROM timetable_slots t JOIN subjects sub ON sub.id = t.subject_id
                 WHERE t.section_id = se.id AND t.teacher_id = CAST(:s AS uuid)) AS subjects
          FROM sections se JOIN classes c ON c.id = se.class_id
         WHERE se.id = ANY(CAST(:ids AS uuid[]))
         ORDER BY c.name, se.name
    """),
            {"ids": sections, "s": staff_id},
        )
    ).all()
    return [
        {
            "id": str(r.id),
            "name": r.class_name,
            "section": r.section_name,
            "subject": r.subjects,
            "teacherId": staff_id,
            "studentCount": int(r.students or 0),
            "remoteId": str(r.id),
        }
        for r in rows
    ]


@router.get("/classes/{class_id}/students")
async def board_students(
    class_id: str, p: Principal = Depends(_teacher), db: AsyncSession = Depends(get_tenant_db)
) -> list[dict]:
    await _in_scope(db, p, class_id)
    rows = (
        await db.execute(
            text("""
        SELECT id, roll_no, admission_no, first_name, last_name FROM students
         WHERE section_id = CAST(:s AS uuid) ORDER BY roll_no NULLS LAST, first_name
    """),
            {"s": class_id},
        )
    ).all()
    return [
        {
            "id": str(r.id),
            "rollNumber": str(r.roll_no or r.admission_no or ""),
            "fullName": f"{r.first_name} {r.last_name or ''}".strip(),
            "remoteId": str(r.id),
        }
        for r in rows
    ]


@router.get("/materials")
async def board_materials(
    class_id: str | None = Query(None),
    p: Principal = Depends(_teacher),
    db: AsyncSession = Depends(get_tenant_db),
) -> list[dict]:
    """The teacher's notes and files the board can open — for one class, or all theirs.

    ``remoteUrl`` is the ERP path that returns the file (JSON: name, type and
    base64 bytes); the device prefixes its base URL and signs the request.
    """
    staff_id = await _staff_id(db, p)
    if class_id:
        await _in_scope(db, p, class_id)
        scope = [class_id]
    else:
        scope = await _my_sections(db, staff_id)
    if not scope:
        return []
    rows = (
        await db.execute(
            text("""
        SELECT id, section_id, title, file_name, file_type, file_size, uploaded_by
          FROM course_materials
         WHERE section_id = ANY(CAST(:ids AS uuid[]))
           AND (uploaded_by = CAST(:u AS uuid) OR category = 'note')
         ORDER BY created_at DESC LIMIT 100
    """),
            {"ids": scope, "u": str(p.user_id)},
        )
    ).all()

    def kind(name: str, mime: str) -> str:
        ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if ext == "pdf" or "pdf" in (mime or ""):
            return "PDF"
        if (mime or "").startswith("image/") or ext in ("png", "jpg", "jpeg", "webp"):
            return "IMAGE"
        return "BOOK"

    return [
        {
            "id": str(r.id),
            "teacherId": staff_id,
            "classId": str(r.section_id),
            "title": r.title,
            "kind": kind(r.file_name, r.file_type),
            "remoteUrl": f"/api/erp/course-materials/{r.id}/file",
            "sizeBytes": int(r.file_size or 0) or None,
            "remoteId": str(r.id),
        }
        for r in rows
    ]


@router.get("/activity")
async def board_activity(
    p: Principal = Depends(require(Permission.AI_REPORTS)),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """Smart board use this month, and the notes it produced.

    A principal sees the whole school; a teacher sees their own.
    """
    teacher_only = bool(p.role and p.role.value == "teacher")
    start = date.today().replace(day=1)
    usage = (
        await db.execute(
            text("""
        SELECT u.actor_id, count(*) AS calls,
               coalesce(sum(u.tokens_in + u.tokens_out), 0) AS tokens,
               count(*) FILTER (WHERE u.feature = 'board.notes') AS notes,
               count(*) FILTER (WHERE u.feature = 'board.lookup') AS lookups
          FROM ai_usage u
         WHERE u.school_id = CAST(:sch AS uuid) AND u.feature LIKE 'board.%'
           AND u.created_at >= :start AND NOT u.degraded
           AND (NOT :mine OR u.actor_id = :me)
         GROUP BY u.actor_id ORDER BY calls DESC
    """),
            {
                "sch": str(active_school_id(p)),
                "start": start,
                "mine": teacher_only,
                "me": str(p.user_id),
            },
        )
    ).all()
    names = {}
    ids = [r.actor_id for r in usage if r.actor_id]
    if ids:
        for r in (
            await db.execute(
                text("SELECT id, full_name, email FROM users WHERE CAST(id AS text) = ANY(:ids)"),
                {"ids": ids},
            )
        ).all():
            names[str(r.id)] = r.full_name or r.email
    saved = (
        await db.execute(
            text("""
        SELECT m.id, m.title, m.created_at, m.visible_to_students, m.uploaded_by,
               c.name AS class_name, se.name AS section_name
          FROM course_materials m
          LEFT JOIN sections se ON se.id = m.section_id
          LEFT JOIN classes c ON c.id = se.class_id
         WHERE m.file_name LIKE 'board-notes-%'
           AND (NOT :mine OR m.uploaded_by = CAST(:me AS uuid))
         ORDER BY m.created_at DESC LIMIT 50
    """),
            {"mine": teacher_only, "me": str(p.user_id)},
        )
    ).all()
    return {
        "since": start.isoformat(),
        "by_teacher": [
            {
                "user_id": r.actor_id,
                "name": names.get(r.actor_id or "", "—"),
                "calls": int(r.calls),
                "tokens": int(r.tokens),
                "notes": int(r.notes),
                "lookups": int(r.lookups),
            }
            for r in usage
        ],
        "saved_notes": [
            {
                "id": str(r.id),
                "title": r.title,
                "created_at": r.created_at.isoformat(),
                "shared": bool(r.visible_to_students),
                "class": f"{r.class_name or ''} {r.section_name or ''}".strip() or None,
                "teacher": names.get(str(r.uploaded_by)),
            }
            for r in saved
        ],
    }


__all__ = ["router"]

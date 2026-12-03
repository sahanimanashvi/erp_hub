"""/api/content/library: the shared library, for the portals.

Unlike the rest of this service these routes are called by a **browser**, with
the signed-in user's own token, because a student and a teacher read different
things: a teacher's copy of a chapter (answer keys, lesson notes) is never shown
to a class. Uploading is the platform operator's alone — one bank serves every
school, so a school never has to enter a syllabus or a set of notes itself.

Nothing here reads or writes school data. The caller says which board and class
it wants; who that caller is decides only which audience of file it may see.
"""

from __future__ import annotations

import asyncio
import hashlib
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import Response
from skolar_common.rbac import Principal, Role
from sqlalchemy.ext.asyncio import AsyncSession

from app import library, storage
from app.deps import current_principal, get_db, require_roles
from app.settings import get_settings

router = APIRouter(prefix="/api/content/library", tags=["content library"])

Lang = Query(default="en", pattern=r"^[a-z]{2,3}$")

# Staff see the teacher's copy of a chapter (answer keys, lesson notes); nobody
# else does. Listed the staff way round on purpose: a token straight from /login
# carries no role at all until a school context is switched into, and a guard
# that read "not a student, so staff" would hand that token the answer key.
_STAFF = (Role.TEACHER, Role.PRINCIPAL, Role.SUPERADMIN, Role.STAFF, Role.HR, Role.ACCOUNTANT)


def _role_of(principal: Principal) -> str:
    return "teacher" if principal.role in _STAFF else "student"


# ─── the syllabus index ──────────────────────────────────────────────────────

@router.get("/boards")
async def list_boards(_: Principal = Depends(current_principal),
                      db: AsyncSession = Depends(get_db)) -> dict:
    return {"boards": await library.boards(db)}


@router.get("/boards/{board}/classes")
async def list_classes(board: str, _: Principal = Depends(current_principal),
                       db: AsyncSession = Depends(get_db)) -> dict:
    return {"board": board, "classes": await library.classes(db, board=board)}


@router.get("/boards/{board}/classes/{class_level}/subjects")
async def list_subjects(board: str, class_level: int, lang: str = Lang,
                        _: Principal = Depends(current_principal),
                        db: AsyncSession = Depends(get_db)) -> dict:
    if not 1 <= class_level <= 12:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="class_level is 1..12")
    return {"board": board, "class_level": class_level,
            "subjects": await library.subjects(db, board=board, class_level=class_level, lang=lang)}


@router.get("/syllabus/{offering}")
async def get_syllabus(offering: str, lang: str = Lang, _: Principal = Depends(current_principal),
                       db: AsyncSession = Depends(get_db)) -> dict:
    """The chapter-and-topic index for one subject — what a school no longer types in."""
    found = await library.syllabus(db, offering=offering, lang=lang)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="No such subject in the bank")
    return found


# ─── notes ───────────────────────────────────────────────────────────────────

@router.get("/notes")
async def get_notes(offering: str, chapter_id: uuid.UUID | None = None, lang: str = Lang,
                    principal: Principal = Depends(current_principal),
                    db: AsyncSession = Depends(get_db)) -> dict:
    """What a chapter has to read: its written notes and its uploaded files.

    Without a chapter, the subject-wide files come back (a syllabus document,
    a whole-book PDF) and there are no written notes to give.
    """
    role = _role_of(principal)
    chapter = str(chapter_id) if chapter_id else None
    notes = await library.chapter_notes(db, chapter_id=chapter, role=role, lang=lang) if chapter else []
    files = await library.resources(db, offering=offering, chapter_id=chapter, role=role)
    return {"offering": offering, "chapter_id": chapter, "notes": notes, "files": files}


@router.get("/resources/{resource_id}/download")
async def download(resource_id: uuid.UUID, principal: Principal = Depends(current_principal),
                   db: AsyncSession = Depends(get_db)) -> Response:
    """The bytes, streamed through the API so the bucket is never public."""
    row = await library.resource_file(db, resource_id=str(resource_id), role=_role_of(principal))
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="No such file")
    if not storage.enabled():
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="File storage is not configured")
    try:
        data = await asyncio.to_thread(storage.get, row["storage_ref"])
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail="The file could not be read") from exc
    return Response(content=data, media_type=row["mime"], headers={
        "Content-Disposition": f'inline; filename="{row["file_name"]}"',
        "Cache-Control": "private, max-age=3600",
    })


# ─── uploading (the platform operator only) ──────────────────────────────────

_ADMIN = Depends(require_roles(Role.SUPERADMIN))


@router.get("/admin/resources", dependencies=[_ADMIN])
async def admin_list(offering: str | None = None, db: AsyncSession = Depends(get_db)) -> dict:
    return {"resources": await library.admin_resources(db, offering=offering)}


@router.post("/admin/resources", status_code=status.HTTP_201_CREATED)
async def admin_upload(
    file: UploadFile = File(...),
    offering: str = Form(...),
    title: str = Form(...),
    chapter_id: str | None = Form(default=None),
    topic_id: str | None = Form(default=None),
    description: str | None = Form(default=None),
    lang: str = Form(default="en"),
    resource_kind: Literal["notes", "textbook", "syllabus", "worksheet",
                           "sample_paper", "solution", "other"] = Form(default="notes"),
    source: Literal["ncert", "cbse", "icse", "state", "skolar", "other"] = Form(default="skolar"),
    audience: Literal["student", "teacher", "both"] = Form(default="both"),
    principal: Principal = _ADMIN,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Upload one file for a subject, or for one chapter of it."""
    if not storage.enabled():
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail="File storage is not configured (CONTENT_S3_BUCKET)")
    mime = storage.resolve_mime(file.content_type, file.filename)
    if mime is None:
        sent = (file.content_type or "").split(";")[0].strip()
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail=f"{sent or 'that type'} is not accepted")
    data = await file.read()
    limit = get_settings().content_upload_max_mb * 1024 * 1024
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="The file is empty")
    if len(data) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                            detail=f"Files are up to {get_settings().content_upload_max_mb} MB")

    sha = hashlib.sha256(data).hexdigest()
    clash = await library.existing_sha(db, sha256=sha)
    if clash:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=f"That file is already in the bank ({clash})")

    key = await asyncio.to_thread(storage.put, data, filename=file.filename or title, mime=mime)
    try:
        out = await library.create_resource(
            db, offering=offering, chapter_id=chapter_id or None, topic_id=topic_id or None,
            title=title, description=description, lang=lang, resource_kind=resource_kind,
            source=source, audience=audience, storage_ref=key, mime=mime, size_bytes=len(data),
            sha256=sha, file_name=file.filename or title, uploaded_by=principal.user_id)
    except Exception:
        # The row is the record; bytes with no row would be unreachable litter.
        await asyncio.to_thread(storage.delete, key)
        raise
    return {**out, "size_bytes": len(data), "mime": mime}


@router.delete("/admin/resources/{resource_id}", dependencies=[_ADMIN])
async def admin_retire(resource_id: uuid.UUID, db: AsyncSession = Depends(get_db)) -> dict:
    ref = await library.retire_resource(db, resource_id=str(resource_id))
    if ref is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="No such file")
    if storage.enabled():
        await asyncio.to_thread(storage.delete, ref)
    return {"retired": True}

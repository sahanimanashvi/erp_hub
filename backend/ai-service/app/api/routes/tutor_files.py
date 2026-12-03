"""A student's own material for the AI teacher — /api/ai/tutor/files.

A worksheet PDF or a photo of a textbook page, uploaded from the app, opened
on the student's board, and explained by the AI teacher where they select.
Private: only the student who uploaded a file can list, open or delete it.

* ``GET    /files``           — my files, newest first (metadata only)
* ``POST   /files``           — upload one (PDF or picture, base64)
* ``GET    /files/{id}/file`` — the bytes
* ``DELETE /files/{id}``      — remove it
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import uuid

from fastapi import APIRouter, Depends, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from skolar_common.storage import read_stored, store_upload
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.models import AiTutorFile

router = APIRouter(prefix="/api/ai/tutor", tags=["ai-teacher"])
_tutor = require(Permission.AI_TUTOR)

MAX_BYTES = 15 * 1024 * 1024
MAX_FILES = 100

#: What the board can open, by the bytes' own signature — never the client's word.
_SIGNATURES = (
    (b"%PDF-", "application/pdf", "pdf"),
    (b"\x89PNG\r\n\x1a\n", "image/png", "png"),
    (b"\xff\xd8\xff", "image/jpeg", "jpg"),
)


class FileIn(BaseModel):
    title: str = Field(default="", max_length=200)
    file_name: str = Field(min_length=1, max_length=255)
    #: The file as base64 (a data URL prefix is accepted and dropped).
    data: str = Field(min_length=8)


class FileOut(BaseModel):
    id: str
    title: str
    file_name: str
    file_type: str
    file_size: int
    created_at: str


def _out(f: AiTutorFile) -> FileOut:
    return FileOut(id=str(f.id), title=f.title, file_name=f.file_name, file_type=f.file_type,
                   file_size=f.file_size, created_at=f.created_at.isoformat())


def sniff(blob: bytes) -> tuple[str, str] | None:
    """(content type, extension) of a PDF, PNG, JPEG or WebP; None for anything else."""
    for magic, ctype, ext in _SIGNATURES:
        if blob.startswith(magic):
            return ctype, ext
    if blob[:4] == b"RIFF" and blob[8:12] == b"WEBP":
        return "image/webp", "webp"
    return None


def decode(data: str) -> bytes:
    raw = data.split(",", 1)[1] if data.startswith("data:") else data
    try:
        blob = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValidationError("The file did not arrive intact. Try uploading it again.") from exc
    if not blob:
        raise ValidationError("The file is empty.")
    if len(blob) > MAX_BYTES:
        raise ValidationError(f"The file is larger than {MAX_BYTES // (1024 * 1024)} MB.")
    return blob


async def _mine(db: AsyncSession, p: Principal, file_id: str) -> AiTutorFile:
    try:
        fid = uuid.UUID(file_id)
    except ValueError as exc:
        raise NotFoundError("File not found") from exc
    f = await db.get(AiTutorFile, fid)
    if f is None or str(f.user_id) != str(p.user_id):
        raise NotFoundError("File not found")
    return f


@router.get("/files", response_model=list[FileOut])
async def my_files(
    p: Principal = Depends(_tutor), db: AsyncSession = Depends(get_tenant_db)
) -> list[FileOut]:
    rows = (await db.execute(
        select(AiTutorFile).where(AiTutorFile.user_id == p.user_id)
        .order_by(AiTutorFile.created_at.desc(), AiTutorFile.id)
    )).scalars().all()
    return [_out(f) for f in rows]


@router.post("/files", response_model=FileOut, status_code=status.HTTP_201_CREATED)
async def upload(
    body: FileIn, p: Principal = Depends(_tutor), db: AsyncSession = Depends(get_tenant_db)
) -> FileOut:
    if not p.user_id:
        raise ValidationError("Sign in as a student to keep files.")
    blob = decode(body.data)
    kind = sniff(blob)
    if kind is None:
        raise ValidationError("The AI teacher can open PDFs and pictures (PNG, JPEG, WebP).")
    ctype, ext = kind
    count = await db.scalar(
        select(func.count()).select_from(AiTutorFile).where(AiTutorFile.user_id == p.user_id))
    if (count or 0) >= MAX_FILES:
        raise ValidationError(f"You can keep up to {MAX_FILES} files. Delete one to add another.")
    name = body.file_name.strip()
    stem = name.rsplit(".", 1)[0] if "." in name else name
    ref = await asyncio.to_thread(store_upload, raw_b64=base64.b64encode(blob).decode(),
                                  filename=f"{stem}.{ext}", content_type=ctype,
                                  key_prefix="tutor-files", school_id=str(active_school_id(p)))
    f = AiTutorFile(school_id=uuid.UUID(str(active_school_id(p))),
                    user_id=uuid.UUID(str(p.user_id)),
                    title=(body.title.strip() or stem)[:200], file_name=name[:255],
                    file_type=ctype, file_size=len(blob), file_ref=ref)
    db.add(f)
    await db.flush()
    await db.refresh(f)
    return _out(f)


@router.get("/files/{file_id}/file")
async def file_bytes(
    file_id: str, p: Principal = Depends(_tutor), db: AsyncSession = Depends(get_tenant_db)
) -> Response:
    f = await _mine(db, p, file_id)
    try:
        blob = await asyncio.to_thread(read_stored, f.file_ref)
    except (ValueError, OSError) as exc:
        raise NotFoundError("This file is no longer available.") from exc
    return Response(content=blob, media_type=f.file_type,
                    headers={"Cache-Control": "private, max-age=3600"})


@router.delete("/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_file(
    file_id: str, p: Principal = Depends(_tutor), db: AsyncSession = Depends(get_tenant_db)
) -> None:
    await db.delete(await _mine(db, p, file_id))

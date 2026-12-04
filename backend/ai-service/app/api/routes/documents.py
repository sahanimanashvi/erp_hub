"""Knowledge corpus — ingest and manage documents the tutor retrieves from.

Also the landing point for a teacher's notes: the ERP posts each note's file to
``/documents/from-note`` when it is uploaded, and removes it again through
``/documents/by-material/{id}`` when the note is deleted.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app import ai_context
from app.api.deps import active_school_id, get_governor, get_provider, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.governor import Governor
from app.llm import AnthropicProvider, LLMProvider, OpenAIProvider
from app.notes import decode, index_note, remove_material, transcribe_image
from app.rag import chunk_text
from app.repositories import ChunkRepository, DocumentRepository
from app.schemas import Deleted, DocumentCreate, DocumentOut
from app.settings import get_settings

router = APIRouter(prefix="/api/ai", tags=["knowledge"])

_manage = require(Permission.AI_MANAGE)
# Listing the corpus is staff-only. It was AI_TUTOR, so a student or parent
# could read the title of every indexed document, a teacher's notes kept back
# from the class included. The tutor reads the corpus for them; nothing in the
# family portals lists it.
_read = _manage
_settings = get_settings()


@router.post("/documents", response_model=DocumentOut, status_code=status.HTTP_201_CREATED)
async def ingest_document(
    body: DocumentCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db),
) -> DocumentOut:
    school_id = active_school_id(principal)
    chunks = chunk_text(body.content, max_chars=_settings.chunk_chars)
    doc = await DocumentRepository(db).create(
        school_id=school_id,
        title=body.title,
        source_type=body.source_type,
        course_id=body.course_id,
        chunk_count=len(chunks),
        created_by=principal.user_id,
    )
    chunk_repo = ChunkRepository(db)
    for i, piece in enumerate(chunks):
        await chunk_repo.create(
            school_id=school_id, document_id=doc.id, ordinal=i, content=piece
        )
    return DocumentOut.model_validate(_ser(doc))


@router.get("/documents", response_model=Page[DocumentOut])
async def list_documents(
    pg: PaginationParams = Depends(),
    course_id: uuid.UUID | None = None,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db),
) -> Page[DocumentOut]:
    filters = {"course_id": course_id} if course_id else {}
    rows, total = await DocumentRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, **filters
    )
    return Page.create([DocumentOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.delete("/documents/{document_id}", response_model=Deleted)
async def delete_document(
    document_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db),
) -> Deleted:
    repo = DocumentRepository(db)
    row = await repo.get(document_id)
    if row is None:
        raise NotFoundError("Document not found")
    await repo.delete(row)  # chunks cascade
    return Deleted()


class NoteIn(BaseModel):
    material_id: str
    title: str = Field(min_length=1, max_length=300)
    file_name: str = Field(min_length=1, max_length=255)
    file_type: str = ""
    file_data: str = Field(min_length=1)  # base64 (or a data URI) of the file
    section_id: str | None = None
    subject_id: str | None = None
    description: str | None = None


class NoteIndexOut(BaseModel):
    status: str                 # indexed | unsupported | empty | failed
    chunks: int = 0
    document_id: str | None = None
    detail: str | None = None


@router.post("/documents/from-note", response_model=NoteIndexOut)
async def ingest_note(
    body: NoteIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> NoteIndexOut:
    """Index one teacher note so the AI tools can ground on it.

    Replaces any earlier copy of the same note, so re-sending is safe. Answers
    with a status rather than failing: a note that cannot feed the AI (a video,
    a blank scan) is still a perfectly good note for the class.
    """
    school_id = active_school_id(principal)
    try:
        data = decode(body.file_data)
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc

    transcribe = None
    if isinstance(provider, (OpenAIProvider, AnthropicProvider)):
        async def transcribe(raw: bytes, media_type: str) -> str:
            async def _call(model: str):
                text = await transcribe_image(provider, data=raw, media_type=media_type)
                tin, tout = ai_context.last_usage()
                return text, tin, tout

            async def _fallback() -> str:
                raise RuntimeError("This school's AI budget for the month is used up.")

            text, _ = await governor.run(
                feature="notes.transcribe", school_id=school_id, payload={}, call=_call,
                fallback=_fallback, cacheable=False, actor_id=principal.user_id,
            )
            return text

    try:
        result = await index_note(
            db, school_id=school_id, user_id=principal.user_id, material_id=body.material_id,
            title=body.title, file_name=body.file_name, file_type=body.file_type, data=data,
            section_id=body.section_id, subject_id=body.subject_id,
            description=body.description, chunk_chars=_settings.chunk_chars,
            transcribe=transcribe,
        )
    except Exception as exc:  # noqa: BLE001 — reported on the note, not raised
        return NoteIndexOut(status="failed", detail=str(exc)[:500])
    return NoteIndexOut(**result.__dict__)


@router.delete("/documents/by-material/{material_id}", response_model=Deleted)
async def delete_note_documents(
    material_id: uuid.UUID,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db),
) -> Deleted:
    """Forget a deleted note's text, so the AI stops grounding on it."""
    await remove_material(db, str(material_id))
    return Deleted()

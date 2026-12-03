"""Turning a teacher's note into knowledge the AI tools can ground on.

The ERP sends a note's file here when it is uploaded. Documents are read
locally (``app.extract``); a photographed page is transcribed by the vision
model, through the governor, so it is metered like every other AI call. The
text is chunked into ``ai_documents`` scoped to the note's class and subject,
replacing any earlier copy of the same note.
"""

from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app import ai_context
from app.extract import extract
from app.llm import AnthropicProvider, OpenAIProvider
from app.models import AiDocument, AiDocumentChunk
from app.rag import chunk_text

TRANSCRIBE_SYSTEM = (
    "You transcribe photographs of a teacher's notes or a classroom board into clean text. "
    "Transcribe everything that is written, in reading order, keeping headings, lists, "
    "equations (as LaTeX) and diagram labels. Do not add anything that is not visible. "
    "If the image holds no readable notes, reply with exactly: NO_TEXT"
)

_IMAGE_TYPES = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
                "webp": "image/webp", "gif": "image/gif"}
MAX_TRANSCRIBE_BYTES = 8 * 1024 * 1024


@dataclass(frozen=True)
class IndexResult:
    status: str               # indexed | unsupported | empty
    chunks: int = 0
    document_id: str | None = None
    detail: str | None = None


def decode(file_data: str) -> bytes:
    """A note's bytes from base64 or a data URI. Raises ValueError when invalid."""
    raw = (file_data or "").strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]
    try:
        return base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("The file is not valid base64.") from exc


def _media_type(file_name: str, file_type: str) -> str:
    ext = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""
    return _IMAGE_TYPES.get(ext) or (file_type if file_type.startswith("image/") else "image/jpeg")


async def transcribe_image(provider, *, data: bytes, media_type: str) -> str:
    """Read a photographed page with the vision model. Empty when nothing is legible."""
    b64 = base64.b64encode(data).decode()
    if isinstance(provider, OpenAIProvider):
        resp = await provider.create(
            max_completion_tokens=3000,
            messages=[
                {"role": "system", "content": TRANSCRIBE_SYSTEM},
                {"role": "user", "content": [
                    {"type": "text", "text": "Transcribe these notes."},
                    {"type": "image_url", "image_url": {"url": f"data:{media_type};base64,{b64}"}},
                ]},
            ],
        )
        text = (resp.choices[0].message.content or "").strip()
    elif isinstance(provider, AnthropicProvider):
        resp = await provider.raw.messages.create(
            model=provider.model, max_tokens=3000, system=TRANSCRIBE_SYSTEM,
            messages=[{"role": "user", "content": [
                {"type": "image",
                 "source": {"type": "base64", "media_type": media_type, "data": b64}},
                {"type": "text", "text": "Transcribe these notes."},
            ]}],
        )
        ai_context.record(*AnthropicProvider._tokens(resp), model=provider.model)
        text = "".join(b.text for b in resp.content if getattr(b, "type", None) == "text").strip()
    else:
        raise RuntimeError("No AI provider that can read images is configured.")
    return "" if text == "NO_TEXT" else text


async def remove_material(db: AsyncSession, material_id: str) -> int:
    """Delete every indexed copy of one note. Chunks cascade."""
    res = await db.execute(delete(AiDocument).where(AiDocument.material_id == material_id))
    return int(res.rowcount or 0)


async def index_note(
    db: AsyncSession, *, school_id: str, user_id: str | None, material_id: str, title: str,
    file_name: str, file_type: str, data: bytes, section_id: str | None,
    subject_id: str | None, description: str | None, chunk_chars: int, transcribe,
) -> IndexResult:
    """Extract, chunk and store one note. ``transcribe`` reads an image, or is None."""
    text, kind = extract(file_name, file_type, data)
    if kind == "image":
        if transcribe is None:
            return IndexResult("unsupported", detail="No AI provider can read images here.")
        if len(data) > MAX_TRANSCRIBE_BYTES:
            return IndexResult("unsupported", detail="The image is too large to transcribe.")
        text = await transcribe(data, _media_type(file_name, file_type))
    elif kind == "unsupported":
        return IndexResult("unsupported",
                           detail="This file type is shared with the class but cannot feed the AI.")
    if not text.strip():
        return IndexResult("empty", detail="No readable text was found in this file.")

    await remove_material(db, material_id)
    body = text if not description else f"{description.strip()}\n\n{text}"
    chunks = chunk_text(body, max_chars=chunk_chars)
    doc = AiDocument(
        school_id=school_id, title=title[:300], source_type="note", material_id=material_id,
        section_id=section_id, subject_id=subject_id, chunk_count=len(chunks), created_by=user_id,
    )
    db.add(doc)
    await db.flush()
    for i, piece in enumerate(chunks):
        db.add(AiDocumentChunk(school_id=school_id, document_id=doc.id, ordinal=i, content=piece))
    await db.flush()
    return IndexResult("indexed", chunks=len(chunks), document_id=str(doc.id))


__all__ = ["IndexResult", "decode", "index_note", "remove_material", "transcribe_image"]

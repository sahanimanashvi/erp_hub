"""Send a teacher's note to the AI service to be indexed, and record the outcome.

A note is uploaded here (``course_materials`` with ``category='note'``) and
shared with the class from here. Its TEXT lives in the AI service, which is what
lets the quiz builder, assignment writer, assistant and smart board ground on
the teacher's own material. This module is the hand-off: it runs after the
upload has returned, records ``ai_status`` on the note, and never raises — a
note that cannot feed the AI is still a good note for the class.
"""

from __future__ import annotations

import asyncio
import base64
from datetime import timedelta

import httpx
from skolar_common.database import tenant_session
from skolar_common.logging import get_logger
from skolar_common.security import create_token
from skolar_common.storage import read_stored
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import CourseMaterial
from app.settings import ErpSettings

log = get_logger("erp.ai_notes")

# Extracting a long PDF or transcribing a photographed page is not instant.
TIMEOUT_SECONDS = 180

#: Categories whose text is sent to the AI. Resources and lesson plans are
#: files for the class; notes are what the teacher teaches from.
INDEXED_CATEGORIES = frozenset({"note"})


def _token(settings: ErpSettings, *, user_id: str, school_id: str, role: str) -> str:
    """A short-lived token for the call, carrying the uploader's own role.

    The AI service applies the same permission check it would for a live
    request, and meters the call against the person who uploaded the note.
    """
    return create_token(
        subject=user_id, secret=settings.jwt_secret_key, algorithm=settings.jwt_algorithm,
        expires_delta=timedelta(minutes=10), token_type="access",
        extra_claims={"role": role, "sch": school_id},
    )


async def _set_status(session_factory, school_id: str, material_id: str,
                      status: str, error: str | None) -> None:
    async with tenant_session(session_factory, school_id=school_id, bypass_rls=True) as db:
        row = (await db.execute(
            select(CourseMaterial).where(CourseMaterial.id == material_id)
        )).scalar_one_or_none()
        if row is not None:
            row.ai_status = status
            row.ai_error = error


async def index_note(
    settings: ErpSettings,
    session_factory: async_sessionmaker[AsyncSession],
    *,
    material_id: str,
    school_id: str,
    actor_user_id: str,
    role: str,
    file_b64: str | None = None,
) -> str:
    """Index one note. Returns the status it recorded. Never raises.

    ``file_b64`` is the upload's own bytes when called straight after an
    upload; without it (a re-index) the bytes are read back from storage.
    """
    async with tenant_session(session_factory, school_id=school_id, bypass_rls=True) as db:
        row = (await db.execute(
            select(CourseMaterial).where(CourseMaterial.id == material_id)
        )).scalar_one_or_none()
        if row is None:
            return "missing"
        payload = {
            "material_id": str(row.id), "title": row.title, "file_name": row.file_name,
            "file_type": row.file_type, "description": row.description,
            "section_id": str(row.section_id) if row.section_id else None,
            "subject_id": str(row.subject_id) if row.subject_id else None,
        }
        stored = row.file_data

    try:
        if file_b64 is None:
            file_b64 = base64.b64encode(await asyncio.to_thread(read_stored, stored)).decode()
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            res = await client.post(
                f"{settings.ai_service_url}/api/ai/documents/from-note",
                json={**payload, "file_data": file_b64},
                headers={"Authorization": "Bearer " + _token(
                    settings, user_id=actor_user_id, school_id=school_id, role=role)},
            )
        if res.is_error:
            raise RuntimeError(f"AI service returned {res.status_code}: {res.text[:200]}")
        data = res.json()
        status, error = str(data.get("status") or "failed"), data.get("detail")
    except Exception as exc:  # noqa: BLE001 — recorded on the note, never raised
        log.exception("note_index_failed", extra={"material": material_id, "error": str(exc)[:300]})
        status, error = "failed", str(exc)[:500]

    await _set_status(session_factory, school_id, material_id, status,
                      None if status == "indexed" else error)
    return status


async def forget_note(settings: ErpSettings, *, material_id: str, school_id: str,
                      actor_user_id: str, role: str) -> None:
    """Remove a deleted note's text from the AI. Never raises."""
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            await client.delete(
                f"{settings.ai_service_url}/api/ai/documents/by-material/{material_id}",
                headers={"Authorization": "Bearer " + _token(
                    settings, user_id=actor_user_id, school_id=school_id, role=role)},
            )
    except Exception as exc:  # noqa: BLE001
        log.warning("note_forget_failed", extra={"material": material_id, "error": str(exc)[:300]})


__all__ = ["INDEXED_CATEGORIES", "forget_note", "index_note"]

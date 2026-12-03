"""The AI gateway's HTTP face — /api/cp/ai/v1, OpenAI-compatible.

School servers point their OpenAI client here (``AI_GATEWAY_URL``) with their
cell key as the API key. See app/gateway.py for what happens to a call.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app import policy
from app.api.deps import get_db
from app.gateway import (
    GatewayError,
    authenticate,
    complete,
    complete_stream,
    picture,
    speech,
    tokens_used,
)
from app.models import CpSchool, Plan

router = APIRouter(prefix="/api/cp/ai/v1", tags=["ai-gateway"])


@router.post("/chat/completions")
async def chat_completions(
    request: Request,
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    try:
        d = await authenticate(db, authorization)
        body = await request.json()
        if body.get("stream"):
            relay = await complete_stream(db, d, dict(request.headers), body)
            # Server-sent events, as OpenAI streams them; recorded when they end.
            return StreamingResponse(
                relay.chunks(),
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
            )
        reply = await complete(db, d, dict(request.headers), body)
    except GatewayError as exc:
        # Commit what was recorded (a refused or failed call is still a row in
        # the ledger) before answering with the error.
        await db.commit()
        return JSONResponse(status_code=exc.status, content=exc.body())
    return reply


@router.post("/audio/speech")
async def audio_speech(
    request: Request,
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Spoken MP3 for ``{input, language, voice?}`` — the tutor's voice (Sarvam)."""
    try:
        d = await authenticate(db, authorization)
        audio = await speech(db, d, dict(request.headers), await request.json())
    except GatewayError as exc:
        await db.commit()
        return JSONResponse(status_code=exc.status, content=exc.body())
    return Response(content=audio, media_type="audio/mpeg")


@router.post("/images/generations")
async def images_generations(
    request: Request,
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """One picture for ``{prompt, size?, quality?}`` as ``{data: [{b64_json}]}``.

    Off until the super admin routes a picture model to "images", and refused
    for a school whose plan leaves the images group out.
    """
    try:
        d = await authenticate(db, authorization)
        reply = await picture(db, d, dict(request.headers), await request.json())
    except GatewayError as exc:
        await db.commit()
        return JSONResponse(status_code=exc.status, content=exc.body())
    return reply


@router.get("/policy")
async def school_policy(
    school_id: str = Query(...),
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """A school's effective AI policy and this month's use — for its own server's UI."""
    try:
        d = await authenticate(db, authorization)
    except GatewayError as exc:
        return JSONResponse(status_code=exc.status, content=exc.body())
    try:
        s = await db.get(CpSchool, uuid.UUID(school_id))
    except ValueError:
        s = None
    if s is None or s.deployment_id != d.id:
        return JSONResponse(
            status_code=404, content={"error": {"code": "not_found", "message": "Unknown school"}}
        )
    pol = policy.effective(plan=await db.get(Plan, s.plan_code), school=s)
    return {**pol.as_push(), "tokens_this_month": await tokens_used(db, school_id=s.school_id)}

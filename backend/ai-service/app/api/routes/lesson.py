"""The AI teacher — /api/ai/tutor: lessons taught on a board, out loud.

The student's app asks a question (typed or spoken, optionally with a page or
a photo), gets a lesson script back, draws it on its board step by step and
reads each step aloud. See ``app.lesson`` for the script and why it is shaped
the way it is.

* ``GET  /lesson/config`` — languages, and whether the voice and pictures are on
* ``POST /lesson``        — question (+ selected page) -> lesson script
* ``POST /lesson/stream`` — the same, a step at a time as the model writes it
* ``POST /speech``        — one step's narration -> MP3 (Sarvam)
* ``POST /picture``       — one picture the script asked for -> PNG data URL

Every call is the student's own (``AI_TUTOR``) and goes through the governor,
so the school's plan decides what runs: the tutor for lessons, "voice" for the
narration and "images" for pictures — the last two set by the super admin per
plan, and pictures off until a picture model is routed.
"""

from __future__ import annotations

import json
import logging

from fastapi import APIRouter, Depends
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from skolar_common.exceptions import AppError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import ai_context, lesson, media, school_policy
from app.api import ratelimit
from app.api.deps import active_school_id, get_governor, get_provider, get_tenant_db, require
from app.board import image_data_url
from app.governor import Governor
from app.llm import LLMProvider
from app.models import AiMessage
from app.rag import retrieve
from app.repositories import ConversationRepository, MessageRepository
from app.settings import get_settings

router = APIRouter(prefix="/api/ai/tutor", tags=["ai-teacher"])

_tutor = require(Permission.AI_TUTOR)
_settings = get_settings()
log = logging.getLogger("skolar.ai.lesson")

#: A long lesson with figures runs to a few thousand tokens.
MAX_TOKENS = 6000


class LessonIn(BaseModel):
    question: str = Field(min_length=2, max_length=2000)
    subject: str | None = Field(default=None, max_length=80)
    language: str = Field(default=lesson.DEFAULT_LANGUAGE, max_length=16)
    #: What the student selected or photographed, as a data URL or base64.
    image: str | None = None
    #: The text of the selected part of the page, when the app could read it.
    page_text: str | None = Field(default=None, max_length=lesson.MAX_PAGE_TEXT)
    #: Continue this lesson's conversation (a follow-up on the same board).
    conversation_id: str | None = None
    course_id: str | None = None


class SpeechIn(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    language: str = Field(default=lesson.DEFAULT_LANGUAGE, max_length=16)


class PictureIn(BaseModel):
    prompt: str = Field(min_length=3, max_length=400)


# ─── helpers ─────────────────────────────────────────────────────────────────
async def _allowed(db: AsyncSession, school_id) -> dict[str, bool]:
    """Which groups this school's plan includes (every one when no plan is pushed)."""
    return school_policy.summary(await school_policy.load(db, school_id))["allowed"]


async def _class_of(db: AsyncSession, p: Principal) -> str | None:
    """The student's class, e.g. "Class 8" — the level the lesson is pitched at."""
    if not p.user_id:
        return None
    row = (
        await db.execute(
            text(
                "SELECT c.name FROM students st JOIN sections se ON se.id = st.section_id "
                "JOIN classes c ON c.id = se.class_id WHERE st.user_id = CAST(:u AS uuid) LIMIT 1"
            ),
            {"u": str(p.user_id)},
        )
    ).first()
    return str(row[0]) if row and row[0] else None


async def _history(db: AsyncSession, conversation_id: str) -> list[dict]:
    """The conversation's recent turns as {question, said}, oldest first."""
    rows = (
        await db.execute(
            select(AiMessage.role, AiMessage.content)
            .where(AiMessage.conversation_id == conversation_id)
            .order_by(AiMessage.created_at.desc())
            .limit(12)
        )
    ).all()
    turns: list[dict] = []
    for role, content in reversed(rows):
        if role == "user":
            turns.append({"question": content[:400], "said": ""})
        elif turns:
            turns[-1]["said"] = content[:600]
    return turns


def _record_media(held: list, value) -> tuple[str, int, int]:
    held.append(value)
    tin, tout = ai_context.last_usage()
    return "", tin, tout


async def _run(governor: Governor, p: Principal, *, feature: str, call, payload: dict | None = None,
               cacheable: bool = False) -> str:
    """One governed call. A refusal or a "not set up" keeps its own message.

    The governor turns any exception inside the call into its fallback — right
    for a provider outage, wrong for "pictures are not in your plan", which the
    student must read as it is. So the call's AppError is held and re-raised.
    """
    errors: list[Exception] = []

    async def _call(model: str):
        try:
            return await call(model)
        except AppError as exc:
            errors.append(exc)
            raise

    async def _fallback():
        if errors:
            raise errors[0]
        raise AppError("The AI teacher is busy right now. Try again in a moment.")

    out, _ = await governor.run(
        feature=feature, school_id=active_school_id(p), payload=payload or {},
        call=_call, fallback=_fallback, cacheable=cacheable, actor_id=p.user_id,
    )
    return out


# ─── routes ──────────────────────────────────────────────────────────────────
@router.get("/lesson/config")
async def lesson_config(
    p: Principal = Depends(_tutor),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
) -> dict:
    """What the app offers before the first question: never a button that fails."""
    allowed = await _allowed(db, active_school_id(p))
    live = bool(getattr(provider, "live", False))
    return {
        "available": live and allowed.get("tutor", True),
        "voice": allowed.get("voice", True) and media.voice_ready(provider, _settings),
        "pictures": live and allowed.get("images", True) and media.pictures_ready(provider),
        "languages": [
            {"code": code, "label": label, "voice": voice}
            for code, (label, voice, _rule) in lesson.LANGUAGES.items()
        ],
        "default_language": lesson.DEFAULT_LANGUAGE,
    }


class _Lesson:
    """Everything a lesson call needs, worked out before the model is asked."""

    school_id: str
    code: str
    label: str
    voice: str
    pictures: bool
    image: str | None
    conv: object | None
    context: list[dict]
    system: str
    prompt: str
    cacheable: bool
    payload: dict


async def _prepare(body: LessonIn, p: Principal, db: AsyncSession,
                   provider: LLMProvider) -> _Lesson:
    le = _Lesson()
    le.school_id = active_school_id(p)
    le.code, (le.label, le.voice, _rule) = lesson.language(body.language)
    allowed = await _allowed(db, le.school_id)
    le.pictures = allowed.get("images", True) and media.pictures_ready(provider)
    le.image = image_data_url(body.image) if body.image else None
    page_text = (body.page_text or "").strip() or None

    le.conv = None
    if body.conversation_id:
        le.conv = await ConversationRepository(db).get(body.conversation_id)
        if le.conv is not None and str(le.conv.user_id) != p.user_id:
            le.conv = None  # not the caller's thread — start a fresh one
    history = await _history(db, str(le.conv.id)) if le.conv is not None else []
    le.context = await retrieve(db, query=body.question, course_id=body.course_id,
                                k=_settings.rag_top_k)
    level = await _class_of(db, p)

    le.system = lesson.system_prompt(language_code=le.code, level=level, pictures=le.pictures)
    le.prompt = lesson.user_prompt(question=body.question, subject=body.subject,
                                   page_text=page_text, has_image=le.image is not None,
                                   history=history, context=le.context)
    # The same question at the same level in the same language is the same
    # lesson, whoever asks: a thousand students asking how to factorise a
    # quadratic are taught (and billed) once. Anything personal — a photo, a
    # selected page, a follow-up — is never cached.
    le.cacheable = le.image is None and page_text is None and not history
    le.payload = {"q": body.question.strip().lower(), "s": (body.subject or "").lower(),
                  "l": le.code, "lvl": level, "pic": le.pictures,
                  "ctx": [c["document_id"] for c in le.context]}
    return le


def _heading(le: _Lesson) -> dict:
    return {"language": le.code, "language_label": le.label, "voice_language": le.voice,
            "grounded": bool(le.context)}


async def _save(db: AsyncSession, p: Principal, body: LessonIn, le: _Lesson,
                script: dict) -> str:
    """Keep the question and what was taught on the conversation; returns its id."""
    conv = le.conv
    if conv is None:
        conv = await ConversationRepository(db).create(
            school_id=le.school_id, user_id=p.user_id,
            title=body.question.strip()[:80], course_id=body.course_id,
        )
    messages = MessageRepository(db)
    await messages.create(school_id=le.school_id, conversation_id=conv.id, role="user",
                          content=body.question)
    await messages.create(
        school_id=le.school_id, conversation_id=conv.id, role="assistant",
        content=f"**{script['title']}**\n\n{lesson.spoken_summary(script, 2000)}",
    )
    return str(conv.id)


@router.post("/lesson", dependencies=[Depends(ratelimit.tutor)])
async def teach(
    body: LessonIn,
    p: Principal = Depends(_tutor),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> dict:
    """A lesson script for the student's question, ready to draw and read aloud."""
    le = await _prepare(body, p, db, provider)

    async def _call(model: str):
        data, _answered = await lesson.structured(provider, system=le.system, prompt=le.prompt,
                                                  image=le.image, max_tokens=MAX_TOKENS)
        tin, tout = ai_context.last_usage()
        return json.dumps(data), tin, tout

    raw = await _run(governor, p, feature=lesson.FEATURE, call=_call,
                     cacheable=le.cacheable, payload=le.payload)
    try:
        data = json.loads(raw)
    except (TypeError, ValueError) as exc:
        raise AppError("The AI teacher could not put a lesson together. Try again.") from exc
    script = lesson.script_out(data if isinstance(data, dict) else {}, pictures=le.pictures,
                               selection=le.image is not None)
    conversation_id = await _save(db, p, body, le, script)
    return {"conversation_id": conversation_id, **_heading(le), **script}


@router.post("/lesson/stream", dependencies=[Depends(ratelimit.tutor)])
async def teach_live(
    body: LessonIn,
    p: Principal = Depends(_tutor),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> StreamingResponse:
    """``/lesson``, a step at a time: the student is taught step one while the
    model is still writing the rest.

    Newline-delimited JSON, one event per line:

    * ``{"type": "lesson", language, language_label, voice_language, grounded}``
    * ``{"type": "title", "title"}`` — as soon as the model has written it
    * ``{"type": "step", "step": {say, ops}}`` — each step, coerced as ``/lesson`` does
    * ``{"type": "done", title, check_question, conversation_id}`` — the end
    * ``{"type": "error", "message"}`` — instead of ``done``; steps already sent stand

    A refusal before anything is written (plan, allowance, no AI) is an ordinary
    error response, as it is for ``/lesson``.
    """
    le = await _prepare(body, p, db, provider)
    errors: list[Exception] = []

    async def _call(model: str):
        try:
            async for piece in lesson.stream(provider, system=le.system, prompt=le.prompt,
                                             image=le.image, max_tokens=MAX_TOKENS):
                yield piece
        except AppError as exc:
            errors.append(exc)
            raise

    async def _fallback():
        if errors:
            raise errors[0]
        raise AppError("The AI teacher is busy right now. Try again in a moment.")

    pieces = governor.stream(
        feature=lesson.FEATURE, school_id=le.school_id, payload=le.payload, call=_call,
        fallback=_fallback, cacheable=le.cacheable, actor_id=p.user_id,
    )
    # Read up to the first piece here, so a refusal is still an HTTP error
    # rather than a stream that opens only to fail.
    try:
        first = await anext(pieces)
    except StopAsyncIteration:
        first = ""

    async def events():
        def line(event: dict) -> bytes:
            return (json.dumps(event, ensure_ascii=False) + "\n").encode()

        yield line({"type": "lesson", **_heading(le)})
        scanner = lesson.StepScanner()
        builder = lesson.ScriptBuilder(pictures=le.pictures, selection=le.image is not None)
        written = [first]

        def found(piece: str):
            for kind, value in scanner.feed(piece):
                if kind == "title":
                    yield line({"type": "title", "title": value})
                elif (step := builder.step(value)) is not None:
                    yield line({"type": "step", "step": step})

        try:
            for out in found(first):
                yield out
            async for piece in pieces:
                written.append(piece)
                for out in found(piece):
                    yield out
            try:
                data = json.loads("".join(written))
            except ValueError:
                data = {}
            data = data if isinstance(data, dict) else {}
            for step in builder.rest(data):
                yield line({"type": "step", "step": step})
            script = builder.script(data)
            conversation_id = await _save(db, p, body, le, script)
        except AppError as exc:
            yield line({"type": "error", "message": exc.message})
            return
        except Exception:  # noqa: BLE001 — the stream is already open: say so, do not 500
            log.exception("lesson stream failed")
            yield line({"type": "error",
                        "message": "The AI teacher stopped part-way. Ask again to carry on."})
            return
        yield line({"type": "done", "title": script["title"],
                    "check_question": script["check_question"],
                    "conversation_id": conversation_id})

    return StreamingResponse(events(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/speech", dependencies=[Depends(ratelimit.speech)])
async def speak(
    body: SpeechIn,
    p: Principal = Depends(_tutor),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> Response:
    """One step's narration as MP3, in the lesson's language."""
    _code, (_label, voice, _rule) = lesson.language(body.language)
    held: list[bytes] = []

    async def _call(model: str):
        audio = await media.speech(provider, _settings, text=body.text, language=voice)
        return _record_media(held, audio)

    await _run(governor, p, feature=media.VOICE_FEATURE, call=_call)
    return Response(content=held[0], media_type="audio/mpeg",
                    headers={"Cache-Control": "private, max-age=86400"})


@router.post("/picture", dependencies=[Depends(ratelimit.picture)])
async def draw_picture(
    body: PictureIn,
    p: Principal = Depends(_tutor),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> dict:
    """The picture a lesson step asked for."""
    if not (await _allowed(db, active_school_id(p))).get("images", True):
        raise media.MediaUnavailable("AI pictures are not included in your school's plan.")
    held: list[str] = []

    async def _call(model: str):
        url = await media.picture(provider, _settings, prompt=body.prompt)
        return _record_media(held, url)

    await _run(governor, p, feature=media.PICTURE_FEATURE, call=_call)
    return {"image": held[0]}

"""/api/content: the content bank, for other Skolar backends.

Called service to service (today: Skolar-Ai's tutor) with the shared
``X-Internal-Token``, never by a browser. Student identity stays with the
caller; the bank keeps no student data.
"""

from __future__ import annotations

import hmac
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app import bank, library
# The session and the configure() hook live in deps: the library routes
# (app/library_api.py) need the same ones. Re-exported, so main.py is unchanged.
from app.deps import configure, get_db as _db  # noqa: F401
from app.settings import get_settings

router = APIRouter(prefix="/api/content", tags=["content bank"])


def _internal(x_internal_token: str | None = Header(default=None)) -> None:
    if not x_internal_token or not hmac.compare_digest(
        x_internal_token.encode(), get_settings().internal_service_token.encode()
    ):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Internal endpoint")


Lang = Field(default="en", pattern=r"^[a-z]{2,3}$")


class ResolveIn(BaseModel):
    board: str = Field(min_length=1, max_length=60)
    class_level: int = Field(ge=1, le=12)
    subject: str = Field(min_length=1, max_length=80)
    chapter: str = Field(min_length=1, max_length=200)


class AskIn(BaseModel):
    chapter: str = Field(min_length=1, max_length=120, description="chapter code from /resolve")
    topic: str | None = Field(default=None, max_length=200, description="topic code or name")
    question: str = Field(min_length=1, max_length=2000)
    lang: str = Lang
    teach: bool = False
    embedding: list[float] | None = Field(default=None, max_length=1536)


class AnswerIn(BaseModel):
    chapter: str = Field(min_length=1, max_length=120)
    topic: str | None = Field(default=None, max_length=200)
    question: str = Field(min_length=1, max_length=2000)
    lang: str = Lang
    chat: str = Field(min_length=1, max_length=4000)
    card: dict[str, Any] | None = None
    embedding: list[float] | None = Field(default=None, max_length=1536)
    model: str | None = Field(default=None, max_length=80)


class PracticeIn(BaseModel):
    chapter: str = Field(min_length=1, max_length=120)
    topic: str = Field(min_length=1, max_length=200)
    difficulty: Literal["easy", "medium", "hard"] = "medium"
    lang: str = Lang
    exclude: list[str] = Field(default_factory=list, max_length=500)


class QuestionIn(BaseModel):
    chapter: str = Field(min_length=1, max_length=120)
    topic: str = Field(min_length=1, max_length=200)
    lang: str = Lang
    question: dict[str, Any]
    model: str | None = Field(default=None, max_length=80)


class FlagIn(BaseModel):
    reason: str | None = Field(default=None, max_length=500)
    role: Literal["student", "teacher", "reviewer"] = "student"


class ResultIn(BaseModel):
    correct: bool


class MatchItem(BaseModel):
    # An opaque token the caller lines its own rows up by. Never a school's
    # primary key: the bank holds no school data and is not about to start
    # learning 127 subject ids per request.
    key: str = Field(min_length=1, max_length=64)
    class_level: int = Field(ge=1, le=12)
    name: str = Field(min_length=1, max_length=120)


class MatchIn(BaseModel):
    board: str = Field(min_length=1, max_length=60)
    lang: str = Lang
    items: list[MatchItem] = Field(min_length=1, max_length=400)


class CodesIn(BaseModel):
    codes: list[str] = Field(min_length=1, max_length=400)


@router.post("/match-subjects", dependencies=[Depends(_internal)])
async def match_subjects(body: MatchIn, db: AsyncSession = Depends(_db)) -> dict:
    """Which bank offering each of a school's free-text subject names is.

    The ERP asks this when a principal opens the mapping screen: a school's
    subject names are its own, and the bank's aliases are the only thing that
    connects them. Suggestions only — the ERP decides what to write.
    """
    return await library.match_subjects(
        db, board=body.board, items=[i.model_dump() for i in body.items], lang=body.lang)


@router.post("/offerings/status", dependencies=[Depends(_internal)])
async def offerings_status(body: CodesIn, db: AsyncSession = Depends(_db)) -> dict:
    """Each offering code as "ok", "empty" or "unknown" — what a write checks against."""
    return {"offerings": await library.offerings_status(db, codes=body.codes)}


@router.post("/resolve", dependencies=[Depends(_internal)])
async def resolve(body: ResolveIn, db: AsyncSession = Depends(_db)) -> dict:
    """The bank chapter (and its topics) for a school's board / class / subject / chapter title."""
    found = await bank.resolve(db, board=body.board, class_level=body.class_level, subject=body.subject,
                               chapter=body.chapter)
    return found or {"offering": None, "chapter": None, "topics": []}


@router.post("/tutor/ask", dependencies=[Depends(_internal)])
async def ask(body: AskIn, db: AsyncSession = Depends(_db)) -> dict:
    return await bank.ask(db, chapter_code=body.chapter, topic=body.topic, question=body.question,
                          lang=body.lang, embedding=body.embedding, teach=body.teach)


@router.post("/tutor/answers", dependencies=[Depends(_internal)])
async def save_answer(body: AnswerIn, db: AsyncSession = Depends(_db)) -> dict:
    return await bank.save_answer(db, chapter_code=body.chapter, topic=body.topic, question=body.question,
                                  lang=body.lang, chat=body.chat, card=body.card, embedding=body.embedding,
                                  model=body.model)


@router.post("/tutor/practice", dependencies=[Depends(_internal)])
async def practice(body: PracticeIn, db: AsyncSession = Depends(_db)) -> dict:
    return await bank.practice(db, chapter_code=body.chapter, topic=body.topic, difficulty=body.difficulty,
                               lang=body.lang, exclude=body.exclude)


@router.post("/tutor/questions", dependencies=[Depends(_internal)])
async def save_question(body: QuestionIn, db: AsyncSession = Depends(_db)) -> dict:
    return await bank.save_question(db, chapter_code=body.chapter, topic=body.topic, lang=body.lang,
                                    q=body.question, model=body.model)


class ConfirmIn(BaseModel):
    question: str = Field(min_length=1, max_length=2000)


@router.post("/items/{item_id}/confirm", dependencies=[Depends(_internal)])
async def confirm(item_id: uuid.UUID, body: ConfirmIn, db: AsyncSession = Depends(_db)) -> dict:
    """The caller checked that a candidate answers this doubt (see /tutor/ask's needs_check)."""
    if not await bank.confirm(db, item_id=item_id, question=body.question):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="No such answered doubt")
    return {"confirmed": True}


@router.post("/items/{item_id}/flag", dependencies=[Depends(_internal)])
async def flag(item_id: uuid.UUID, body: FlagIn, db: AsyncSession = Depends(_db)) -> dict:
    if not await bank.flag(db, item_id=item_id, reason=body.reason, role=body.role):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="No such item")
    return {"flagged": True}


@router.post("/items/{item_id}/result", dependencies=[Depends(_internal)])
async def result(item_id: uuid.UUID, body: ResultIn, db: AsyncSession = Depends(_db)) -> dict:
    await bank.result(db, item_id=item_id, correct=body.correct)
    return {"ok": True}


@router.get("/status", dependencies=[Depends(_internal)])
async def bank_status(db: AsyncSession = Depends(_db)) -> dict:
    """Item counts per chapter, kind and status."""
    return {"items": await bank.status(db)}

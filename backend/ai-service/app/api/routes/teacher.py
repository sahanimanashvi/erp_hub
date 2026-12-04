"""The teacher's AI tools: quiz and assignment drafts from their own notes.

POST /api/ai/teacher/generate — returns a draft to read and edit. Saving it (as
an online quiz, or as homework sent to the class) is the ERP's job, behind its
own permission and class-scope checks; this route writes nothing but the
usage ledger.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from skolar_common.exceptions import AppError, TooManyRequestsError
from skolar_common.rbac import Permission, Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app import ai_context
from app.api import ratelimit
from app.api.deps import active_school_id, get_governor, get_provider, get_tenant_db, require
from app.governor import Governor
from app.llm import LLMProvider
from app.rag import grounding
from app.teacher_ai import (
    DIFFICULTIES,
    KINDS,
    QUESTION_TYPES,
    GenerationError,
    TeachingRequest,
    as_homework,
    generate,
)

router = APIRouter(prefix="/api/ai/teacher", tags=["teacher-ai"])

# Writing a class's quiz or homework is a teacher's act — the same permission
# that lets them set one in the ERP.
_author = require(Permission.LMS_MANAGE)


class GenerateIn(BaseModel):
    kind: str = Field(pattern="^(" + "|".join(KINDS) + ")$")
    topic: str = Field(min_length=2, max_length=300)
    class_name: str = Field(default="the class", max_length=120)
    subject: str = Field(default="", max_length=120)
    section_id: str | None = None
    subject_id: str | None = None
    material_ids: list[str] = Field(default_factory=list, max_length=20)
    num_questions: int = Field(default=10, ge=1, le=30)
    difficulty: str = Field(default="mixed", pattern="^(" + "|".join(DIFFICULTIES) + ")$")
    question_type: str = Field(default="mixed", pattern="^(" + "|".join(QUESTION_TYPES) + ")$")
    total_marks: int | None = Field(default=None, ge=1, le=500)
    language: str = Field(default="English", max_length=40)
    instructions: str | None = Field(default=None, max_length=1500)


class SourceOut(BaseModel):
    title: str
    document_id: str


class GenerateOut(BaseModel):
    kind: str
    draft: dict
    # Assignment only: the draft already split into what the class reads and
    # the teacher-only marking guide the AI marker checks against.
    description: str | None = None
    marking_guide: str | None = None
    sources: list[SourceOut]
    model: str


@router.post("/generate", response_model=GenerateOut, dependencies=[Depends(ratelimit.tools)])
async def generate_draft(
    body: GenerateIn,
    principal: Principal = Depends(_author),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> GenerateOut:
    school_id = active_school_id(principal)
    excerpts = await grounding(
        db, query=body.topic, k=6, section_id=body.section_id,
        subject_id=body.subject_id, material_ids=body.material_ids or None,
    )
    req = TeachingRequest(
        kind=body.kind, class_name=body.class_name, subject=body.subject or "the subject",
        topic=body.topic, num_questions=body.num_questions, difficulty=body.difficulty,
        question_type=body.question_type, total_marks=body.total_marks,
        language=body.language, instructions=body.instructions, excerpts=excerpts,
    )

    drafts: list[dict] = []
    failure: list[BaseException] = []

    async def _call(model: str):
        try:
            drafts.append(await generate(provider, req, model=None if model == "auto" else model))
        except BaseException as exc:
            failure.append(exc)
            raise
        tin, tout = ai_context.last_usage()
        return drafts[-1]["title"], tin, tout

    async def _fallback() -> str:
        if failure:
            raise failure[0]
        raise TooManyRequestsError(
            "This school's AI budget for the month is used up, so drafts are paused.")

    try:
        _, decision = await governor.run(
            feature=f"teacher.{body.kind}", school_id=school_id,
            # Grounded in this school's own notes, so never shared through the
            # cross-school cache.
            payload={}, call=_call, fallback=_fallback, cacheable=False,
            actor_id=principal.user_id,
        )
    except GenerationError as exc:
        raise AppError(str(exc)) from exc
    # AiRefused (the plan said no) is an AppError carrying its own 403/429 and
    # message, so it answers the teacher as it stands.

    draft = drafts[0]
    description = marking_guide = None
    if body.kind == "assignment":
        description, marking_guide = as_homework(draft)
    seen: dict[str, SourceOut] = {}
    for e in excerpts:
        seen.setdefault(e["document_id"], SourceOut(title=e["title"], document_id=e["document_id"]))
    return GenerateOut(kind=body.kind, draft=draft, description=description,
                       marking_guide=marking_guide, sources=list(seen.values()),
                       model=decision.model)

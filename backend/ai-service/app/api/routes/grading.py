"""AI marking of homework submissions — OCR + a mark, for the ERP to record."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from skolar_common.exceptions import AppError
from skolar_common.logging import get_logger
from skolar_common.rbac import Permission, Principal

from app import ai_context
from app.api import ratelimit
from app.api.deps import active_school_id, bind_caller, get_governor, get_provider, require
from app.governor import Governor
from app.grading import GradeResult
from app.grading import grade as run_grade
from app.grading import grade_openai as run_grade_openai
from app.llm import LLMProvider, anthropic_client, openai_client
from app.settings import get_settings

router = APIRouter(prefix="/api/ai", tags=["grading"])
log = get_logger("ai.grading.route")

# Marking is a teacher's act, so it sits behind the same permission that lets a
# teacher review submissions — not the student-facing tutor permission.
_grade = require(Permission.AI_REPORTS)
_settings = get_settings()


class QuestionIn(BaseModel):
    id: str
    text: str = ""
    marks: int = 1
    # The teacher's expected answer for this question (never shown to the student).
    answer: str = ""
    options: list[str] = Field(default_factory=list)


class TaskIn(BaseModel):
    title: str = ""
    description: str = ""
    subject: str | None = None
    max_marks: int | None = None
    # The teacher's own answer key (never shown to the student).
    marking_guide: str = ""
    # Set question by question: each is marked on its own.
    questions: list[QuestionIn] = Field(default_factory=list)


class AttachmentIn(BaseModel):
    name: str = ""
    type: str = ""
    # A data: URI. The bytes travel with the request, so nothing is fetched.
    url: str = ""


class AnswerIn(BaseModel):
    question_id: str
    text: str = ""
    attachments: list[AttachmentIn] = Field(default_factory=list)


class SubmissionIn(BaseModel):
    content: str = ""
    attachments: list[AttachmentIn] = Field(default_factory=list)
    # One per question, for a task set question by question.
    answers: list[AnswerIn] = Field(default_factory=list)


class QuestionMarkOut(BaseModel):
    question_id: str
    marks: float
    max_marks: float
    feedback: str
    answered: bool


class GradeRequest(BaseModel):
    task: TaskIn
    submission: SubmissionIn


class GradeOut(BaseModel):
    readable: bool
    marks: float
    max_marks: float
    confidence: str
    feedback: str
    summary_for_teacher: str
    model: str
    # Question by question; empty for a task marked as one piece of work.
    questions: list[QuestionMarkOut] = Field(default_factory=list)


@router.post("/grade-homework", response_model=GradeOut,
             dependencies=[Depends(ratelimit.grading)])
async def grade_homework(
    body: GradeRequest,
    principal: Principal = Depends(_grade),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> GradeOut:
    """Read a submission and mark it out of the task's maximum.

    Runs on whichever live provider is configured — OpenAI, Gemini, the central
    AI gateway or Claude, all of which read a photographed page directly. Fails
    loudly when none is: the mock provider can hold a conversation, but it
    cannot read a photograph of a page, and a made-up mark on a student's record
    is worse than an ungraded one.

    Goes through the governor like every other AI call, so marking lands in the
    usage ledger. It did not: the most expensive call this service makes — a
    vision read of every page a class hands in — was the one that wrote no row.
    """
    task = body.task.model_dump()
    submission = body.submission.model_dump()

    claude = anthropic_client(provider)
    compat = openai_client(provider)
    if claude is None and compat is None:
        raise AppError(
            "AI marking needs a live AI provider — this deployment is running "
            f"'{getattr(provider, 'name', 'unknown')}', which cannot read submitted files. "
            "Set OPENAI_API_KEY or GEMINI_API_KEY, or connect the AI gateway."
        )

    bind_caller(principal)
    marked: list[GradeResult] = []
    failure: list[BaseException] = []

    async def _call(model: str):
        try:
            if claude is not None:
                result = await run_grade(_settings, claude, task=task, submission=submission)
            else:
                result = await run_grade_openai(compat, task=task, submission=submission)
        except BaseException as exc:
            failure.append(exc)
            raise
        marked.append(result)
        tin, tout = ai_context.last_usage()
        return result.feedback, tin, tout

    async def _fallback() -> str:
        # There is no offline way to mark work. Surface the real cause to the
        # ERP, which records it on the submission for the teacher to re-run.
        if failure:
            raise failure[0]
        raise AppError("This school's AI budget for the month is used up, so marking is paused.")

    await governor.run(
        feature="grading",
        school_id=active_school_id(principal),
        # A mark is about one student's work: never cached, never shared.
        payload={}, call=_call, fallback=_fallback, cacheable=False,
        actor_id=principal.user_id,
    )
    result = marked[0]
    log.info("submission_graded", extra={
        "readable": result.readable, "confidence": result.confidence, "model": result.model,
    })
    return GradeOut(**result.__dict__)

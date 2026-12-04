"""AI Tutor — grounded Q&A over course material, with persisted conversations."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from skolar_common.exceptions import NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import ratelimit
from app.api.deps import (
    active_school_id, get_governor, get_provider, get_tenant_db, require,
)
from app.governor import Governor
from app.api.serialize import orm_to_dict as _ser
from app.llm import LLMProvider
from app.models import AiMessage
from app.rag import retrieve
from app.repositories import ConversationRepository, MessageRepository
from app.schemas import (
    ConversationOut,
    MessageOut,
    TutorAnswer,
    TutorAsk,
)
from app.settings import get_settings

router = APIRouter(prefix="/api/ai", tags=["tutor"])

_tutor = require(Permission.AI_TUTOR)
_settings = get_settings()


@router.post("/tutor/ask", response_model=TutorAnswer, dependencies=[Depends(ratelimit.tutor)])
async def ask(
    body: TutorAsk,
    principal: Principal = Depends(_tutor),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> TutorAnswer:
    school_id = active_school_id(principal)

    # 1) Retrieve grounding context from the tenant's knowledge corpus (RLS-scoped).
    context = await retrieve(
        db, query=body.question, course_id=body.course_id, k=_settings.rag_top_k
    )

    # 2) Generate an answer, through the governor: cache -> budget -> route -> record.
    #    The cache key is the question plus the retrieved curriculum context, and
    #    deliberately not the student or school — the same syllabus question from
    #    a thousand students is answered (and paid for) once. Nothing
    #    student-specific is in the key, so nothing student-specific is shared.
    async def _call(model: str):
        text = await provider.tutor_answer(question=body.question, context=context)
        # Real counts from the provider's response — the ledger must price what
        # was actually billed, not an estimate. Offline providers report (0, 0).
        tin, tout = getattr(provider, "last_usage", (0, 0))
        return text, tin, tout

    async def _fallback():
        return await provider.tutor_answer(question=body.question, context=context)

    answer, decision = await governor.run(
        feature="tutor_answer",
        school_id=str(school_id),
        payload={"q": body.question.strip().lower(),
                 "ctx": [c["document_id"] for c in context]},
        call=_call,
        fallback=_fallback,
        actor_id=principal.user_id,
    )

    # 3) De-duplicate sources by document.
    seen: dict[str, dict] = {}
    for c in context:
        seen.setdefault(c["document_id"], {"title": c["title"], "document_id": c["document_id"]})
    sources = list(seen.values())

    # 4) Persist the conversation + turns.
    conv_repo = ConversationRepository(db)
    conv = None
    if body.conversation_id:
        conv = await conv_repo.get(body.conversation_id)
        if conv is not None and str(conv.user_id) != principal.user_id:
            conv = None  # not the caller's thread — start a fresh one
    if conv is None:
        title = body.question.strip()[:80]
        conv = await conv_repo.create(
            school_id=school_id, user_id=principal.user_id,
            title=title, course_id=body.course_id,
        )

    msg_repo = MessageRepository(db)
    await msg_repo.create(
        school_id=school_id, conversation_id=conv.id, role="user", content=body.question,
    )
    await msg_repo.create(
        school_id=school_id, conversation_id=conv.id, role="assistant",
        content=answer, sources=sources or None,
    )

    return TutorAnswer(
        conversation_id=str(conv.id),
        answer=answer,
        sources=sources,
        grounded=bool(context),
    )


@router.get("/tutor/conversations", response_model=Page[ConversationOut])
async def my_conversations(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_tutor),
    db: AsyncSession = Depends(get_tenant_db),
) -> Page[ConversationOut]:
    rows, total = await ConversationRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, user_id=principal.user_id
    )
    return Page.create(
        [ConversationOut.model_validate(_ser(r)) for r in rows], total=total, params=pg
    )


@router.get("/tutor/conversations/{conversation_id}", response_model=Page[MessageOut])
async def conversation_messages(
    conversation_id: str,
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_tutor),
    db: AsyncSession = Depends(get_tenant_db),
) -> Page[MessageOut]:
    conv = await ConversationRepository(db).get(conversation_id)
    if conv is None or str(conv.user_id) != principal.user_id:
        raise NotFoundError("Conversation not found")
    rows, total = await MessageRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset,
        order_by=AiMessage.created_at, conversation_id=conversation_id,
    )
    return Page.create(
        [MessageOut.model_validate(_ser(r)) for r in rows], total=total, params=pg
    )

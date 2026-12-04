"""Portal-aware agentic assistant endpoint.

POST /api/ai/assistant/ask — any logged-in user asks their portal's chatbot.
POST /api/ai/assistant/lead — they hit the trial wall and want to carry on.

The loop runs on the configured provider's own tool-calling loop
(``app.provider_assistant``) — or on the Claude Code harness
(``app.portal_agent``) when AI_ASSISTANT_ENGINE=claude-agent-sdk — and the tools
are read-only ERP lookups (``app/assistant.py``) that fetch the caller's OWN
data, scoped by their token + RLS. Conversation history is persisted so the
widget keeps context across turns.

There is deliberately no offline fallback. This used to drop to a mock provider
whenever no key was configured, which answered "how many students do we have"
with a paragraph about revising course material and a note about demo mode — a
wrong answer dressed as a real one. When the assistant cannot run, it now says
that, in one sentence, and the question goes unanswered rather than misanswered.

Four chats per person per portal, then the upgrade prompt (``app.trial``). The
claim is taken BEFORE the model runs, because the whole point is not to pay for
the fifth question — a check that happened afterwards would have already spent
the money it exists to save.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from skolar_common.ratelimit import RateLimiter
from skolar_common.rbac import Principal, Role
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import ai_context, portal_agent, provider_assistant, school_policy, trial
from app.api import ratelimit
from app.api.deps import (
    active_school_id,
    current_principal,
    get_governor,
    get_provider,
    get_tenant_db,
)
from app.assistant import PERSONAS
from app.governor import Governor
from app.llm import AiRefused, LLMProvider
from app.models import AiMessage, AiUpgradeLead
from app.repositories import ConversationRepository, MessageRepository
from app.schemas import (
    AssistantAnswer,
    AssistantAsk,
    LeadAck,
    TrialQuota,
    UpgradeLeadIn,
)
from app.settings import get_settings

router = APIRouter(prefix="/api/ai", tags=["assistant"])
_settings = get_settings()


# The personas each role may ask as. The persona picks the tool set, and most
# tools read the school's records with no role check of their own (only
# post_announcement checks a permission), so the persona was the access
# decision, and it came from the request body: a parent or a student who sent
# "principal" was given class rosters, fee defaulters, staff attendance and
# leave, and "platform" read the platform's admin activity log. Now the role
# decides; a persona the role may not use falls back to the role's own.
_ROLE_PERSONAS: dict[Role, tuple[str, ...]] = {
    Role.SUPERADMIN: ("admin", "platform", "principal", "teacher", "parent", "student"),
    Role.PRINCIPAL: ("principal", "admin"),
    # Every employee asks as the staff portal does.
    Role.TEACHER: ("teacher",),
    Role.ACCOUNTANT: ("teacher",),
    Role.HR: ("teacher",),
    Role.STAFF: ("teacher",),
    Role.PARENT: ("parent",),
    Role.STUDENT: ("student",),
}


def persona_for(principal: Principal, requested: str | None) -> str:
    """The persona this caller gets: the one asked for if their role may use
    it, else their role's own (anyone else: student, the narrowest)."""
    allowed = _ROLE_PERSONAS.get(principal.role, ("student",))
    return requested if requested in allowed and requested in PERSONAS else allowed[0]


def _identity(request: Request, principal: Principal) -> trial.Identity:
    return trial.identity_of(
        request, principal,
        secret=_settings.jwt_secret_key, algorithm=_settings.jwt_algorithm,
    )


@router.post("/assistant/ask", response_model=AssistantAnswer,
             dependencies=[Depends(ratelimit.assistant)])
async def ask(
    body: AssistantAsk,
    request: Request,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
    governor: Governor = Depends(get_governor),
    provider: LLMProvider = Depends(get_provider),
) -> AssistantAnswer:
    persona = persona_for(principal, body.persona)
    use_sdk = _settings.ai_assistant_engine == "claude-agent-sdk"
    # A super admin with no school selected is the platform operator, and that is
    # the portal's DEFAULT state. Refusing them ("No active school context") made
    # the assistant answer nothing at all on the one console whose questions are
    # platform-wide, so they get the platform persona and platform-wide tools.
    platform_scope = principal.is_superadmin and principal.school_id is None
    school_id = None
    if platform_scope:
        persona = "platform"
    else:
        school_id = active_school_id(principal)
    conv_repo = ConversationRepository(db)
    msg_repo = MessageRepository(db)

    # Resume the caller's own thread and load recent context.
    conv = None
    history: list[dict] = []
    # Platform-scope threads are not persisted (see below), so their id is a
    # sentinel rather than a row — looking it up would raise on a bad uuid.
    if body.conversation_id and not platform_scope:
        conv = await conv_repo.get(body.conversation_id)
        if conv is not None and str(conv.user_id) != str(principal.user_id):
            conv = None  # not the caller's thread
        elif conv is not None:
            msgs = (await db.execute(
                select(AiMessage).where(AiMessage.conversation_id == conv.id)
                .order_by(AiMessage.created_at).limit(20)
            )).scalars().all()
            history = [{"role": m.role, "content": m.content} for m in msgs]

    # --- the trial gate, before anything is paid for --------------------------
    who = _identity(request, principal)
    # The plan decides the trial: a school whose plan includes AI has none.
    policy = None if platform_scope else await school_policy.load(db, school_id)
    free_chats = 0 if platform_scope else school_policy.trial_limit(
        policy, _settings.free_chats_for(school_id))
    # The platform operator has no school and no trial row to spend.
    if platform_scope:
        granted, quota = True, trial.TrialState(used=0, limit=0)
    else:
        granted, quota = await trial.claim(
            db, school_id=school_id, identity=who.key, persona=persona,
            limit=free_chats, email=who.email,
        )
    if not granted:
        # The refusal is persisted like any other turn. A person who reopens the
        # widget should see why it stopped, not an empty thread that looks broken.
        answer = trial.locked_message(persona, free_chats)
        conv = conv or await conv_repo.create(
            school_id=school_id, user_id=principal.user_id,
            title=body.question.strip()[:80], course_id=None,
        )
        await msg_repo.create(school_id=school_id, conversation_id=conv.id,
                              role="user", content=body.question)
        await msg_repo.create(school_id=school_id, conversation_id=conv.id,
                              role="assistant", content=answer)
        return AssistantAnswer(conversation_id=str(conv.id), answer=answer,
                               quota=quota.as_dict())

    # The agent runs INSIDE the governor, so the assistant finally lands in
    # ai_usage like every other AI feature. It was the one surface that did not:
    # the most-used path in the product wrote no row, which is why a year of cost
    # reports read zero and nobody could say what a chat cost.
    failure: list[BaseException] = []

    async def _call(model: str):
        try:
            if not use_sdk:
                answer = await provider_assistant.ask(
                    provider=provider, persona=persona, question=body.question,
                    history=history, db=db, principal=principal,
                )
                tin, tout = ai_context.last_usage()
                return answer, tin, tout
            answer, usage = await portal_agent.ask(
                persona=persona,
                question=body.question,
                history=history,
                db=db,
                principal=principal,
                model=model,
            )
        except Exception as exc:
            # Kept so the fallback can name the real cause, then re-raised so the
            # governor still sees a failed call and degrades rather than
            # recording an error message as a successful, billable answer.
            failure.append(exc)
            raise
        return answer, usage.tokens_in, usage.tokens_out, usage.cost_micros

    async def _fallback() -> str:
        if failure:
            # friendly_error names the actual cause (no CLI, not signed in, out
            # of credits) so an operator can act on what a user reports.
            return portal_agent.friendly_error(failure[0])
        return (
            "This school's AI budget for the month has been used up, so the "
            "assistant is paused until it renews. Your administrator can raise "
            "the limit."
        )

    try:
        answer, decision = await governor.run(
            feature=f"assistant:{persona}",
            school_id=school_id,
            # Not cacheable, and this is not a tuning choice. The governor's cache key
            # is deliberately shared ACROSS schools (see governor.cache_key), which is
            # safe only for curriculum-level content. These answers are read out of
            # the caller's own records, so caching one would serve a school its
            # neighbour's attendance.
            payload={"q": body.question, "persona": persona},
            call=_call,
            fallback=_fallback,
            cacheable=False,
            # The PERSON, not the shared portal login — so cost per user is a query.
            actor_id=who.key,
            # Under the Claude Agent SDK the assistant does not run on app.llm, so it
            # names its own model rather than taking the one the governor routes to.
            model_override=_settings.ai_model if use_sdk else None,
        )
    except AiRefused as exc:
        # The plan said no (feature not included, AI off, allowance used). That
        # is an answer the person should read in the chat, and it cost nothing,
        # so the trial credit goes back below.
        answer = str(exc)
        decision = None

    if (decision is None or decision.degraded) and not platform_scope:
        # No answer was produced — a provider outage or an exhausted budget. The
        # credit is given back: the claim is taken up front, which is the only
        # order that avoids paying for the fifth question, and this is the other
        # half of that bargain.
        await trial.refund(db, school_id=school_id, identity=who.key, persona=persona)
        quota = await trial.state(
            db, school_id=school_id, identity=who.key, persona=persona, limit=free_chats,
        )

    # Conversations are tenant rows (they carry school_id and RLS applies), so a
    # platform-scope thread has no school to belong to. Answer without persisting
    # rather than inventing a tenant to file it under; the widget keeps the turn
    # in the page either way, and it re-establishes a thread id per answer.
    if platform_scope:
        return AssistantAnswer(conversation_id=body.conversation_id or "platform", answer=answer)

    if conv is None:
        conv = await conv_repo.create(
            school_id=school_id, user_id=principal.user_id,
            title=body.question.strip()[:80], course_id=None,
        )
    await msg_repo.create(school_id=school_id, conversation_id=conv.id,
                          role="user", content=body.question)
    await msg_repo.create(school_id=school_id, conversation_id=conv.id,
                          role="assistant", content=answer)

    return AssistantAnswer(conversation_id=str(conv.id), answer=answer, quota=quota.as_dict())


@router.get("/assistant/quota", response_model=TrialQuota)
async def quota(
    request: Request,
    persona: str = "student",
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """What's left, without spending one.

    The widget calls this when it opens, so the counter is on screen before the
    first question rather than appearing only after an answer comes back.
    """
    persona = persona_for(principal, persona)
    who = _identity(request, principal)
    school_id = active_school_id(principal)
    limit = school_policy.trial_limit(await school_policy.load(db, school_id),
                                      _settings.free_chats_for(school_id))
    state = await trial.state(db, school_id=school_id, identity=who.key,
                              persona=persona, limit=limit)
    return state.as_dict()


@router.get("/policy")
async def ai_policy(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
) -> dict:
    """What AI this school has: whether it is on, which features, the trial.

    For the portals' own screens — so a teacher sees "not in your plan" on the
    page rather than after pressing Generate.
    """
    school_id = active_school_id(principal)
    policy = await school_policy.load(db, school_id)
    return {
        "live": bool(getattr(provider, "live", False)),
        "provider": getattr(provider, "name", None),
        "configured": policy is not None,
        **school_policy.summary(policy),
        "plan": (policy or {}).get("plan"),
        "trial_chats": school_policy.trial_limit(policy, _settings.free_chats_for(school_id)),
        "monthly_tokens": int((policy or {}).get("monthly_tokens") or 0),
    }


# Any signed-in caller can leave a lead (see lead()), so nothing stopped a loop
# from filling the sales list with junk. Counted by address, not by user: on
# the demo every visitor shares one seeded account. Ten an hour is more than a
# paywall ever produces from one place.
_lead_limit = RateLimiter(
    times=10,
    seconds=3600,
    scope="ai_lead",
    message="You've sent this several times already. We'll be in touch; try again later if you need to.",
)


@router.post("/assistant/lead", response_model=LeadAck, dependencies=[Depends(_lead_limit)])
async def lead(
    body: UpgradeLeadIn,
    request: Request,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
) -> LeadAck:
    """Record a Book-a-demo / Get-Plus request from the paywall.

    Open to any signed-in caller by design: the people who press this button are
    precisely the ones with no entitlement left, so a permission check would
    refuse every lead the feature exists to collect.
    """
    who = _identity(request, principal)
    persona = persona_for(principal, body.persona)
    db.add(AiUpgradeLead(
        school_id=active_school_id(principal),
        identity=who.key,
        persona=persona,
        intent=body.intent,
        name=body.name.strip(),
        phone=body.phone.strip(),
        email=(body.email or who.email or "").strip() or None,
        school_name=(body.school_name or "").strip() or None,
        note=(body.note or "").strip() or None,
    ))
    await db.flush()
    return LeadAck(message="Thanks — we'll be in touch shortly.")

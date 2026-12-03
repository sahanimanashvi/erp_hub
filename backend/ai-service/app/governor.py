"""The AI governor — one place every AI request passes through.

The AI Opportunity Review, §9:

    One central gateway for all AI requests — handles routing, caching,
    per-school budget limits and logging, instead of every module calling out
    on its own.

and §1, which is why it matters:

    At Rs. 49 per student per year, every AI query costs real money to run, so
    how much we spend on inference basically decides what's affordable.

A policy gate, then four levers, in the order they apply to a request:

0. POLICY — features on the published won't-build list (§8) are refused here,
   before a cache lookup or a prompt exists. See app/boundaries.py.

1. CACHE (Redis, shared across replicas) — identical prompts never pay twice.
   The report calls this out as where the margin comes from: a syllabus repeats
   every year, so the same question arrives from thousands of students.
2. BUDGET — a school past its monthly ceiling degrades to the offline provider
   rather than failing. A cost overrun must never take a feature down in the
   middle of a lesson; it should quietly get cheaper.
3. ROUTE — mechanical work goes to the small model, writing to the large one.
4. RECORD — every call lands in ``ai_usage`` so cost per feature, per school,
   per student is a query rather than an estimate. A refused call and a failed
   one are rows too (``status`` 'refused' / 'error'); only 'ok' rows are spend.
   Without the refusal row, "AI stopped working for this school" is answerable
   only from a log, and the refusals a school server decides itself — plan,
   allowance, boundary — never reach the gateway that would record them.

Cost is only ever computed from an operator-configured price table
(``AI_PRICE_TABLE``). With no rates configured, cost is recorded as 0 and the
usage endpoint reports prices as unconfigured — the system will not invent a
number, because a wrong cost figure is worse than an admitted unknown when it is
the input to a pricing decision.
"""

from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass, field

from app import ai_context, boundaries
from app.llm import AiRefused
from app.models import EXTERNAL_PROVIDER

log = logging.getLogger("skolar.ai.governor")

# Work that is mechanical enough for the small model. Anything absent from this
# set routes to the large model — new features default to quality, not to cheap.
_SMALL_MODEL_FEATURES = {
    "narrate_risk",       # one-line reason for an at-risk flag
    "alert_digest",       # batching/prioritising notifications
    "enquiry_sort",       # admission-enquiry triage
    "mistake_cluster",    # grouping wrong answers by cause
    "extract_fields",     # OCR field extraction
}


@dataclass(frozen=True)
class Price:
    """Per-million-token rates, in the platform's minor currency unit."""

    input_per_m: float
    output_per_m: float


def parse_price_table(raw: str) -> dict[str, Price]:
    """"model:in:out,model:in:out" -> {model: Price}. Malformed entries are skipped."""
    table: dict[str, Price] = {}
    for entry in (raw or "").split(","):
        entry = entry.strip()
        if not entry:
            continue
        parts = entry.split(":")
        if len(parts) != 3:
            log.warning("ignoring malformed price entry %r", entry)
            continue
        model, pin, pout = parts
        try:
            table[model.strip()] = Price(float(pin), float(pout))
        except ValueError:
            log.warning("ignoring non-numeric price entry %r", entry)
    return table


@dataclass
class Decision:
    """What the governor decided, and why — returned alongside the result."""

    model: str
    cached: bool = False
    degraded: bool = False
    reason: str = ""
    tokens_in: int = 0
    tokens_out: int = 0
    cost_micros: int = 0
    # ok | refused | error — the ledger's status for this call. A refusal is
    # recorded like any other call, because "why did AI stop for this school"
    # has to be answerable from the ledger rather than from a log.
    status: str = "ok"
    error: str | None = None
    extra: dict = field(default_factory=dict)


def cache_key(feature: str, model: str, payload: dict) -> str:
    """Stable key over the request's semantic content.

    Deliberately excludes school_id: two schools asking the identical syllabus
    question should share one cached answer — that sharing is the entire point at
    this price point. It follows that nothing student-specific may be cached, so
    callers must pass only curriculum-level content for cacheable features.
    """
    blob = json.dumps({"f": feature, "m": model, "p": payload}, sort_keys=True, default=str)
    return "ai:cache:" + hashlib.sha256(blob.encode()).hexdigest()


def pick_model(feature: str, *, large: str, small: str) -> str:
    return small if feature in _SMALL_MODEL_FEATURES else large


def estimate_cost_micros(model: str, tokens_in: int, tokens_out: int,
                         prices: dict[str, Price]) -> int:
    """Cost in millionths of a currency unit. 0 when the model has no configured rate."""
    p = prices.get(model)
    if p is None:
        return 0
    units = (tokens_in / 1_000_000.0) * p.input_per_m + (tokens_out / 1_000_000.0) * p.output_per_m
    return int(round(units * 1_000_000))


class Governor:
    """Wraps a provider with cache -> budget -> route -> record.

    ``redis`` and ``record`` are injected so this stays unit-testable and does not
    reach for global state; ``record`` is an async callable persisting one usage
    row. Both are optional: with neither, the governor still routes and reports,
    which is what local runs need.
    """

    def __init__(self, *, settings, redis=None, record=None, spend_fn=None,
                 large_model: str | None = None, small_model: str | None = None,
                 policy_fn=None) -> None:
        self._s = settings
        self._redis = redis
        self._record = record
        self._spend_fn = spend_fn
        # async (school_id, feature, actor_id) -> (status, code, message) | None:
        # the school's AI policy from the control plane (app.school_policy).
        self._policy_fn = policy_fn
        self._prices = parse_price_table(getattr(settings, "ai_price_table", ""))
        # Routing must name the models the ACTIVE provider will really call. The
        # settings default to Claude names; with an OpenAI key configured the
        # request goes to gpt-*, and recording it as Claude would put the wrong
        # model in the ledger and price it from the wrong row.
        self._large = large_model or settings.ai_model
        self._small = small_model or settings.ai_model_small

    @property
    def prices_configured(self) -> bool:
        return bool(self._prices)

    async def _cached_get(self, key: str) -> str | None:
        if self._redis is None:
            return None
        try:
            return await self._redis.get(key)
        except Exception as exc:  # noqa: BLE001 — cache must never break a request
            log.warning("cache read failed: %s", exc)
            return None

    async def _cached_set(self, key: str, value: str) -> None:
        if self._redis is None:
            return
        try:
            await self._redis.set(key, value, ex=int(self._s.ai_cache_ttl_seconds))
        except Exception as exc:  # noqa: BLE001
            log.warning("cache write failed: %s", exc)

    async def spent_this_month(self, school_id: str, *, spend_fn=None) -> int:
        """Micros spent by this school in the current calendar month."""
        if spend_fn is None:
            return 0
        try:
            return int(await spend_fn(school_id))
        except Exception as exc:  # noqa: BLE001 — never fail a request on accounting
            log.warning("budget lookup failed, assuming 0: %s", exc)
            return 0

    async def over_budget(self, school_id: str, *, spend_fn=None) -> bool:
        cap = float(getattr(self._s, "ai_monthly_budget_per_school", 0) or 0)
        if cap <= 0:
            return False
        spent = await self.spent_this_month(school_id, spend_fn=spend_fn)
        return spent >= int(cap * 1_000_000)

    async def _refuse(self, feature: str, school_id: str, actor_id: str | None,
                      *, code: str, message: str) -> None:
        """Record a refusal, then let the caller raise it.

        A refusal the school server decides itself — a group the plan leaves out,
        an allowance spent, a feature on the won't-build list — never reaches the
        gateway, so this is the only place it can be written down. Without the row
        "AI stopped working for this school" is answerable only from a log, which
        is not a thing an operator can query (spec §2.1, §9).
        """
        await self._persist(
            feature, school_id,
            Decision(model="-", status="refused", error=f"{code}: {message}",
                     reason=message),
            actor_id,
        )

    async def run(
        self,
        *,
        feature: str,
        school_id: str,
        payload: dict,
        call,           # async (model) -> (text, tokens_in, tokens_out[, cost_micros])
        fallback,       # async () -> text, the offline provider
        cacheable: bool = True,
        actor_id: str | None = None,
        spend_fn=None,
        model_override: str | None = None,
    ) -> tuple[str, Decision]:
        """Run one AI request through policy -> cache -> budget -> route -> record.

        ``model_override`` is for a feature that does not run on the shared
        provider at all. The portal assistant is one: it drives the Claude Agent
        SDK directly, so the gpt-* name this governor would route to — correct
        for every feature that goes through ``app.llm`` — would be both the wrong
        model to call and the wrong row to price it from. Such a caller names its
        own model and still gets the cache, budget and ledger.
        """
        # Policy first, before cache and before any prompt is built. A prohibited
        # feature must not be servable even from a previously cached answer, and
        # must not appear in the usage ledger as though it were a normal call.
        try:
            boundaries.check(feature)
        except boundaries.ProhibitedFeatureError as exc:
            await self._refuse(feature, school_id, actor_id,
                               code="ai_prohibited", message=str(exc))
            raise
        # Then the school's plan: a feature it does not include, AI switched
        # off, or an allowance used up is refused before anything is built.
        if self._policy_fn is not None:
            no = await self._policy_fn(school_id, feature, actor_id)
            if no:
                await self._refuse(feature, school_id, actor_id,
                                   code=no[1], message=no[2])
                raise AiRefused(no[2], status=no[0], code=no[1])

        model = model_override or pick_model(feature, large=self._large, small=self._small)
        key = cache_key(feature, model, payload) if cacheable else None

        if key:
            hit = await self._cached_get(key)
            if hit is not None:
                d = Decision(model=model, cached=True, reason="cache hit")
                await self._persist(feature, school_id, d, actor_id)
                return hit, d

        if await self.over_budget(school_id, spend_fn=spend_fn or self._spend_fn):
            text = await fallback()
            d = Decision(model="offline", degraded=True,
                         reason="monthly AI budget reached; serving offline output")
            await self._persist(feature, school_id, d, actor_id)
            return text, d

        # Name the caller for the call about to be made: behind the AI gateway
        # these become the headers it meters by (school, user, feature).
        # A prefixed actor ("g:", "v:", "u:") is a trial identity, not a user id;
        # the route has already bound the signed-in user in that case.
        person = actor_id if not (actor_id or "").startswith(("g:", "v:", "u:")) else None
        bound = ai_context.bind(feature=feature, school_id=school_id, user_id=person)
        ai_context.clear()
        try:
            result = await call(model)
            # A provider that reports its OWN cost is believed over the rate
            # table. An agent turn is billed at three different input rates at
            # once (fresh, cache-write, cache-read), so no single per-million
            # figure can price it — and a wrong cost is worse than an admitted
            # unknown when it is the input to a pricing decision.
            if len(result) == 4:
                text, tin, tout, reported_micros = result
            else:
                text, tin, tout = result
                reported_micros = None
        except Exception as exc:  # noqa: BLE001 — a provider outage degrades, never 500s
            log.warning("provider call failed for %s, falling back: %s", feature, exc)
            text = await fallback()
            d = Decision(model="offline", degraded=True,
                         reason=f"provider error: {type(exc).__name__}",
                         status="error", error=f"{type(exc).__name__}: {exc}"[:2000])
            await self._persist(feature, school_id, d, actor_id)
            return text, d
        finally:
            ai_context.reset(bound)

        # The model that actually answered, when the provider reported one. Behind
        # the gateway the request names "auto" and the gateway picks; recording
        # "auto" would leave the ledger unable to say what anything cost. Only
        # then: a direct OpenAI call reports a dated snapshot ("gpt-4o-2024-08-06"),
        # which would miss the price table's "gpt-4o" row.
        answered_by = ai_context.last_model()
        if answered_by and model == "auto":
            model = answered_by

        d = Decision(
            model=model,
            tokens_in=tin,
            tokens_out=tout,
            cost_micros=(reported_micros if reported_micros is not None
                         else estimate_cost_micros(model, tin, tout, self._prices)),
            reason="live call (provider-priced)" if reported_micros is not None else "live call",
        )
        if key:
            await self._cached_set(key, text)
        await self._persist(feature, school_id, d, actor_id)
        return text, d

    async def stream(
        self,
        *,
        feature: str,
        school_id: str,
        payload: dict,
        call,           # (model) -> async iterator of text, recording usage when done
        fallback,       # async () -> text, the offline provider
        cacheable: bool = True,
        actor_id: str | None = None,
    ):
        """``run`` for an answer read while it is being written: yields its text.

        Policy, cache, budget, routing and the ledger are the same as ``run``. A
        cache hit or the fallback arrives as one piece. A provider failure before
        anything was yielded degrades to the fallback as ``run`` does; after that
        the student already has part of the answer, so the failure is raised for
        the caller to end it honestly.
        """
        try:
            boundaries.check(feature)
        except boundaries.ProhibitedFeatureError as exc:
            await self._refuse(feature, school_id, actor_id,
                               code="ai_prohibited", message=str(exc))
            raise
        if self._policy_fn is not None:
            no = await self._policy_fn(school_id, feature, actor_id)
            if no:
                await self._refuse(feature, school_id, actor_id,
                                   code=no[1], message=no[2])
                raise AiRefused(no[2], status=no[0], code=no[1])

        model = pick_model(feature, large=self._large, small=self._small)
        key = cache_key(feature, model, payload) if cacheable else None
        if key:
            hit = await self._cached_get(key)
            if hit is not None:
                await self._persist(feature, school_id,
                                    Decision(model=model, cached=True, reason="cache hit"),
                                    actor_id)
                yield hit
                return

        if await self.over_budget(school_id, spend_fn=self._spend_fn):
            text = await fallback()
            await self._persist(feature, school_id, Decision(
                model="offline", degraded=True,
                reason="monthly AI budget reached; serving offline output"), actor_id)
            yield text
            return

        person = actor_id if not (actor_id or "").startswith(("g:", "v:", "u:")) else None
        bound = ai_context.bind(feature=feature, school_id=school_id, user_id=person)
        ai_context.clear()
        pieces: list[str] = []
        failed: Exception | None = None
        try:
            async for piece in call(model):
                pieces.append(piece)
                yield piece
        except Exception as exc:  # noqa: BLE001 — degrade or end, never 500
            log.warning("provider stream failed for %s: %s", feature, exc)
            failed = exc
        finally:
            try:
                ai_context.reset(bound)
            except ValueError:
                pass  # closed from another context (the client went away)

        if failed is not None:
            await self._persist(feature, school_id, Decision(
                model="offline", degraded=True,
                reason=f"provider error: {type(failed).__name__}",
                status="error", error=f"{type(failed).__name__}: {failed}"[:2000]),
                actor_id)
            if pieces:
                raise failed
            yield await fallback()
            return

        tin, tout = ai_context.last_usage()
        answered_by = ai_context.last_model()
        if answered_by and model == "auto":
            model = answered_by
        text = "".join(pieces)
        if key and text:
            await self._cached_set(key, text)
        await self._persist(feature, school_id, Decision(
            model=model, tokens_in=tin, tokens_out=tout,
            cost_micros=estimate_cost_micros(model, tin, tout, self._prices),
            reason="live call (streamed)"), actor_id)

    async def record_external(self, *, school_id: str, feature: str, model: str,
                              tokens_in: int, tokens_out: int, cached: bool, status: str,
                              error: str | None, actor_id: str | None) -> None:
        """Ledger a call the Skolar AI app made for this school.

        At no cost and under its own provider (models.EXTERNAL_PROVIDER): that app
        pays for and limits its own calls, so they must not use up this school's
        budget or anyone's allowance here. Unlike _persist it raises, so the caller
        hears about a row that was not written.
        """
        if self._record is None:
            raise RuntimeError("no usage ledger on this server")
        await self._record(
            school_id=school_id, feature=feature, model=model, provider=EXTERNAL_PROVIDER,
            tokens_in=tokens_in, tokens_out=tokens_out, cost_micros=0, cached=cached,
            degraded=False, status=status, error=error, actor_id=actor_id,
        )

    async def _persist(self, feature: str, school_id: str, d: Decision,
                       actor_id: str | None) -> None:
        if self._record is None:
            return
        try:
            await self._record(
                school_id=school_id, feature=feature, model=d.model,
                provider=("refused" if d.status == "refused"
                          else "offline" if d.degraded else "live"),
                tokens_in=d.tokens_in, tokens_out=d.tokens_out,
                cost_micros=d.cost_micros, cached=d.cached, degraded=d.degraded,
                status=d.status, error=d.error,
                actor_id=actor_id,
            )
        except Exception as exc:  # noqa: BLE001 — accounting must not break the feature
            log.warning("usage accounting failed for %s: %s", feature, exc)

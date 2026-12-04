"""The AI gateway: every school server's AI calls, through one door.

A school server holds no provider key. It sends an OpenAI-shaped
chat-completions request here with its own cell key and ``X-Skolar-*`` headers
naming the school, the person and the feature. The gateway:

1. authenticates the server and checks the school is really on it;
2. checks the school's policy — plan, subscription, feature, monthly token
   allowances for the school and for the person;
3. picks the model routed to that feature, adapts the request to its
   provider's dialect, and forwards it with the platform's key — falling back
   to the route's second model if the first fails;
4. records the call (tokens, cost, latency, who) in ``cp_ai_usage``.

Refusals are OpenAI-shaped errors whose ``code`` starts with ``ai_``; the
school server shows their message to the person as it stands.
"""

from __future__ import annotations

import json
import time
import uuid
from datetime import UTC, datetime

import httpx
from skolar_common.llm_compat import adapt_request, usage_of
from skolar_common.logging import get_logger
from skolar_common.speech import MAX_CHARS, SpeechError, sarvam_speech, speech_chunks
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import crypto, policy
from app.models import AiModel, AiRoute, AiUsageEvent, CpSchool, Deployment, Plan, ProviderKey
from app.settings import get_settings

log = get_logger("cp.gateway")

BASE_URLS = {
    "openai": "https://api.openai.com/v1/",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai/",
    "anthropic": "https://api.anthropic.com/v1/",
    # Speech only: Sarvam's text-to-speech, for the tutor's voice in Indian
    # languages. A chat feature routed to it fails, as it should.
    "sarvam": "https://api.sarvam.ai/",
}


class GatewayError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message

    def body(self) -> dict:
        return {"error": {"code": self.code, "message": self.message, "type": "skolar_gateway"}}


def month_start() -> datetime:
    return datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)


async def authenticate(db: AsyncSession, bearer: str | None) -> Deployment:
    token = (bearer or "").removeprefix("Bearer ").strip()
    if not token:
        raise GatewayError(401, "unauthorized", "Missing server key.")
    d = (
        await db.execute(select(Deployment).where(Deployment.secret_hash == crypto.digest(token)))
    ).scalar_one_or_none()
    if d is None:
        raise GatewayError(401, "unauthorized", "Unknown server key.")
    if d.status == "disabled":
        raise GatewayError(403, "ai_server_disabled", "This school server is disabled.")
    return d


async def provider_key(db: AsyncSession, provider: str) -> tuple[str | None, str]:
    row = await db.get(ProviderKey, provider)
    s = get_settings()
    env = {
        "openai": s.openai_api_key,
        "gemini": s.gemini_api_key,
        "anthropic": s.anthropic_api_key,
        "sarvam": s.sarvam_api_key,
    }
    key = crypto.decrypt(row.key_enc) if row else None
    base = (row.base_url if row and row.base_url else None) or BASE_URLS[provider]
    return key or env.get(provider) or None, base


async def tokens_used(db: AsyncSession, *, school_id=None, user_id=None) -> int:
    q = select(func.coalesce(func.sum(AiUsageEvent.tokens_in + AiUsageEvent.tokens_out), 0)).where(
        AiUsageEvent.created_at >= month_start(), AiUsageEvent.status == "ok"
    )
    if school_id is not None:
        q = q.where(AiUsageEvent.school_id == school_id)
    if user_id is not None:
        # A person's own use: marking is the class's work billed to the
        # teacher, and counts against the school only (policy.CLASS_WORK_GROUP).
        q = q.where(AiUsageEvent.user_id == user_id,
                    AiUsageEvent.feature_group != policy.CLASS_WORK_GROUP)
    return int(await db.scalar(q) or 0)


async def route_for(db: AsyncSession, group: str) -> tuple[AiModel, AiModel | None]:
    r = await db.get(AiRoute, group) or await db.get(AiRoute, "default")
    if r is None:
        raise GatewayError(
            503, "ai_no_route", "No AI model is set up yet. Ask the platform administrator."
        )
    primary = await db.get(AiModel, r.primary_model_id)
    fallback = await db.get(AiModel, r.fallback_model_id) if r.fallback_model_id else None
    if primary is None or not primary.enabled:
        primary, fallback = fallback, None
    if primary is None or not primary.enabled:
        raise GatewayError(503, "ai_no_route", "The AI model for this feature is switched off.")
    return primary, (fallback if fallback and fallback.enabled else None)


async def _send(db: AsyncSession, model: AiModel, body: dict) -> dict:
    key, base = await provider_key(db, model.provider)
    if not key:
        raise GatewayError(503, "ai_no_key", f"No {model.provider} API key is set up.")
    payload = adapt_request(model.provider, {**body, "model": model.model})
    async with httpx.AsyncClient(timeout=get_settings().gateway_timeout_seconds) as c:
        res = await c.post(
            base.rstrip("/") + "/chat/completions",
            json=payload,
            headers={"Authorization": f"Bearer {key}"},
        )
    if res.status_code >= 400:
        raise GatewayError(
            502, "provider_error", f"{model.provider} answered {res.status_code}: {res.text[:300]}"
        )
    return res.json()


async def _admit(
    db: AsyncSession, d: Deployment, headers: dict, *, default_feature: str, group: str | None = None
) -> tuple[AiUsageEvent, str]:
    """Check one call against the school's policy. Returns (ledger row, group).

    Shared by every kind of call — chat, speech and pictures — so none of them
    can skip the plan, the subscription or the allowances. Raises GatewayError
    (with the refusal already in the ledger) when the call is not allowed.
    """
    h = {k.lower(): v for k, v in headers.items()}
    feature = h.get("x-skolar-feature") or default_feature
    group = group or policy.group_of(feature)
    user_id = h.get("x-skolar-user") or None
    event = AiUsageEvent(
        deployment_id=d.id,
        feature=feature[:64],
        feature_group=group,
        user_id=user_id,
        user_role=h.get("x-skolar-role"),
        user_email=h.get("x-skolar-email"),
        status="refused",
    )
    raw_school = h.get("x-skolar-school")
    if not raw_school:
        # Everything below (plan, subscription, allowances) hangs off the
        # school, so a call that named none used to skip all of it: any school
        # server could leave the header off and spend without limit. Every
        # school-scoped call names its school (ai-service's governor binds it).
        # The one real caller with no school is the super admin's platform-wide
        # assistant, and that runs on this server, the primary cell, which
        # belongs to the platform itself.
        if getattr(d, "code", None) != get_settings().self_deployment_code:
            raise GatewayError(400, "bad_request",
                               "Name the school this call is for (the X-Skolar-School header).")
    else:
        try:
            school_uuid = uuid.UUID(raw_school)
        except ValueError as exc:
            raise GatewayError(400, "bad_request", "X-Skolar-School is not a school id.") from exc
        event.school_id = school_uuid
        school = await db.get(CpSchool, school_uuid)
        if school is None or school.deployment_id != d.id:
            # Unknown here: not yet synced from its server, or not on it.
            raise GatewayError(
                403,
                "ai_unknown_school",
                "This school is not registered with the platform yet. "
                "Ask the administrator to sync its server.",
            )
        plan = await db.get(Plan, school.plan_code)
        pol = policy.effective(plan=plan, school=school)
        no = policy.refusal(
            pol,
            group,
            school_used=await tokens_used(db, school_id=school_uuid) if pol.monthly_tokens else 0,
            user_used=(
                await tokens_used(db, school_id=school_uuid, user_id=user_id)
                if pol.user_monthly_tokens and user_id
                else 0
            ),
        )
        if no:
            event.error = no[1]
            db.add(event)
            await db.flush()
            raise GatewayError(*no)
    return event, group


async def complete(db: AsyncSession, d: Deployment, headers: dict, body: dict) -> dict:
    """One chat completion for one school server. Raises GatewayError to refuse."""
    if body.get("stream"):
        raise GatewayError(400, "bad_request", "A streamed request goes to complete_stream.")
    event, group = await _admit(db, d, headers, default_feature="default")
    started = time.monotonic()

    primary, fallback = await route_for(db, group)
    model, reply, error = primary, None, None
    for candidate in (primary, fallback):
        if candidate is None:
            continue
        model = candidate
        try:
            reply = await _send(db, candidate, body)
            break
        except (GatewayError, httpx.HTTPError) as exc:
            error = (
                exc
                if isinstance(exc, GatewayError)
                else GatewayError(
                    502,
                    "provider_error",
                    f"{candidate.provider} unreachable ({type(exc).__name__})",
                )
            )
            log.warning(
                "gateway_model_failed", extra={"model": candidate.model, "error": str(exc)[:200]}
            )

    event.provider, event.model = model.provider, model.model
    event.latency_ms = int((time.monotonic() - started) * 1000)
    if reply is None:
        event.status, event.error = "error", (error.message if error else "no reply")[:1000]
        db.add(event)
        await db.flush()
        raise error or GatewayError(502, "provider_error", "The AI provider did not answer.")

    tin, tout = usage_of(reply)
    event.status, event.tokens_in, event.tokens_out = "ok", tin, tout
    event.cost_micros = policy.cost_micros(
        tin, tout, model.input_price_per_m, model.output_price_per_m
    )
    db.add(event)
    await db.flush()
    # The configured name, not the provider's dated snapshot, so the school
    # server's own ledger and the price table agree on what answered.
    reply["model"] = model.model
    return reply


# ─── streamed chat ───────────────────────────────────────────────────────────
#: Providers whose streams report usage only when asked (``stream_options``).
#: Gemini's compatible endpoint does not take the option and reports usage on
#: its last chunk regardless.
_STREAM_USAGE = frozenset({"openai", "anthropic"})


async def _open_stream(db: AsyncSession, model: AiModel, body: dict):
    """(client, response) for a streamed completion that the provider accepted."""
    key, base = await provider_key(db, model.provider)
    if not key:
        raise GatewayError(503, "ai_no_key", f"No {model.provider} API key is set up.")
    payload = adapt_request(model.provider, {**body, "model": model.model, "stream": True})
    payload.pop("stream_options", None)
    if model.provider in _STREAM_USAGE:
        payload["stream_options"] = {"include_usage": True}
    client = httpx.AsyncClient(timeout=get_settings().gateway_timeout_seconds)
    try:
        res = await client.send(
            client.build_request(
                "POST",
                base.rstrip("/") + "/chat/completions",
                json=payload,
                headers={"Authorization": f"Bearer {key}"},
            ),
            stream=True,
        )
        if res.status_code >= 400:
            text = (await res.aread()).decode(errors="replace")[:300]
            await res.aclose()
            raise GatewayError(
                502, "provider_error", f"{model.provider} answered {res.status_code}: {text}"
            )
    except BaseException:
        await client.aclose()
        raise
    return client, res


class Relay:
    """A streamed answer on its way back to a school server.

    The chunks go through as they arrive, each renamed to the configured model
    (as ``complete`` does), and the call is recorded when the stream ends — its
    usage arrives on the last chunk, so it cannot be recorded any earlier.
    """

    def __init__(self, db: AsyncSession, event: AiUsageEvent, model: AiModel, started: float,
                 client: httpx.AsyncClient, res: httpx.Response) -> None:
        self._db, self._event, self.model, self._started = db, event, model, started
        self._client, self._res = client, res

    async def chunks(self):
        tin = tout = 0
        error = None
        try:
            async for line in self._res.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    yield b"data: [DONE]\n\n"
                    continue
                try:
                    chunk = json.loads(data)
                except ValueError:
                    continue
                if chunk.get("usage"):
                    tin, tout = usage_of(chunk)
                chunk["model"] = self.model.model
                yield ("data: " + json.dumps(chunk, separators=(",", ":")) + "\n\n").encode()
        except httpx.HTTPError as exc:
            # The school server sees the stream end early and says so.
            error = f"{self.model.provider} stream broke ({type(exc).__name__})"
        finally:
            await self._res.aclose()
            await self._client.aclose()
            await _record(self._db, self._event, self.model, self._started,
                          tokens_in=tin, tokens_out=tout, error=error)
            await self._db.commit()


async def complete_stream(db: AsyncSession, d: Deployment, headers: dict, body: dict) -> Relay:
    """A streamed chat completion for one school server.

    Admitted, routed and metered like ``complete``. The route's fallback model
    is tried only while nothing has been sent: once the first chunk is on its
    way, a second model cannot take over mid-answer.
    """
    event, group = await _admit(db, d, headers, default_feature="default")
    started = time.monotonic()
    primary, fallback = await route_for(db, group)
    model, error = primary, None
    for candidate in (primary, fallback):
        if candidate is None:
            continue
        model = candidate
        try:
            client, res = await _open_stream(db, candidate, body)
            return Relay(db, event, candidate, started, client, res)
        except (GatewayError, httpx.HTTPError) as exc:
            error = (
                exc
                if isinstance(exc, GatewayError)
                else GatewayError(
                    502,
                    "provider_error",
                    f"{candidate.provider} unreachable ({type(exc).__name__})",
                )
            )
            log.warning(
                "gateway_model_failed", extra={"model": candidate.model, "error": str(exc)[:200]}
            )
    error = error or GatewayError(502, "provider_error", "The AI provider did not answer.")
    await _record(db, event, model, started, tokens_in=0, tokens_out=0, error=error.message)
    raise error


# ─── speech and pictures ─────────────────────────────────────────────────────
SPEECH_MAX_CHARS = MAX_CHARS
SPEECH_PROVIDERS = ("sarvam",)
IMAGE_PROVIDERS = ("openai", "gemini")


async def media_model(db: AsyncSession, group: str, providers: tuple[str, ...]) -> AiModel:
    """The model routed to a speech or picture group — never the chat default.

    The default route names a chat model, and sending a lesson's narration to a
    chat model would be a bill for nothing, so these groups only answer from
    their own route. Voice alone has a built-in fallback — Sarvam's default
    model — so that setting the Sarvam key is all it takes to switch it on.
    Pictures have none: they are the costly call, and stay off until the super
    admin routes a model to them.
    """
    r = await db.get(AiRoute, group)
    model = await db.get(AiModel, r.primary_model_id) if r else None
    if model is None and group == "voice":
        model = AiModel(provider="sarvam", model=get_settings().sarvam_model,
                        label="Sarvam (default)", input_price_per_m=0, output_price_per_m=0,
                        vision=False, enabled=True)
    what = "voice" if group == "voice" else "picture"
    if model is None or not model.enabled:
        raise GatewayError(
            503, "ai_no_route",
            f"No AI {what} model is set up yet. Ask the platform administrator.",
        )
    if model.provider not in providers:
        raise GatewayError(
            503, "ai_no_route",
            f"The {what} feature is routed to {model.label}, which cannot make {what}s.",
        )
    return model


async def _record(db: AsyncSession, event: AiUsageEvent, model: AiModel, started: float,
                  *, tokens_in: int, tokens_out: int, error: str | None = None) -> None:
    event.provider, event.model = model.provider, model.model
    event.latency_ms = int((time.monotonic() - started) * 1000)
    if error:
        event.status, event.error = "error", error[:1000]
    else:
        event.status, event.tokens_in, event.tokens_out = "ok", tokens_in, tokens_out
        event.cost_micros = policy.cost_micros(
            tokens_in, tokens_out, model.input_price_per_m, model.output_price_per_m
        )
    db.add(event)
    await db.flush()


async def speech(db: AsyncSession, d: Deployment, headers: dict, body: dict) -> bytes:
    """Spoken MP3 for one school server. Raises GatewayError to refuse.

    Metered by characters: Sarvam bills per character, so the ledger records
    them as input "tokens" and the model's input price is read as USD per
    million characters. They count towards the school's allowance the same way.
    """
    text = str(body.get("input") or "").strip()[:SPEECH_MAX_CHARS]
    language = str(body.get("language") or "en-IN").strip()[:16]
    if not text:
        raise GatewayError(400, "bad_request", "There is no text to speak.")
    event, _ = await _admit(db, d, headers, default_feature="voice", group="voice")
    started = time.monotonic()
    model = await media_model(db, "voice", SPEECH_PROVIDERS)
    key, base = await provider_key(db, model.provider)
    if not key:
        raise GatewayError(503, "ai_no_key", "No Sarvam API key is set up.")
    try:
        audio = await sarvam_speech(key, base, model=model.model, chunks=speech_chunks(text),
                                    language=language, speaker=body.get("voice") or None,
                                    timeout=get_settings().gateway_timeout_seconds)
    except (SpeechError, httpx.HTTPError) as exc:
        await _record(db, event, model, started, tokens_in=0, tokens_out=0, error=str(exc))
        if isinstance(exc, SpeechError):
            raise GatewayError(502, "provider_error", str(exc)) from exc
        raise GatewayError(502, "provider_error", f"sarvam unreachable ({type(exc).__name__})")
    if not audio:
        await _record(db, event, model, started, tokens_in=0, tokens_out=0, error="no audio")
        raise GatewayError(502, "provider_error", "The voice service returned no audio.")
    await _record(db, event, model, started, tokens_in=len(text), tokens_out=0)
    return audio


def image_usage(reply: dict) -> tuple[int, int]:
    """(input, output) tokens of an image reply — gpt-image-1 bills in tokens."""
    u = reply.get("usage") or {}
    return int(u.get("input_tokens") or 0), int(u.get("output_tokens") or 0)


async def picture(db: AsyncSession, d: Deployment, headers: dict, body: dict) -> dict:
    """One generated picture, as ``{"data": [{"b64_json"}], "model"}``."""
    prompt = str(body.get("prompt") or "").strip()[:2000]
    if not prompt:
        raise GatewayError(400, "bad_request", "Describe the picture to make.")
    event, _ = await _admit(db, d, headers, default_feature="images", group="images")
    started = time.monotonic()
    model = await media_model(db, "images", IMAGE_PROVIDERS)
    key, base = await provider_key(db, model.provider)
    if not key:
        raise GatewayError(503, "ai_no_key", f"No {model.provider} API key is set up.")
    payload = {"model": model.model, "prompt": prompt, "n": 1,
               "size": str(body.get("size") or "1024x1024")}
    if model.model.startswith("dall-e"):
        payload["response_format"] = "b64_json"  # gpt-image-1 always answers in base64
    if body.get("quality") and model.model.startswith("gpt-image"):
        payload["quality"] = str(body["quality"])
    try:
        async with httpx.AsyncClient(timeout=get_settings().gateway_timeout_seconds) as c:
            res = await c.post(base.rstrip("/") + "/images/generations", json=payload,
                               headers={"Authorization": f"Bearer {key}"})
        if res.status_code >= 400:
            raise GatewayError(502, "provider_error",
                               f"{model.provider} answered {res.status_code}: {res.text[:300]}")
        reply = res.json()
    except (GatewayError, httpx.HTTPError) as exc:
        await _record(db, event, model, started, tokens_in=0, tokens_out=0, error=str(exc))
        if isinstance(exc, GatewayError):
            raise
        raise GatewayError(502, "provider_error",
                           f"{model.provider} unreachable ({type(exc).__name__})")
    b64 = next((i.get("b64_json") for i in reply.get("data") or [] if i.get("b64_json")), None)
    if not b64:
        await _record(db, event, model, started, tokens_in=0, tokens_out=0, error="no image")
        raise GatewayError(502, "provider_error", "The picture service returned no image.")
    await _record(db, event, model, started, tokens_in=image_usage(reply)[0],
                  tokens_out=image_usage(reply)[1])
    return {"data": [{"b64_json": b64}], "model": model.model}


__all__ = [
    "BASE_URLS",
    "GatewayError",
    "authenticate",
    "complete",
    "complete_stream",
    "media_model",
    "picture",
    "speech",
    "month_start",
    "provider_key",
    "tokens_used",
]

"""Super admin: AI models, routing, provider keys, and usage.

Keys are write-only: once saved, the console shows whether a provider has one
and its last four characters, never the key itself.
"""

from __future__ import annotations

import time
import uuid
from datetime import UTC, date, datetime, timedelta

import httpx
from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import ConflictError, NotFoundError, ValidationError
from skolar_common.llm_compat import adapt_request, usage_of
from skolar_common.rbac import Principal
from skolar_common.speech import SpeechError, sarvam_speech
from sqlalchemy import Date, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import cells, crypto, policy
from app.api.deps import get_db, superadmin
from app.gateway import BASE_URLS, provider_key
from app.models import AiModel, AiRoute, AiUsageEvent, CpSchool, Deployment, ProviderKey
from app.settings import get_settings

router = APIRouter(prefix="/api/cp/ai", tags=["control-plane-ai"])

PROVIDERS = tuple(BASE_URLS)


# ─── models ──────────────────────────────────────────────────────────────────
class ModelIO(BaseModel):
    id: str | None = None
    provider: str = Field(pattern="^(openai|gemini|anthropic|sarvam)$")
    model: str = Field(min_length=2, max_length=100)
    label: str = Field(min_length=2, max_length=120)
    input_price_per_m: float = Field(default=0, ge=0)
    output_price_per_m: float = Field(default=0, ge=0)
    vision: bool = True
    enabled: bool = True


def _model_out(m: AiModel) -> ModelIO:
    return ModelIO(
        id=str(m.id),
        provider=m.provider,
        model=m.model,
        label=m.label,
        input_price_per_m=float(m.input_price_per_m),
        output_price_per_m=float(m.output_price_per_m),
        vision=m.vision,
        enabled=m.enabled,
    )


@router.get("/models", response_model=list[ModelIO])
async def list_models(
    _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> list[ModelIO]:
    rows = (
        (await db.execute(select(AiModel).order_by(AiModel.provider, AiModel.model)))
        .scalars()
        .all()
    )
    return [_model_out(m) for m in rows]


@router.post("/models", response_model=ModelIO, status_code=status.HTTP_201_CREATED)
async def add_model(
    body: ModelIO, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> ModelIO:
    exists = (
        await db.execute(
            select(AiModel).where(AiModel.provider == body.provider, AiModel.model == body.model)
        )
    ).scalar_one_or_none()
    if exists:
        raise ConflictError("That model is already listed.")
    m = AiModel(**body.model_dump(exclude={"id"}))
    db.add(m)
    await db.flush()
    return _model_out(m)


async def _model(db: AsyncSession, model_id: str) -> AiModel:
    try:
        m = await db.get(AiModel, uuid.UUID(model_id))
    except ValueError:
        m = None
    if m is None:
        raise NotFoundError("Model not found")
    return m


@router.put("/models/{model_id}", response_model=ModelIO)
async def update_model(
    model_id: str,
    body: ModelIO,
    _: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> ModelIO:
    m = await _model(db, model_id)
    for k, v in body.model_dump(exclude={"id"}).items():
        setattr(m, k, v)
    await db.flush()
    return _model_out(m)


@router.delete("/models/{model_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_model(
    model_id: str, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> None:
    m = await _model(db, model_id)
    used = await db.scalar(
        select(func.count())
        .select_from(AiRoute)
        .where(or_(AiRoute.primary_model_id == m.id, AiRoute.fallback_model_id == m.id))
    )
    if used:
        raise ConflictError(
            "A feature is routed to this model. Re-route it first, or switch the model off."
        )
    await db.delete(m)


@router.post("/models/{model_id}/test")
async def test_model(
    model_id: str, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> dict:
    """One tiny real call, so a wrong key or model name shows up here, not in class."""
    m = await _model(db, model_id)
    key, base = await provider_key(db, m.provider)
    if not key:
        return {"ok": False, "error": f"No {m.provider} API key is set."}
    if m.provider == "sarvam":
        # A voice model: speak one word, which costs a few characters.
        started = time.monotonic()
        try:
            audio = await sarvam_speech(key, base, model=m.model, chunks=["Ready."],
                                        language="en-IN", speaker=None)
        except (SpeechError, httpx.HTTPError) as exc:
            return {"ok": False, "error": str(exc)[:300]}
        return {"ok": bool(audio), "latency_ms": int((time.monotonic() - started) * 1000),
                "reply": f"{len(audio)} bytes of audio", "tokens": 6}
    if m.model.startswith(("gpt-image", "dall-e", "imagen")):
        # A picture model: look it up rather than draw one, which would bill a
        # whole image for a test.
        started = time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=30) as c:
                res = await c.get(base.rstrip("/") + f"/models/{m.model}",
                                  headers={"Authorization": f"Bearer {key}"})
        except httpx.HTTPError as exc:
            return {"ok": False, "error": f"Unreachable ({type(exc).__name__})"}
        ms = int((time.monotonic() - started) * 1000)
        if res.status_code >= 400:
            return {"ok": False, "error": f"{res.status_code}: {res.text[:300]}", "latency_ms": ms}
        return {"ok": True, "latency_ms": ms, "reply": "picture model found", "tokens": 0}
    payload = adapt_request(
        m.provider,
        {
            "model": m.model,
            "max_completion_tokens": 16,
            "messages": [{"role": "user", "content": "Reply with the word ready."}],
        },
    )
    started = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=30) as c:
            res = await c.post(
                base.rstrip("/") + "/chat/completions",
                json=payload,
                headers={"Authorization": f"Bearer {key}"},
            )
    except httpx.HTTPError as exc:
        return {"ok": False, "error": f"Unreachable ({type(exc).__name__})"}
    ms = int((time.monotonic() - started) * 1000)
    if res.status_code >= 400:
        return {"ok": False, "error": f"{res.status_code}: {res.text[:300]}", "latency_ms": ms}
    body = res.json()
    return {
        "ok": True,
        "latency_ms": ms,
        "reply": (body.get("choices") or [{}])[0].get("message", {}).get("content"),
        "tokens": sum(usage_of(body)),
    }


# ─── routing ─────────────────────────────────────────────────────────────────
class RouteIO(BaseModel):
    feature: str
    label: str | None = None
    primary_model_id: str | None = None
    fallback_model_id: str | None = None


@router.get("/routes", response_model=list[RouteIO])
async def list_routes(
    _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> list[RouteIO]:
    stored = {r.feature: r for r in (await db.execute(select(AiRoute))).scalars()}
    out = []
    for feature, label in [
        ("default", "Everything not routed below"),
        *policy.FEATURE_GROUPS.items(),
    ]:
        r = stored.get(feature)
        out.append(
            RouteIO(
                feature=feature,
                label=label,
                primary_model_id=str(r.primary_model_id) if r else None,
                fallback_model_id=str(r.fallback_model_id) if r and r.fallback_model_id else None,
            )
        )
    return out


@router.put("/routes/{feature}", response_model=RouteIO)
async def set_route(
    feature: str,
    body: RouteIO,
    _: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> RouteIO:
    """Point a feature at a model (and optional fallback); no primary = use the default."""
    if feature != "default" and feature not in policy.FEATURE_GROUPS:
        raise ValidationError("Unknown feature.")
    r = await db.get(AiRoute, feature)
    if not body.primary_model_id:
        if feature == "default":
            raise ValidationError("The default route must name a model.")
        if r is not None:
            await db.delete(r)
        return RouteIO(feature=feature, label=policy.FEATURE_GROUPS.get(feature))
    primary = await _model(db, body.primary_model_id)
    fallback = await _model(db, body.fallback_model_id) if body.fallback_model_id else None
    if fallback is not None and fallback.id == primary.id:
        raise ValidationError("The fallback must be a different model.")
    if r is None:
        r = AiRoute(feature=feature, primary_model_id=primary.id)
        db.add(r)
    r.primary_model_id = primary.id
    r.fallback_model_id = fallback.id if fallback else None
    await db.flush()
    return RouteIO(
        feature=feature,
        label=policy.FEATURE_GROUPS.get(feature, "Everything not routed below"),
        primary_model_id=str(primary.id),
        fallback_model_id=str(fallback.id) if fallback else None,
    )


# ─── provider keys ───────────────────────────────────────────────────────────
class KeyStatus(BaseModel):
    provider: str
    configured: bool
    source: str | None  # "console" | "environment" | None
    last4: str | None
    base_url: str


@router.get("/keys", response_model=list[KeyStatus])
async def key_status(
    _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> list[KeyStatus]:
    s = get_settings()
    env = {
        "openai": s.openai_api_key,
        "gemini": s.gemini_api_key,
        "anthropic": s.anthropic_api_key,
        "sarvam": s.sarvam_api_key,
    }
    out = []
    for p in PROVIDERS:
        row = await db.get(ProviderKey, p)
        stored = crypto.decrypt(row.key_enc) if row else None
        key = stored or env.get(p)
        out.append(
            KeyStatus(
                provider=p,
                configured=bool(key),
                source="console" if stored else ("environment" if env.get(p) else None),
                last4=crypto.last4(key),
                base_url=(row.base_url if row and row.base_url else BASE_URLS[p]),
            )
        )
    return out


class KeyIn(BaseModel):
    api_key: str = Field(min_length=8, max_length=400)
    base_url: str | None = Field(default=None, max_length=300)


@router.put("/keys/{provider}", response_model=KeyStatus)
async def set_key(
    provider: str,
    body: KeyIn,
    _: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> KeyStatus:
    if provider not in PROVIDERS:
        raise ValidationError("Unknown provider.")
    row = await db.get(ProviderKey, provider)
    if row is None:
        row = ProviderKey(provider=provider, key_enc="")
        db.add(row)
    row.key_enc = crypto.encrypt(body.api_key.strip())
    row.base_url = body.base_url or None
    await db.flush()
    return KeyStatus(
        provider=provider,
        configured=True,
        source="console",
        last4=crypto.last4(body.api_key.strip()),
        base_url=row.base_url or BASE_URLS[provider],
    )


@router.delete("/keys/{provider}", status_code=status.HTTP_204_NO_CONTENT)
async def clear_key(
    provider: str, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> None:
    row = await db.get(ProviderKey, provider)
    if row is not None:
        await db.delete(row)


@router.get("/features")
async def features(_: Principal = Depends(superadmin)) -> list[dict]:
    return [{"key": k, "label": v} for k, v in policy.FEATURE_GROUPS.items()]


# ─── usage ───────────────────────────────────────────────────────────────────
def _range(start: date | None, end: date | None) -> tuple[datetime, datetime]:
    today = datetime.now(UTC).date()
    end = end or today
    start = start or end.replace(day=1)
    if start > end:
        raise ValidationError("The start date is after the end date.")
    return (
        datetime.combine(start, datetime.min.time(), tzinfo=UTC),
        datetime.combine(end + timedelta(days=1), datetime.min.time(), tzinfo=UTC),
    )


_TOKENS = func.coalesce(func.sum(AiUsageEvent.tokens_in + AiUsageEvent.tokens_out), 0)
_COST = func.coalesce(func.sum(AiUsageEvent.cost_micros), 0)
_CALLS = func.count()


def _where(q, lo, hi, school_id=None):
    q = q.where(
        AiUsageEvent.created_at >= lo, AiUsageEvent.created_at < hi, AiUsageEvent.status == "ok"
    )
    if school_id is not None:
        q = q.where(AiUsageEvent.school_id == school_id)
    return q


def _rows(result) -> list[dict]:
    return [
        {
            "key": str(r[0]) if r[0] is not None else None,
            "tokens": int(r[1]),
            "cost_micros": int(r[2]),
            "calls": int(r[3]),
        }
        for r in result
    ]


@router.get("/usage")
async def usage_summary(
    start: date | None = Query(None),
    end: date | None = Query(None),
    school_id: str | None = Query(None),
    _: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Totals, a daily series, and breakdowns by school, feature, model and user."""
    lo, hi = _range(start, end)
    sid = uuid.UUID(school_id) if school_id else None

    total = (await db.execute(_where(select(_TOKENS, _COST, _CALLS), lo, hi, sid))).one()
    refused = int(
        await db.scalar(
            select(func.count()).where(
                AiUsageEvent.created_at >= lo,
                AiUsageEvent.created_at < hi,
                AiUsageEvent.status == "refused",
                *([AiUsageEvent.school_id == sid] if sid else []),
            )
        )
        or 0
    )
    errors = int(
        await db.scalar(
            select(func.count()).where(
                AiUsageEvent.created_at >= lo,
                AiUsageEvent.created_at < hi,
                AiUsageEvent.status == "error",
                *([AiUsageEvent.school_id == sid] if sid else []),
            )
        )
        or 0
    )

    day = cast(AiUsageEvent.created_at, Date)
    daily = _rows(
        await db.execute(
            _where(select(day, _TOKENS, _COST, _CALLS), lo, hi, sid).group_by(day).order_by(day)
        )
    )
    by_feature = _rows(
        await db.execute(
            _where(select(AiUsageEvent.feature_group, _TOKENS, _COST, _CALLS), lo, hi, sid)
            .group_by(AiUsageEvent.feature_group)
            .order_by(_TOKENS.desc())
        )
    )
    by_model = _rows(
        await db.execute(
            _where(select(AiUsageEvent.model, _TOKENS, _COST, _CALLS), lo, hi, sid)
            .group_by(AiUsageEvent.model)
            .order_by(_TOKENS.desc())
        )
    )
    by_school = _rows(
        await db.execute(
            _where(select(AiUsageEvent.school_id, _TOKENS, _COST, _CALLS), lo, hi, sid)
            .group_by(AiUsageEvent.school_id)
            .order_by(_TOKENS.desc())
            .limit(200)
        )
    )
    names = {
        str(s.school_id): (s.name, s.slug) for s in (await db.execute(select(CpSchool))).scalars()
    }
    for r in by_school:
        r["name"], r["slug"] = names.get(r["key"] or "", ("Platform (no school)", None))

    user_q = (
        _where(
            select(
                AiUsageEvent.user_id,
                _TOKENS,
                _COST,
                _CALLS,
                func.max(AiUsageEvent.user_email),
                func.max(AiUsageEvent.user_role),
                func.max(cast(AiUsageEvent.school_id, AiUsageEvent.user_id.type)),
            ),
            lo,
            hi,
            sid,
        )
        .where(AiUsageEvent.user_id.is_not(None))
        .group_by(AiUsageEvent.user_id)
        .order_by(_TOKENS.desc())
        .limit(100)
    )
    by_user = [
        {
            "key": r[0],
            "tokens": int(r[1]),
            "cost_micros": int(r[2]),
            "calls": int(r[3]),
            "email": r[4],
            "role": r[5],
            "school_id": r[6],
            "school": names.get(r[6] or "", (None, None))[0],
        }
        for r in (await db.execute(user_q)).all()
    ]
    if sid is not None and by_user:
        await _add_names(db, sid, by_user)

    return {
        "start": lo.date().isoformat(),
        "end": (hi - timedelta(days=1)).date().isoformat(),
        "totals": {
            "tokens": int(total[0]),
            "cost_micros": int(total[1]),
            "calls": int(total[2]),
            "refused": refused,
            "errors": errors,
        },
        "prices_configured": bool(
            await db.scalar(
                select(func.count())
                .select_from(AiModel)
                .where(or_(AiModel.input_price_per_m > 0, AiModel.output_price_per_m > 0))
            )
        ),
        "daily": daily,
        "by_feature": by_feature,
        "by_model": by_model,
        "by_school": by_school,
        "by_user": by_user,
    }


async def _add_names(db: AsyncSession, school_id: uuid.UUID, rows: list[dict]) -> None:
    """Ask the school's server who these people are. Best-effort: emails stay if it is down."""
    s = await db.get(CpSchool, school_id)
    d = await db.get(Deployment, s.deployment_id) if s else None
    if d is None:
        return
    try:
        res = await cells.call(
            d, "POST", "/users/resolve", json={"ids": [r["key"] for r in rows]}, timeout=6
        )
    except cells.CellError:
        return
    users = (res or {}).get("users", {})
    for r in rows:
        u = users.get(r["key"])
        if u:
            r["name"] = u.get("name")
            r["email"] = r.get("email") or u.get("email")


@router.get("/usage/recent")
async def recent_calls(
    school_id: str | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
    _: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    """The latest calls, refusals and errors included — for "why did this fail?"."""
    q = select(AiUsageEvent).order_by(AiUsageEvent.id.desc()).limit(limit)
    if school_id:
        q = q.where(AiUsageEvent.school_id == uuid.UUID(school_id))
    return [
        {
            "at": e.created_at.isoformat(),
            "school_id": str(e.school_id) if e.school_id else None,
            "user_email": e.user_email,
            "role": e.user_role,
            "feature": e.feature,
            "model": e.model,
            "tokens": e.tokens_in + e.tokens_out,
            "cost_micros": e.cost_micros,
            "latency_ms": e.latency_ms,
            "status": e.status,
            "error": e.error,
        }
        for e in (await db.execute(q)).scalars()
    ]


def _readiness(default, primary, fallback, has_key) -> dict:
    """What the gateway would do with an unrouted call, in the console's words.

    Mirrors gateway.route_for: a switched-off primary hands over to its
    fallback, and with neither switched on every call is refused. Checking only
    that the default model existed said "AI is ready" while the gateway
    refused everything because that model had been switched off.
    """
    if default is None or primary is None:
        return {"ready": False, "reason": "No default model is routed."}
    if primary.enabled:
        model, note = primary, None
    elif fallback is not None and fallback.enabled:
        model = fallback
        note = (
            f"The default model, {primary.label}, is switched off: "
            f"calls go to its fallback, {fallback.label}."
        )
    else:
        return {
            "ready": False,
            "reason": (
                f"The default model, {primary.label}, is switched off"
                + (" and so is its fallback" if fallback is not None else "")
                + ". Switch it on, or route the default to another model."
            ),
            "default_model": primary.label,
            "provider": primary.provider,
        }
    if not has_key(model.provider):
        return {
            "ready": False,
            "reason": f"No {model.provider} API key is set.",
            "default_model": model.label,
            "provider": model.provider,
        }
    return {"ready": True, "reason": note, "default_model": model.label, "provider": model.provider}


@router.get("/status")
async def ai_status(_: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)) -> dict:
    """Is the gateway ready to take calls: a switched-on default model and its provider's key."""
    default = await db.get(AiRoute, "default")
    primary = await db.get(AiModel, default.primary_model_id) if default else None
    fallback = (
        await db.get(AiModel, default.fallback_model_id)
        if default and default.fallback_model_id
        else None
    )
    keys = {p: bool((await provider_key(db, p))[0]) for p in PROVIDERS}
    return {
        **_readiness(default, primary, fallback, lambda p: keys.get(p, False)),
        "cell_secret_set": bool(get_settings().cell_secret),
    }

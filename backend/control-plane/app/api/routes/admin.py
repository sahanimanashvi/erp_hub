"""Super admin: school servers, plans, and the school directory with subscriptions.

All under /api/cp, all super-admin only.
"""

from __future__ import annotations

import ipaddress
import re
import uuid
from datetime import date, datetime
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field, field_validator
from skolar_common.exceptions import AppError, ConflictError, NotFoundError, ValidationError
from skolar_common.modules import MODULE_KEYS, MODULES
from skolar_common.rbac import Principal
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import cells, crypto, directory, payments, policy, revenue
from app.api.deps import actor, get_db, superadmin
from app.gateway import month_start
from app.models import AiUsageEvent, CpSchool, Deployment, Plan, SchoolPayment
from app.settings import get_settings

router = APIRouter(prefix="/api/cp", tags=["control-plane"])

_CODE = re.compile(r"^[a-z0-9][a-z0-9-]{1,39}$")


def _check_code(code: str) -> str:
    """A server's code: permanent, and used in sign-in routing, logs and URLs.

    Checked here rather than as a schema pattern so a refusal reads as a
    sentence, not as the regular expression it failed.
    """
    if not _CODE.fullmatch(code):
        raise ValidationError(
            "The code may use only lowercase letters, digits and hyphens (2 to 40 of "
            "them, starting with a letter or digit), e.g. mumbai-2."
        )
    return code


# ─── school servers ──────────────────────────────────────────────────────────
class DeploymentOut(BaseModel):
    id: str
    code: str
    name: str
    kind: str
    region: str | None
    api_url: str
    portal_domain: str | None
    portal_urls: dict
    status: str
    secret_last4: str | None
    last_seen_at: datetime | None
    health: dict | None
    schools: int
    # Totals from the last sync, so disabling a server can say who it cuts off.
    students: int
    staff: int
    is_primary: bool


class DeploymentIn(BaseModel):
    code: str = Field(max_length=40)  # its shape: _check_code
    name: str = Field(min_length=2, max_length=120)
    kind: str = Field(default="shared", pattern="^(shared|dedicated)$")
    region: str | None = Field(default=None, max_length=60)
    api_url: str = Field(min_length=8, max_length=300)
    portal_domain: str | None = Field(default=None, max_length=200)
    portal_urls: dict | None = None


class DeploymentPatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    kind: str | None = Field(default=None, pattern="^(shared|dedicated)$")
    region: str | None = Field(default=None, max_length=60)
    api_url: str | None = Field(default=None, min_length=8, max_length=300)
    portal_domain: str | None = Field(default=None, max_length=200)
    portal_urls: dict | None = None
    status: str | None = Field(default=None, pattern="^(active|draining|disabled)$")


class DeploymentCreated(BaseModel):
    deployment: DeploymentOut
    # Shown once. The school server is configured with it as CELL_SECRET (and
    # AI_GATEWAY_KEY); only its hash and an encrypted copy are kept here.
    secret: str
    env: str


def _check_url(url: str) -> str:
    """A server address the cell key may be sent to.

    Every call to a server carries its key (X-Cell-Key) and the acting super
    admin's id and e-mail, so plain http is allowed only where the traffic
    stays on the machine or a private network: loopback, a private-range IP
    (10.x, 172.16-31.x, 192.168.x), or a single-label name such as a Docker or
    Kubernetes service. A public address or a domain name must be https, or
    the key crosses the internet readable.
    """
    if not re.match(r"^https?://", url):
        raise ValidationError("The server address must start with http:// or https://")
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if not host:
        raise ValidationError("The server address has no host name.")
    try:
        port = parsed.port  # raises on a port above 65535 or one that is not a number
    except ValueError:
        port = 0
    if port is not None and not 1 <= port <= 65535:
        raise ValidationError("The port must be a number from 1 to 65535.")
    if parsed.scheme == "http" and not cells.private_host(host):
        raise ValidationError(
            "Use https:// for a server reached over the network: its key is sent with "
            "every call. Plain http:// is only for localhost, a private-network address "
            "or an internal service name."
        )
    return url.rstrip("/")


def _backend_of(url: str) -> tuple[str, int, str]:
    """Which backend an address reaches, for spotting one registered twice.

    Two registrations of one backend would each sync and count its schools,
    and sign-in routing would offer the same server twice. Spelling is not
    identity: case, a trailing slash, an explicit default port and every
    loopback name (localhost, 127.x, ::1) reach the same place. A different
    name for the same machine (its LAN address, say) cannot be told from here
    without sending that address another server's key, which this never does.
    """
    p = urlparse(url)
    host = (p.hostname or "").lower().rstrip(".")
    try:
        if host == "localhost" or ipaddress.ip_address(host).is_loopback:
            host = "loopback"
    except ValueError:
        pass
    try:
        port = p.port or (443 if p.scheme == "https" else 80)
    except ValueError:  # an address stored before ports were checked
        port = -1
    return host, port, p.path.rstrip("/")


async def _registered_at(
    db: AsyncSession, url: str, *, besides: uuid.UUID | None = None
) -> Deployment | None:
    """The server already registered at this address, other than ``besides``."""
    at = _backend_of(url)
    # Oldest first, so the server named is the original, not a later duplicate.
    for d in (await db.execute(select(Deployment).order_by(Deployment.created_at))).scalars():
        if d.id != besides and _backend_of(d.api_url) == at:
            return d
    return None


async def _schools_on(db: AsyncSession, d: Deployment) -> int:
    """Schools placed on a server, a deleted (archived) one included: it still lives there."""
    return int(
        await db.scalar(
            select(func.count()).select_from(CpSchool).where(CpSchool.deployment_id == d.id)
        )
        or 0
    )


def _taken(d: Deployment) -> str:
    return (
        f"That address is already registered as {d.name} ({d.code}). Each backend is "
        "added once: edit that server instead."
    )


async def _dep_out(db: AsyncSession, d: Deployment) -> DeploymentOut:
    n, students, staff = (
        await db.execute(
            select(
                func.count(),
                func.coalesce(func.sum(CpSchool.students), 0),
                func.coalesce(func.sum(CpSchool.staff), 0),
            ).where(CpSchool.deployment_id == d.id)
        )
    ).one()
    return DeploymentOut(
        id=str(d.id),
        code=d.code,
        name=d.name,
        kind=d.kind,
        region=d.region,
        api_url=d.api_url,
        portal_domain=d.portal_domain,
        portal_urls=cells.portal_urls(d),
        status=d.status,
        secret_last4=crypto.last4(crypto.decrypt(d.secret_enc)),
        last_seen_at=d.last_seen_at,
        health=d.health,
        schools=int(n or 0),
        students=int(students or 0),
        staff=int(staff or 0),
        is_primary=d.code == get_settings().self_deployment_code,
    )


def _env_snippet(central: str, secret: str) -> str:
    return (
        "# On the school server (backend .env):\n"
        f"CELL_SECRET={secret}\n"
        "AI_PROVIDER=gateway\n"
        f"AI_GATEWAY_URL={central.rstrip('/')}/api/cp/ai/v1\n"
        f"AI_GATEWAY_KEY={secret}\n"
        "CP_ENABLED=false\n"
    )


@router.get("/deployments", response_model=list[DeploymentOut])
async def list_deployments(
    _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> list[DeploymentOut]:
    rows = (await db.execute(select(Deployment).order_by(Deployment.created_at))).scalars().all()
    return [await _dep_out(db, d) for d in rows]


@router.post("/deployments", response_model=DeploymentCreated, status_code=status.HTTP_201_CREATED)
async def add_deployment(
    body: DeploymentIn, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> DeploymentCreated:
    _check_code(body.code)
    if (
        await db.execute(select(Deployment).where(Deployment.code == body.code))
    ).scalar_one_or_none():
        raise ConflictError(f"A server called '{body.code}' already exists.")
    api_url = _check_url(body.api_url)
    if other := await _registered_at(db, api_url):
        raise ConflictError(_taken(other))
    secret = crypto.new_secret()
    d = Deployment(
        code=body.code,
        name=body.name,
        kind=body.kind,
        region=body.region,
        api_url=api_url,
        portal_domain=body.portal_domain,
        portal_urls=body.portal_urls or None,
        secret_hash=crypto.digest(secret),
        secret_enc=crypto.encrypt(secret),
    )
    db.add(d)
    await db.flush()
    central = get_settings().central_url or get_settings().self_api_url
    return DeploymentCreated(
        deployment=await _dep_out(db, d), secret=secret, env=_env_snippet(central, secret)
    )


class ProbeIn(BaseModel):
    api_url: str = Field(min_length=8, max_length=300)
    # Set when editing a server: its own key is then tried at the new address too.
    deployment_id: str | None = None


@router.post("/deployments/test")
async def test_address(
    body: ProbeIn, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> dict:
    """Check a server address before it is saved. Changes nothing."""
    d = await _dep(db, body.deployment_id) if body.deployment_id else None
    api_url = _check_url(body.api_url)
    # Before anything is sent there: a backend that answers is not a new one
    # if another server here already points at it.
    if other := await _registered_at(db, api_url, besides=d.id if d else None):
        return {"ok": False, "error": _taken(other)}
    return await cells.probe(d, api_url)


async def _dep(db: AsyncSession, deployment_id: str) -> Deployment:
    try:
        d = await db.get(Deployment, uuid.UUID(deployment_id))
    except ValueError:
        d = None
    if d is None:
        raise NotFoundError("Server not found")
    return d


@router.patch("/deployments/{deployment_id}", response_model=DeploymentOut)
async def update_deployment(
    deployment_id: str,
    body: DeploymentPatch,
    _: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> DeploymentOut:
    d = await _dep(db, deployment_id)
    data = body.model_dump(exclude_unset=True)
    if d.code == get_settings().self_deployment_code:
        # Disabled servers are left out of sign-in routing, so disabling this
        # one would stop everyone on it signing in, the super admin included.
        if data.get("status") == "disabled":
            raise AppError(
                "The primary server can't be disabled: everyone on it, super admins "
                "included, would be unable to sign in."
            )
        # ensure_primary() sets it from SELF_API_URL on the next request anyway.
        if data.get("api_url") and data["api_url"].rstrip("/") != d.api_url:
            raise AppError(
                "The primary server's address comes from SELF_API_URL in this server's "
                "own environment. Change it there and restart."
            )
    if "api_url" in data and data["api_url"]:
        data["api_url"] = _check_url(data["api_url"])
        # Only a move is checked: the edit form sends the address back unchanged,
        # and a duplicate registered before this check must stay editable.
        moved = _backend_of(data["api_url"]) != _backend_of(d.api_url)
        if moved and (other := await _registered_at(db, data["api_url"], besides=d.id)):
            raise ConflictError(_taken(other))
    # "Dedicated" means one school. Saying so of a server holding several made
    # the label wrong, and kept nothing from being placed beside them.
    if data.get("kind") == "dedicated" and d.kind != "dedicated":
        n = await _schools_on(db, d)
        if n > 1:
            raise ConflictError(
                f"{d.name} holds {n} schools; a dedicated server holds one. Keep it Shared, "
                "or move the other schools off it first."
            )
    for k, v in data.items():
        setattr(d, k, v)
    await db.flush()
    return await _dep_out(db, d)


@router.delete("/deployments/{deployment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_deployment(
    deployment_id: str, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> None:
    """Remove a server registered by mistake, or one retired and emptied.

    Only an empty one: its schools' directory rows, subscriptions and payments
    point at it, and deleting it from under them would orphan them all. Its
    sign-in routes go with it; its AI usage history keeps the id as it is.
    """
    d = await _dep(db, deployment_id)
    if d.code == get_settings().self_deployment_code:
        raise AppError("The primary server can't be removed: it is this server.")
    n = await _schools_on(db, d)
    if n:
        raise ConflictError(
            f"{d.name} holds {n} {'school' if n == 1 else 'schools'}. Move or remove them "
            "first; until then, set it to Disabled."
        )
    await db.delete(d)
    await db.flush()


@router.post("/deployments/{deployment_id}/rotate-key", response_model=DeploymentCreated)
async def rotate_key(
    deployment_id: str, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> DeploymentCreated:
    """Issue a new key. The server stops working until its .env carries the new one."""
    d = await _dep(db, deployment_id)
    if d.code == get_settings().self_deployment_code:
        raise AppError(
            "The primary server's key is CELL_SECRET in this server's own environment. "
            "Change it there and restart."
        )
    secret = crypto.new_secret()
    d.secret_hash, d.secret_enc = crypto.digest(secret), crypto.encrypt(secret)
    await db.flush()
    return DeploymentCreated(
        deployment=await _dep_out(db, d),
        secret=secret,
        env=_env_snippet(get_settings().central_url or get_settings().self_api_url, secret),
    )


@router.post("/deployments/{deployment_id}/check")
async def check_deployment(
    deployment_id: str, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> dict:
    return await cells.check(db, await _dep(db, deployment_id))


@router.post("/deployments/{deployment_id}/sync")
async def sync_deployment(
    deployment_id: str,
    principal: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    d = await _dep(db, deployment_id)
    try:
        return await directory.sync(db, d, actor=actor(principal))
    except cells.CellError as exc:
        raise AppError(str(exc)) from exc


@router.post("/sync")
async def sync_all(
    principal: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> dict:
    """Pull every active server's schools. A server that is down is reported, not fatal."""
    out: dict = {}
    for d in (
        await db.execute(select(Deployment).where(Deployment.status != "disabled"))
    ).scalars():
        try:
            out[d.code] = await directory.sync(db, d, actor=actor(principal))
        except cells.CellError as exc:
            out[d.code] = {"error": str(exc)}
    return out


# ─── plans ───────────────────────────────────────────────────────────────────
class PlanIO(BaseModel):
    code: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{1,15}$")
    name: str = Field(min_length=2, max_length=80)
    description: str | None = None
    price_monthly: int = Field(default=0, ge=0)
    # price_monthly is per student per month, not for the whole school.
    price_per_student: bool = False
    currency: str = Field(default="INR", pattern="^[A-Z]{3}$")
    ai_enabled: bool = True
    ai_features: list[str] = Field(default_factory=list)
    # Tokens a month; -1 = no limit. 0 is refused (_allowance): it used to
    # mean "no limit", and a field left empty must not hand out unmetered AI.
    ai_monthly_tokens: int = Field(default=policy.DEFAULT_MONTHLY_TOKENS, ge=-1)
    ai_user_monthly_tokens: int = Field(default=policy.DEFAULT_USER_MONTHLY_TOKENS, ge=-1)
    ai_trial_chats: int = Field(default=0, ge=0, le=100)
    # ERP modules (skolar_common.modules); null = every module, [] = core ERP only.
    modules: list[str] | None = None
    active: bool = True
    sort: int = 0
    schools: int = 0
    # Out only, after a save: schools on the plan whose server could not be
    # reached, so the console can say so instead of claiming every school has it.
    push_failed: int = 0

    @field_validator("ai_monthly_tokens", "ai_user_monthly_tokens")
    @classmethod
    def _allowance(cls, v: int) -> int:
        if v == 0:
            raise ValueError("Enter an allowance above 0, or -1 for no limit.")
        return v


def _plan_out(p: Plan, n: int = 0) -> PlanIO:
    return PlanIO(
        code=p.code,
        name=p.name,
        description=p.description,
        price_monthly=p.price_monthly,
        price_per_student=p.price_per_student,
        currency=p.currency,
        ai_enabled=p.ai_enabled,
        ai_features=list(p.ai_features or []),
        # A row still holding the old 0 is enforced as the default (policy.effective).
        ai_monthly_tokens=p.ai_monthly_tokens or policy.DEFAULT_MONTHLY_TOKENS,
        ai_user_monthly_tokens=p.ai_user_monthly_tokens or policy.DEFAULT_USER_MONTHLY_TOKENS,
        ai_trial_chats=p.ai_trial_chats,
        modules=None if p.modules is None else list(p.modules),
        active=p.active,
        sort=p.sort,
        schools=n,
    )


def _check_features(features: list[str]) -> list[str]:
    bad = [f for f in features if f not in policy.FEATURE_GROUPS]
    if bad:
        raise ValidationError(f"Unknown AI feature(s): {', '.join(bad)}")
    return features


def _check_modules(keys: list[str] | None) -> list[str] | None:
    if keys is None:
        return None
    bad = [k for k in keys if k not in MODULE_KEYS]
    if bad:
        raise ValidationError(f"Unknown module(s): {', '.join(bad)}")
    return list(dict.fromkeys(keys))


@router.get("/modules")
async def list_modules(_: Principal = Depends(superadmin)) -> list[dict]:
    """The ERP modules a plan can include. The core ERP is not listed: every plan has it."""
    return [
        {"key": m.key, "label": m.label, "category": m.category, "description": m.description}
        for m in MODULES
    ]


@router.get("/plans", response_model=list[PlanIO])
async def list_plans(
    _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> list[PlanIO]:
    counts = dict(
        (
            await db.execute(select(CpSchool.plan_code, func.count()).group_by(CpSchool.plan_code))
        ).all()
    )
    rows = (await db.execute(select(Plan).order_by(Plan.sort, Plan.code))).scalars().all()
    return [_plan_out(p, int(counts.get(p.code, 0))) for p in rows]


async def _push_plan_schools(db: AsyncSession, code: str, principal: Principal) -> int:
    failed = 0
    for s in (await db.execute(select(CpSchool).where(CpSchool.plan_code == code))).scalars():
        if not await directory.push(db, s, actor=actor(principal)):
            failed += 1
    return failed


@router.put("/plans/{code}", response_model=PlanIO)
async def save_plan(
    code: str,
    body: PlanIO,
    principal: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> PlanIO:
    """Create or update a plan; every school on it gets the new AI policy and modules."""
    if body.code != code:
        raise ValidationError("The plan code cannot change.")
    p = await db.get(Plan, code)
    if p is None:
        p = Plan(code=code, name=body.name)
        db.add(p)
    for k in (
        "name",
        "description",
        "price_monthly",
        "price_per_student",
        "currency",
        "ai_enabled",
        "ai_monthly_tokens",
        "ai_user_monthly_tokens",
        "ai_trial_chats",
        "active",
        "sort",
    ):
        setattr(p, k, getattr(body, k))
    p.ai_features = _check_features(body.ai_features)
    p.modules = _check_modules(body.modules)
    await db.flush()
    failed = await _push_plan_schools(db, code, principal)
    n = await db.scalar(
        select(func.count()).select_from(CpSchool).where(CpSchool.plan_code == code)
    )
    return _plan_out(p, int(n or 0)).model_copy(update={"push_failed": failed})


@router.delete("/plans/{code}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_plan(
    code: str, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> None:
    """Remove a plan no school is on. A plan in use is refused, never cascaded."""
    p = await db.get(Plan, code)
    if p is None:
        raise NotFoundError("Plan not found")
    n = int(
        await db.scalar(
            select(func.count()).select_from(CpSchool).where(CpSchool.plan_code == code)
        )
        or 0
    )
    if n:
        raise ConflictError(
            f"{n} school{'' if n == 1 else 's'} {'is' if n == 1 else 'are'} on {p.name}. "
            "Move them to another plan first, or untick 'Offered to new schools' to retire it."
        )
    # A school synced in from a server with no matching plan is put on one of
    # these (directory._plan), so the directory must always keep at least one.
    if not await db.scalar(select(func.count()).select_from(Plan).where(Plan.code != code)):
        raise ConflictError("This is the only plan. Create another before deleting it.")
    await db.delete(p)
    await db.flush()


# ─── schools & subscriptions ─────────────────────────────────────────────────
class SchoolOut(BaseModel):
    school_id: str
    slug: str
    name: str
    status: str
    deployment_id: str
    deployment_code: str
    plan_code: str
    plan_name: str
    subscription_status: str
    period_start: date | None
    period_end: date | None
    ai_enabled_override: bool | None
    ai_monthly_tokens_override: int | None
    ai_user_monthly_tokens_override: int | None
    notes: str | None
    students: int
    staff: int
    synced_at: datetime | None
    pushed_at: datetime | None
    push_error: str | None
    ai: dict  # the effective policy
    tokens_this_month: int
    cost_micros_this_month: int
    portal_urls: dict
    # What the school has paid the platform (see app/payments.py): paid,
    # due_soon, overdue, trial, cancelled or not_set; totals in paise.
    payment_status: str
    paid_total: int
    payments_count: int
    last_paid_on: date | None


async def _payment_totals(db: AsyncSession, school_id: uuid.UUID | None = None) -> dict:
    """school_id -> (total paid in paise, number of payments, last paid on)."""
    q = select(
        SchoolPayment.school_id,
        func.coalesce(func.sum(SchoolPayment.amount), 0),
        func.count(),
        func.max(SchoolPayment.paid_on),
    ).group_by(SchoolPayment.school_id)
    if school_id is not None:
        q = q.where(SchoolPayment.school_id == school_id)
    return {r[0]: (int(r[1]), int(r[2]), r[3]) for r in (await db.execute(q)).all()}


async def _school_out(
    db: AsyncSession, s: CpSchool, usage: dict | None = None, paid: dict | None = None
) -> SchoolOut:
    d = await db.get(Deployment, s.deployment_id)
    plan = await db.get(Plan, s.plan_code)
    pol = policy.effective(plan=plan, school=s)
    if usage is None:
        row = (
            await db.execute(
                select(
                    func.coalesce(func.sum(AiUsageEvent.tokens_in + AiUsageEvent.tokens_out), 0),
                    func.coalesce(func.sum(AiUsageEvent.cost_micros), 0),
                ).where(
                    AiUsageEvent.school_id == s.school_id,
                    AiUsageEvent.created_at >= month_start(),
                    AiUsageEvent.status == "ok",
                )
            )
        ).one()
        usage = {s.school_id: (int(row[0]), int(row[1]))}
    tokens, cost = usage.get(s.school_id, (0, 0))
    if paid is None:
        paid = await _payment_totals(db, s.school_id)
    paid_total, paid_count, last_paid = paid.get(s.school_id, (0, 0, None))
    ai = pol.as_push()
    return SchoolOut(
        school_id=str(s.school_id),
        slug=s.slug,
        name=s.name,
        status=s.status,
        deployment_id=str(d.id),
        deployment_code=d.code,
        plan_code=s.plan_code,
        plan_name=plan.name,
        subscription_status=s.subscription_status,
        period_start=s.period_start,
        period_end=s.period_end,
        ai_enabled_override=s.ai_enabled_override,
        ai_monthly_tokens_override=s.ai_monthly_tokens_override,
        ai_user_monthly_tokens_override=s.ai_user_monthly_tokens_override,
        notes=s.notes,
        students=s.students,
        staff=s.staff,
        synced_at=s.synced_at,
        pushed_at=s.pushed_at,
        push_error=s.push_error,
        ai=ai,
        tokens_this_month=tokens,
        cost_micros_this_month=cost,
        portal_urls=cells.portal_urls(d),
        payment_status=payments.payment_status(
            s.subscription_status, s.period_end, has_payments=paid_count > 0, today=date.today()
        ),
        paid_total=paid_total,
        payments_count=paid_count,
        last_paid_on=last_paid,
    )


@router.get("/schools", response_model=list[SchoolOut])
async def list_schools(
    _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> list[SchoolOut]:
    usage = {
        r[0]: (int(r[1]), int(r[2]))
        for r in (
            await db.execute(
                select(
                    AiUsageEvent.school_id,
                    func.sum(AiUsageEvent.tokens_in + AiUsageEvent.tokens_out),
                    func.sum(AiUsageEvent.cost_micros),
                )
                .where(AiUsageEvent.created_at >= month_start(), AiUsageEvent.status == "ok")
                .group_by(AiUsageEvent.school_id)
            )
        ).all()
    }
    paid = await _payment_totals(db)
    rows = (await db.execute(select(CpSchool).order_by(CpSchool.name))).scalars().all()
    return [await _school_out(db, s, usage, paid) for s in rows]


class SchoolPatch(BaseModel):
    plan_code: str | None = None
    subscription_status: str | None = Field(
        default=None, pattern="^(trialing|active|past_due|cancelled|expired)$"
    )
    period_start: date | None = None
    period_end: date | None = None
    status: str | None = Field(default=None, pattern="^(active|trial|suspended|archived)$")
    ai_enabled_override: bool | None = None
    ai_monthly_tokens_override: int | None = Field(default=None, ge=0)
    ai_user_monthly_tokens_override: int | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=4000)


async def _school(db: AsyncSession, school_id: str) -> CpSchool:
    try:
        s = await db.get(CpSchool, uuid.UUID(school_id))
    except ValueError:
        s = None
    if s is None:
        raise NotFoundError("School not found in the directory")
    return s


@router.patch("/schools/{school_id}", response_model=SchoolOut)
async def update_school(
    school_id: str,
    body: SchoolPatch,
    principal: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> SchoolOut:
    """Change a school's plan, subscription or AI allowance, and push it to its server.

    Sending an override as null clears it back to the plan's value.
    """
    s = await _school(db, school_id)
    data = body.model_dump(exclude_unset=True)
    if data.get("plan_code"):
        plan = await db.get(Plan, data["plan_code"])
        if plan is None:
            raise ValidationError("No such plan.")
        # An inactive plan is retired: a school already on it keeps it, but no
        # school is moved onto it (the console's picker hides it for the same reason).
        if not plan.active and plan.code != s.plan_code:
            raise ValidationError(f"{plan.name} is no longer offered. Choose an active plan.")
    for k, v in data.items():
        if k in ("plan_code", "subscription_status", "status") and v is None:
            continue
        setattr(s, k, v)
    if s.period_start and s.period_end and s.period_end < s.period_start:
        raise ValidationError("The subscription cannot end before it starts.")
    await db.flush()
    # Only a status this request sets goes to the server; see directory.push.
    await directory.push(db, s, actor=actor(principal), status=data.get("status"))
    return await _school_out(db, s)


@router.post("/schools/{school_id}/push", response_model=SchoolOut)
async def repush(
    school_id: str, principal: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> SchoolOut:
    s = await _school(db, school_id)
    await directory.push(db, s, actor=actor(principal))
    return await _school_out(db, s)


# ─── what a school has paid the platform ─────────────────────────────────────
class PaymentOut(BaseModel):
    id: str
    school_id: str
    amount: int  # paise
    currency: str
    paid_on: date
    period_start: date | None
    period_end: date | None
    method: str
    reference: str | None
    note: str | None
    recorded_by: str | None
    created_at: datetime


class PaymentIn(BaseModel):
    amount: int = Field(gt=0, le=10_000_000_000)  # paise; up to ₹10 crore
    paid_on: date
    period_start: date | None = None
    period_end: date | None = None
    method: str = Field(default="bank", pattern=f"^({'|'.join(payments.METHODS)})$")
    reference: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=2000)
    # Move the school's subscription on to the end of the period this pays for:
    # active, paid until period_end. Off records the money and changes nothing else.
    extend_subscription: bool = True


def _payment_out(p: SchoolPayment) -> PaymentOut:
    return PaymentOut(
        id=str(p.id), school_id=str(p.school_id), amount=p.amount, currency=p.currency,
        paid_on=p.paid_on, period_start=p.period_start, period_end=p.period_end,
        method=p.method, reference=p.reference, note=p.note, recorded_by=p.recorded_by,
        created_at=p.created_at,
    )


@router.get("/schools/{school_id}/payments", response_model=list[PaymentOut])
async def list_payments(
    school_id: str, _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> list[PaymentOut]:
    s = await _school(db, school_id)
    rows = (
        await db.execute(
            select(SchoolPayment)
            .where(SchoolPayment.school_id == s.school_id)
            .order_by(SchoolPayment.paid_on.desc(), SchoolPayment.created_at.desc())
        )
    ).scalars().all()
    return [_payment_out(p) for p in rows]


@router.post("/schools/{school_id}/payments", status_code=status.HTTP_201_CREATED)
async def add_payment(
    school_id: str,
    body: PaymentIn,
    principal: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Record a payment; with ``extend_subscription``, the school is paid up to its period's end."""
    s = await _school(db, school_id)
    if body.period_start and body.period_end and body.period_end < body.period_start:
        raise ValidationError("The period paid for cannot end before it starts.")
    if body.extend_subscription and not body.period_end:
        raise ValidationError("Give the date this payment pays up to, or untick 'Extend the subscription'.")
    p = SchoolPayment(
        school_id=s.school_id,
        amount=body.amount,
        paid_on=body.paid_on,
        period_start=body.period_start,
        period_end=body.period_end,
        method=body.method,
        reference=(body.reference or "").strip() or None,
        note=(body.note or "").strip() or None,
        recorded_by=principal.email or principal.user_id,
    )
    db.add(p)
    await db.flush()
    if body.extend_subscription and body.period_end:
        # Never moves the paid-until date backwards: an older payment entered
        # late keeps the later date a newer one already set.
        if s.period_end is None or body.period_end > s.period_end:
            s.period_end = body.period_end
        if s.period_start is None:
            s.period_start = body.period_start or body.paid_on
        if s.subscription_status != "cancelled" and s.period_end >= date.today():
            s.subscription_status = "active"
        await db.flush()
        # The subscription feeds the AI policy the school's server holds.
        await directory.push(db, s, actor=actor(principal))
    return {"payment": _payment_out(p).model_dump(mode="json"),
            "school": (await _school_out(db, s)).model_dump(mode="json")}


@router.delete("/schools/{school_id}/payments/{payment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_payment(
    school_id: str,
    payment_id: str,
    _: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Remove a payment entered by mistake. The subscription's dates are left as they are."""
    s = await _school(db, school_id)
    try:
        p = await db.get(SchoolPayment, uuid.UUID(payment_id))
    except ValueError:
        p = None
    if p is None or p.school_id != s.school_id:
        raise NotFoundError("Payment not found")
    await db.delete(p)
    await db.flush()


@router.get("/revenue")
async def platform_revenue(
    _: Principal = Depends(superadmin), db: AsyncSession = Depends(get_db)
) -> dict:
    """What schools pay the platform — per school, per plan and in total (app/revenue.py).

    Read from the control plane's own tables, which no school's RLS scopes, so
    the answer is platform-wide even while the super admin is acting inside a
    school.
    """
    plans = (await db.execute(select(Plan))).scalars().all()
    schools = (await db.execute(select(CpSchool))).scalars().all()
    ledger = (await db.execute(select(SchoolPayment))).scalars().all()
    return revenue.summarize(plans, schools, ledger, today=date.today())


class ProvisionIn(BaseModel):
    deployment_id: str
    plan_code: str = "basic"
    subscription_status: str = Field(default="active", pattern="^(trialing|active)$")
    period_end: date | None = None
    # Passed through to the school server's own provisioning, as-is.
    school: dict
    admin: dict
    reset_existing_password: bool = False
    # Country, state, pincode and board for the school's own profile; checked
    # and written by the school server (tenancy app/school_profile.py).
    profile: dict | None = None


@router.post("/schools/provision", status_code=status.HTTP_201_CREATED)
async def provision(
    body: ProvisionIn,
    principal: Principal = Depends(superadmin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Onboard a school onto a chosen server, then enter it in the directory.

    The school server does the work in one transaction; if it refuses, nothing
    is recorded here either.
    """
    d = await _dep(db, body.deployment_id)
    if d.status != "active":
        raise AppError(f"Server '{d.code}' is {d.status} and takes no new schools.")
    if d.kind == "dedicated" and await _schools_on(db, d):
        raise ConflictError(
            f"{d.name} is dedicated to one school and already holds it. Choose a shared "
            "server, or add a new server for this school."
        )
    plan = await db.get(Plan, body.plan_code)
    if plan is None:
        raise ValidationError("No such plan.")
    if not plan.active:
        raise ValidationError(f"{plan.name} is no longer offered to new schools.")
    slug = str(body.school.get("slug") or "")
    taken = (await db.execute(select(CpSchool).where(CpSchool.slug == slug))).scalar_one_or_none()
    if taken is not None:
        # A deleted school is archived and keeps its slug: point to restoring it.
        if taken.status == "archived":
            raise ConflictError(
                f"Slug '{slug}' belongs to {taken.name}, which was deleted (archived). "
                "Restore it from the archived schools, or choose another slug."
            )
        raise ConflictError(f"Slug '{slug}' is already taken on another server.")
    school_body = {**body.school, "plan": plan.code}
    try:
        out = await cells.call(
            d,
            "POST",
            "/schools/provision",
            actor=actor(principal),
            json={
                "school": school_body,
                "admin": body.admin,
                "reset_existing_password": body.reset_existing_password,
                # Only when given: a server not yet updated ignores it anyway.
                **({"profile": body.profile} if body.profile else {}),
            },
        )
    except cells.CellError as exc:
        raise AppError(str(exc)) from exc
    sc = out["school"]
    s = CpSchool(
        school_id=uuid.UUID(sc["id"]),
        deployment_id=d.id,
        slug=sc["slug"],
        name=sc["name"],
        status=sc.get("status") or "active",
        plan_code=plan.code,
        subscription_status=body.subscription_status,
        period_start=date.today(),
        period_end=body.period_end,
    )
    db.add(s)
    await db.flush()
    await directory.push(db, s, actor=actor(principal))
    return {**out, "directory": (await _school_out(db, s)).model_dump(mode="json")}

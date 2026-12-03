"""The control plane's handle on this server — /api/cell.

In a multi-server deployment the platform's super admin sits on a central VM
(the control plane), and every school lives on one of several school servers
("cells"). The control plane never reads a cell's database. It asks the cell,
over this API, authenticated by one shared secret per cell (``CELL_SECRET``
here; the same value is stored, encrypted, against this server centrally):

* ``GET  /health``            — alive, version, how many schools.
* ``GET  /schools``           — the schools this server holds, with counts.
* ``POST /schools/provision`` — onboard a school here (same code path, and the
                                same single transaction, as the super admin's
                                own provisioning route).
* ``PATCH /schools/{id}``     — status, plan and AI policy pushed down from the
                                central subscription record.
* ``GET  /lookup?email=``     — which schools on this server an email belongs to,
                                so the central login page can route a person to
                                the right server.
* ``POST /users/resolve``     — names and roles for user ids, so the central AI
                                usage dashboard can say who spent the tokens.

With ``CELL_SECRET`` unset the whole API answers 404: a single-server
deployment that never registered a control plane exposes nothing.
"""

from __future__ import annotations

import hmac
import uuid

from fastapi import APIRouter, Depends, Header, Query
from pydantic import BaseModel, Field
from skolar_common.exceptions import NotFoundError, UnauthorizedError
from skolar_common.rbac import Principal, Role
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_public_db
from app.api.routes.schools import (
    SchoolProvision,
    SchoolProvisionOut,
    _log,
    provision_school,
)
from app.models import School
from app.repositories import SchoolRepository
from app.settings import get_settings

router = APIRouter(prefix="/api/cell", tags=["cell"])

VERSION = "1"
_NIL = "00000000-0000-0000-0000-000000000000"


def _authorised(
    x_cell_key: str = Header(default=""),
    x_actor_id: str = Header(default=""),
    x_actor_email: str = Header(default=""),
) -> Principal:
    """The control plane, as the super admin who acted there.

    The actor headers name the central super admin, so this server's own audit
    trail still records WHO suspended a school or changed its plan.
    """
    secret = get_settings().cell_secret
    if not secret:
        raise NotFoundError("Not found")
    if not x_cell_key or not hmac.compare_digest(x_cell_key, secret):
        raise UnauthorizedError("Invalid cell key")
    try:
        actor = str(uuid.UUID(x_actor_id)) if x_actor_id else _NIL
    except ValueError:
        actor = _NIL
    return Principal(user_id=actor, role=Role.SUPERADMIN, email=x_actor_email or "control-plane")


class CellSchool(BaseModel):
    id: str
    slug: str
    name: str
    status: str
    plan: str
    city: str | None = None
    created_at: str | None = None
    ai_policy: dict | None = None
    modules: list[str] | None = None
    institution_type: str = "school"
    students: int = 0
    staff: int = 0
    members: int = 0


_COUNTS = text("""
    SELECT s.id, s.slug, s.name, s.status, s.plan, s.city, s.created_at, s.ai_policy, s.modules, s.institution_type,
           (SELECT count(*) FROM students st WHERE st.school_id = s.id) AS students,
           (SELECT count(*) FROM staff sf WHERE sf.school_id = s.id) AS staff,
           (SELECT count(*) FROM memberships m WHERE m.school_id = s.id) AS members
      FROM schools s
     ORDER BY s.name
""")


async def _schools(db: AsyncSession) -> list[CellSchool]:
    # Every service shares this database, so the ERP tables are always here.
    rows = (await db.execute(_COUNTS)).all()
    return [
        CellSchool(
            id=str(r[0]),
            slug=r[1],
            name=r[2],
            status=r[3],
            plan=r[4],
            city=r[5],
            created_at=r[6].isoformat() if r[6] else None,
            ai_policy=r[7],
            modules=r[8],
            institution_type=r[9] or "school",
            students=int(r[10] or 0),
            staff=int(r[11] or 0),
            members=int(r[12] or 0),
        )
        for r in rows
    ]


@router.get("/health")
async def health(
    _: Principal = Depends(_authorised), db: AsyncSession = Depends(get_public_db, scope="function")
) -> dict:
    n = await db.scalar(text("SELECT count(*) FROM schools"))
    return {"status": "ok", "api_version": VERSION, "schools": int(n or 0)}


@router.get("/schools", response_model=list[CellSchool])
async def list_schools(
    _: Principal = Depends(_authorised), db: AsyncSession = Depends(get_public_db, scope="function")
) -> list[CellSchool]:
    return await _schools(db)


@router.post("/schools/provision", response_model=SchoolProvisionOut, status_code=201)
async def provision(
    body: SchoolProvision,
    actor: Principal = Depends(_authorised),
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> SchoolProvisionOut:
    """Onboard a school on this server, exactly as the super admin's own route does."""
    return await provision_school(body, actor, db)


class AiPolicy(BaseModel):
    enabled: bool = True
    features: list[str] = Field(default_factory=list)
    monthly_tokens: int = 0  # per school; 0 = no cap
    user_monthly_tokens: int = 0  # per person; 0 = no cap
    trial_chats: int | None = None  # assistant free chats; None = server default
    plan: str | None = None
    reason: str | None = None  # why AI is off, shown to the person refused
    ends_on: str | None = None  # the subscription's last day (ISO date)


class CellSchoolUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=255)
    status: str | None = Field(default=None, pattern=r"^(active|trial|suspended|archived)$")
    plan: str | None = Field(default=None, pattern=r"^[a-z0-9][a-z0-9_-]{1,15}$")
    ai_policy: AiPolicy | None = None
    # ERP module keys the plan includes; null = every module. Only applied when
    # the field is sent, so an older control plane leaves the column alone.
    modules: list[str] | None = None
    # School or college; like everything here, only applied when sent.
    institution_type: str | None = Field(default=None, pattern=r"^(school|college)$")


@router.patch("/schools/{school_id}", response_model=CellSchool)
async def update_school(
    school_id: str,
    body: CellSchoolUpdate,
    actor: Principal = Depends(_authorised),
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> CellSchool:
    repo = SchoolRepository(db)
    school: School | None = await repo.get(school_id)
    if school is None:
        raise NotFoundError("School not found on this server")
    changes = body.model_dump(exclude_unset=True, exclude={"ai_policy", "modules"})
    before = {k: getattr(school, k) for k in changes}
    for key, value in changes.items():
        if value is not None:
            setattr(school, key, value)
    if body.ai_policy is not None:
        school.ai_policy = body.ai_policy.model_dump()
    modules_before = school.modules
    if "modules" in body.model_fields_set:
        school.modules = body.modules
    await db.flush()
    await _log(
        db,
        actor,
        "school.updated_by_control_plane",
        str(school.id),
        {
            "before": before,
            "after": changes,
            "ai_policy": body.ai_policy.model_dump() if body.ai_policy else None,
            "modules": {"before": modules_before, "after": school.modules},
        },
    )
    return next(s for s in await _schools(db) if s.id == str(school.id))


class Membership(BaseModel):
    school_id: str
    slug: str
    name: str
    role: str
    status: str


@router.get("/lookup")
async def lookup(
    email: str = Query(min_length=3, max_length=320),
    _: Principal = Depends(_authorised),
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> dict:
    """Which of this server's schools an email can sign in to."""
    rows = (
        await db.execute(
            text("""
        SELECT s.id, s.slug, s.name, m.role, s.status
          FROM users u
          JOIN memberships m ON m.user_id = u.id
          JOIN schools s ON s.id = m.school_id
         WHERE lower(u.email) = lower(:e) AND m.status = 'active'
    """),
            {"e": email.strip()},
        )
    ).all()
    return {
        "found": bool(rows),
        "memberships": [
            Membership(
                school_id=str(r[0]), slug=r[1], name=r[2], role=r[3], status=r[4]
            ).model_dump()
            for r in rows
        ],
    }


class ResolveIn(BaseModel):
    ids: list[str] = Field(max_length=500)


@router.post("/users/resolve")
async def resolve_users(
    body: ResolveIn, _: Principal = Depends(_authorised), db: AsyncSession = Depends(get_public_db, scope="function")
) -> dict:
    """Display names for user ids (the central usage dashboard's "who")."""
    ids = []
    for raw in body.ids:
        try:
            ids.append(str(uuid.UUID(raw)))
        except ValueError:
            continue
    if not ids:
        return {"users": {}}
    rows = (
        await db.execute(
            text("SELECT id, email, full_name FROM users WHERE id = ANY(CAST(:ids AS uuid[]))"),
            {"ids": ids},
        )
    ).all()
    return {"users": {str(r[0]): {"email": r[1], "name": r[2]} for r in rows}}


__all__ = ["router"]

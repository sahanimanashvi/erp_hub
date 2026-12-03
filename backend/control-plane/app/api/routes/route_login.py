"""Where a person signs in — the central login page's first question.

POST /api/cp/route/login (server-to-server: the website's sign-in route,
with the platform's internal token) with a school code (slug) or an email,
answered with
the server(s) that person belongs to: its API base (where to check the
password) and its portal addresses (where to send them after).

Only the ROUTE is decided here. The password is checked by the school's own
server, and the session it mints is its own; the central server never sees a
school user's password or holds their session.

Email routes are learnt: the first time an address is asked for, every active
server is asked in parallel and the answer is remembered, so the next sign-in
is one indexed read.
"""

from __future__ import annotations

import hmac
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, Field
from skolar_common.exceptions import NotFoundError, UnauthorizedError, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import cells
from app.api.deps import get_db
from app.models import CpSchool, Deployment, LoginRoute
from app.settings import get_settings

router = APIRouter(prefix="/api/cp/route", tags=["login-routing"])


class RouteIn(BaseModel):
    email: str | None = Field(default=None, max_length=320)
    school_code: str | None = Field(default=None, max_length=120)


def _target(d: Deployment, memberships: list) -> dict:
    return {
        "deployment": {
            "code": d.code,
            "name": d.name,
            "api_base": d.api_url.rstrip("/"),
            "portal_urls": cells.portal_urls(d),
            "primary": d.code == get_settings().self_deployment_code,
        },
        "memberships": memberships,
    }


def _internal(x_internal_token: str = Header(default="")) -> None:
    """Only the website's own server calls this: the answer carries each school
    server's internal address, which a browser has no business seeing."""
    token = get_settings().internal_service_token
    if not x_internal_token or not hmac.compare_digest(x_internal_token, token):
        raise UnauthorizedError("Internal endpoint")


@router.post("/login", dependencies=[Depends(_internal)])
async def route_login(body: RouteIn, db: AsyncSession = Depends(get_db)) -> dict:
    if body.school_code:
        s = (
            await db.execute(
                select(CpSchool).where(CpSchool.slug == body.school_code.strip().lower())
            )
        ).scalar_one_or_none()
        if s is None:
            raise NotFoundError("No school with that code.")
        d = await db.get(Deployment, s.deployment_id)
        return {
            "routes": [
                _target(d, [{"school_id": str(s.school_id), "slug": s.slug, "name": s.name}])
            ]
        }

    email = (body.email or "").strip().lower()
    if "@" not in email:
        raise ValidationError("Give an email or a school code.")

    active = list(
        (await db.execute(select(Deployment).where(Deployment.status != "disabled"))).scalars()
    )
    # One server (today's deployment, or a central VM with no cells yet): no
    # question to ask — everyone signs in here.
    if len(active) <= 1:
        return {"routes": [_target(d, []) for d in active]}

    known = list((await db.execute(select(LoginRoute).where(LoginRoute.email == email))).scalars())
    if known:
        by_id = {d.id: d for d in active}
        routes = [
            _target(by_id[r.deployment_id], r.memberships)
            for r in known
            if r.deployment_id in by_id
        ]
        if routes:
            return {"routes": routes}

    found = await cells.lookup_everywhere(active, email)
    await db.execute(delete(LoginRoute).where(LoginRoute.email == email))
    now = datetime.now(UTC)
    for d, memberships in found:
        db.add(LoginRoute(email=email, deployment_id=d.id, memberships=memberships, seen_at=now))
    await db.flush()
    # Nobody found: say so the same way a wrong password does, rather than
    # revealing whether an address exists anywhere on the platform.
    return {"routes": [_target(d, m) for d, m in found]}

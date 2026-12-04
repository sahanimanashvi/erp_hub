"""Security regression: the school switch can narrow a session, never extend it.

``/api/tenancy/context/switch`` minted a token with a full fresh lifetime from
any access token, and checked nothing about the login behind it for a super
admin (and only the membership for anyone else). A stolen 15-minute token
switched every 14 minutes lasted for ever: past sign-out, a password change, a
cleared authenticator, the login being deactivated and the super-admin role
being taken away. Now the new token ends when the presented one does, and the
login is read again on every switch.
"""

from __future__ import annotations

import time
import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from app.api.routes import context as ctx
from app.services.tenancy_service import ContextService
from app.settings import get_settings
from skolar_common.auth import principal_from_claims
from skolar_common.exceptions import UnauthorizedError
from skolar_common.security import create_token, decode_token


def _claims(token: str) -> dict:
    s = get_settings()
    return decode_token(token, secret=s.jwt_secret_key, algorithms=[s.jwt_algorithm])


def _identity(user_id: str, *, minutes: float, superadmin: bool = False) -> str:
    """An access token as auth-service signs it at sign-in."""
    s = get_settings()
    claims = {"email": "x@example.com"}
    if superadmin:
        claims.update(is_superadmin=True, role="superadmin")
    return create_token(
        subject=user_id, secret=s.jwt_secret_key, algorithm=s.jwt_algorithm,
        expires_delta=timedelta(minutes=minutes), token_type="access", extra_claims=claims,
    )


@pytest.fixture
def route(monkeypatch, schools, memberships):
    """The real switch route and service, over the in-memory repositories."""
    logins: dict[str, dict] = {}

    class _Log:
        def __init__(self, _db):
            pass

        async def record(self, **_kw):
            return None

    async def _login(_db, uid):
        return logins.get(str(uid))

    monkeypatch.setattr(ctx, "MembershipRepository", lambda _db: memberships)
    monkeypatch.setattr(ctx, "SchoolRepository", lambda _db: schools)
    monkeypatch.setattr(ctx, "ActivityLogRepository", _Log)
    monkeypatch.setattr(ctx, "_office_loader", lambda *a: None)
    monkeypatch.setattr(ctx, "_login_of", _login)

    async def switch(token: str, school_id: str):
        principal = principal_from_claims(_claims(token))
        body = SimpleNamespace(school_id=school_id, role=None)
        return await ctx.switch_context(body, principal, db=None)

    return SimpleNamespace(switch=switch, logins=logins)


async def _teacher(schools, memberships, route) -> tuple[str, str]:
    school = await schools.create(name="Green Valley", slug="gv")
    uid = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(uid), school_id=school.id, role="teacher")
    route.logins[uid] = {"id": uid, "is_active": True, "is_superadmin": False}
    return uid, str(school.id)


async def test_a_switched_token_ends_when_the_presented_one_does(schools, memberships, route):
    uid, school_id = await _teacher(schools, memberships, route)
    first = _identity(uid, minutes=2)
    exp = _claims(first)["exp"]

    out = await route.switch(first, school_id)
    assert _claims(out.access_token)["exp"] <= exp
    assert out.expires_in <= 120

    # Trading the new token again gains nothing either: the chain that used to
    # renew a stolen token for ever ends with the first token.
    again = await route.switch(out.access_token, school_id)
    assert _claims(again.access_token)["exp"] <= exp


async def test_a_fresh_identity_token_still_gets_a_full_scoped_token(schools, memberships):
    """Renewal (refresh, then switch) is unchanged: a new sign-in or refresh
    hands over a full-length token, and the switch keeps all of it."""
    school = await schools.create(name="Green Valley", slug="gv")
    uid = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(uid), school_id=school.id, role="teacher")
    minutes = get_settings().access_token_expire_minutes
    not_after = int(time.time()) + minutes * 60
    token, _, ttl = await ContextService(memberships, get_settings()).switch(
        user_id=uid, school_id=str(school.id), not_after=not_after,
    )
    assert ttl >= minutes * 60 - 2
    assert _claims(token)["exp"] <= not_after


async def test_an_expired_session_is_not_renewed(schools, memberships):
    school = await schools.create(name="Green Valley", slug="gv")
    uid = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(uid), school_id=school.id, role="teacher")
    with pytest.raises(UnauthorizedError):
        await ContextService(memberships, get_settings()).switch(
            user_id=uid, school_id=str(school.id), not_after=int(time.time()) - 1,
        )


async def test_a_deactivated_login_gets_no_new_token(schools, memberships, route):
    uid, school_id = await _teacher(schools, memberships, route)
    route.logins[uid]["is_active"] = False
    with pytest.raises(UnauthorizedError):
        await route.switch(_identity(uid, minutes=15), school_id)


async def test_a_deleted_login_gets_no_new_token(schools, memberships, route):
    uid, school_id = await _teacher(schools, memberships, route)
    del route.logins[uid]
    with pytest.raises(UnauthorizedError):
        await route.switch(_identity(uid, minutes=15), school_id)


async def test_a_former_super_admin_cannot_enter_schools(schools, route):
    school = await schools.create(name="Green Valley", slug="gv")
    uid = str(uuid.uuid4())
    token = _identity(uid, minutes=15, superadmin=True)

    route.logins[uid] = {"id": uid, "is_active": True, "is_superadmin": True}
    ok = await route.switch(token, str(school.id))
    assert ok.role == "superadmin"

    # The role is taken away; the token in hand still says superadmin.
    route.logins[uid]["is_superadmin"] = False
    with pytest.raises(UnauthorizedError):
        await route.switch(token, str(school.id))

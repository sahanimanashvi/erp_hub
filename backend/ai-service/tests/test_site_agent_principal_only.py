"""The website assistant is the school principal's, and nobody else's.

Every route under /api/ai/site depended on ``current_principal`` alone, so any
signed-in user — a student, a parent — could open a session (each one a Claude
CLI subprocess writing the school's website with the caller's token) and point
the importer at URLs. These tests pin the guard on every route, the session's
tie to its school, and the per-user session cap.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from fastapi.params import Depends as DependsParam  # noqa: E402
from skolar_common.exceptions import ForbiddenError, NotFoundError, TooManyRequestsError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

from app import site_agent  # noqa: E402
from app.api.routes import site_agent as routes  # noqa: E402

SCHOOL = str(uuid.uuid4())


def _p(role, school=SCHOOL, user=None):
    return Principal(user_id=user or str(uuid.uuid4()), school_id=school, role=role)


@pytest.mark.parametrize("role", [Role.STUDENT, Role.PARENT, Role.TEACHER, Role.STAFF,
                                  Role.ACCOUNTANT, Role.HR, Role.TUTOR, None])
def test_anyone_but_the_principal_is_refused(role):
    with pytest.raises(ForbiddenError):
        asyncio.run(routes.site_editor(_p(role)))


def test_the_principal_and_the_super_admin_in_a_school_are_let_in():
    assert asyncio.run(routes.site_editor(_p(Role.PRINCIPAL))).role is Role.PRINCIPAL
    assert asyncio.run(routes.site_editor(_p(Role.SUPERADMIN))).role is Role.SUPERADMIN


def test_a_principal_with_no_school_selected_is_refused():
    with pytest.raises(ForbiddenError):
        asyncio.run(routes.site_editor(_p(Role.PRINCIPAL, school=None)))


def test_every_route_is_guarded():
    guarded = []
    for route in routes.router.routes:
        deps = [d.call for d in route.dependant.dependencies]
        guarded.append((route.path, routes.site_editor in deps))
    assert guarded and all(ok for _path, ok in guarded), guarded
    # And nothing in the module still takes a bare signed-in caller.
    import inspect
    for name, fn in inspect.getmembers(routes, inspect.iscoroutinefunction):
        for param in inspect.signature(fn).parameters.values():
            if isinstance(param.default, DependsParam) and name != "site_editor":
                assert param.default.dependency is not routes.current_principal, name


def test_a_session_from_another_school_is_not_found(monkeypatch):
    user = str(uuid.uuid4())
    other = str(uuid.uuid4())
    session = NS(school_id=other, bearer="t")
    monkeypatch.setattr(site_agent, "get", lambda sid, user_id: session)
    with pytest.raises(NotFoundError):
        routes._require("s1", _p(Role.PRINCIPAL, user=user))
    assert routes._require("s1", _p(Role.PRINCIPAL, school=other, user=user)) is session


def test_a_user_cannot_open_unlimited_subprocesses(monkeypatch):
    user = str(uuid.uuid4())
    monkeypatch.setattr(site_agent, "_sessions", {
        str(i): NS(user_id=user, school_id=SCHOOL, building=False, touched=10**12)
        for i in range(routes.MAX_SESSIONS_PER_USER)
    })
    monkeypatch.setattr(site_agent, "find_live_build", lambda **k: None)

    async def _reap():
        return 0

    monkeypatch.setattr(site_agent, "reap", _reap)
    started = []
    monkeypatch.setattr(site_agent, "new_session", lambda **k: started.append(k))
    req = NS(headers={}, scope={"server": ("127.0.0.1", 8000)}, base_url="http://127.0.0.1:8000/")
    with pytest.raises(TooManyRequestsError):
        asyncio.run(routes.open_session(routes.OpenIn(), req, principal=_p(Role.PRINCIPAL, user=user)))
    assert started == []

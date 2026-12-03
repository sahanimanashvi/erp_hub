"""A server the control plane has draining or disabled takes no new schools.

QA set the primary server to "Draining (no new schools)" and still created a
school: with no open server the console placed it straight on this server
through /api/tenancy/schools/provision, which never looked at the server's
status, and the school sat outside the server directory until a sync.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import inspect  # noqa: E402

import pytest  # noqa: E402
from fastapi.params import Depends as DependsParam  # noqa: E402
from skolar_common.exceptions import ConflictError  # noqa: E402
from sqlalchemy.exc import DBAPIError  # noqa: E402

from app.api.routes import schools  # noqa: E402


class _Nested:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


class _DB:
    """Answers the own-status lookup with ``status`` (None: not registered)."""

    def __init__(self, status=None, *, no_tables=False):
        self.status, self.no_tables, self.asked = status, no_tables, []

    def begin_nested(self):
        return _Nested()

    async def execute(self, stmt, params=None):
        self.asked.append(params)
        if self.no_tables:
            raise DBAPIError("SELECT status FROM cp_deployments", params, Exception("no table"))
        return type("R", (), {"scalar_one_or_none": lambda _s: self.status})()


@pytest.mark.parametrize("status", ["draining", "disabled"])
async def test_a_draining_or_disabled_server_refuses(status):
    with pytest.raises(ConflictError, match=f"This server is {status} and takes no new schools"):
        await schools._server_takes_schools(_DB(status))


@pytest.mark.parametrize("status", ["active", None])
async def test_an_open_or_unregistered_server_accepts(status):
    db = _DB(status)
    assert await schools._server_takes_schools(db) is None
    assert db.asked == [{"code": schools._SELF_CODE}]


async def test_a_server_without_the_control_plane_accepts():
    assert await schools._server_takes_schools(_DB(no_tables=True)) is None


def test_the_check_guards_the_http_route_only():
    # A dependency of the route: the cell API calls provision_school() directly,
    # after the control plane has checked the server it is sending to.
    param = inspect.signature(schools.provision_school).parameters["_open"]
    assert isinstance(param.default, DependsParam)
    assert param.default.dependency is schools._server_takes_schools

"""Security regression: a teacher can't list every family's parent login.

GET /api/erp/parent-logins is the Parent App Logins management screen, but it
asked only ERP_READ, which every teacher holds, had no class scope and took
any ``limit``: one call returned every family's guardian name, phone and
sign-in username. It now needs ERP_MANAGE, as creating, disabling and resetting
those logins do, and ``limit`` is capped at 500.
"""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api import deps  # noqa: E402
from app.api.routes import parent_logins  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from skolar_common.exceptions import register_exception_handlers  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())


class _Empty:
    async def execute(self, *_a, **_k):
        class _R:
            def all(self):
                return []
        return _R()


def _client(role: Role) -> TestClient:
    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(parent_logins.router)
    app.dependency_overrides[deps.current_principal] = lambda: Principal(
        user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role,
    )

    async def _db():
        yield _Empty()

    app.dependency_overrides[deps.get_tenant_db] = _db
    return TestClient(app)


def test_a_teacher_cannot_list_parent_logins() -> None:
    r = _client(Role.TEACHER).get("/api/erp/parent-logins")
    assert r.status_code == 403


def test_the_principal_still_can() -> None:
    r = _client(Role.PRINCIPAL).get("/api/erp/parent-logins")
    assert r.status_code == 200 and r.json() == []


@pytest.mark.parametrize("limit", [0, 501, 100000])
def test_the_page_size_is_capped(limit) -> None:
    assert _client(Role.PRINCIPAL).get(f"/api/erp/parent-logins?limit={limit}").status_code == 422
